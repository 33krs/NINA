import { randomBytes, randomUUID } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:https';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import process from 'node:process';
import console from 'node:console';
import { setTimeout as delay } from 'node:timers/promises';

const require = createRequire(import.meta.url);
const express = require('express');
const { mountFrontendStatic } = require('../../api/dist/frontend-static.js');
const origin = 'https://localhost:3001';
const temp = await mkdtemp(join(tmpdir(), 'nina-simulation-browser-'));
const home = join(temp, 'home');
const nss = join(home, '.pki', 'nssdb');
const cert = join(temp, 'certificate.pem');
const key = join(temp, 'key.pem');
const profile = join(temp, 'profile');
const safeEnv = {
  PATH: process.env.PATH,
  HOME: home,
  XDG_CONFIG_HOME: join(home, '.config'),
  TMPDIR: temp,
  LANG: 'C',
};
const username = `u${randomBytes(12).toString('hex')}`;
const password = randomBytes(24).toString('base64url');
const patientId = randomUUID();
const token = () =>
  `${randomBytes(18).toString('base64url')}.${randomBytes(18).toString('base64url')}.${randomBytes(18).toString('base64url')}`;
const state = {
  access: '',
  refresh: '',
  revoked: true,
  refreshes: 0,
  registrations: 0,
  failNext: false,
  failLogout: false,
  delayRead: false,
  readPending: false,
  records: [],
  requestKeys: new Map(),
};
let browser;
let server;
let socket;

function command(file, args) {
  const result = spawnSync(file, args, {
    env: safeEnv,
    stdio: 'ignore',
    timeout: 20_000,
  });
  if (result.status !== 0)
    throw new Error(`Browser test prerequisite failed: ${file}`);
}
function cookieValue(request, name) {
  return (request.headers.cookie ?? '')
    .split('; ')
    .find((part) => part.startsWith(`${name}=`))
    ?.slice(name.length + 1);
}
function issue(response) {
  state.access = token();
  state.refresh = randomBytes(32).toString('base64url');
  state.revoked = false;
  response.setHeader('Set-Cookie', [
    `__Host-nina-access=${state.access}; Path=/; HttpOnly; Secure; SameSite=Strict`,
    `__Host-nina-refresh=${state.refresh}; Path=/; HttpOnly; Secure; SameSite=Strict`,
  ]);
}
function authenticated(request) {
  return (
    !state.revoked &&
    cookieValue(request, '__Host-nina-access') === state.access
  );
}
function admission(request, response, next) {
  if (
    request.headers.origin !== origin ||
    request.headers['x-nina-csrf-protection'] !== '1'
  )
    return response.sendStatus(403);
  return next();
}

class DevTools {
  constructor(connection) {
    this.socket = connection;
    this.nextId = 0;
    this.pending = new Map();
    connection.addEventListener('message', (event) => {
      const message = JSON.parse(event.data);
      if (!message.id) return;
      const pending = this.pending.get(message.id);
      if (!pending) return;
      this.pending.delete(message.id);
      if (message.error) pending.reject(new Error('Browser protocol error'));
      else pending.resolve(message.result);
    });
  }
  call(method, params = {}, sessionId) {
    const id = ++this.nextId;
    return new Promise((resolveCall, reject) => {
      this.pending.set(id, { resolve: resolveCall, reject });
      this.socket.send(
        JSON.stringify({
          id,
          method,
          params,
          ...(sessionId ? { sessionId } : {}),
        }),
      );
    });
  }
  async evaluate(sessionId, expression) {
    const result = await this.call(
      'Runtime.evaluate',
      { expression, returnByValue: true, awaitPromise: true },
      sessionId,
    );
    if (result.exceptionDetails) throw new Error('Browser interaction failed');
    return result.result.value;
  }
}
async function until(check, label) {
  for (let attempt = 0; attempt < 160; attempt++) {
    if (await check()) return;
    await delay(100);
  }
  throw new Error(`Timed out waiting for ${label}`);
}

try {
  await mkdir(nss, { recursive: true });
  command('openssl', [
    'req',
    '-x509',
    '-newkey',
    'rsa:2048',
    '-nodes',
    '-days',
    '1',
    '-subj',
    '/CN=localhost',
    '-addext',
    'subjectAltName=DNS:localhost',
    '-keyout',
    key,
    '-out',
    cert,
  ]);
  command('certutil', ['-N', '-d', `sql:${nss}`, '--empty-password']);
  command('certutil', [
    '-A',
    '-d',
    `sql:${nss}`,
    '-n',
    'NINA ephemeral test CA',
    '-t',
    'C,,',
    '-i',
    cert,
  ]);
  const app = express();
  app.use(express.json({ limit: '4kb' }));
  app.post('/auth/login', admission, (request, response) => {
    if (
      request.body?.username !== username ||
      request.body?.password !== password
    )
      return response.sendStatus(401);
    issue(response);
    return response.sendStatus(204);
  });
  app.post('/auth/refresh', admission, (request, response) => {
    if (
      state.revoked ||
      cookieValue(request, '__Host-nina-refresh') !== state.refresh
    )
      return response.sendStatus(401);
    state.refreshes++;
    issue(response);
    return response.sendStatus(204);
  });
  app.post('/auth/logout', admission, (request, response) => {
    if (state.failLogout) {
      state.failLogout = false;
      return response.sendStatus(500);
    }
    if (
      !authenticated(request) &&
      cookieValue(request, '__Host-nina-refresh') !== state.refresh
    )
      return response.sendStatus(401);
    state.revoked = true;
    response.setHeader('Set-Cookie', [
      '__Host-nina-access=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0',
      '__Host-nina-refresh=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0',
    ]);
    return response.sendStatus(204);
  });
  app.post('/simulation/patients/list', admission, (request, response) => {
    if (!authenticated(request)) return response.sendStatus(401);
    return response.json({
      kind: 'simulation',
      patients: [
        { id: patientId, firstName: 'Paciente', lastName: 'de prueba' },
      ],
    });
  });
  app.post(
    '/simulation/immunizations/list',
    admission,
    async (request, response) => {
      if (state.delayRead) {
        state.delayRead = false;
        state.readPending = true;
        await delay(1000);
      }
      if (!authenticated(request)) return response.sendStatus(401);
      if (request.body?.patientId !== patientId)
        return response.sendStatus(404);
      return response.json({
        kind: 'simulation',
        immunizations: state.records,
      });
    },
  );
  app.post(
    '/simulation/immunizations/register',
    admission,
    (request, response) => {
      if (!authenticated(request)) return response.sendStatus(401);
      if (request.body?.patientId !== patientId)
        return response.sendStatus(404);
      const requestKey = request.headers['x-nina-idempotency-key'];
      if (
        typeof requestKey !== 'string' ||
        !/^[0-9a-f-]{36}$/i.test(requestKey)
      )
        return response.sendStatus(400);
      const payload = JSON.stringify(request.body);
      if (state.requestKeys.has(requestKey)) {
        if (state.requestKeys.get(requestKey) !== payload)
          return response.sendStatus(409);
        return response.sendStatus(204);
      }
      state.requestKeys.set(requestKey, payload);
      state.registrations++;
      state.records.push({ ...request.body, kind: 'simulation' });
      if (state.failNext) {
        state.failNext = false;
        response.destroy();
        return;
      }
      return response.sendStatus(204);
    },
  );
  mountFrontendStatic(app, resolve(import.meta.dirname, '../out'));
  server = createServer(
    { key: await readFile(key), cert: await readFile(cert) },
    app,
  );
  await new Promise((resolveListen, reject) => {
    server.once('error', reject);
    server.listen(3001, '127.0.0.1', resolveListen);
  });
  browser = spawn(
    'chromium',
    [
      '--headless',
      '--disable-gpu',
      '--disable-background-networking',
      '--disable-component-update',
      '--disable-sync',
      '--no-first-run',
      '--no-default-browser-check',
      '--remote-debugging-port=0',
      '--remote-debugging-address=127.0.0.1',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost',
      `--user-data-dir=${profile}`,
    ],
    { env: safeEnv, stdio: 'ignore' },
  );
  let debug;
  await until(async () => {
    try {
      debug = (await readFile(join(profile, 'DevToolsActivePort'), 'utf8'))
        .trim()
        .split('\n');
      return debug.length === 2;
    } catch {
      return false;
    }
  }, 'isolated browser');
  socket = new globalThis.WebSocket(`ws://127.0.0.1:${debug[0]}${debug[1]}`);
  await new Promise((resolveOpen, reject) => {
    socket.addEventListener('open', resolveOpen, { once: true });
    socket.addEventListener('error', reject, { once: true });
  });
  const dev = new DevTools(socket);
  const target = await dev.call('Target.createTarget', { url: 'about:blank' });
  const attached = await dev.call('Target.attachToTarget', {
    targetId: target.targetId,
    flatten: true,
  });
  const id = attached.sessionId;
  await dev.call('Page.enable', {}, id);
  await dev.call('Runtime.enable', {}, id);
  await dev.call('Page.navigate', { url: `${origin}/practice` }, id);
  const evalInPage = (expression) => dev.evaluate(id, expression);
  const click = (text) =>
    evalInPage(
      `([...document.querySelectorAll('button')].find(x => x.textContent.trim() === ${JSON.stringify(text)}) || {}).click?.()`,
    );
  const fill = (name, value) =>
    evalInPage(
      `(() => { const e = document.querySelector(${JSON.stringify(`[name="${name}"]`)}); if (!e) return false; const setter = Object.getOwnPropertyDescriptor(e instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype, 'value').set; setter.call(e, ${JSON.stringify(value)}); e.dispatchEvent(new Event(e instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true })); return true; })()`,
    );
  const text = (value) =>
    evalInPage(`document.body.innerText.includes(${JSON.stringify(value)})`);
  await until(() => text('Iniciar sesión'), 'the signed-out screen');
  if (
    await evalInPage("Boolean(document.querySelector('input[type=password]'))")
  )
    throw new Error('Credentials prompted without user action');
  if (!(await text('No es un registro oficial')))
    throw new Error('Simulation notice is missing');
  await click('Iniciar sesión');
  await until(
    () => evalInPage("Boolean(document.querySelector('[name=username]'))"),
    'the sign-in form',
  );
  await fill('username', username);
  await fill('password', password);
  await click('Ingresar');
  await until(
    () => evalInPage("Boolean(document.querySelector('[name=patientId]'))"),
    'the patient selector',
  );
  await fill('patientId', patientId);
  await until(
    () => evalInPage("Boolean(document.querySelector('[name=vaccineCode]'))"),
    'the registration form',
  );
  await fill('vaccineCode', 'PRACTICE-ONE');
  await fill('dateAdministered', '2026-01-01');
  await click('Guardar registro');
  await until(() => text('Registro guardado'), 'registration confirmation');
  await until(() => text('PRACTICE-ONE'), 'the saved record');
  if (state.registrations !== 1)
    throw new Error('Unexpected registration count');
  state.access = token();
  await click('Actualizar registros');
  await until(() => state.refreshes === 1, 'silent session renewal');
  await until(
    () =>
      evalInPage(
        "Boolean([...document.querySelectorAll('button')].find(x => x.textContent.trim() === 'Guardar registro' && !x.disabled))",
      ),
    'renewal to complete',
  );
  if (
    await evalInPage("Boolean(document.querySelector('input[type=password]'))")
  )
    throw new Error('Renewal prompted for credentials');
  state.failNext = true;
  await fill('vaccineCode', 'PRACTICE-TWO');
  await fill('dateAdministered', '2026-01-02');
  await click('Guardar registro');
  await until(
    () => state.registrations === 2,
    'the second simulated registration',
  );
  await until(
    async () =>
      (await text('No se pudo confirmar el registro')) ||
      (await text('PRACTICE-TWO')),
    'registration outcome',
  );
  await delay(300);
  if (state.registrations !== 2)
    throw new Error('An unconfirmed registration was repeated');
  if (
    await evalInPage(
      `JSON.stringify({...localStorage, ...sessionStorage}).includes(${JSON.stringify(password)})`,
    )
  )
    throw new Error('Credentials were stored');
  state.delayRead = true;
  state.failLogout = true;
  await click('Actualizar registros');
  await until(() => state.readPending, 'pending read');
  await click('Cerrar sesión');
  await until(
    () => text('No se pudo confirmar el cierre de sesión'),
    'failed logout warning',
  );
  if (await text('PRACTICE-ONE'))
    throw new Error('Stale patient data remained after failed logout');
  await click('Reintentar cierre de sesión');
  await until(
    () => text('Iniciar sesión'),
    'the signed-out screen after logout',
  );
  if (await text('PRACTICE-ONE'))
    throw new Error('Patient data remained visible after logout');
  console.log(
    'SIMULATION_BROWSER_E2E passed: sign-in, simulation, renewal, uncertainty, logout',
  );
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Browser test failed');
  process.exitCode = 1;
} finally {
  if (socket) socket.close();
  if (browser) {
    browser.kill('SIGTERM');
    await Promise.race([
      new Promise((resolveExit) => browser.once('exit', resolveExit)),
      delay(3000),
    ]);
  }
  if (server) {
    server.closeAllConnections();
    await new Promise((resolveClose) => server.close(resolveClose));
  }
  await rm(temp, { recursive: true, force: true });
}
