import { DevTools } from './browser-devtools.mjs';
import { stopBrowserGroup } from './browser-process-cleanup.mjs';
import { URL, fileURLToPath } from 'node:url';
import {
  captureProcessTree,
  profileProcessIds,
  survivingProcessIds,
} from './browser-profile-processes.mjs';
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
const real = process.env.NINA_SIMULATION_REAL_BROWSER === '1';
const origin = 'https://localhost:3001';
const temp = await mkdtemp(join(tmpdir(), 'nina-b-'));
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
const username = real
  ? process.env.NINA_SIMULATION_USERNAME
  : `u${randomBytes(12).toString('hex')}`;
const password = real
  ? process.env.NINA_SIMULATION_PASSWORD
  : randomBytes(24).toString('base64url');
const patientId = real ? process.env.NINA_SIMULATION_PATIENT_ID : randomUUID();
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
  failNextRead: false,
  delayRead: false,
  readPending: false,
  records: [],
  requestKeys: new Map(),
};
let browser;
let server;
let api;
let lock;
// The verdict of the real-browser proof is printed last, after the cleanup: the
// runner reads the last line of the output, and while the API shuts down it can
// still log, for example that Redis dropped the connection.
let passedReal = false;
let browserClosed;
let browserExited = false;
let socket;
let browserStage = 'startup';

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
  if (real) {
    const {
      startSimulationApi,
    } = require('../../api/scripts/simulation-real-api.cjs');
    // A reservation takes a lock in Redis, which this proof does not have: a
    // stand-in speaks that one command, and the database index still decides.
    const {
      startLockServer,
    } = require('../../api/scripts/simulation-real-lock.cjs');
    lock = await startLockServer();
    process.env.REDIS_URL = lock.url;
    api = await startSimulationApi({
      key,
      cert,
      signingKey: join(temp, 'signing.pem'),
    });
  } else {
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
        if (state.failNextRead) {
          state.failNextRead = false;
          return response.sendStatus(503);
        }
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
          response.sendStatus(503);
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
  }
  const isolatedGroup = process.platform === 'linux';
  browser = spawn(
    isolatedGroup ? process.execPath : 'chromium',
    [
      ...(isolatedGroup
        ? [
            fileURLToPath(
              new URL('./browser-process-supervisor.mjs', import.meta.url),
            ),
          ]
        : []),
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
    {
      env: safeEnv,
      stdio: isolatedGroup ? ['ignore', 'ignore', 'ignore', 'ipc'] : 'ignore',
      detached: isolatedGroup,
    },
  );
  if (isolatedGroup)
    browser.on('message', (message) => {
      if (message?.browserExited) browserExited = true;
    });
  browserClosed = new Promise((resolve) => {
    browser.once('close', resolve);
    browser.once('error', resolve);
  });
  let debug;
  await until(async () => {
    if (
      !browser.pid ||
      browserExited ||
      browser.exitCode !== null ||
      browser.signalCode !== null
    )
      throw new Error('Chromium exited before opening its DevTools endpoint');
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
  // The API client binds `fetch` when it is first used, so a request can only be
  // held or failed by wrapping it before any page script runs. Only while the
  // page sets a flag: a POST to /encounters waits (the held save below), and a
  // GET whose URL contains `__failPage` is answered with a 500 and counted (the
  // failed page below). Every PATCH body is recorded in `__patchBodies`, to check
  // what an edit sends, and every POST body to a patient's vital signs in
  // `__vitalPosts`, to check what the form sends and that a refused form sends
  // nothing; every POST body to a patient's health controls likewise in
  // `__controlPosts`. A GET whose URL contains `__holdGet` waits (the switch of
  // patient below). A POST to /appointments with `__rival` set (once) first
  // reserves the same slot for that patient, as another user would (the agenda
  // below). A POST to a prescription's dispatches waits with
  // `__holdDispatch` set, and with `__refuseDispatch` set (once) is refused
  // after a moment without reaching the API. A GET of a patient's appointments
  // is answered from `__appointmentPages` while it is set. A prescription read
  // while `__shownNextDate` names its path comes with that next date (a date
  // left days ago, which the clock of this run cannot make). While the session
  // keeps `__noNextDate`, dispatch options come with no calculated next date.
  await dev.call(
    'Page.addScriptToEvaluateOnNewDocument',
    {
      source: `(() => {
        const original = window.fetch;
        window.fetch = function (input, init) {
          const url = typeof input === 'string' ? input : (input && input.url) || String(input);
          const method = String((init && init.method) || (input && input.method) || 'GET').toUpperCase();
          if (method === 'PATCH') (window.__patchBodies = window.__patchBodies || []).push(String((init && init.body) || ''));
          if (method === 'POST' && url.split('?')[0].endsWith('/vital-signs')) (window.__vitalPosts = window.__vitalPosts || []).push(String((init && init.body) || ''));
          if (method === 'POST' && url.split('?')[0].endsWith('/health-controls')) (window.__controlPosts = window.__controlPosts || []).push(String((init && init.body) || ''));
          if (window.__failPage && method === 'GET' && url.includes(window.__failPage)) {
            window.__failedPageRequests = (window.__failedPageRequests || 0) + 1;
            return Promise.resolve(new Response(JSON.stringify({ error: { statusCode: 500, code: 'INTERNAL_ERROR', message: 'Failed for the proof' } }), { status: 500, headers: { 'content-type': 'application/json' } }));
          }
          if (window.__holdGet && method === 'GET' && url.includes(window.__holdGet))
            return new Promise((resolve) => setTimeout(resolve, 3000)).then(() => original.call(this, input, init));
          if (window.__rival && method === 'POST' && url.split('?')[0].endsWith('/appointments')) {
            const rival = window.__rival;
            window.__rival = null;
            const rivalBody = JSON.stringify({ ...JSON.parse(String(init.body)), patientId: rival });
            return original.call(this, input, { ...init, body: rivalBody }).then(() => original.call(this, input, init));
          }
          if (window.__appointmentPages && method === 'GET' && url.split('?')[0].endsWith('/appointments') && url.includes('/patients/')) {
            const asked = Number(new URL(url, window.location.origin).searchParams.get('page') || 1);
            return Promise.resolve(new Response(JSON.stringify(window.__appointmentPages[asked - 1]), { status: 200, headers: { 'content-type': 'application/json' } }));
          }
          if (window.__shownNextDate && method === 'GET' && url.split('?')[0].endsWith(window.__shownNextDate.path)) {
            const date = window.__shownNextDate.date;
            return original.call(this, input, init).then(async (response) => {
              const body = await response.json();
              body.data.nextDispatchDate = date;
              return new Response(JSON.stringify(body), { status: response.status, headers: { 'content-type': 'application/json' } });
            });
          }
          if (sessionStorage.getItem('__noNextDate') && method === 'GET' && url.split('?')[0].endsWith('/dispatch-options'))
            return original.call(this, input, init).then(async (response) => {
              const body = await response.json();
              body.data.nextDispatch.date = null;
              return new Response(JSON.stringify(body), { status: response.status, headers: { 'content-type': 'application/json' } });
            });
          if (window.__busyDispatch && method === 'POST' && url.split('?')[0].endsWith('/dispatches')) {
            window.__busyDispatch = false;
            const busy = JSON.stringify({ error: { statusCode: 409, code: 'DISPENSING_IN_PROGRESS', message: 'Busy for the proof' } });
            return new Promise((resolve) => setTimeout(resolve, 1500)).then(() => {
              window.__busyAnswered = true;
              return new Response(busy, { status: 409, headers: { 'content-type': 'application/json' } });
            });
          }
          if (window.__refuseDispatch && method === 'POST' && url.split('?')[0].endsWith('/dispatches')) {
            window.__refuseDispatch = false;
            const refusal = JSON.stringify({ error: { statusCode: 409, code: 'STOCK_RESERVED', message: 'Refused for the proof' } });
            return new Promise((resolve) => setTimeout(resolve, 1500)).then(() => new Response(refusal, { status: 409, headers: { 'content-type': 'application/json' } }));
          }
          if (window.__holdDispatch && method === 'POST' && url.split('?')[0].endsWith('/dispatches'))
            return new Promise((resolve) => setTimeout(resolve, 4000)).then(() => original.call(this, input, init));
          if (window.__holdRegistration && method === 'POST' && url.split('?')[0].endsWith('/paper'))
            return new Promise((resolve) => setTimeout(resolve, 2000)).then(() => original.call(this, input, init));
          if (window.__failCatalog && method === 'GET' && url.split('?')[0].endsWith('/medications'))
            return Promise.resolve(new Response('{}', { status: 500, headers: { 'content-type': 'application/json' } }));
          if (window.__retired && method === 'GET' && url.split('?')[0].endsWith('/medications'))
            return original.call(this, input, init).then(async (response) => {
              const body = await response.json();
              const data = body.data.filter((medication) => medication.id !== window.__retired);
              return new Response(JSON.stringify({ ...body, data }), { status: response.status, headers: { 'content-type': 'application/json' } });
            });
          if (window.__holdProposal && method === 'POST' && url.split('?')[0].endsWith('/accounts/course-proposal'))
            return new Promise((resolve) => setTimeout(resolve, 3000)).then(() => original.call(this, input, init));
          if (window.__holdOrders && method === 'POST' && url.split('?')[0].endsWith('/orders'))
            return new Promise((resolve) => setTimeout(resolve, 3000)).then(() => original.call(this, input, init));
          if (window.__loseAnswer && method === 'POST' && url.split('?')[0].endsWith(window.__loseAnswer)) {
            window.__loseAnswer = null;
            return original.call(this, input, init).then(() => { throw new TypeError('Answer lost for the proof'); });
          }
          if (window.__holdEncounterPost && method === 'POST' && url.split('?')[0].endsWith('/encounters'))
            return new Promise((resolve) => setTimeout(resolve, 2500)).then(() => original.call(this, input, init));
          return original.call(this, input, init);
        };
      })();`,
    },
    id,
  );
  browserStage = 'navigation';
  await dev.call('Page.navigate', { url: `${origin}/practice` }, id);
  const evalInPage = (expression) => dev.evaluate(id, expression);
  const atWidth = async (width, read) => {
    await dev.call(
      'Emulation.setDeviceMetricsOverride',
      { width, height: 900, deviceScaleFactor: 1, mobile: false },
      id,
    );
    const result = await evalInPage(read);
    await dev.call('Emulation.clearDeviceMetricsOverride', {}, id);
    return result;
  };
  // The first enabled one: a page has several lists, each with its own pager.
  const click = (text) =>
    evalInPage(
      `([...document.querySelectorAll('button')].find(x => !x.disabled && x.textContent.trim() === ${JSON.stringify(text)}) || {}).click?.()`,
    );
  const fill = (name, value) =>
    evalInPage(
      `(() => { const e = document.querySelector(${JSON.stringify(`[name="${name}"]`)}); if (!e) return false; const prototype = e instanceof HTMLSelectElement ? HTMLSelectElement.prototype : e instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype; const setter = Object.getOwnPropertyDescriptor(prototype, 'value').set; setter.call(e, ${JSON.stringify(value)}); e.dispatchEvent(new Event(e instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true })); return true; })()`,
    );
  const text = (value) =>
    evalInPage(`document.body.innerText.includes(${JSON.stringify(value)})`);
  // The page context is replaced while the first navigation commits, and the
  // document has no body yet: the read is tried again instead of failing.
  await until(async () => {
    try {
      return await text('Iniciar sesión');
    } catch {
      return false;
    }
  }, 'the signed-out screen');
  if (
    await evalInPage("Boolean(document.querySelector('input[type=password]'))")
  )
    throw new Error('Credentials prompted without user action');
  if (!(await text('No es un registro oficial')))
    throw new Error('Simulation notice is missing');
  browserStage = 'sign-in';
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
  browserStage = 'patient-selection';
  await fill('patientId', patientId);
  await until(
    () => evalInPage("Boolean(document.querySelector('[name=vaccineCode]'))"),
    'the registration form',
  );
  browserStage = 'registration';
  await fill('vaccineCode', 'PRACTICE-ONE');
  await fill('dateAdministered', '2026-01-01');
  await click('Guardar registro');
  await until(() => text('Registro guardado'), 'registration confirmation');
  await until(() => text('PRACTICE-ONE'), 'the saved record');
  if (real) {
    browserStage = 'renewal';
    await dev.call(
      'Network.deleteCookies',
      { name: '__Host-nina-access', url: origin },
      id,
    );
    await click('Actualizar registros');
    const cookies = () =>
      dev.call('Network.getCookies', { urls: [origin] }, id);
    await until(
      async () =>
        (await cookies()).cookies.some(
          (cookie) =>
            cookie.name === '__Host-nina-access' &&
            cookie.httpOnly &&
            cookie.secure,
        ),
      'real session renewal',
    );
    if (!(await text('PRACTICE-ONE')))
      await until(() => text('PRACTICE-ONE'), 'record after renewal');
    browserStage = 'logout';
    await click('Cerrar sesión');
    await until(() => text('Iniciar sesión'), 'real logout');
    if (
      (await cookies()).cookies.some((cookie) =>
        cookie.name.startsWith('__Host-nina-'),
      )
    )
      throw new Error('Session cookies remain after logout');
    if (await text('PRACTICE-ONE'))
      throw new Error('Patient data remains after logout');
    // The application shell under /app, against the same real API.
    browserStage = 'shell';
    const settled = (check) => async () => {
      try {
        return await check();
      } catch {
        // The page context is replaced while a navigation commits.
        return false;
      }
    };
    const hasSelector = (selector) =>
      evalInPage(
        `Boolean(document.querySelector(${JSON.stringify(selector)}))`,
      );
    const clickLink = (label) =>
      evalInPage(
        `([...document.querySelectorAll('a')].find(x => x.textContent.trim() === ${JSON.stringify(label)}) || {}).click?.()`,
      );
    const sessionCookies = async () =>
      (await cookies()).cookies.filter((cookie) =>
        cookie.name.startsWith('__Host-nina-'),
      );
    await dev.call('Page.navigate', { url: `${origin}/app/patients` }, id);
    await until(
      settled(() => hasSelector('[name=username]')),
      'the shell sign-in form',
    );
    if ((await text('Pacientes')) || (await text('Agenda')))
      throw new Error('Application pages are visible without a session');
    await fill('username', username);
    await fill('password', `${password}-wrong`);
    await click('Ingresar');
    await until(
      () => text('Usuario o contraseña incorrectos.'),
      'the rejected sign-in message',
    );
    if ((await sessionCookies()).length > 0)
      throw new Error('A rejected sign-in set session cookies');
    await fill('username', username);
    await fill('password', password);
    await click('Ingresar');
    await until(() => text('Cerrar sesión'), 'the signed-in shell');
    if (!(await text(username)) || !(await text('Estudiante')))
      throw new Error('The signed-in account is not shown');
    for (const [label, path, content] of [
      ['Agenda', '/app/agenda', 'Semana siguiente'],
      ['Farmacia', '/app/pharmacy', 'Ibuprofeno agotado (práctica)'],
      ['Pacientes', '/app/patients', 'Crear ficha'],
    ]) {
      await clickLink(label);
      await until(
        settled(
          async () =>
            (await evalInPage('location.pathname')) === path &&
            // The navigation always shows both labels; the heading of the
            // page body says which page was rendered.
            (await evalInPage(
              "document.querySelector('main h1')?.textContent?.trim()",
            )) === label &&
            (await text(content)) &&
            (await text('Cerrar sesión')),
        ),
        `the ${label} page`,
      );
    }
    // A search box offers its matches while it is typed in: `pick` types and
    // chooses the match that holds the label.
    const pick = async (name, search, label) => {
      await until(
        settled(() => fill(name, search)),
        `the search box ${name}`,
      );
      await until(
        settled(() =>
          evalInPage(
            `(() => { const box = document.querySelector('[name="${name}"]'); const found = [...document.getElementById(box.getAttribute('aria-controls')).children].find((option) => option.textContent.includes(${JSON.stringify(label)}) && !option.ariaDisabled); found?.click(); return Boolean(found); })()`,
          ),
        ),
        `the match ${label} of ${name}`,
      );
    };
    // Opens the list of a search box with a match as long as an article name gets.
    const longMatch = async (name) => {
      await fill(name, 'a');
      await until(
        settled(() =>
          evalInPage(
            `(() => { const box = document.querySelector('[name="${name}"]'); const first = document.getElementById(box.getAttribute('aria-controls')).children[0]; if (!first) return false; first.textContent = 'Nombre de artículo muy largo '.repeat(4); return true; })()`,
          ),
        ),
        `an open list of ${name}`,
      );
    };
    // The clinical flow of the patients page, against the real API: search,
    // open the record, register an encounter from its appointment, edit it, and
    // create a patient. The fixtures seed the patient, its family and its
    // appointment; the practice flow above registered PRACTICE-ONE.
    browserStage = 'patients';
    // Printing, with the browser's dialog stood in: with the print styles on,
    // what the page shows is what goes on paper.
    const printed = async (label, ...expected) => {
      await evalInPage('window.print = () => { window.__printed = true; }');
      await click(label);
      // A record is read before it is printed.
      await until(
        settled(() => evalInPage('Boolean(window.__printed)')),
        `${label} to print`,
      );
      await dev.call('Emulation.setEmulatedMedia', { media: 'print' }, id);
      const paper = await evalInPage(
        "window.__printed ? document.body.innerText : ''",
      );
      // In a table header, so that every page of the sheet carries it.
      const heading = await evalInPage(
        "document.querySelector('.print-sheet thead')?.textContent ?? ''",
      );
      if (!heading.includes('no es un registro oficial'))
        throw new Error(`${label} says it is a simulation on one page only`);
      if (
        !heading.includes('Hospital Cristo Redentor') ||
        !(await hasSelector('.print-sheet thead svg'))
      )
        throw new Error(`${label} prints without the logo and the hospital`);
      // A page with no margin has no room for the browser's title and address.
      const unframed = await evalInPage(`(() => {
        const free = [...document.styleSheets]
          .flatMap((sheet) => [...sheet.cssRules])
          .filter((rule) => rule instanceof CSSPageRule && rule.style.margin === '0px')
          .map((rule) => rule.selectorText);
        return [...document.querySelectorAll('.print-sheet > article')]
          .every((article) => free.includes(getComputedStyle(article).page));
      })()`);
      if (!unframed)
        throw new Error(`${label} leaves the browser room for its own header`);
      await dev.call('Emulation.setEmulatedMedia', { media: '' }, id);
      await evalInPage(
        "window.__printed = false; window.dispatchEvent(new Event('afterprint'))",
      );
      for (const value of [
        'Simulación: no es un registro oficial',
        ...expected,
      ])
        if (!paper.includes(value))
          throw new Error(`${label} does not print ${value}: ${paper}`);
      if (paper.includes('Cerrar sesión'))
        throw new Error(`${label} prints the screen too`);
      return paper;
    };
    // Exporting, with the file read as the browser hands it to the download.
    const exported = async () => {
      await evalInPage(`(() => {
        window.__csv = null;
        window.__csvName = null;
        const create = URL.createObjectURL.bind(URL);
        URL.createObjectURL = (blob) => {
          URL.createObjectURL = create;
          blob.text().then((value) => { window.__csv = value; });
          return create(blob);
        };
        const press = HTMLAnchorElement.prototype.click;
        HTMLAnchorElement.prototype.click = function () {
          HTMLAnchorElement.prototype.click = press;
          window.__csvName = this.download;
        };
      })()`);
      await click('Exportar CSV');
      await until(
        async () => await evalInPage('window.__csv !== null'),
        'the exported file',
      );
      return {
        name: await evalInPage('window.__csvName'),
        lines: (await evalInPage('window.__csv')).trim().split('\r\n'),
      };
    };
    const seen = (label, ...texts) =>
      until(
        settled(async () => {
          for (const value of texts) if (!(await text(value))) return false;
          return true;
        }),
        label,
      );
    // With nothing typed the page lists every active patient by surname. "et"
    // matches the 21 simulated ones (the fixture one and twenty seeded after it by
    // surname), so that search has a second page. When it cannot be read, the page
    // already read must stay on screen with its pager, and the page must be asked
    // for again from the pager or the retry button.
    const failedRequests = () => evalInPage('window.__failedPageRequests ?? 0');
    await click('Buscar paciente');
    await seen(
      'the whole list of patients',
      'Patient, Synthetic',
      'Zeta, Seed 01',
      'Página 1 de 2',
    );
    // One letter is too short to search: the list stays whole.
    await fill('search', 'e');
    await seen(
      'the list while one letter is typed',
      'Escribe al menos 2 letras o números para filtrar.',
      'Zeta, Seed 01',
      'Página 1 de 2',
    );
    await fill('search', 'et');
    await seen(
      'the first page of patients',
      'Patient, Synthetic',
      'Mostrando 1–20 de 21',
      'Página 1 de 2',
    );
    const keepsFirstPatientsPage = async (when) => {
      if (
        !(await text('Patient, Synthetic')) ||
        !(await text('Mostrando 1–20 de 21')) ||
        !(await text('Página 1 de 2'))
      )
        throw new Error(`The failed page replaced the patients read ${when}`);
    };
    await evalInPage(
      "window.__failedPageRequests = 0; window.__failPage = '/patients?search=et&page=2'",
    );
    await click('Siguiente');
    await until(
      settled(() => text('No se pudieron cargar los pacientes.')),
      'the failure of the second page of patients',
    );
    await keepsFirstPatientsPage('after the failure');
    if ((await failedRequests()) !== 1)
      throw new Error(`Expected one failed request: ${await failedRequests()}`);
    await click('Siguiente');
    await until(
      settled(async () => (await failedRequests()) === 2),
      'the pager asking for the failed page of patients again',
    );
    await until(
      settled(() => text('No se pudieron cargar los pacientes.')),
      'the failure still shown after asking again',
    );
    await keepsFirstPatientsPage('after asking again');
    await evalInPage('window.__failPage = null');
    await click('Reintentar');
    await seen(
      'the second page of patients',
      'Zeta, Seed 20',
      'Mostrando 21–21 de 21',
      'Página 2 de 2',
    );
    if (await text('No se pudieron cargar los pacientes.'))
      throw new Error('The failure stayed after the page was read');
    await click('Anterior');
    await seen(
      'the first page of patients again',
      'Patient, Synthetic',
      'Página 1 de 2',
    );
    // A search that fails must not show the patients found by the one before:
    // those rows answer another question.
    await evalInPage("window.__failPage = '/patients?search=Zeta'");
    await fill('search', 'Zeta');
    await until(
      settled(() => text('No se pudieron cargar los pacientes.')),
      'the failure of the search',
    );
    if (
      (await text('Patient, Synthetic')) ||
      (await text('Mostrando 1–20 de 21'))
    )
      throw new Error(
        'The failed search showed the patients of the one before',
      );
    await evalInPage('window.__failPage = null');
    await click('Reintentar');
    await seen(
      'the result of the search',
      'Zeta, Seed 01',
      'Mostrando 1–20 de 20',
    );
    // The other scenario that fails a page counts its own requests.
    await evalInPage('window.__failedPageRequests = 0');
    await fill('search', 'Synthetic');
    await seen('the search result', 'Patient, Synthetic');
    // A RUT in the list is not cut on a narrow screen. The synthetic patient's
    // identification is far longer than one, so a real length stands in.
    const cut = await atWidth(
      360,
      `(() => {
        const line = document.querySelector('main ul li > span:first-child > span:last-child');
        line.textContent = 'RUT 31.018.277-K';
        return line.offsetHeight > parseFloat(getComputedStyle(line).lineHeight) + 1;
      })()`,
    );
    if (cut) throw new Error('A RUT is cut in the patient list');
    await clickLink('Abrir ficha');
    await until(
      settled(
        async () =>
          (await evalInPage('location.search')) === `?id=${patientId}` &&
          (await text('Datos personales')),
      ),
      'the patient record',
    );
    await seen(
      'the demographics and the family',
      'Patient, Synthetic',
      '01-01-2000',
      'Synthetic Street 1',
      'Riesgo social',
    );
    await seen(
      'the immunizations and the appointments',
      'PRACTICE-ONE',
      '01-01-2026',
      '02-03-2026 11:00',
      'Confirmada',
      '01-03-2026 11:00',
      '02-02-2026 11:00',
      '01-02-2026 11:00',
      'Cancelada',
      'La cita está cancelada: no admite encuentros.',
      'Sin encuentros registrados.',
    );
    // The patient has 21 immunizations, so the list has a second page. When that
    // page cannot be read, the page already read must stay on screen with its
    // pager, and the page must be asked for again from the pager or the retry
    // button.
    await seen(
      'the first page of immunizations',
      'Mostrando 1–20 de 21',
      'Página 1 de 2',
    );
    const keepsFirstPage = async (when) => {
      if (
        !(await text('PRACTICE-ONE')) ||
        !(await text('Mostrando 1–20 de 21')) ||
        !(await text('Página 1 de 2'))
      )
        throw new Error(`The failed page replaced the page read ${when}`);
    };
    await evalInPage("window.__failPage = '/immunizations?page=2'");
    await click('Siguiente');
    await until(
      settled(() => text('No se pudieron cargar las inmunizaciones.')),
      'the failure of the second page of immunizations',
    );
    await keepsFirstPage('after the failure');
    if ((await failedRequests()) !== 1)
      throw new Error(`Expected one failed request: ${await failedRequests()}`);
    await click('Siguiente');
    await until(
      settled(async () => (await failedRequests()) === 2),
      'the pager asking for the failed page again',
    );
    await until(
      settled(() => text('No se pudieron cargar las inmunizaciones.')),
      'the failure still shown after asking again',
    );
    await keepsFirstPage('after asking again');
    await evalInPage('window.__failPage = null');
    await click('Reintentar');
    await seen(
      'the second page of immunizations',
      'SEED-01',
      'Mostrando 21–21 de 21',
      'Página 2 de 2',
    );
    if (await text('No se pudieron cargar las inmunizaciones.'))
      throw new Error('The failure stayed after the page was read');
    await click('Anterior');
    await seen(
      'the first page of immunizations again',
      'PRACTICE-ONE',
      'Página 1 de 2',
    );
    // The sheet of the record reads every page, not only the one shown, and
    // prints nothing when a part of it cannot be read.
    const sheets = () =>
      evalInPage("document.querySelectorAll('.print-sheet').length");
    await evalInPage("window.__failPage = '/immunizations'");
    await click('Imprimir ficha');
    await click('Imprimir');
    await until(
      settled(() =>
        text('No se pudo cargar la ficha completa. No se imprimió nada.'),
      ),
      'the record that could not be read',
    );
    if ((await sheets()) !== 0)
      throw new Error('An incomplete record was put on paper');
    await evalInPage('window.__failPage = null');
    await printed(
      'Imprimir',
      'Ficha clínica',
      'Datos personales',
      'Antecedentes',
      'Patologías',
      'Historial de encuentros',
      'Signos vitales',
      'Inmunizaciones',
      'PRACTICE-ONE',
      'SEED-01',
      'Familia',
    );
    if (await evalInPage("Boolean(document.querySelector('dialog'))"))
      throw new Error('The section chooser stayed after printing');
    // Ctrl+P asks for the sections too, instead of printing the whole screen,
    // and what was not chosen is not on paper.
    const printKey = {
      key: 'p',
      code: 'KeyP',
      windowsVirtualKeyCode: 80,
      modifiers: 2,
    };
    await dev.call(
      'Input.dispatchKeyEvent',
      { ...printKey, type: 'rawKeyDown' },
      id,
    );
    await dev.call(
      'Input.dispatchKeyEvent',
      { ...printKey, type: 'keyUp' },
      id,
    );
    await until(
      settled(() => hasSelector('dialog[open]')),
      'the sections asked by Ctrl+P',
    );
    await click('Desmarcar todo');
    await evalInPage(
      "[...document.querySelectorAll('dialog label')].find((label) => label.textContent.trim() === 'Citas').click()",
    );
    const chosenPaper = await printed('Imprimir', 'Ficha clínica', 'Citas');
    for (const value of ['Datos personales', 'Inmunizaciones', 'PRACTICE-ONE'])
      if (chosenPaper.includes(value))
        throw new Error(`A section not chosen was printed: ${value}`);
    // One appointment, one encounter, and none on a cancelled one: only the
    // three open appointments offer the button.
    const registerButtons = () =>
      evalInPage(
        "[...document.querySelectorAll('button')].filter((button) => button.textContent.trim() === 'Registrar encuentro').length",
      );
    if ((await registerButtons()) !== 3)
      throw new Error('Only the open appointments should offer an encounter');
    // The diagnoses of the encounter forms (docs/encounter-diagnosis.md): a
    // button is found by its aria-label, and what the API stored is read back
    // the way another tab would.
    const clickLabel = (label) =>
      evalInPage(
        `(document.querySelector(${JSON.stringify(`button[aria-label="${label}"]`)}) || {}).click?.()`,
      );
    const addDiagnosis = async (search, label) => {
      await pick('diagnosisSearch', search, label);
      await until(
        settled(() => hasSelector(`button[aria-label="Quitar ${label}"]`)),
        `${label} in the form`,
      );
    };
    const storedDiagnoses = (subjective) =>
      evalInPage(`(async () => {
        const list = await (await fetch('/patients/${patientId}/encounters', { credentials: 'same-origin' })).json();
        const found = list.data.find((item) => item.soapSubjective === ${JSON.stringify(subjective)});
        return found ? JSON.stringify(found.diagnoses) : 'missing';
      })()`);
    const E11 = 'E11.9 · Diabetes mellitus tipo 2, sin complicaciones';
    const I10 = 'I10 · Hipertensión esencial (primaria)';
    await click('Registrar encuentro');
    await until(
      settled(() => hasSelector('[name=soapSubjective]')),
      'the encounter form',
    );
    await fill('symptoms', 'Dolor de muela hace dos días');
    await fill('soapSubjective', 'Dolor al masticar');
    await fill('soapObjective', 'Caries en 36');
    await fill('soapAssessment', 'Caries profunda');
    await fill('soapPlan', 'Obturación');
    // The diagnoses: a search ignores accents and Enter does not submit the form;
    // the first one added is the principal; removing the principal leaves none,
    // and the form refuses to save until the user marks another.
    if (!(await text('Sin diagnósticos.')))
      throw new Error('A new encounter form should start without diagnoses');
    // Completing locks the encounter, so the form tells it before saving.
    const lockNotice =
      'Al completar el encuentro ya no podrás editarlo ni agregar recetas.';
    if (await text(lockNotice))
      throw new Error('An open status was told as locking the encounter');
    await fill('status', 'COMPLETED');
    await seen('the notice of what completing locks', lockNotice);
    await fill('status', 'IN_PROGRESS');
    await until(
      settled(async () => !(await text(lockNotice))),
      'the notice gone with an open status',
    );
    await addDiagnosis('diabetes', E11);
    await addDiagnosis('hipertension', I10);
    await seen('the principal marked', `${E11} (principal)`);
    if (await text(`${I10} (principal)`))
      throw new Error('Only the first diagnosis added should be the principal');
    await clickLabel(`Quitar ${E11}`);
    await click('Guardar encuentro');
    await seen(
      'the form asking for a principal',
      'Marca cuál es el diagnóstico principal.',
    );
    if (!(await hasSelector('[name=soapSubjective]')))
      throw new Error('A list without a principal should not be saved');
    if ((await storedDiagnoses('Dolor al masticar')) !== 'missing')
      throw new Error('Nothing should have been sent without a principal');
    await addDiagnosis('diabetes', E11);
    await evalInPage(
      `document.querySelector('input[name=principalDiagnosis][value="E11.9"]').click()`,
    );
    await seen('the principal changed', `${E11} (principal)`);
    await click('Guardar encuentro');
    await seen(
      'the new encounter',
      'Dolor al masticar',
      'Caries en 36',
      'En curso',
    );
    if (await text('Sin encuentros registrados.'))
      throw new Error('The history still reads as empty');
    if (await hasSelector('[name=soapSubjective]'))
      throw new Error('The form stayed open after its save');
    await seen(
      'the appointment closed to a second encounter',
      'Esta cita ya tiene un encuentro registrado.',
    );
    if ((await registerButtons()) !== 2)
      throw new Error('An appointment with an encounter offered another');
    await click('Editar');
    await until(
      settled(() => hasSelector('[name=soapPlan]')),
      'the edit form',
    );
    // The form opens with the diagnoses the encounter has; an edit that does not
    // touch them leaves them, and removing one is saved with the rest.
    for (const label of [E11, I10])
      await until(
        settled(() => hasSelector(`button[aria-label="Quitar ${label}"]`)),
        `${label} in the edit form`,
      );
    if (
      (await storedDiagnoses('Dolor al masticar')) !==
      JSON.stringify([
        {
          code: 'E11.9',
          name: 'Diabetes mellitus tipo 2, sin complicaciones',
          isPrincipal: true,
        },
        {
          code: 'I10',
          name: 'Hipertensión esencial (primaria)',
          isPrincipal: false,
        },
      ])
    )
      throw new Error('The API should hold the diagnoses chosen in the form');
    await clickLabel(`Quitar ${I10}`);
    // What the catalog does not have is written by hand, beside the coded one.
    const WRITTEN = 'Dolor de mochila';
    await pick('diagnosisSearch', WRITTEN, 'tal como está escrito');
    await until(
      settled(() => hasSelector(`button[aria-label="Quitar ${WRITTEN}"]`)),
      'the written diagnosis in the form',
    );
    await fill('status', 'COMPLETED');
    await fill('soapPlan', 'Control en 7 días');
    await click('Guardar encuentro');
    await seen(
      'the completed encounter',
      'Control en 7 días',
      'Completado',
      'Solo lectura',
      'Diagnósticos',
      `${E11} (principal)`,
      WRITTEN,
    );
    if (await text(I10))
      throw new Error('The removed diagnosis is still shown on the sheet');
    if (
      (await storedDiagnoses('Dolor al masticar')) !==
      JSON.stringify([
        {
          code: 'E11.9',
          name: 'Diabetes mellitus tipo 2, sin complicaciones',
          isPrincipal: true,
        },
        { code: null, name: WRITTEN, isPrincipal: false },
      ])
    )
      throw new Error('The API should hold the list that was saved');
    // A save that outlives its form must not close another form opened
    // meanwhile. The save of the first open appointment is held 2.5 seconds, the
    // form of the second one is opened and typed into, and it has to still be
    // there, with its text, once the held save has finished.
    await evalInPage('window.__holdEncounterPost = true');
    await click('Registrar encuentro');
    await until(
      settled(() => hasSelector('[name=soapSubjective]')),
      'the form of the held save',
    );
    await fill('soapSubjective', 'Guardado lento');
    await click('Guardar encuentro');
    await evalInPage(
      "[...document.querySelectorAll('button')].filter((button) => button.textContent.trim() === 'Registrar encuentro')[1]?.click()",
    );
    await until(
      settled(
        async () =>
          (await evalInPage(
            "document.querySelectorAll('[name=soapSubjective]').length",
          )) === 1,
      ),
      'the form of the second appointment',
    );
    await fill('soapSubjective', 'Segunda abierta');
    await seen('the held save', 'Guardado lento');
    const kept = await evalInPage(
      "document.querySelector('[name=soapSubjective]')?.value ?? null",
    );
    if (kept !== 'Segunda abierta')
      throw new Error(
        `The held save closed or emptied the other form: ${kept}`,
      );
    await evalInPage('window.__holdEncounterPost = false');
    await click('Guardar encuentro');
    await until(
      settled(async () => !(await hasSelector('[name=soapSubjective]'))),
      'the second form closing after its own save',
    );
    await seen('the second encounter', 'Segunda abierta');
    if ((await registerButtons()) !== 0)
      throw new Error('An appointment with an encounter offered another');
    // An encounter completed elsewhere (another tab) while its edit form is
    // open: the save is refused, and the form must stop offering a save it
    // cannot make, while it keeps the text that could not be saved.
    await click('Editar');
    await until(
      settled(() => hasSelector('[name=soapPlan]')),
      'the edit form of an open encounter',
    );
    // An encounter with no diagnosis cannot be completed: the form refuses the
    // status before sending anything, and the API still holds it open.
    await fill('status', 'COMPLETED');
    await click('Guardar encuentro');
    await seen(
      'the completion refused with no diagnosis',
      'Para completar el encuentro, agrega al menos un diagnóstico.',
    );
    const statusOfSlow = () =>
      evalInPage(`(async () => {
        const list = await (await fetch('/patients/${patientId}/encounters', { credentials: 'same-origin' })).json();
        return (list.data.find((item) => item.soapSubjective === 'Guardado lento') || {}).status;
      })()`);
    if ((await statusOfSlow()) !== 'IN_PROGRESS')
      throw new Error('A completion with no diagnosis changed the encounter');
    if (!(await hasSelector('[name=soapPlan]')))
      throw new Error('The refused completion closed the form');
    // The API refuses the same completion by itself, and writes nothing.
    const apiRefusal = await evalInPage(`(async () => {
      const list = await (await fetch('/patients/${patientId}/encounters', { credentials: 'same-origin' })).json();
      const found = list.data.find((item) => item.soapSubjective === 'Guardado lento');
      const response = await fetch('/encounters/' + found.id, {
        method: 'PATCH',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json', 'x-nina-csrf-protection': '1' },
        body: JSON.stringify({ status: 'COMPLETED', soapPlan: 'No debe quedar' }),
      });
      return JSON.stringify({ status: response.status, code: (await response.json()).error?.code });
    })()`);
    if (
      apiRefusal !== JSON.stringify({ status: 400, code: 'VALIDATION_FAILED' })
    )
      throw new Error(
        `The API should refuse a completion with no diagnosis: ${apiRefusal}`,
      );
    if ((await statusOfSlow()) !== 'IN_PROGRESS')
      throw new Error('A refused completion changed the encounter');
    await fill('status', 'IN_PROGRESS');
    const elsewhere = await evalInPage(`(async () => {
      const list = await (await fetch('/patients/${patientId}/encounters', { credentials: 'same-origin' })).json();
      const found = list.data.find((item) => item.soapSubjective === 'Guardado lento');
      if (!found) return 'missing';
      const response = await fetch('/encounters/' + found.id, {
        method: 'PATCH',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json', 'x-nina-csrf-protection': '1' },
        body: JSON.stringify({ status: 'COMPLETED', diagnoses: [{ code: 'I10', isPrincipal: true }] }),
      });
      return response.status;
    })()`);
    if (elsewhere !== 200)
      throw new Error(
        `Completing the encounter elsewhere answered ${elsewhere}`,
      );
    await fill('soapPlan', 'No debe guardarse');
    await click('Guardar encuentro');
    await until(
      settled(
        async () =>
          (await evalInPage(
            "[...document.querySelectorAll('span')].filter((span) => span.textContent.trim() === 'Solo lectura').length",
          )) === 2,
      ),
      'the encounter read-only after the refused save',
    );
    await seen(
      'the reason it cannot be saved',
      'El encuentro está completado y ya no se puede editar.',
    );
    const lockedForm = await evalInPage(`(() => {
      const plan = document.querySelector('[name=soapPlan]');
      const save = [...document.querySelectorAll('button')].find((button) => button.textContent.trim() === 'Guardar encuentro');
      return JSON.stringify({
        plan: plan ? plan.value : null,
        disabled: plan ? plan.disabled : null,
        canSave: Boolean(save && !save.disabled),
      });
    })()`);
    const lockedState = JSON.parse(lockedForm);
    if (
      lockedState.plan !== 'No debe guardarse' ||
      lockedState.disabled !== true ||
      lockedState.canSave
    )
      throw new Error(
        `The form of a completed encounter should keep its text and stop saving: ${lockedForm}`,
      );
    await click('Cancelar');
    await until(
      settled(async () => !(await hasSelector('[name=soapPlan]'))),
      'the locked form closing',
    );
    // Two tabs edit the same encounter. This tab opened its form before the
    // other one saved a section, so it still holds the old text of that section.
    // Saving here must send only what this tab changed: the section the other tab
    // saved is not written back with the text this tab saw.
    const patchBodies = async () =>
      JSON.parse(
        await evalInPage('JSON.stringify(window.__patchBodies ?? [])'),
      );
    await click('Editar');
    await until(
      settled(() => hasSelector('[name=soapPlan]')),
      'the edit form of the second encounter',
    );
    const otherTab = await evalInPage(`(async () => {
      const list = await (await fetch('/patients/${patientId}/encounters', { credentials: 'same-origin' })).json();
      const found = list.data.find((item) => item.soapSubjective === 'Segunda abierta');
      if (!found) return 'missing';
      const response = await fetch('/encounters/' + found.id, {
        method: 'PATCH',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json', 'x-nina-csrf-protection': '1' },
        body: JSON.stringify({ soapPlan: 'Plan de la otra pestaña' }),
      });
      return response.status;
    })()`);
    if (otherTab !== 200)
      throw new Error(
        `Saving a section from the other tab answered ${otherTab}`,
      );
    await fill('soapObjective', 'Objetivo de esta pestaña');
    await click('Guardar encuentro');
    await until(
      settled(async () => !(await hasSelector('[name=soapPlan]'))),
      'the edit form closing after its save',
    );
    const sent = (await patchBodies()).at(-1);
    if (sent !== JSON.stringify({ soapObjective: 'Objetivo de esta pestaña' }))
      throw new Error(`An edit should send only what changed: ${sent}`);
    await seen(
      'the sections of both tabs',
      'Objetivo de esta pestaña',
      'Plan de la otra pestaña',
    );
    // An edit that changes nothing sends nothing, and the form closes.
    await click('Editar');
    await until(
      settled(() => hasSelector('[name=soapPlan]')),
      'the edit form again',
    );
    const patchesBefore = (await patchBodies()).length;
    await click('Guardar encuentro');
    await until(
      settled(async () => !(await hasSelector('[name=soapPlan]'))),
      'the edit form closing without changes',
    );
    if ((await patchBodies()).length !== patchesBefore)
      throw new Error('An edit that changes nothing sent a request');

    // The vital signs of this patient, against the real API: a form that refuses
    // what the API would refuse before sending anything, one reading saved on its
    // own, a reading refused by the API itself, a reading saved inside an open
    // encounter without touching the SOAP text being written there, and a save
    // refused because the encounter was completed elsewhere meanwhile.
    browserStage = 'vital-signs';
    const vitalPosts = async () =>
      JSON.parse(await evalInPage('JSON.stringify(window.__vitalPosts ?? [])'));
    const vitalFormOpen = () => hasSelector('[name=heartRateBpm]');
    await seen('the empty list of readings', 'Sin signos vitales registrados.');
    await click('Registrar signos vitales');
    await until(settled(vitalFormOpen), 'the vital signs form');
    await click('Guardar signos vitales');
    await seen('the empty form refused', 'Ingresa al menos un signo vital.');
    await fill('systolicMmHg', '120');
    await click('Guardar signos vitales');
    await seen(
      'half a blood pressure refused',
      'Ingresa también la presión diastólica.',
    );
    await fill('diastolicMmHg', '80');
    await fill('temperatureC', '38,5');
    await click('Guardar signos vitales');
    await seen(
      'a temperature without its site refused',
      'Elige dónde se tomó la temperatura.',
    );
    if ((await vitalPosts()).length !== 0)
      throw new Error('A form that fails its own checks sent a request');
    await fill('temperatureSite', 'AXILLARY');
    await fill('systolicMmHg', '150');
    await fill('diastolicMmHg', '95');
    await fill('heartRateBpm', '110');
    await fill('weightKg', '70,25');
    await fill('heightCm', '175,5');
    // Shown while writing; an adult is not asked for the head circumference.
    await seen('the BMI being written', 'IMC (calculado)', '22,8 kg/m²');
    if (await hasSelector('[name=headCircumferenceCm]'))
      throw new Error('An adult was asked for the head circumference');
    // Asked and without pain: 0 is stored, and the waist stays not recorded.
    await fill('painScale', '0');
    await click('Guardar signos vitales');
    await until(
      settled(async () => !(await vitalFormOpen())),
      'the vital signs form closing after its save',
    );
    await seen(
      'the saved reading with its derived values',
      'PA 150/95 mmHg',
      'FC 110 lpm',
      'T° 38,5 °C (axilar)',
      'Peso 70,25 kg',
      'Talla 175,5 cm',
      'IMC 22,8',
      'Dolor 0/10',
      'Presión alta',
      'Taquicardia',
      'Fiebre',
    );
    if (await text('Sin signos vitales registrados.'))
      throw new Error('The readings still read as empty');
    const firstPosts = await vitalPosts();
    if (
      firstPosts.length !== 1 ||
      firstPosts[0] !==
        JSON.stringify({
          systolicMmHg: 150,
          diastolicMmHg: 95,
          heartRateBpm: 110,
          temperatureC: 38.5,
          weightKg: 70.25,
          heightCm: 175.5,
          painScale: 0,
          temperatureSite: 'AXILLARY',
        })
    )
      throw new Error(`The reading sent an unexpected body: ${firstPosts}`);
    // What the form lets through the API still checks for itself.
    const refusedByApi = JSON.parse(
      await evalInPage(`(async () => {
        const response = await fetch('/patients/${patientId}/vital-signs', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json', 'x-nina-csrf-protection': '1' },
          body: JSON.stringify({ oxygenSaturationPct: 101 }),
        });
        const body = await response.json();
        return JSON.stringify({ status: response.status, code: body.error?.code, fields: (body.error?.details ?? []).map((detail) => detail.field) });
      })()`),
    );
    if (
      refusedByApi.status !== 400 ||
      refusedByApi.code !== 'VALIDATION_FAILED' ||
      !refusedByApi.fields.includes('oxygenSaturationPct')
    )
      throw new Error(
        `The API should refuse a saturation of 101: ${JSON.stringify(refusedByApi)}`,
      );
    // Inside the open encounter: the reading is linked to it, and the SOAP text
    // being written there is kept, while the vital signs fields are emptied.
    await click('Editar');
    await until(
      settled(
        async () =>
          (await hasSelector('[name=soapPlan]')) && (await vitalFormOpen()),
      ),
      'the encounter form with the vital signs form under it',
    );
    await fill('soapPlan', 'Plan sin guardar');
    await fill('heartRateBpm', '72');
    await click('Guardar signos vitales');
    await seen(
      'the reading saved inside the encounter',
      'Signos vitales guardados.',
      'FC 72 lpm',
      'En encuentro',
    );
    const afterVitalsSave = JSON.parse(
      await evalInPage(`JSON.stringify({
        plan: document.querySelector('[name=soapPlan]')?.value ?? null,
        heartRate: document.querySelector('[name=heartRateBpm]')?.value ?? null,
      })`),
    );
    if (
      afterVitalsSave.plan !== 'Plan sin guardar' ||
      afterVitalsSave.heartRate !== ''
    )
      throw new Error(
        `Saving vital signs inside an encounter should keep its SOAP text and empty its own fields: ${JSON.stringify(afterVitalsSave)}`,
      );
    const linked = JSON.parse((await vitalPosts()).at(-1));
    if (
      linked.heartRateBpm !== 72 ||
      !/^[0-9a-f-]{36}$/.test(linked.encounterId)
    )
      throw new Error(
        `A reading inside an encounter should carry its id: ${JSON.stringify(linked)}`,
      );
    // Prescribing from the same open encounter: the form refuses a quantity of
    // 0, saves 30 units with 20 in stock, and the sheet lists the issued
    // prescription with what could not be reserved.
    await until(
      settled(() => hasSelector('[name=medication-0]')),
      'the prescription form under the encounter',
    );
    // Each unit list stays beside its number on a narrow screen.
    const split = await atWidth(
      375,
      `['every', 'duration'].filter((field) => {
        const middle = (name) => {
          const box = document.querySelector('[name=' + name + ']').getBoundingClientRect();
          return box.y + box.height / 2;
        };
        return Math.abs(middle(field + '-0') - middle(field + 'Unit-0')) > 12;
      }).join()`,
    );
    if (split) throw new Error(`A unit list left its number: ${split}`);
    const catalog = await evalInPage(
      "fetch('/medications', { credentials: 'same-origin' }).then((response) => response.json())",
    );
    const medicationId = catalog.data.find(
      (medication) => medication.code === 'E2E-PARACETAMOL',
    )?.id;
    if (!medicationId) throw new Error('The catalog has no medication');
    const PARACETAMOL = 'Paracetamol 500 mg (práctica)';
    // "Receta externa" is bought outside: it holds none of the stock the next
    // one still finds, and has no periodic delivery, label nor dispatch. It is
    // written first, so the cancellation further down is of pharmacy's own.
    const external = "document.querySelector('[name=external]')";
    if (await evalInPage(`${external}.checked`))
      throw new Error('"Receta externa" should start off');
    await evalInPage(`${external}.click()`);
    await fill('prescription-type', 'CHRONIC');
    await pick('medication-0', 'paracetamol', PARACETAMOL);
    await fill('dose-0', '1');
    await fill('every-0', '24');
    await fill('duration-0', '40');
    await seen('the total of an external one', 'Total recetado: 40');
    if (await text('Se entregan'))
      throw new Error('An external prescription has no periodic delivery');
    await click('Guardar receta');
    await seen(
      'the external prescription listed',
      'Receta guardada.',
      'Externa',
      'Receta externa: el paciente la compra fuera.',
      'Paracetamol 500 mg (práctica): 40 unidades',
    );
    if (await evalInPage(`${external}.checked`))
      throw new Error('"Receta externa" should be off again after saving');
    const externalActions = await evalInPage(
      `[...[...document.querySelectorAll('li')].find((x) => x.innerText.includes('Receta externa:')).querySelectorAll('a, button')].map((x) => x.textContent.trim()).join()`,
    );
    if (externalActions !== 'Anular receta,Imprimir voucher')
      throw new Error(`An external prescription offers: ${externalActions}`);
    await printed('Imprimir voucher', 'Receta externa N.º', 'Externa');
    await pick('medication-0', 'paracetamol', PARACETAMOL);
    await fill('dose-0', '0');
    await click('Guardar receta');
    await seen(
      'the dose of 0 refused by the form',
      'Medicamento 1: la dosis es un número de 0,01 a 1000, con hasta dos decimales.',
    );
    // Half a unit every 12 hours for 30 days adds up to 30.
    await fill('dose-0', '0,5');
    await fill('every-0', '12');
    await fill('duration-0', '30');
    await fill('instructions-0', 'Con las comidas');
    await seen('the total of the posology', 'Total recetado: 30');
    // With "vez" the units to hand over start as the total and keep what is
    // typed, nothing included.
    const units = () =>
      evalInPage("document.querySelector('[name=units-0]')?.value ?? null");
    const unitsAfter = async (name, value, expected) => {
      await fill(name, value);
      await delay(100);
      const found = await units();
      if (found !== expected)
        throw new Error(
          `After ${name}=${value} the units should read ${expected}: ${found}`,
        );
    };
    await unitsAfter('durationUnit-0', 'TIMES', '15');
    await unitsAfter('units-0', '', '');
    await unitsAfter('units-0', '2', '2');
    await unitsAfter('duration-0', '40', '2');
    await unitsAfter('durationUnit-0', 'DAY', null);
    await unitsAfter('durationUnit-0', 'TIMES', '20');
    await unitsAfter('durationUnit-0', 'DAY', null);
    // For 60 days, so a chronic one is delivered in two periods of 30 units.
    await fill('duration-0', '60');
    // Typed by keyboard, the last day holds what was typed, leading zeros too.
    const typeKey = async (key, code, windowsVirtualKeyCode, text) => {
      const event = { key, code, windowsVirtualKeyCode };
      await dev.call(
        'Input.dispatchKeyEvent',
        { ...event, type: text ? 'keyDown' : 'rawKeyDown', text },
        id,
      );
      await dev.call('Input.dispatchKeyEvent', { ...event, type: 'keyUp' }, id);
    };
    await evalInPage(
      "document.querySelector('[name=prescription-type]').focus()",
    );
    await typeKey('Tab', 'Tab', 9);
    // 9 September reads the same written day first or month first.
    for (const digit of '09092027') {
      await typeKey(digit, `Digit${digit}`, digit.charCodeAt(0), digit);
      await delay(100);
    }
    const lastDay = await evalInPage(
      "document.querySelector('[name=valid-until]').value",
    );
    if (lastDay !== '09-09-2027')
      throw new Error(`The typed last day should be kept: ${lastDay}`);
    await fill('prescription-type', 'CHRONIC');
    await seen(
      'what each delivery of a split prescription takes',
      'Total recetado: 60',
      'Se entregan 30 unidades cada 30 días',
    );
    // "Con problemas renales", of an article without the mark: nothing to warn.
    await evalInPage(
      "document.querySelector('[name=renal-impairment]').click()",
    );
    if (await text('Precaución renal'))
      throw new Error('An unmarked medication was warned of');
    await click('Guardar receta');
    await seen(
      'the prescription saved and listed',
      'Receta guardada.',
      'Emitida',
      'Crónico · vigente hasta',
      'Paracetamol 500 mg (práctica): 60 unidades (sin stock reservado: 10)',
      '0,5 cada 12 horas por 60 días · Indicaciones: Con las comidas',
      'Se entregan 30 unidades cada 30 días',
    );
    // Pharmacy will reject a second prescription: written while the encounter
    // is open, with every unit in stock already held by the first one.
    const second = await evalInPage(`(async () => {
      const response = await fetch('/patients/${patientId}/prescriptions', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json', 'x-nina-csrf-protection': '1' },
        body: JSON.stringify({ encounterId: ${JSON.stringify(linked.encounterId)}, items: [{ medicationId: ${JSON.stringify(medicationId)}, posology: { dose: 1, duration: 20, durationUnit: 'TIMES' }, quantity: 1, instructions: 'x'.repeat(120) }] }),
      });
      return response.status;
    })()`);
    if (second !== 201)
      throw new Error(`The second prescription answered ${second}`);
    const written = await evalInPage(
      `fetch('/patients/${patientId}/prescriptions', { credentials: 'same-origin' }).then((response) => response.json())`,
    );
    const prescribed = (quantity) =>
      written.data.find((item) => item.items[0].quantity === quantity);
    const toDispatch = prescribed(60);
    const toReject = prescribed(1);
    // The encounter is completed elsewhere (another tab) while the form is open.
    const completedElsewhere = await evalInPage(`(async () => {
      const list = await (await fetch('/patients/${patientId}/encounters', { credentials: 'same-origin' })).json();
      const found = list.data.find((item) => item.id === ${JSON.stringify(linked.encounterId)});
      if (!found) return 'missing';
      const response = await fetch('/encounters/' + found.id, {
        method: 'PATCH',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json', 'x-nina-csrf-protection': '1' },
        body: JSON.stringify({ status: 'COMPLETED', diagnoses: [{ code: 'I10', isPrincipal: true }] }),
      });
      return response.status;
    })()`);
    if (completedElsewhere !== 200)
      throw new Error(
        `Completing the encounter elsewhere answered ${completedElsewhere}`,
      );
    // A completed encounter takes no more prescriptions.
    const prescriptionRefused = await evalInPage(`(async () => {
      const response = await fetch('/patients/${patientId}/prescriptions', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json', 'x-nina-csrf-protection': '1' },
        body: JSON.stringify({ encounterId: ${JSON.stringify(linked.encounterId)}, items: [{ medicationId: ${JSON.stringify(medicationId)}, quantity: 1 }] }),
      });
      return response.status + ' ' + (await response.json()).error?.code;
    })()`);
    if (prescriptionRefused !== '409 ENCOUNTER_COMPLETED')
      throw new Error(
        `A completed encounter should refuse a prescription: ${prescriptionRefused}`,
      );
    await fill('heartRateBpm', '80');
    await click('Guardar signos vitales');
    await seen(
      'the reading refused for a completed encounter',
      'El encuentro está completado: ya no admite signos vitales.',
    );
    if (await text('FC 80 lpm'))
      throw new Error('A completed encounter received a vital signs reading');
    await click('Cancelar');
    await until(
      settled(async () => !(await vitalFormOpen())),
      'the encounter form closing',
    );

    // Delivering is done at the pharmacy: the sheet links to the prescription.
    const pressElement = (selector) =>
      evalInPage(
        `(document.querySelector(${JSON.stringify(selector)}) || {}).click?.()`,
      );
    const attribute = (selector, name) =>
      evalInPage(
        `document.querySelector(${JSON.stringify(selector)})?.${name} ?? null`,
      );
    const count = (selector) =>
      evalInPage(
        `document.querySelectorAll(${JSON.stringify(selector)}).length`,
      );
    const detailTitle = () =>
      evalInPage(
        "document.querySelector('main article h3')?.textContent ?? ''",
      );
    const delivered = '[aria-label="Despachos anteriores"] > ul > li';
    await evalInPage("sessionStorage.setItem('__noNextDate', '1')");
    await pressElement(`a[href$="prescription=${toDispatch.id}"]`);
    await until(
      settled(() => hasSelector('[name=warehouseId]')),
      'the dispatch form of the prescription',
    );
    // With no date to calculate the field starts empty, and one left half
    // written is refused, not dropped.
    await until(
      settled(() => hasSelector('[name^=quantity-]')),
      'the form with no calculated date',
    );
    const offeredDate = await attribute('[name=next-dispatch]', 'value');
    if (offeredDate !== '')
      throw new Error(`The next date should start empty: ${offeredDate}`);
    await fill(await attribute('[name^=reason-]', 'name'), 'OUT_OF_STOCK');
    await fill(await attribute('[name^=quantity-]', 'name'), '3');
    await evalInPage("document.querySelector('[name=next-dispatch]').focus()");
    for (const digit of '0501') {
      await typeKey(digit, `Digit${digit}`, digit.charCodeAt(0), digit);
      await delay(100);
    }
    await click('Revisar despacho');
    await seen(
      'the half written next date refused',
      'Escribe la fecha completa',
    );
    if (await hasSelector('[aria-label="Confirmar despacho"]'))
      throw new Error('A half written next date was dropped');
    await evalInPage(
      "sessionStorage.removeItem('__noNextDate'); window.location.reload()",
    );
    await until(
      settled(async () =>
        Boolean(await attribute('[name=next-dispatch]', 'value')),
      ),
      'the form with the calculated date again',
    );
    await seen(
      'how it is taken, at pharmacy',
      '0,5 cada 12 horas por 60 días · Indicaciones: Con las comidas',
      'Se entregan 30 unidades cada 30 días',
    );
    await until(
      settled(() => hasSelector('[name^=quantity-]')),
      'the lots offered',
    );
    const lotField = await attribute('[name^=quantity-]', 'name');
    const reasonField = () => attribute('[name^=reason-]', 'name');
    const suggested = await attribute('[name^=quantity-]', 'value');
    if (suggested !== '20')
      throw new Error(`The lot should suggest 20 units, not ${suggested}`);
    await click('Revisar despacho');
    await seen(
      'the reason asked for an incomplete delivery',
      'Paracetamol 500 mg (práctica): elige el motivo de la entrega incompleta.',
    );
    await fill(lotField, '3');
    await fill(await reasonField(), 'OUT_OF_STOCK');
    // The calculated next date is offered, and pharmacy writes another one.
    if (!(await attribute('[name=next-dispatch]', 'value')))
      throw new Error('No next date was offered');
    const nextDate = new Date(Date.now() + 45 * 864e5)
      .toISOString()
      .slice(0, 10);
    const nextLine = `Próximo despacho: ${nextDate.split('-').reverse().join('-')}`;
    await fill('next-dispatch', nextDate);
    await seen(
      'the steps and the record of the patient',
      '1. Paciente',
      'Datos de la ficha',
      'Medicamentos habituales',
      '2. Medicamentos',
      '3. Quién retira',
    );
    await pressElement('[name=taker][value=THIRD_PARTY]');
    await fill('recipientRut', '11.111.111-1');
    await fill('recipientName', 'Persona Sintética');
    await fill('recipientRelationship', 'Madre');
    await click('Revisar despacho');
    await seen(
      'the dispatch reviewed before it is sent',
      nextLine,
      'Paracetamol 500 mg (práctica): 3 unidades · Lote E2E-LOT · vence 01-01-2099',
      'Paracetamol 500 mg (práctica): entrega incompleta · Sin Stock',
      'Retira: Persona Sintética',
    );
    // The answer is lost after the API recorded it: confirming again repeats
    // the same event, so nothing is delivered twice.
    await evalInPage("window.__loseAnswer = '/dispatches'");
    await click('Confirmar despacho');
    await seen(
      'the unconfirmed dispatch explained',
      'No se pudo confirmar si el despacho quedó registrado.',
    );
    // Sent again while the first send may still be running: what that one did
    // is not known, so neither the queue nor the prescription may say that the
    // dispatch was not recorded.
    await evalInPage('window.__busyDispatch = true');
    await click('Confirmar despacho');
    await click('Volver a la cola');
    await until(
      settled(() => evalInPage('window.__busyAnswered === true')),
      'the answer to the dispatch sent again',
    );
    await delay(500);
    if (await text('el despacho no se registró'))
      throw new Error('An unconfirmed dispatch was told as not recorded');
    await seen(
      'the unconfirmed dispatch told with its number',
      `Receta N.º ${toDispatch.number}: hay un despacho enviado sin confirmar si quedó registrado.`,
    );
    await click('Revisar');
    await seen(
      'the dispatch still unconfirmed',
      'No se pudo confirmar si el despacho quedó registrado.',
    );
    if (await text('No se pudo registrar el despacho'))
      throw new Error('An unconfirmed dispatch was told as failed');
    await click('Confirmar despacho');
    await seen(
      'the dispatch confirmed',
      'Despacho registrado.',
      nextLine,
      'Retiró: Persona Sintética',
      'Sin citas futuras.',
    );
    await printed(
      'Imprimir despacho',
      'Despacho de receta N.º',
      'Retiró',
      'Persona Sintética',
      'Lote',
      'E2E-LOT',
      'No entregado',
      'Sin Stock',
      'Próximo despacho',
      'Quien entrega',
      'Quien recibe',
    );
    if ((await count(delivered)) !== 1)
      throw new Error('A dispatch sent again was recorded twice');
    if (!(await detailTitle()).endsWith('Pendiente'))
      throw new Error('A partly delivered prescription should be pending');
    // With deliveries it can be closed but no longer rejected.
    if (!(await text('Cerrar receta')) || (await text('Rechazar receta')))
      throw new Error('A delivered prescription offers the wrong endings');
    const queueRows = () =>
      evalInPage("document.querySelector('main table tbody')?.innerText ?? ''");
    const typeSecond = async () => {
      await until(
        settled(
          async () => (await attribute('[name^=quantity-]', 'value')) === '17',
        ),
        'the suggestion for what is left',
      );
      await fill(lotField, '2');
      await fill(await reasonField(), 'PATIENT_HAS_TREATMENT');
      await click('Revisar despacho');
    };
    // A refusal that arrives after the prescription was left is still told.
    await typeSecond();
    await evalInPage('window.__refuseDispatch = true');
    await click('Confirmar despacho');
    await click('Volver a la cola');
    const notice = `Receta N.º ${toDispatch.number}: el despacho no se registró.`;
    await seen(
      'the refusal told in the queue',
      notice,
      'Ese stock está reservado para otras recetas.',
    );
    await click('Revisar');
    await seen(
      'the refusal told on the prescription',
      'Artículos de la receta',
      'Ese stock está reservado para otras recetas.',
    );
    // Once read on the prescription, the queue no longer says it.
    await click('Volver a la cola');
    await until(
      settled(async () => (await queueRows()).includes('Pendiente')),
      'the queue after the refusal',
    );
    if (await text(notice))
      throw new Error('A refusal that was read should leave the queue');
    await pressElement(
      `[aria-label="Despachar la receta ${toDispatch.number}"]`,
    );
    // A dispatch still on its way is not offered to be discarded.
    await typeSecond();
    await evalInPage('window.__holdDispatch = true');
    await click('Confirmar despacho');
    await click('Volver a la cola');
    await click('Revisar');
    await seen('the dispatch on its way', 'Despachando…');
    if (await text('Descartar este envío'))
      throw new Error('A dispatch on its way was offered to be discarded');
    await until(
      settled(async () => (await count(delivered)) === 2),
      'the second dispatch listed',
    );
    await evalInPage('window.__holdDispatch = false');
    // A prescription that cannot be read again says what it shows may be old.
    await click('Volver a la cola');
    await evalInPage(`window.__failPage = '/prescriptions/${toDispatch.id}'`);
    await until(
      settled(() =>
        hasSelector(`[aria-label="Despachar la receta ${toDispatch.number}"]`),
      ),
      'the queue again',
    );
    await pressElement(
      `[aria-label="Despachar la receta ${toDispatch.number}"]`,
    );
    await seen(
      'the old prescription explained',
      'No se pudo actualizar la receta: lo que ves puede estar desactualizado.',
    );
    await evalInPage('window.__failPage = null');
    await click('Reintentar');
    await until(
      settled(
        async () => !(await text('lo que ves puede estar desactualizado')),
      ),
      'the prescription read again',
    );
    // What was left short is delivered before that date, which stays.
    await seen(
      'both deliveries with their reasons',
      nextLine,
      'Paracetamol 500 mg (práctica): 2 unidades · Lote E2E-LOT · vence 01-01-2099',
      'Paciente aún posee tratamiento',
      'Retiró: el mismo paciente',
    );

    // The latest dispatch is undone, which asks why, and made again.
    const undoing = async (action, confirm, reason) => {
      const offered = await evalInPage(
        `[...document.querySelectorAll('button')].filter((button) => button.innerText.trim() === ${JSON.stringify(action)}).length`,
      );
      if (offered !== 1)
        throw new Error('Only the latest dispatch should be undone');
      await click(action);
      await seen(
        'what the undoing discards',
        'Lo escrito en el formulario de despacho se pierde.',
      );
      await click(confirm);
      await seen('the reason asked for', 'Escribe el motivo.');
      await fill('reversalReason', reason);
      await click(confirm);
    };
    // A confirmation of what there was before does not survive the undoing.
    await fill(await reasonField(), 'OUT_OF_STOCK');
    await click('Revisar despacho');
    await seen('the confirmation left open', 'Revisa antes de confirmar');
    // Its answer is lost: what is read again says that it was undone.
    await evalInPage("window.__loseAnswer = '/reversal'");
    await undoing('Deshacer', 'Deshacer despacho', 'Cantidad equivocada');
    await seen(
      'the dispatch undone',
      'Despacho deshecho.',
      'Cantidad equivocada',
    );
    if (await hasSelector('[aria-label="Confirmar despacho"]'))
      throw new Error('A confirmation survived the undoing');
    await typeSecond();
    await click('Confirmar despacho');
    await until(
      settled(async () => (await count(delivered)) === 3),
      'the dispatch made again',
    );
    // To correct it, the form starts from what it delivered, and keeps the next
    // date it had left: correcting a record does not move the schedule.
    const leftDate = new Date(Date.now() + 20 * 864e5)
      .toISOString()
      .slice(0, 10);
    const leftLine = `Próximo despacho: ${leftDate.split('-').reverse().join('-')}`;
    await evalInPage(
      `window.__shownNextDate = { path: '/prescriptions/${toDispatch.id}', date: '${leftDate}' }`,
    );
    await evalInPage("window.dispatchEvent(new Event('visibilitychange'))");
    await seen('the next date it left', leftLine);
    await evalInPage('window.__shownNextDate = null');
    // Never from the stock read before the undoing, if it cannot be read again.
    await evalInPage("window.__failPage = '/dispatch-options'");
    await undoing('Modificar', 'Deshacer y modificar', 'Era a domicilio');
    await seen(
      'the new stock that could not be read',
      'No se pudieron cargar las bodegas y los lotes.',
    );
    await evalInPage('window.__failPage = null');
    await click('Reintentar');
    await seen(
      'the form to correct it',
      'El despacho anterior quedó deshecho.',
    );
    await until(
      settled(
        async () =>
          (await attribute('[name^=quantity-]', 'value')) === '2' &&
          (await evalInPage(
            "document.querySelector('[name^=reason-]')?.value",
          )) === 'PATIENT_HAS_TREATMENT',
      ),
      'the data of the undone dispatch',
    );
    const keptDate = (await attribute('[name=next-dispatch]', 'value'))
      .split('-')
      .reverse()
      .join('-');
    if (keptDate !== leftDate)
      throw new Error(
        `Correcting should keep the next date ${leftDate}, not ${keptDate}`,
      );
    await pressElement('[name=taker][value=HOME]');
    await fill('homeResponsible', 'Encargado Sintético');
    await fill('homeAt', '2026-12-26T10:00');
    await click('Revisar despacho');
    await click('Confirmar despacho');
    await seen(
      'the corrected dispatch',
      'Despacho registrado.',
      'Era a domicilio',
      'Entrega a domicilio: Encargado Sintético · 26-12-2026 10:00',
    );
    if ((await count(delivered)) !== 4)
      throw new Error('The undone dispatches should stay listed');

    // The queue, by state and by patient, and a rejection from it.
    await click('Volver a la cola');
    await until(
      settled(async () => (await queueRows()).includes('Pendiente')),
      'the queue of prescriptions',
    );
    await fill('filterState', 'DISPENSED');
    await seen('a state nobody has', 'No hay recetas con esos filtros.');
    await fill('filterState', '');
    await pick('filterPatient', 'Synthetic', 'Patient, Synthetic ·');
    await seen('the queue of one patient', 'Paciente: Patient, Synthetic');
    // Neither the table nor a long article name may stretch a narrow screen.
    await until(
      settled(() => hasSelector('main table tbody button')),
      'the rows of the patient',
    );
    await dev.call(
      'Emulation.setDeviceMetricsOverride',
      { width: 390, height: 844, deviceScaleFactor: 1, mobile: false },
      id,
    );
    await longMatch('filterArticle');
    const width = await evalInPage('document.documentElement.scrollWidth');
    if (width > 390)
      throw new Error(`The queue stretches a narrow page to ${width}px`);
    await dev.call('Emulation.clearDeviceMetricsOverride', {}, id);
    // With more appointments than one page holds, the nearest still shows.
    await evalInPage(`(() => {
      const appointment = (id, startTime) => ({ id, startTime, status: 'CONFIRMED' });
      const march = Array.from({ length: 20 }, (_, index) =>
        appointment('march-' + index, '2027-03-' + String(20 - index).padStart(2, '0') + 'T14:00:00.000Z'));
      window.__appointmentPages = [
        { data: march, meta: { total: 22, page: 1, pageSize: 20 } },
        { data: [appointment('next', '2027-01-05T14:00:00.000Z'), appointment('past', '2026-01-05T14:00:00.000Z')], meta: { total: 22, page: 2, pageSize: 20 } },
      ];
    })()`);
    await until(
      settled(() =>
        hasSelector(`[aria-label="Despachar la receta ${toReject.number}"]`),
      ),
      'the prescription to reject',
    );
    await pressElement(`[aria-label="Despachar la receta ${toReject.number}"]`);
    await seen('the prescription to reject open', 'Rechazar receta');
    await seen(
      'the nearest appointment of many',
      '05-01-2027',
      'Hay más citas futuras en la ficha del paciente.',
    );
    await evalInPage('window.__appointmentPages = null');
    await click('Rechazar receta');
    await click('Confirmar rechazo');
    await seen('the reason asked for', 'Escribe el motivo del rechazo.');
    await fill('closureReason', 'Receta sintética ilegible');
    await click('Confirmar rechazo');
    await seen(
      'the prescription rejected',
      'Receta rechazada.',
      'Motivo: Receta sintética ilegible',
    );

    // Back on the sheet the rejection is seen, and the other one is cancelled:
    // that frees what it held and works after the encounter is completed.
    await clickLink('Ver ficha');
    await seen(
      'the deliveries and the rejection on the sheet',
      'Rechazada',
      'Motivo: Receta sintética ilegible',
      '1 por 20 veces',
      leftLine,
      // 25 owed and the 30 to come, of which 15 are held.
      'Paracetamol 500 mg (práctica): 60 unidades (entregadas: 5, sin stock reservado: 40)',
    );
    const stretched = await atWidth(
      375,
      'document.documentElement.scrollWidth',
    );
    if (stretched > 375)
      throw new Error(`Long instructions stretch the sheet to ${stretched}px`);
    await click('Anular receta');
    await click('Confirmar anulación');
    await seen(
      'the prescription cancelled',
      'Anulada',
      'Paracetamol 500 mg (práctica): 60 unidades',
    );
    await printed('Imprimir voucher', 'Receta N.º', 'Paciente', 'Indicación');
    await click('Imprimir etiqueta');
    await printed('Imprimir etiquetas', 'Paciente', 'Indicación');
    await click('Cerrar etiquetas');
    // The external one is ended the same way, the encounter completed.
    await click('Anular receta');
    await seen(
      'the warning of an external one',
      'Se anulará la receta. No se puede deshacer.',
    );
    await click('Confirmar anulación');
    await until(
      settled(async () => !(await text('Anular receta'))),
      'the external prescription cancelled',
    );

    // Pharmacy registers a prescription written on paper, with a text for
    // where it comes from, and copies it into one of an encounter.
    browserStage = 'paper-prescription';
    const sheetUrl = await evalInPage('window.location.href');
    await dev.call(
      'Page.navigate',
      { url: `${origin}/app/pharmacy?view=dispatch` },
      id,
    );
    await until(
      settled(() => hasSelector('[name=filterState]')),
      'the pharmacy queue for a paper prescription',
    );
    await click('Registrar receta en papel');
    await until(
      settled(() => hasSelector('[name=filterPatient]')),
      'the patient search of the registration',
    );
    await pick('filterPatient', 'Synthetic', 'Patient, Synthetic ·');
    await until(
      settled(() => hasSelector('[name=medication-0]')),
      'the paper prescription form',
    );
    await click('Registrar receta');
    await seen('the missing diagnosis said', 'Elige el diagnóstico.');
    const cold = 'J00 · Rinofaringitis aguda (resfriado común)';
    await pick('diagnosisSearch', 'J00', cold);
    await evalInPage(
      "document.querySelectorAll('[name=has-encounter]')[1].click()",
    );
    await until(
      settled(() => hasSelector('[name=origin]')),
      'the field of the origin',
    );
    await fill('origin', 'Hospital sintético');
    // The validity counts from the date on the paper.
    const santiagoToday = await evalInPage(
      "new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Santiago' }).format(new Date())",
    );
    const dayFirst = (day) => day.split('-').reverse().join('-');
    const daysAway = (days) =>
      new Date(Date.parse(`${santiagoToday}T00:00:00Z`) + days * 864e5)
        .toISOString()
        .slice(0, 10);
    await fill('paper-date', daysAway(-5));
    await until(
      settled(
        async () =>
          (await attribute('[name=valid-until]', 'value')) ===
          dayFirst(daysAway(25)),
      ),
      'the validity counted from the date on the paper',
    );
    await pick('medication-0', 'paracetamol', PARACETAMOL);
    await fill('dose-0', '1');
    await fill('every-0', '1');
    await fill('everyUnit-0', 'DAY');
    await fill('duration-0', '3');
    // A lost answer: what the patient has with that date is listed, to check it
    // before sending the registration again.
    await evalInPage("window.__loseAnswer = '/paper'");
    await click('Registrar receta');
    await seen(
      'the unconfirmed registration explained',
      'No se pudo confirmar si la receta quedó guardada.',
    );
    const listed = () =>
      evalInPage(
        `document.querySelector('[aria-label="Recetas del paciente con esa fecha"]')?.innerText ?? ''`,
      );
    await until(
      settled(async () => /N\.º \d+/.test(await listed())),
      'the registered prescription listed',
    );
    const paperNumber = (await listed()).match(/N\.º (\d+)/)[1];
    // An edit, or a refusal after it, does not make the first one unsent.
    await fill('origin', '');
    await click('Registrar receta');
    await seen('the empty origin refused', 'Escribe el origen de la receta.');
    await seen(
      'the lost registration still warned',
      'No se pudo confirmar si la receta quedó guardada.',
    );
    if (!/N\.º \d+/.test(await listed()))
      throw new Error('The list of the lost registration left the screen');
    await click('Volver a la cola');
    const open = `[aria-label="Despachar la receta ${paperNumber}"]`;
    await until(
      settled(() => hasSelector(open)),
      'the paper one in the queue',
    );
    await pressElement(open);
    const onPaper = [
      'Receta en papel, registrada el',
      `Diagnóstico: ${cold}`,
      '1 cada 1 día por 3 días',
    ];
    await seen(
      'the paper prescription registered and open',
      'Origen: Hospital sintético',
      daysAway(-5).split('-').reverse().join('-'),
      ...onPaper,
    );
    // A dispatch refused while its prescription is being copied is still told.
    await until(
      settled(() => hasSelector('[name^=quantity-]')),
      'the lots of the paper prescription',
    );
    await click('Revisar despacho');
    await evalInPage('window.__refuseDispatch = true');
    await click('Confirmar despacho');
    await click('Copiar receta');
    await seen(
      'the copy already filled',
      'Copia de la receta N.º',
      `Elegido: ${cold}`,
    );
    const copied = await evalInPage(
      `['origin', 'paper-date', 'medication-0', 'dose-0', 'duration-0'].map((name) => document.querySelector('[name=' + name + ']')?.value).join('|')`,
    );
    const expected = `Hospital sintético|${santiagoToday.split('-').reverse().join('-')}|${PARACETAMOL}|1|3`;
    if (copied !== expected)
      throw new Error(`The copy should read ${expected}: ${copied}`);
    await evalInPage(
      "document.querySelectorAll('[name=has-encounter]')[0].click()",
    );
    const encounterOf = () =>
      evalInPage(
        "document.querySelector('[name=paper-encounter]')?.options[1]?.value ?? ''",
      );
    await until(
      settled(async () => Boolean(await encounterOf())),
      'the encounters offered',
    );
    await fill('paper-encounter', await encounterOf());
    await longMatch('medication-0');
    const copyWidth = await atWidth(
      375,
      'document.documentElement.scrollWidth',
    );
    if (copyWidth > 375)
      throw new Error(`The copy stretches a narrow page to ${copyWidth}px`);
    // The refusal has arrived by now, with the copy still on screen.
    await delay(2000);
    // While it is sent the registration cannot be left.
    await evalInPage('window.__holdRegistration = true');
    await click('Registrar receta');
    await until(
      settled(() =>
        evalInPage(
          "[...document.querySelectorAll('button')].find((x) => x.textContent.trim() === 'Volver a la receta')?.disabled === true",
        ),
      ),
      'the way back held while registering',
    );
    // The refusal on screen is a way out too.
    const ways = await evalInPage(
      "[...document.querySelectorAll('button')].filter((x) => x.textContent.trim() === 'Revisar').map((x) => x.disabled)",
    );
    if (!ways.length || ways.includes(false))
      throw new Error(`A registration being sent can be left: ${ways}`);
    await seen('the copy registered and open', 'registrada.', ...onPaper);
    if (await text('Origen: Hospital sintético'))
      throw new Error('The copy of an encounter kept the origin text');
    await seen(
      'the refusal told after copying',
      `Receta N.º ${paperNumber}: el despacho no se registró.`,
    );
    await evalInPage('window.__holdRegistration = false');
    // A catalog that cannot be read anew is said, not taken from before.
    const paperForm = '[aria-label="Receta en papel"]';
    await evalInPage('window.__failCatalog = true');
    await click('Copiar receta');
    await seen(
      'the failed catalog said',
      'No se pudieron cargar los medicamentos.',
    );
    if (await hasSelector(paperForm))
      throw new Error('A copy opened on the medications read before');
    await evalInPage('window.__failCatalog = false');
    await click('Reintentar');
    await until(
      settled(() => hasSelector(paperForm)),
      'the copy after reading the catalog',
    );
    await click('Volver a la receta');
    // A copy reads the catalog anew: an article retired meanwhile is said.
    await evalInPage(`window.__retired = ${JSON.stringify(medicationId)}`);
    await click('Copiar receta');
    await seen('the retired article said', 'ya no se puede recetar');
    await evalInPage('window.__retired = null');
    await click('Volver a la receta');
    await dev.call('Page.navigate', { url: sheetUrl }, id);

    // The health controls of this patient, against the real API: a form that asks
    // who carried it out and what they observed, two records saved, the API
    // refusing what the form would, the retired practice control refused, and the
    // history with each field in columns by date, newest first.
    browserStage = 'health-controls';
    const controlPosts = async () =>
      JSON.parse(
        await evalInPage('JSON.stringify(window.__controlPosts ?? [])'),
      );
    const controlFormOpen = () => hasSelector('[name=performedBy]');
    await seen(
      'the empty list of health controls',
      'Sin controles de salud registrados.',
    );
    await click('Registrar control de salud');
    await until(settled(controlFormOpen), 'the health control form');
    if (await text('Control de práctica: adulto'))
      throw new Error('The retired control is still offered');
    await click('Guardar control');
    await seen('the required answers asked for', 'Este campo es obligatorio.');
    if ((await controlPosts()).length !== 0)
      throw new Error(
        'A health control that fails its own checks sent a request',
      );
    await fill('performedBy', 'NURSE');
    await fill('observations', '  Control de prueba  ');
    await click('Guardar control');
    await until(
      settled(async () => !(await controlFormOpen())),
      'the health control form closing after its save',
    );
    await seen(
      'the saved control with its answers',
      'Realizado por',
      'Enfermero/a',
      'Control de prueba',
    );
    const firstControl = await controlPosts();
    if (
      firstControl.length !== 1 ||
      firstControl[0] !==
        JSON.stringify({
          definitionId: 'general-control',
          answers: { performedBy: 'NURSE', observations: 'Control de prueba' },
        })
    )
      throw new Error(`The control sent an unexpected body: ${firstControl}`);
    const controlRefusal = async (body) =>
      JSON.parse(
        await evalInPage(`(async () => {
          const response = await fetch('/patients/${patientId}/health-controls', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'content-type': 'application/json', 'x-nina-csrf-protection': '1' },
            body: ${JSON.stringify(JSON.stringify(body))},
          });
          const body = await response.json();
          return JSON.stringify([response.status, body.error?.code, ...(body.error?.details ?? []).map((detail) => detail.field)]);
        })()`),
      );
    for (const [body, field] of [
      [
        {
          definitionId: 'general-control',
          answers: { performedBy: 'BOSS', observations: 'x' },
        },
        'answers.performedBy',
      ],
      [
        {
          definitionId: 'practice-adult',
          answers: { smoker: true, physicalActivity: 'NONE' },
        },
        'definitionId',
      ],
    ]) {
      const refusal = await controlRefusal(body);
      if (
        JSON.stringify(refusal) !==
        JSON.stringify([400, 'VALIDATION_FAILED', field])
      )
        throw new Error(`The API should refuse ${field}: ${refusal}`);
    }
    // A second record, a later one for the history.
    await click('Registrar control de salud');
    await until(settled(controlFormOpen), 'the second health control form');
    await fill('performedBy', 'PHYSICIAN');
    await fill('observations', 'Sin novedades');
    await click('Guardar control');
    await until(
      settled(async () => !(await controlFormOpen())),
      'the second health control saved',
    );
    await seen('the second control', 'Médico/a', 'Sin novedades');
    await click('Ver historia');
    await seen('the history of the control', 'Historia: Control de salud');
    const history = await evalInPage(
      `JSON.stringify([...document.querySelectorAll('table tbody tr')].map((row) => [...row.children].map((cell) => cell.textContent.trim())))`,
    );
    if (
      history !==
      JSON.stringify([
        ['Realizado por', 'Médico/a', 'Enfermero/a'],
        ['Información general', 'Sin novedades', 'Control de prueba'],
      ])
    )
      throw new Error(
        `The history should show each field by date, newest first: ${history}`,
      );
    await click('Ver registros');
    await until(
      settled(async () => !(await hasSelector('table'))),
      'the records shown again',
    );

    // The odontogram is no longer on the sheet.
    if (await text('Odontograma'))
      throw new Error('The sheet still shows the odontogram');
    browserStage = 'patients';
    await clickLink('Volver a pacientes');
    await until(
      settled(() => hasSelector('[name=rut]')),
      'the patients page again',
    );
    await click('Generar RUT de práctica');
    const practiceRut = await evalInPage(
      "document.querySelector('[name=rut]').value",
    );
    if (!/^3\d\.\d{3}\.\d{3}-[\dK]$/.test(practiceRut))
      throw new Error(
        `The generated RUT is not a practice RUT: ${practiceRut}`,
      );
    const newPatient = async () => {
      await fill('rut', practiceRut);
      await fill('firstName', 'Ada');
      await fill('lastName', 'Lovelace');
      // Typed key by key: the year takes its four digits and nothing jumps.
      await evalInPage("document.querySelector('[name=dateOfBirth]').focus()");
      for (const digit of '01011990') {
        await typeKey(digit, `Digit${digit}`, digit.charCodeAt(0), digit);
        if (await text('Nacimiento (opcional)'))
          throw new Error('A year half typed asks for the data of a baby');
      }
      const born = await evalInPage(
        "document.querySelector('[name=dateOfBirth]').value",
      );
      if (born !== '01-01-1990')
        throw new Error(`The birth typed at once should be kept: ${born}`);
      await fill('sex', 'FEMALE');
      // The FONASA tier is asked for only once FONASA is chosen.
      await fill('healthInsurance', 'FONASA');
      await until(
        settled(() => hasSelector('[name=fonasaTier]')),
        'the FONASA tier field',
      );
      await fill('fonasaTier', 'B');
      // Birth data and "newborn" are only for a small child.
      const forBabies = await evalInPage(
        "Boolean(document.querySelector('[name=gestationalWeeksAtBirth], [name=identificationType] option[value=NEWBORN_NO_RUN]'))",
      );
      if (forBabies) throw new Error('An adult was asked for its birth data');
      // A narrow screen still shows the whole RUT beside the button making one.
      const rutCut = await atWidth(
        390,
        "(() => { const rut = document.querySelector('[name=rut]'); return rut.scrollWidth > rut.clientWidth; })()",
      );
      if (rutCut) throw new Error('A narrow screen cuts the RUT');
      await click('Crear ficha');
    };
    await newPatient();
    // The confirmation says who, and offers the sheet or another patient.
    const createdPanel = (label, ...texts) =>
      seen(label, 'Ficha creada', 'Ir a la ficha', ...texts);
    const another = async () => {
      await click('Agregar otro paciente');
      await until(
        settled(() => hasSelector('[name=dateOfBirth]')),
        'the empty form for another patient',
      );
    };
    await createdPanel(
      'the created patient',
      'Lovelace, Ada',
      'Quedó como paciente activo.',
    );
    await another();
    await newPatient();
    await seen('the taken RUT message', 'Ya existe un paciente con ese RUT.');
    browserStage = 'patient-identification';
    // A foreigner without RUN: the document and its country instead of a RUT.
    const foreigner = async () => {
      await fill('identificationType', 'FOREIGN_NO_RUN');
      await until(
        settled(() => hasSelector('[name=foreignDocumentNumber]')),
        'the foreign document fields',
      );
      await fill('foreignDocumentNumber', ' AB123456 ');
      await fill('foreignDocumentCountry', 'pe');
      await fill('firstName', 'Rosa');
      await fill('lastName', 'Quispe');
      await fill('dateOfBirth', '1985-07-10');
      await fill('sex', 'FEMALE');
      await fill('healthInsurance', 'NONE');
      await until(
        settled(async () => !(await hasSelector('[name=fonasaTier]'))),
        'no FONASA tier for a patient without previsión',
      );
    };
    await foreigner();
    // The primary record goes with the patient: a half filled family row stops
    // everything, and what is written is stored in one go.
    await fill('allergies', 'Penicilina');
    await click('Agregar antecedente familiar');
    await until(
      settled(() => hasSelector('[name="familyCondition-0"]')),
      'the family row',
    );
    await fill('familyCondition-0', 'Diabetes');
    await pick('diagnosisSearch', 'asma', 'J45');
    await until(
      settled(() => hasSelector('[name^="problemStartedOn-J45"]')),
      'the pathology added to the new patient',
    );
    await pick(
      'diagnosisSearch',
      'Mareo al levantarse',
      'tal como está escrito',
    );
    await until(
      settled(() =>
        hasSelector('[name="problemStartedOn-~mareo al levantarse"]'),
      ),
      'the written pathology added to the new patient',
    );
    await click('Crear ficha');
    await seen(
      'the half filled family row refused',
      'Elige el parentesco.',
      'Revisa los campos marcados en rojo.',
    );
    await fill('familyRelationship-0', 'MOTHER');
    await click('Crear ficha');
    await createdPanel(
      'the created foreigner',
      'Quispe, Rosa',
      'Extranjero sin RUN · documento AB123456 (PE)',
    );
    const rosaHref = await evalInPage(
      "[...document.querySelectorAll('a')].find((x) => x.textContent.trim() === 'Ir a la ficha')?.getAttribute('href') ?? ''",
    );
    await another();
    await foreigner();
    await click('Crear ficha');
    await seen(
      'the taken foreign document message',
      'Ya existe un paciente con ese documento extranjero.',
    );
    // A newborn without RUN, identified by the mother found in the search.
    // It is offered once the day of birth is that of a small child.
    // Born 100 days ago, so the corrected age applies whatever the date, the
    // 7 days of the hepatitis B at birth have passed, and the three doses of 2
    // months are overdue on any day (a month and a half is at most 92 days).
    await fill(
      'dateOfBirth',
      new Date(Date.now() - 100 * 864e5).toISOString().slice(0, 10),
    );
    await until(
      settled(() => hasSelector('[name=gestationalWeeksAtBirth]')),
      'the birth data of a small child',
    );
    await fill('identificationType', 'NEWBORN_NO_RUN');
    await until(
      settled(() => hasSelector('[name=motherSearch]')),
      'the mother search',
    );
    await click('Crear ficha');
    await seen('the missing mother message', 'Elige a la madre.');
    await pick('motherSearch', 'Lovelace', 'Lovelace, Ada');
    await fill('firstName', 'Bebé');
    await fill('lastName', 'Lovelace');
    await fill('sex', 'INDETERMINATE');
    await fill('healthInsurance', 'ISAPRE');
    await fill('gestationalWeeksAtBirth', '30');
    await fill('gestationalDaysAtBirth', '2');
    await fill('birthWeightGrams', '1400');
    await click('Crear ficha');
    await createdPanel(
      'the created newborn',
      'Lovelace, Bebé',
      'Recién nacido sin RUN',
    );
    // Another newborn, whose mother is not a patient: her data is written.
    await another();
    await fill(
      'dateOfBirth',
      new Date(Date.now() - 10 * 864e5).toISOString().slice(0, 10),
    );
    await until(
      settled(() =>
        hasSelector('[name=identificationType] option[value=NEWBORN_NO_RUN]'),
      ),
      'the newborn offered again',
    );
    await fill('identificationType', 'NEWBORN_NO_RUN');
    await until(
      settled(() => hasSelector('[name=motherByHand]')),
      'the mother section',
    );
    await evalInPage("document.querySelector('[name=motherByHand]').click()");
    await until(
      settled(() => hasSelector('[name=motherName]')),
      'the fields of the mother',
    );
    await fill('motherName', 'Marta Sintética');
    await fill('motherRut', '30.111.222-3');
    await fill('firstName', 'Nieve');
    await fill('lastName', 'Sintética');
    await fill('sex', 'FEMALE');
    await fill('healthInsurance', 'NONE');
    await click('Crear ficha');
    await createdPanel('the second newborn', 'Sintética, Nieve');
    // From the confirmation to the sheet, which names the mother.
    await clickLink('Ir a la ficha');
    await seen(
      'the sheet of the second newborn',
      'Datos personales',
      'Marta Sintética · RUT 30.111.222-3',
      'Alergias',
      'Sin patologías registradas.',
    );
    // The background of the other patient, edited: a save over a newer version
    // is refused and keeps what was typed.
    await dev.call('Page.navigate', { url: `${origin}${rosaHref}` }, id);
    await seen(
      'the primary record on the sheet',
      'Quispe, Rosa',
      'Penicilina',
      'Diabetes (madre)',
      'J45',
      'Mareo al levantarse',
      `Última edición: ${username}`,
    );
    await click('Editar antecedentes');
    await until(
      settled(() => hasSelector('[name=habits]')),
      'the background form',
    );
    await fill('habits', 'No fuma');
    await evalInPage(`(async () => {
      const path = '/patients/' + new URLSearchParams(location.search).get('id') + '/background';
      await fetch(path, { method: 'PUT', credentials: 'same-origin', headers: { 'content-type': 'application/json', 'x-nina-csrf-protection': '1' }, body: JSON.stringify({ version: 1, allergies: 'Penicilina y látex', familyHistory: [{ condition: 'Diabetes', relationship: 'MOTHER' }] }) });
    })()`);
    await click('Guardar antecedentes');
    await seen(
      'the late save refused',
      'Otra persona cambió los antecedentes mientras los editabas.',
    );
    if (
      (await evalInPage("document.querySelector('[name=habits]').value")) !==
      'No fuma'
    )
      throw new Error('A refused save lost what was typed');
    await click('Cancelar');
    await seen('the newer background', 'Penicilina y látex');
    await click('Editar antecedentes');
    await until(
      settled(() => hasSelector('[name=habits]')),
      'the background form again',
    );
    await fill('habits', 'No fuma');
    await click('Guardar antecedentes');
    await seen(
      'the saved background',
      'Editar antecedentes',
      'No fuma',
      'Penicilina y látex',
    );
    // A control is filled in with the general record in view, and one field
    // for the general information.
    await click('Registrar control de salud');
    await seen(
      'the general record beside the control',
      'Información de la ficha general',
      'Penicilina y látex',
      'No fuma',
      'Diabetes (madre)',
      'J45',
      'Información general',
    );
    await click('Cancelar');
    browserStage = 'patients';
    // Another patient's sheet must not show the rows of the previous one. Nothing
    // in the application changes `?id` without a page load today (the list links
    // are plain anchors), so the address is changed from the page, the way a
    // router link would. The second patient's detail is read first, so it is
    // cached and the sheet does not wait for it; that is when the immunizations of
    // the first patient, on their second page, could stay on screen under the
    // other name while the other patient's own are still loading.
    const lovelaceId = await evalInPage(
      "fetch('/patients?search=Lovelace', { credentials: 'include' }).then((response) => response.json()).then((body) => (body.data.find((patient) => patient.lastName === 'Lovelace' && patient.firstName === 'Ada') || {}).id)",
    );
    if (typeof lovelaceId !== 'string')
      throw new Error('The second patient was not found for the switch');
    const openSheet = (target) =>
      evalInPage(
        `history.pushState(null, '', ${JSON.stringify(`/app/patients?id=${target}`)})`,
      );
    await openSheet(patientId);
    await seen(
      'the first patient sheet',
      'Patient, Synthetic',
      'Mostrando 1–20 de 21',
    );
    await openSheet(lovelaceId);
    await seen(
      'the second patient sheet',
      'Lovelace, Ada',
      'Sin inmunizaciones registradas.',
      'FONASA tramo B',
    );
    if ((await text('Edad corregida')) || (await text('Peso al nacer')))
      throw new Error('An adult showed birth data');
    // The vaccination calendar stops applying at 6 years: the API says so and the
    // sheet of an adult shows no block.
    const adultSchedule = await evalInPage(
      `fetch(${JSON.stringify(`/patients/${lovelaceId}/vaccination-schedule`)}, { credentials: 'include' }).then((response) => response.json())`,
    );
    if (adultSchedule?.data?.applies !== false)
      throw new Error(
        `The calendar applied to an adult: ${JSON.stringify(adultSchedule)}`,
      );
    if (await text('Calendario de vacunación'))
      throw new Error('An adult showed a vaccination calendar');
    // The health supervision calendar stops at 9 years 11 months 29 days: the API
    // says so and the sheet of an adult shows no block either.
    const adultSupervision = await evalInPage(
      `fetch(${JSON.stringify(`/patients/${lovelaceId}/supervision-calendar`)}, { credentials: 'include' }).then((response) => response.json())`,
    );
    if (
      adultSupervision?.data?.applies !== false ||
      adultSupervision.data.controls.length !== 0
    )
      throw new Error(
        `The supervision calendar applied to an adult: ${JSON.stringify(adultSupervision)}`,
      );
    if (await text('Calendario de controles de salud'))
      throw new Error('An adult showed a supervision calendar');
    const newbornId = await evalInPage(
      "fetch('/patients?search=Lovelace', { credentials: 'include' }).then((response) => response.json()).then((body) => (body.data.find((patient) => patient.firstName === 'Bebé') || {}).id)",
    );
    if (typeof newbornId !== 'string')
      throw new Error('The newborn was not found for its sheet');
    await openSheet(newbornId);
    await seen(
      'the newborn sheet',
      'Lovelace, Bebé',
      '30+2 semanas, prematuro',
      'Edad corregida',
      '1400 g, muy bajo peso',
    );
    // Born premature 100 days ago, at 1400 g: the calendar counts from birth, so
    // it lists the extra pneumococcal dose at 6 months. The BCG is not given
    // under 2000 g, so it is deferred rather than overdue; the hepatitis B at
    // birth is past its 7 days, so it no longer applies and is not counted; and
    // the three doses of 2 months are overdue, which is the whole count.
    await seen(
      'the vaccination calendar of the newborn',
      'Calendario de vacunación',
      'Las edades se cuentan desde el nacimiento, también en un prematuro.',
      '3 dosis vencidas · 1 dosis aplazada por el peso al nacer · Próxima: Hexavalente, dosis 2',
      'Vencida: correspondía el',
      'Aplazada: se aplica al alcanzar los 2000 g',
      'Ver el resto del calendario',
    );
    // What asks for nothing now is folded until it is opened.
    const lapsed =
      'Ya no corresponde: pasaron más de 7 días del nacimiento; se sigue con la hexavalente';
    if (await text(lapsed))
      throw new Error('The rest of the calendar was not folded');
    const openCalendar = () =>
      evalInPage(
        "Boolean((document.querySelector('#calendario-vacunacion details') || {}).open = true)",
      );
    await openCalendar();
    await seen(
      'the whole calendar of the newborn',
      'Neumocócica conjugada, dosis 3',
      lapsed,
    );
    // At 100 days old the control of 3 months corresponds, in its ideal or its
    // late period depending on the day, the controls of the dyad, the first and
    // the second month have no record (counted, listed apart, and not a gap),
    // and the next ones are the 4 month control, the nutritional consultation
    // of 5 months and the control of 6 months.
    await seen(
      'the supervision calendar of the newborn',
      'Calendario de controles de salud',
      'Los períodos se cuentan desde el nacimiento, también en un prematuro.',
      'Control de salud infantil de los 3 meses',
      'Próximo: Control de salud infantil de los 4 meses, desde el',
      'Consulta nutricional de los 5 meses',
      'Control de salud infantil de los 6 meses',
      '3 controles de edades anteriores sin registro',
    );
    const listedUpFront = (name) =>
      evalInPage(
        `(document.querySelector('[aria-label="Controles del calendario"]')?.textContent ?? '').includes(${JSON.stringify(name)})`,
      );
    if (await listedUpFront('Control de salud de la díada'))
      throw new Error('A control without a record was listed up front');
    if (await text('Control de salud infantil de los 8 meses'))
      throw new Error('A control beyond the next three was listed');
    // Recording the control of 3 months from the calendar: the control comes
    // chosen, the days it accepts are said, a day before its period is refused
    // by the API and the first day of the period makes it done.
    const supervision = await evalInPage(
      `fetch(${JSON.stringify(`/patients/${newbornId}/supervision-calendar`)}, { credentials: 'include' }).then((response) => response.json())`,
    );
    const three = supervision.data.controls.find(
      (control) => control.code === 'CONTROL_3M',
    );
    const dmy = (day) => day.split('-').reverse().join('-');
    await until(
      settled(() =>
        hasSelector(`button[aria-label="Registrar ${three.name}"]`),
      ),
      'the action to record the control of 3 months',
    );
    await click('Registrar');
    await until(
      settled(() => hasSelector('[name=performedOn]')),
      'the supervision control form',
    );
    await seen(
      'the control chosen and the days it accepts',
      'Control de supervisión de salud',
      `La fecha debe estar entre el ${dmy(three.periodFrom)} y el ${dmy(three.lateTo)}, los períodos de este control, y no ser futura.`,
    );
    if (
      (await evalInPage("document.querySelector('[name=control]').value")) !==
      'CONTROL_3M'
    )
      throw new Error('The control of the calendar did not come chosen');
    const dayBefore = new Date(
      Date.parse(`${three.periodFrom}T00:00:00Z`) - 864e5,
    )
      .toISOString()
      .slice(0, 10);
    await fill('performedOn', dayBefore);
    await click('Guardar control');
    await seen(
      'a day outside the periods refused',
      'Revisa las respuestas e inténtalo de nuevo.',
    );
    await fill('performedOn', three.periodFrom);
    await click('Guardar control');
    await until(
      settled(async () => !(await hasSelector('[name=performedOn]'))),
      'the supervision control form closing after its save',
    );
    await seen(
      'the control of 3 months done',
      'Ningún control pendiente ahora · Próximo: Control de salud infantil de los 4 meses',
      '1 control hecho',
    );
    await evalInPage(
      "[...document.querySelectorAll('summary')].find((summary) => summary.textContent.trim() === '1 control hecho')?.click()",
    );
    await seen(
      'the done control with its day',
      `Hecho el ${dmy(three.periodFrom)}, dentro del período ideal`,
    );
    const supervisionPosts = await controlPosts();
    if (
      supervisionPosts.length < 2 ||
      supervisionPosts.at(-1) !==
        JSON.stringify({
          definitionId: 'supervision-control',
          answers: { control: 'CONTROL_3M', performedOn: three.periodFrom },
        })
    )
      throw new Error(
        `The supervision control was not sent as expected: ${JSON.stringify(supervisionPosts)}`,
      );
    // A registration made through the API, with the code in lower case, turns
    // the BCG dose into a done one the next time the sheet is opened.
    const bcgDay = new Date(Date.now() - 99 * 864e5).toISOString().slice(0, 10);
    const bcgRegistered = await evalInPage(
      `fetch(${JSON.stringify(`/patients/${newbornId}/immunizations`)}, { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json', 'x-nina-csrf-protection': '1' }, body: JSON.stringify({ vaccineCode: 'bcg', dateAdministered: ${JSON.stringify(bcgDay)} }) }).then((response) => response.status)`,
    );
    if (bcgRegistered !== 201)
      throw new Error(`The BCG was not registered: ${bcgRegistered}`);
    await openSheet(lovelaceId);
    await seen('the adult sheet again', 'Lovelace, Ada');
    await openSheet(newbornId);
    await until(
      settled(() => hasSelector('#calendario-vacunacion details')),
      'the folded calendar after the BCG',
    );
    await openCalendar();
    await seen(
      'the BCG dose done',
      'Lovelace, Bebé',
      `Aplicada el ${bcgDay.split('-').reverse().join('-')}`,
    );
    // A baby is asked for it; nothing is saved here.
    await click('Registrar signos vitales');
    await until(
      settled(() => hasSelector('[name=headCircumferenceCm]')),
      'the head circumference of a baby',
    );
    await fill('weightKg', '6');
    await fill('heightCm', '62');
    await seen('the BMI of the baby', '15,6 kg/m²');
    await evalInPage(
      `[...document.querySelectorAll('form[aria-label="Signos vitales"] button')].find((button) => button.textContent.trim() === 'Cancelar').click()`,
    );
    await until(
      settled(async () => !(await hasSelector('[name=heightCm]'))),
      'the vital signs form cancelled',
    );
    // The finder of vaccines (docs/vaccination-schedule.md): one is left
    // pending and then registered with a button, another is removed, and one is
    // registered straight away. The calendar and the list follow.
    const shots = dmy(bcgDay);
    await click('Agregar vacuna');
    await pick('vaccineSearch', 'hexaval', 'Hexavalente · 2, 4, 6 y 18 meses');
    await evalInPage(
      "[...document.querySelectorAll('label')].find((label) => label.textContent.trim() === 'Asignar para después').querySelector('input').click()",
    );
    await click('Guardar vacuna');
    await seen(
      'the pending vaccine',
      'Vacunas pendientes',
      'Sin fecha prevista',
    );
    await pressElement('button[aria-label="Registrar Hexavalente"]');
    await until(
      settled(() => fill('assignedVaccineDate', shots)),
      'the day of the pending vaccine',
    );
    await click('Guardar dosis');
    await until(
      settled(async () => !(await text('Vacunas pendientes'))),
      'the vaccine no longer pending',
    );
    await seen('the registered dose by name', `Hexavalente`, shots);
    await click('Agregar vacuna');
    await pick(
      'vaccineSearch',
      'gripe',
      'Influenza · Campaña: grupos objetivo desde los 6 meses',
    );
    await evalInPage(
      "[...document.querySelectorAll('label')].find((label) => label.textContent.trim() === 'Asignar para después').querySelector('input').click()",
    );
    await click('Guardar vacuna');
    await seen('the second pending vaccine', 'Vacunas pendientes', 'Influenza');
    await pressElement('button[aria-label="Quitar Influenza"]');
    await until(
      settled(async () => !(await text('Vacunas pendientes'))),
      'the removed vaccine gone',
    );
    await click('Agregar vacuna');
    await pick('vaccineSearch', 'hepatitis a', 'Hepatitis A · 18 meses');
    await until(
      settled(() => fill('vaccineDate', shots)),
      'the day of a vaccine',
    );
    await click('Guardar vacuna');
    await until(
      settled(async () => !(await hasSelector('[name=vaccineSearch]'))),
      'the vaccine form closing after its save',
    );
    await seen('the vaccine registered straight away', 'Hepatitis A', shots);
    await openSheet(patientId);
    await seen(
      'the first patient sheet again',
      'Patient, Synthetic',
      'Mostrando 1–20 de 21',
    );
    await click('Siguiente');
    await seen(
      'the second page of the first patient',
      'Mostrando 21–21 de 21',
      'SEED-01',
    );
    await evalInPage(
      `window.__holdGet = ${JSON.stringify(`/patients/${lovelaceId}/immunizations`)}`,
    );
    await openSheet(lovelaceId);
    await seen('the second patient heading', 'Lovelace, Ada');
    if (await text('SEED-01'))
      throw new Error(
        "The sheet of the second patient showed the first patient's immunizations while its own were loading",
      );
    await seen(
      'the immunizations of the second patient',
      'Sin inmunizaciones registradas.',
    );
    await evalInPage('window.__holdGet = null');
    await dev.call('Page.navigate', { url: `${origin}/app/patients` }, id);
    await until(
      settled(() => hasSelector('[name=search]')),
      'the patients screen after the switch',
    );
    // A passive patient, against the real API: a form left open while the
    // patient is passivated is refused with its own message and saves nothing,
    // the record turns read-only, the default search no longer finds the
    // patient but the passive filter does, and reactivating gives the forms back.
    browserStage = 'patient-status';
    const changeStatus = async (action) =>
      JSON.parse(
        await evalInPage(`(async () => {
          const response = await fetch('/patients/${lovelaceId}/${action}', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'content-type': 'application/json', 'x-nina-csrf-protection': '1' },
            body: '{}',
          });
          const body = await response.json();
          return JSON.stringify({ status: response.status, state: body.data?.status });
        })()`),
      );
    const passiveNotice = 'Paciente pasivo: su ficha es de solo lectura';
    await openSheet(lovelaceId);
    await seen('the active sheet', 'Lovelace, Ada', 'Pasivar paciente');
    if (await text(passiveNotice))
      throw new Error('An active patient was shown as passive');
    await click('Registrar signos vitales');
    await until(
      settled(vitalFormOpen),
      'the vital signs form of an active patient',
    );
    await fill('heartRateBpm', '80');
    // Someone else passivates the patient while this form is open.
    const passivated = await changeStatus('passivate');
    if (passivated.status !== 200 || passivated.state !== 'PASSIVE')
      throw new Error(
        `The patient was not passivated: ${JSON.stringify(passivated)}`,
      );
    await click('Guardar signos vitales');
    await seen(
      'the reading refused for a passive patient',
      'El paciente está pasivo. Reactívalo para registrar datos nuevos.',
    );
    const readingsOfPassive = await evalInPage(
      "fetch('/patients/" +
        lovelaceId +
        "/vital-signs', { credentials: 'include' }).then((response) => response.json()).then((body) => body.data.length)",
    );
    if (readingsOfPassive !== 0)
      throw new Error('A passive patient received a vital signs reading');
    // The record read again shows it read-only: no form opens, nothing is saved.
    await dev.call(
      'Page.navigate',
      { url: `${origin}/app/patients?id=${lovelaceId}` },
      id,
    );
    await seen(
      'the passive sheet',
      'Lovelace, Ada',
      passiveNotice,
      'Reactivar paciente',
      'Sin signos vitales registrados.',
    );
    for (const write of [
      'Registrar signos vitales',
      'Registrar control de salud',
    ])
      if (
        await evalInPage(
          `[...document.querySelectorAll('button')].some((button) => button.textContent.trim() === ${JSON.stringify(write)})`,
        )
      )
        throw new Error(`A passive patient still offers: ${write}`);
    // The default search leaves the passive patient out; the filter finds it.
    await clickLink('Volver a pacientes');
    await until(
      settled(() => hasSelector('[name=search]')),
      'the patients list',
    );
    // The selected patient is named above the list, whatever the filter.
    const inList = (name) =>
      evalInPage(
        `[...document.querySelectorAll('main ul li')].some((row) => row.innerText.includes(${JSON.stringify(name)}))`,
      );
    await click('Buscar paciente');
    await fill('search', 'Lovelace');
    await until(
      settled(() => inList('Lovelace, Bebé')),
      'the active Lovelace left',
    );
    if (await inList('Lovelace, Ada'))
      throw new Error('The default search listed a passive patient');
    await fill('status', 'PASSIVE');
    await until(
      settled(
        async () => (await inList('Lovelace, Ada')) && (await inList('Pasivo')),
      ),
      'the passive patients',
    );
    if (await inList('Lovelace, Bebé'))
      throw new Error('The passive filter listed an active patient');
    await fill('status', 'ALL');
    await until(
      settled(
        async () =>
          (await inList('Lovelace, Ada')) && (await inList('Lovelace, Bebé')),
      ),
      'every patient',
    );
    await fill('status', 'ACTIVE');
    // Reactivating gives the forms back, and the sheet refreshes by itself.
    await openSheet(lovelaceId);
    await seen('the passive sheet again', passiveNotice, 'Reactivar paciente');
    await click('Reactivar paciente');
    await seen(
      'the reactivated sheet',
      'Pasivar paciente',
      'Registrar signos vitales',
    );
    if (await text(passiveNotice))
      throw new Error('A reactivated patient is still shown as passive');
    const reactivated = await changeStatus('reactivate');
    if (reactivated.status !== 200 || reactivated.state !== 'ACTIVE')
      throw new Error(
        `Reactivating twice should keep it active: ${JSON.stringify(reactivated)}`,
      );
    await dev.call('Page.navigate', { url: `${origin}/app/patients` }, id);
    await until(
      settled(() => hasSelector('[name=search]')),
      'the patients screen after the status change',
    );
    // Health problems, against the real API and PostgreSQL: a form without a
    // diagnosis asks for one, a start day that is future or before the birth is
    // refused before anything is sent, a problem is added with a chosen day and
    // another with none (today), a code already active is refused, a resolution
    // before the start is refused and one without a day resolves it today, the
    // resolved one moves to the history, and what the API stored is read back.
    // A form left open while the patient is passivated is refused with its own
    // message and saves nothing, and the passive sheet shows the problems with
    // no button to add or resolve.
    browserStage = 'health-problems';
    const PROBLEM_I10 = 'I10 · Hipertensión esencial (primaria)';
    const PROBLEM_E11 = 'E11.9 · Diabetes mellitus tipo 2, sin complicaciones';
    const PROBLEM_K30 = 'K30 · Dispepsia';
    // The risk line: one level per active chronic condition, named by code order.
    const RISK_G0 = 'Riesgo G0 · Sin condiciones crónicas activas';
    const RISK_G1_HYPERTENSION =
      'Riesgo G1 · 1 condición crónica activa: Hipertensión esencial (primaria)';
    const RISK_G2 =
      'Riesgo G2 · 2 condiciones crónicas activas: Diabetes mellitus tipo 2, sin complicaciones, Hipertensión esencial (primaria)';
    const RISK_G1_DIABETES =
      'Riesgo G1 · 1 condición crónica activa: Diabetes mellitus tipo 2, sin complicaciones';
    // The GES mark of an active problem that matches a guarantee (a practice
    // subset, computed by the API from the code and the age today).
    const GES_HYPERTENSION =
      'Garantía GES: Hipertensión arterial primaria o esencial en personas de 15 años y más';
    const GES_DIABETES = 'Garantía GES: Diabetes mellitus tipo 2';
    const problemsOf = async () =>
      JSON.parse(
        await evalInPage(`(async () => {
          const response = await fetch('/patients/${lovelaceId}/problems', { credentials: 'same-origin' });
          return JSON.stringify((await response.json()).data);
        })()`),
      );
    const chileToday = await evalInPage(
      "new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Santiago' }).format(new Date())",
    );
    const openProblemForm = async () => {
      await click('Agregar patología');
      await until(
        settled(() => hasSelector('form[aria-label="Agregar patología"]')),
        'the health problem form',
      );
    };
    const chooseProblem = async (search, label) => {
      await pick('diagnosisSearch', search, label);
      await seen(`${label} chosen`, `Elegido: ${label}`);
    };
    await openSheet(lovelaceId);
    await seen(
      'the sheet without problems',
      'Lovelace, Ada',
      'Patologías',
      'Sin patologías registradas.',
      'Agregar patología',
      RISK_G0,
    );
    if (await text('Garantía GES'))
      throw new Error('A patient with no problems shows a GES guarantee');
    await openProblemForm();
    await click('Guardar patología');
    await seen('the form asking for a diagnosis', 'Elige un diagnóstico.');
    await chooseProblem('hipertension', PROBLEM_I10);
    const futureDay = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000)
      .toISOString()
      .slice(0, 10);
    for (const [day, message] of [
      [futureDay, 'La fecha de inicio no puede ser futura.'],
      ['1980-01-01', 'La fecha de inicio no puede ser anterior al nacimiento.'],
    ]) {
      await fill('startedOn', day);
      await click('Guardar patología');
      await seen(`the start day ${day} refused`, message);
    }
    if ((await problemsOf()).length !== 0)
      throw new Error('A refused health problem form stored a problem');
    await fill('startedOn', '2024-03-01');
    await click('Guardar patología');
    await seen(
      'the problem added',
      PROBLEM_I10,
      'Desde 01-03-2024',
      RISK_G1_HYPERTENSION,
      GES_HYPERTENSION,
    );
    if (await text(GES_DIABETES))
      throw new Error(
        'A guarantee shows for a problem the patient does not have',
      );
    const afterFirst = await problemsOf();
    if (
      afterFirst.length !== 1 ||
      afterFirst[0].code !== 'I10' ||
      afterFirst[0].status !== 'ACTIVE' ||
      afterFirst[0].startedOn !== '2024-03-01' ||
      afterFirst[0].resolvedOn !== null
    )
      throw new Error(
        `The stored problem is not the one added: ${JSON.stringify(afterFirst)}`,
      );
    // The same code again, while it is active, is refused and stores nothing.
    await openProblemForm();
    await chooseProblem('hipertension', PROBLEM_I10);
    await click('Guardar patología');
    await seen(
      'the active code refused',
      'Esta patología ya está activa en el paciente.',
    );
    if ((await problemsOf()).length !== 1)
      throw new Error('An active code was stored twice');
    await click('Cancelar');
    // Another problem with no day starts today on a Chile clock.
    await openProblemForm();
    await chooseProblem('diabetes', PROBLEM_E11);
    await click('Guardar patología');
    // The search result shows the name before the save ends: the form closing
    // is what says the problem was stored.
    await until(
      settled(
        async () =>
          !(await hasSelector('form[aria-label="Agregar patología"]')),
      ),
      'the form closed after the second problem',
    );
    await seen(
      'the second problem',
      `Desde ${chileToday.split('-').reverse().join('-')}`,
      RISK_G2,
      GES_HYPERTENSION,
      GES_DIABETES,
    );
    const afterSecond = await problemsOf();
    if (
      afterSecond.map((problem) => problem.code).join() !== 'E11.9,I10' ||
      afterSecond[0].startedOn !== chileToday
    )
      throw new Error(
        `The active problems are not in order or the day is not today: ${JSON.stringify(afterSecond)}`,
      );
    // Resolving: a day before the start is refused, an empty day means today.
    await clickLabel(`Resolver ${PROBLEM_I10}`);
    await until(
      settled(() => hasSelector('[name=resolvedOn]')),
      'the resolution form',
    );
    await fill('resolvedOn', '2024-02-28');
    await click('Confirmar resolución');
    await seen(
      'the resolution day refused',
      'La fecha de resolución no puede ser anterior al inicio.',
    );
    if ((await problemsOf()).some((problem) => problem.status === 'RESOLVED'))
      throw new Error('A refused resolution resolved the problem');
    await fill('resolvedOn', '');
    await click('Confirmar resolución');
    await seen(
      'the problem resolved',
      'Resueltas',
      'resuelto el',
      RISK_G1_DIABETES,
    );
    if (await text('Riesgo G2'))
      throw new Error('The risk still counts a resolved problem');
    // The guarantee goes with the problem that was resolved; the other keeps it.
    await seen('the guarantee of the other problem kept', GES_DIABETES);
    await until(
      settled(async () => !(await text(GES_HYPERTENSION))),
      'the guarantee of the resolved problem to disappear',
    );
    const afterResolve = await problemsOf();
    const stored = Object.fromEntries(
      afterResolve.map((problem) => [problem.code, problem]),
    );
    if (
      afterResolve.length !== 2 ||
      stored['I10']?.status !== 'RESOLVED' ||
      stored['I10'].startedOn !== '2024-03-01' ||
      stored['I10'].resolvedOn !== chileToday ||
      stored['E11.9']?.status !== 'ACTIVE' ||
      stored['E11.9'].resolvedOn !== null
    )
      throw new Error(
        `The problems after resolving are wrong: ${JSON.stringify(afterResolve)}`,
      );
    if (
      !(await hasSelector(`button[aria-label="Resolver ${PROBLEM_E11}"]`)) ||
      (await hasSelector(`button[aria-label="Resolver ${PROBLEM_I10}"]`))
    )
      throw new Error('Only the active problem should offer to be resolved');
    // A form left open while someone else passivates the patient.
    await openProblemForm();
    await chooseProblem('dispepsia', PROBLEM_K30);
    const passivatedForProblems = await changeStatus('passivate');
    if (
      passivatedForProblems.status !== 200 ||
      passivatedForProblems.state !== 'PASSIVE'
    )
      throw new Error(
        `The patient was not passivated: ${JSON.stringify(passivatedForProblems)}`,
      );
    await click('Guardar patología');
    await seen(
      'the problem refused for a passive patient',
      'El paciente está pasivo. Reactívalo para registrar datos nuevos.',
    );
    if ((await problemsOf()).length !== 2)
      throw new Error('A passive patient received a health problem');
    await dev.call(
      'Page.navigate',
      { url: `${origin}/app/patients?id=${lovelaceId}` },
      id,
    );
    await seen(
      'the passive sheet with its problems',
      passiveNotice,
      PROBLEM_E11,
      'Resueltas',
      PROBLEM_I10,
      RISK_G1_DIABETES,
      GES_DIABETES,
    );
    if (await text(GES_HYPERTENSION))
      throw new Error(
        'The passive sheet shows the guarantee of a resolved problem',
      );
    if (
      (await hasSelector('button[aria-label^="Resolver "]')) ||
      (await evalInPage(
        "[...document.querySelectorAll('button')].some((button) => button.textContent.trim() === 'Agregar patología')",
      ))
    )
      throw new Error('A passive patient still offers to add or resolve');
    // Reactivating gives the buttons back.
    await click('Reactivar paciente');
    await seen(
      'the reactivated sheet with its problems',
      'Pasivar paciente',
      'Agregar patología',
      RISK_G1_DIABETES,
    );
    await until(
      settled(() =>
        hasSelector(`button[aria-label="Resolver ${PROBLEM_E11}"]`),
      ),
      'the resolve button of a reactivated patient',
    );
    // The menu lists the sections of the record, and who the patient is stays on
    // screen while one of them is jumped to.
    const INDEX = 'nav[aria-label="En esta ficha"]';
    await until(
      settled(() => hasSelector(`${INDEX} a[href="#familia"]`)),
      'the index of the record',
    );
    const indexed = await evalInPage(
      `[...document.querySelectorAll('${INDEX} a span:first-child')].map((title) => title.textContent).join()`,
    );
    if (
      indexed !==
      'Datos personales,Antecedentes,Patologías,Citas,Historial de encuentros,Signos vitales,Controles de salud,Recetas,Inmunizaciones,Familia'
    )
      throw new Error(`The index of the record reads: ${indexed}`);
    // Data that arrives after a jump pushes the chosen section down, so every
    // section has its own before one is jumped to.
    await until(
      settled(() =>
        evalInPage(
          `!document.querySelector('main').textContent.includes('Cargando')`,
        ),
      ),
      'every section of the record to have its data',
    );
    // Without motion, so the jump is over as soon as it is made.
    await dev.call(
      'Emulation.setEmulatedMedia',
      { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] },
      id,
    );
    await dev.call(
      'Emulation.setDeviceMetricsOverride',
      { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false },
      id,
    );
    await evalInPage(
      `document.querySelector('${INDEX} a[href="#citas"]').click()`,
    );
    // The header stays at the top, the section starts below it, the index marks
    // it, and the header still says who the patient is.
    const sheetAt = () =>
      evalInPage(
        `(() => { const pinned = document.querySelector('[data-pinned]'); const box = pinned.getBoundingClientRect(); return [Math.round(box.top), document.getElementById('citas').getBoundingClientRect().top >= box.bottom, document.querySelector('${INDEX} [aria-current=location] span')?.textContent, pinned.querySelector('h1').textContent, pinned.textContent.includes('Alergias: ')].join('|'); })()`,
      );
    let seenSheet = '';
    await until(
      settled(
        async () =>
          (seenSheet = await sheetAt()) === '0|true|Citas|Lovelace, Ada|true',
      ),
      'the jump to a section of the record',
    ).catch((error) => {
      throw new Error(`${error.message}; the sheet read: ${seenSheet}`);
    });
    await dev.call('Emulation.clearDeviceMetricsOverride', {}, id);
    await dev.call('Emulation.setEmulatedMedia', { features: [] }, id);
    // The agenda of the signed-in professional, against the real API: a week of
    // seven days and twenty slots, a reservation for a patient found by name, the
    // same slot taken by someone else while this page still shows it free, and a
    // cancellation that asks first and frees the slot. Another week shows none of
    // this week's appointments.
    browserStage = 'agenda';
    await clickLink('Agenda');
    const chooseOption = async (name, label) => {
      const value = await evalInPage(
        `[...(document.querySelector('[name="${name}"]')?.options ?? [])].find((option) => option.textContent.includes(${JSON.stringify(label)}))?.value ?? ''`,
      );
      return value !== '' && fill(name, value);
    };
    // The agenda opens on the week of the whole center. Two professionals see
    // patients at the same time; the same patient twice is told, not refused.
    await seen('the agenda of everyone', 'Semana siguiente', 'Agregar cita');
    const labelsOf = (prefix) =>
      evalInPage(
        `JSON.stringify([...document.querySelectorAll('button[aria-label^="${prefix} "]')].map((button) => button.getAttribute('aria-label')))`,
      ).then(JSON.parse);
    const addAt = async (professional, ...told) => {
      // Today's second slot: the first slot of the week is reserved further
      // down, and must not have been read before.
      await evalInPage(
        `(() => { const today = document.querySelector('th[aria-current=date]').textContent.trim(); document.querySelectorAll('button[aria-label^="Agregar cita ' + today + ' "]')[1].click(); })()`,
      );
      await until(
        settled(() => chooseOption('reserveProfessional', professional)),
        `the choice of ${professional}`,
      );
      await pick('patientSearch', 'Synthetic', 'Patient, Synthetic');
      await seen(`the reservation with ${professional}`, ...told);
      await click('Confirmar reserva');
      await until(
        settled(
          async () =>
            !(await text('Confirmar reserva')) &&
            (await labelsOf('Cancelar cita')).some((label) =>
              label.endsWith(`de Patient, Synthetic con ${professional}`),
            ),
        ),
        `the appointment with ${professional}`,
      );
    };
    await addAt('Práctica, Profesional', 'Confirmar reserva');
    await addAt(
      'Práctica, Segunda',
      'El paciente ya tiene una cita a esa hora con Práctica, Profesional.',
    );
    const together = await labelsOf('Cancelar cita');
    if (
      together.length !== 2 ||
      new Set(together.map((label) => label.split(' de ')[0])).size !== 1
    )
      throw new Error(`Not two appointments in a slot: ${together}`);
    const weekWidth = await atWidth(
      390,
      'document.documentElement.scrollWidth',
    );
    if (weekWidth > 390)
      throw new Error(`The agenda of everyone is ${weekWidth} wide`);
    // Everyone's agenda is a whole week, and a day picked opens its own.
    if (
      (await evalInPage(
        "document.querySelectorAll('table thead th').length",
      )) !== 8
    )
      throw new Error('The agenda of everyone is not a week');
    const shownDay = await evalInPage(
      "document.querySelector('[name=agendaDay]').value.split('-').reverse().join('-')",
    );
    const laterDay = new Date(Date.parse(shownDay) + 14 * 864e5)
      .toISOString()
      .slice(0, 10);
    await fill('agendaDay', laterDay);
    await until(
      settled(
        async () =>
          (await labelsOf('Cancelar cita')).length === 0 &&
          (
            await evalInPage(
              "document.querySelector('th[aria-current=date]')?.textContent ?? ''",
            )
          ).includes(`${laterDay.slice(8)}-${laterDay.slice(5, 7)}`),
      ),
      'the week of the day picked',
    );
    await click('Hoy');
    await until(
      settled(async () => (await labelsOf('Cancelar cita')).length === 2),
      'this week again with its appointments',
    );
    for (const label of together) {
      await evalInPage(
        `document.querySelector(${JSON.stringify(`button[aria-label="${label}"]`)}).click()`,
      );
      await seen('the question about one of two', '¿Cancelar la cita de');
      await click('Sí, cancelar la cita');
      await until(
        settled(async () => !(await labelsOf('Cancelar cita')).includes(label)),
        'one appointment less in the slot',
      );
    }
    await seen('the freed slot of everyone', 'Se liberó el horario del');
    await click('Ver su lista de espera');
    await seen(
      'the professional of the freed slot',
      'Práctica, Segunda',
      'Lista de espera',
    );
    if (await text('Administrar profesionales'))
      throw new Error('A student was offered to change the professionals');
    await chooseOption('agendaProfessional', 'Práctica, Profesional');
    await seen('the agenda', 'Semana siguiente', 'Lista de espera');
    const freeSlots = () =>
      evalInPage(
        'document.querySelectorAll(\'button[aria-label^="Reservar "]\').length',
      );
    const weekIsFree = (label) =>
      until(
        settled(async () => (await freeSlots()) === 140),
        label,
      );
    await weekIsFree('the free slots of the week');
    const slotName = await evalInPage(
      "document.querySelector('button[aria-label^=\"Reservar \"]').getAttribute('aria-label').slice('Reservar '.length)",
    );
    const press = (label) =>
      evalInPage(
        `document.querySelector(${JSON.stringify(`button[aria-label="${label}"]`)})?.click()`,
      );
    const hasLabel = (label) => hasSelector(`button[aria-label="${label}"]`);
    // Both panels open below the week: each must be brought into view and focus.
    const inFocus = (panel) =>
      evalInPage(
        `(() => { const found = document.querySelector('section[aria-label="${panel}"]'); if (!found || document.activeElement !== found) return false; const { top } = found.getBoundingClientRect(); return top >= 0 && top < window.innerHeight; })()`,
      );
    // What is booked at that time cannot be read: it is said, not left out.
    await evalInPage("window.__failPage = '/appointments?'");
    await press(`Reservar ${slotName}`);
    await seen(
      'the check that could not be made',
      'No se pudo revisar si el paciente ya tiene otra cita a esa hora.',
    );
    await evalInPage('window.__failPage = null');
    await click('Cerrar');
    // And nothing is confirmed while it is still being read.
    await evalInPage("window.__holdGet = '/appointments?'");
    await press(`Reservar ${slotName}`);
    await seen(
      'the reservation form',
      `Reservar ${slotName}`,
      'Buscar paciente por RUT o nombre',
    );
    await until(
      settled(() => inFocus('Reservar horario')),
      'the reservation form in view',
    );
    await pick('patientSearch', 'Synthetic', 'Patient, Synthetic');
    const confirmable = () =>
      evalInPage(
        "[...document.querySelectorAll('button')].find((x) => x.textContent.trim() === 'Confirmar reserva')?.disabled === false",
      );
    if (await confirmable())
      throw new Error('A reservation was offered before the check was made');
    await evalInPage('window.__holdGet = null');
    await until(settled(confirmable), 'the reservation checked');
    // Someone else takes the slot after this page read the week and before the
    // reservation arrives: the database refuses the second one.
    await evalInPage(`window.__rival = ${JSON.stringify(lovelaceId)}`);
    await click('Confirmar reserva');
    await until(
      settled(() => hasLabel(`Cancelar cita ${slotName}`)),
      'the week read again with the slot taken',
    );
    await seen('the taken slot message', 'Slot tomado', 'Lovelace, Ada');
    if (await hasLabel(`Reservar ${slotName}`))
      throw new Error('A taken slot still offered a reservation');
    if (
      !(await evalInPage(
        "[...document.querySelectorAll('button')].find((x) => x.textContent.trim() === 'Confirmar reserva')?.disabled === true",
      ))
    )
      throw new Error('A taken slot still offered to confirm a reservation');
    await click('Cerrar');
    // A patient waits for a slot of this professional.
    await click('Agregar paciente');
    await pick('waitlistPatientSearch', 'Synthetic', 'Patient, Synthetic');
    await click('Agregar a la lista');
    const removeWaiting = 'Quitar de la lista a Patient, Synthetic';
    await until(
      settled(() => hasSelector(`button[aria-label="${removeWaiting}"]`)),
      'the patient on the waitlist',
    );
    // Declining the question leaves the appointment; accepting it frees the slot.
    await press(`Cancelar cita ${slotName}`);
    await seen(
      'the cancellation question',
      '¿Cancelar la cita de Lovelace, Ada',
    );
    await until(
      settled(() => inFocus('Confirmar cancelación')),
      'the cancellation question in view',
    );
    await click('No, volver');
    await until(
      settled(async () => !(await text('¿Cancelar la cita de'))),
      'the cancellation question closed',
    );
    if (!(await hasLabel(`Cancelar cita ${slotName}`)))
      throw new Error('Declining the cancellation freed the slot');
    await press(`Cancelar cita ${slotName}`);
    await seen('the cancellation question again', '¿Cancelar la cita de');
    await click('Sí, cancelar la cita');
    await until(
      settled(() => hasLabel(`Reservar ${slotName}`)),
      'the slot freed by the cancellation',
    );
    await seen(
      'who can take the freed slot',
      'Se liberó el horario del',
      'En lista de espera: Patient, Synthetic.',
    );
    await press(removeWaiting);
    await seen('the empty waitlist', 'Nadie está en lista de espera.');
    if (await text('No se pudo confirmar si el paciente salió de la lista'))
      throw new Error('A successful removal reported a failure');
    // A cancelled slot can be reserved again, and the reservation shows the patient.
    await press(`Reservar ${slotName}`);
    await pick('patientSearch', 'Synthetic', 'Patient, Synthetic');
    await click('Confirmar reserva');
    await until(
      settled(
        async () =>
          (await hasLabel(`Cancelar cita ${slotName}`)) &&
          !(await text('Confirmar reserva')),
      ),
      'the reservation shown and its form closed',
    );
    await seen('the reserved patient', 'Patient, Synthetic');
    // A slot that is over says so and can still be reserved; the first slot of
    // the next week is always to come, and that of the last one always over.
    const toldPast = async (label) => {
      await evalInPage(
        'document.querySelector(\'button[aria-label^="Reservar "]\').click()',
      );
      await seen(label, 'Buscar paciente por RUT o nombre');
      const told = await text('Este horario ya pasó. Puedes reservarlo igual.');
      await click('Cerrar');
      return told;
    };
    await click('Semana siguiente');
    await weekIsFree('the next week without appointments');
    if (await text('Patient, Synthetic'))
      throw new Error("The next week showed this week's appointment");
    if (await toldPast('the form of a slot to come'))
      throw new Error('A slot to come was told as past');
    await click('Semana anterior');
    await seen('the first week again', 'Patient, Synthetic');
    await click('Semana anterior');
    await weekIsFree('the last week without appointments');
    if (!(await toldPast('the form of a past slot')))
      throw new Error('A past slot was not told');
    await click('Semana siguiente');
    await seen('this week again', 'Patient, Synthetic');
    // The patient selected on the patients page is offered, not chosen.
    await clickLink('Pacientes');
    await until(
      settled(() => hasSelector('main [name=search]')),
      'the patients page to select one',
    );
    await click('Buscar paciente');
    await fill('search', 'Synthetic');
    await until(
      settled(() =>
        evalInPage(
          "document.querySelectorAll('main ul li').length === 1 && document.querySelector('main ul li').innerText.includes('Patient, Synthetic')",
        ),
      ),
      'the patient to select',
    );
    await click('Seleccionar');
    await seen('the active patient', 'Paciente activo: Patient, Synthetic');
    await clickLink('Agenda');
    await seen('the agenda of the active patient', 'Semana siguiente');
    await chooseOption('agendaProfessional', 'Práctica, Profesional');
    await seen('the week of the active patient', 'Semana siguiente');
    const offeredActive = async (label) => {
      await seen(
        label,
        'Usar el paciente activo: Patient, Synthetic',
        'Buscar paciente por RUT o nombre',
      );
      if (await text('Cambiar paciente'))
        throw new Error(`The active patient was chosen by itself: ${label}`);
    };
    await until(
      settled(() => hasSelector('button[aria-label^="Reservar "]')),
      'a free slot for the active patient',
    );
    await evalInPage(
      'document.querySelector(\'button[aria-label^="Reservar "]\').click()',
    );
    await offeredActive('the reservation');
    await click('Cerrar');
    await click('Agregar paciente');
    await offeredActive('the waitlist');
    await click('Cerrar');
    await dev.call('Page.navigate', { url: `${origin}/app/agenda` }, id);
    await until(
      settled(() =>
        chooseOption('agendaProfessional', 'Práctica, Profesional'),
      ),
      'the professionals after reloading the agenda',
    );
    await until(
      settled(
        async () =>
          (await text('Patient, Synthetic')) &&
          (await hasLabel(`Cancelar cita ${slotName}`)),
      ),
      'the reservation read again after reloading the agenda',
    );
    // The pharmacy: a student receives stock, loses the answer, sends it again
    // without receiving twice, and finds the lot in the stock.
    browserStage = 'pharmacy';
    // A long article name must not push a form past the edge of a phone.
    const fitsPhone = async (name, form) => {
      const chosen = await evalInPage(
        `document.querySelector('[name="${name}"]').value`,
      );
      await longMatch(name);
      const width = await atWidth(390, 'document.documentElement.scrollWidth');
      await pick(name, chosen, chosen);
      if (width > 390) throw new Error(`The ${form} form is ${width} wide`);
    };
    await dev.call('Page.navigate', { url: `${origin}/app/pharmacy` }, id);
    await until(
      settled(
        async () =>
          (await text('Stock por artículo')) && (await text('E2E-LOT')),
      ),
      'the stock of the pharmacy',
    );
    await clickLink('Recepciones');
    await until(
      settled(() => text('Todavía no hay recepciones.')),
      'the empty list of receptions',
    );
    await click('Nueva recepción');
    await until(
      settled(() => chooseOption('warehouseId', 'Bodega de farmacia')),
      'the warehouses of the reception form',
    );
    await fill('originName', 'Proveedor de práctica');
    await fill('documentNumber', 'F-E2E-1');
    await pick('medicationId-0', 'Paracetamol 500 mg', 'Paracetamol 500 mg');
    await fitsPhone('medicationId-0', 'reception');
    await fill('lotNumber-0', 'E2E-RECIBIDO');
    await fill('expirationDate-0', '2099-12-31');
    await fill('quantity-0', '7');
    await fill('unitPrice-0', '150');
    await click('Revisar recepción');
    await until(
      settled(
        async () =>
          (await text('Revisa antes de confirmar')) &&
          (await text('31-12-2099')) &&
          (await text('$1.050')),
      ),
      'the reception to confirm',
    );
    await evalInPage("window.__loseAnswer = '/receptions'");
    await click('Confirmar recepción');
    await until(
      settled(() =>
        text('No se pudo confirmar si la recepción quedó registrada.'),
      ),
      'the unconfirmed reception',
    );
    await click('Confirmar recepción');
    await until(
      settled(
        async () =>
          (await text('Recepción N.º 1 registrada.')) &&
          (await text('Factura F-E2E-1')) &&
          (await text('$1.050')),
      ),
      'the reception registered once',
    );
    await click('Ver');
    await until(
      settled(() => text('Origen: Institución, Proveedor de práctica')),
      'the opened reception',
    );
    await printed(
      'Imprimir recepción',
      'Recepción de artículos',
      'E2E-RECIBIDO',
      '$1.050',
      'IVA (19%)',
      '$200',
      '$1.250',
    );
    await clickLink('Stock');
    await until(
      settled(() => text('E2E-RECIBIDO')),
      'the received lot in the stock',
    );
    const received = await evalInPage(
      "JSON.stringify([...document.querySelectorAll('tr')].filter((row) => row.textContent.includes('E2E-RECIBIDO')).map((row) => row.children[3].textContent))",
    );
    if (received !== '["7"]')
      throw new Error(`The stock was not received exactly once: ${received}`);
    // Movements: a lot about to expire is alerted, and a student records a
    // waste, loses the answer and sends it again without taking units twice.
    const soon = await evalInPage(`(async () => {
      const articles = (await (await fetch('/articles', { credentials: 'same-origin' })).json()).data;
      const expirationDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Santiago' }).format(Date.now() + 30 * 86400000);
      const response = await fetch('/receptions', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json', 'x-nina-csrf-protection': '1' },
        body: JSON.stringify({
          eventId: crypto.randomUUID(),
          warehouseId: '00000000-0000-4000-8000-000000000001',
          originType: 'INSTITUTION',
          originName: 'Proveedor de práctica',
          documentType: 'NONE',
          reason: 'PURCHASE',
          lines: [{ medicationId: articles.find((article) => article.code === 'E2E-PARACETAMOL').id, lotNumber: 'E2E-CORTO', expirationDate, quantity: 5, unitPrice: 1 }],
        }),
      });
      return response.status;
    })()`);
    if (soon !== 201)
      throw new Error(`The lot about to expire was not received: ${soon}`);
    await clickLink('Movimientos');
    await until(
      settled(
        async () =>
          (await text('Lotes vencidos y por vencer')) &&
          (await text('E2E-CORTO')) &&
          (await text('Vence en')) &&
          (await text('Todavía no hay movimientos.')),
      ),
      'the expiry alert and the empty list of movements',
    );
    await click('Nuevo movimiento');
    await until(
      settled(() => chooseOption('originWarehouseId', 'Bodega de farmacia')),
      'the warehouses of the movement form',
    );
    await fill('movementType', 'WASTE');
    await fill('movementReason', 'DAMAGED');
    await pick('batchId-0', 'E2E-RECIBIDO', 'E2E-RECIBIDO');
    await fitsPhone('batchId-0', 'movement');
    const typed = () =>
      evalInPage(`document.querySelector('[name=movementQuantity-0]').value`);
    await fill('movementQuantity-0', '100');
    if ((await typed()) !== '7')
      throw new Error(`The quantity was not lowered: ${await typed()}`);
    await fill('movementQuantity-0', '2');
    await click('Revisar movimiento');
    await until(
      settled(
        async () =>
          (await text('Revisa antes de confirmar')) &&
          (await text('Motivo: Deterioro')) &&
          (await text('E2E-RECIBIDO')),
      ),
      'the movement to confirm',
    );
    await evalInPage("window.__loseAnswer = '/movements'");
    await click('Confirmar movimiento');
    await until(
      settled(() =>
        text('No se pudo confirmar si el movimiento quedó registrado.'),
      ),
      'the unconfirmed movement',
    );
    // The lists are still being read again: until then it says "Registrando…".
    await until(
      settled(() =>
        evalInPage(
          "[...document.querySelectorAll('button')].some((button) => button.textContent.trim() === 'Confirmar movimiento' && !button.disabled)",
        ),
      ),
      'the movement ready to be confirmed again',
    );
    await click('Confirmar movimiento');
    await until(
      settled(
        async () =>
          (await text('Movimiento N.º 1 registrado.')) &&
          (await text('Vigente')),
      ),
      'the movement registered once',
    );
    await fill('filterType', 'LOAN');
    await until(
      settled(() => text('No hay movimientos con esos filtros.')),
      'the filtered list',
    );
    await fill('filterType', '');
    await fill('filterTo', '0020-12-31');
    await until(
      settled(() => text('no se está usando para filtrar')),
      'a date the search does not take',
    );
    await fill('filterTo', '');
    const openButton = 'button[aria-label="Ver el movimiento 1"]';
    const openFirst = () =>
      evalInPage(
        `document.querySelector(${JSON.stringify(openButton)}).click()`,
      );
    await until(
      settled(() => hasSelector(openButton)),
      'the movement listed again',
    );
    await openFirst();
    await until(
      settled(
        async () =>
          (await text('Movimiento N.º 1 ·')) &&
          (await text('Motivo: Deterioro')),
      ),
      'the opened movement',
    );
    await printed(
      'Imprimir movimiento',
      'Movimiento de artículos',
      'Registrar Mermas',
      'Deterioro',
      'E2E-RECIBIDO',
    );
    if (await text('Anular movimiento'))
      throw new Error('A student was offered to annul a movement');
    const receivedUnits = () =>
      evalInPage(
        "JSON.stringify([...document.querySelectorAll('tr')].filter((row) => row.textContent.includes('E2E-RECIBIDO')).map((row) => row.children[3].textContent))",
      );
    await clickLink('Stock');
    await until(
      settled(async () => (await receivedUnits()) === '["5"]'),
      'the stock without the wasted units, taken once',
    );
    // A movement whose answer was lost is asked about before another one, so
    // typing it again, once its lot has fewer units, never takes them twice.
    await clickLink('Movimientos');
    await until(
      settled(() => hasSelector(openButton)),
      'the movements before the next one',
    );
    await click('Nuevo movimiento');
    await until(
      settled(() => chooseOption('originWarehouseId', 'Bodega de farmacia')),
      'the warehouses of the next movement',
    );
    await fill('movementType', 'WASTE');
    await fill('movementReason', 'DAMAGED');
    await pick('batchId-0', 'E2E-CORTO', 'E2E-CORTO');
    // Three of its five units: the two left are fewer than the three asked.
    await fill('movementQuantity-0', '3');
    await click('Revisar movimiento');
    await until(
      settled(() => text('Revisa antes de confirmar')),
      'the movement of the short lot to confirm',
    );
    await evalInPage("window.__loseAnswer = '/movements'");
    await click('Confirmar movimiento');
    await until(
      settled(() =>
        text('No se pudo confirmar si el movimiento quedó registrado.'),
      ),
      'the unconfirmed movement of the short lot',
    );
    if (await text('Volver a editar'))
      throw new Error('An unconfirmed movement could be edited and sent anew');
    await click('Cerrar');
    await click('Revisar el movimiento sin confirmar');
    await click('Confirmar movimiento');
    const listedMovements = () =>
      evalInPage(
        `document.querySelectorAll('button[aria-label^="Ver el movimiento"]').length`,
      );
    await until(
      settled(
        async () =>
          (await text('Movimiento N.º 2 registrado.')) &&
          (await listedMovements()) === 2,
      ),
      'the unconfirmed movement recorded once',
    );
    // A student reads the catalog and the warehouses, without forms to change them.
    await clickLink('Catálogo y bodegas');
    await until(
      settled(
        async () =>
          (await text(
            'Solo administradores e instructores pueden modificar el catálogo y las bodegas.',
          )) &&
          (await text('E2E-PARACETAMOL')) &&
          (await text('FARMACIA')),
      ),
      'the read-only catalog of a student',
    );
    const offered = await evalInPage(
      "JSON.stringify([...document.querySelectorAll('button')].map((button) => button.textContent.trim()).filter((label) => ['Nuevo artículo', 'Nueva bodega', 'Editar'].includes(label)))",
    );
    if (offered !== '[]')
      throw new Error(`A student was offered catalog changes: ${offered}`);
    if (
      !(await sessionCookies()).some(
        (cookie) => cookie.httpOnly && cookie.secure,
      )
    )
      throw new Error('The shell sign-in set no secure session cookie');
    if (
      await evalInPage(
        `JSON.stringify({...localStorage, ...sessionStorage}).includes(${JSON.stringify(password)})`,
      )
    )
      throw new Error('Credentials were stored');
    await click('Cerrar sesión');
    await until(
      () => hasSelector('[name=username]'),
      'the shell sign-in form after logout',
    );
    if ((await sessionCookies()).length > 0)
      throw new Error('Session cookies remain after the shell logout');
    if ((await text('Agenda')) || (await text('Pacientes')))
      throw new Error('Application pages remain visible after logout');
    await dev.call('Page.navigate', { url: `${origin}/app/agenda` }, id);
    await until(
      settled(() => hasSelector('[name=username]')),
      'the sign-in form after reloading a page',
    );
    // An instructor changes the pharmacy catalog through the forms.
    browserStage = 'pharmacy';
    await dev.call(
      'Page.navigate',
      { url: `${origin}/app/pharmacy?view=catalog` },
      id,
    );
    await until(
      settled(() => hasSelector('[name=username]')),
      'the sign-in form of the catalog',
    );
    await fill('username', process.env.NINA_SIMULATION_INSTRUCTOR_USERNAME);
    await fill('password', password);
    await click('Ingresar');
    const rowOf = (code) =>
      evalInPage(
        `[...document.querySelectorAll('tr')].find((row) => row.children[0]?.textContent === ${JSON.stringify(code)})?.textContent ?? ''`,
      );
    const toggle = (name) =>
      evalInPage(`document.querySelector('[name=${name}]')?.click()`);
    await until(
      settled(async () => (await rowOf('FARMACIA')).includes('Dispensa')),
      'the catalog of an instructor',
    );
    await click('Nueva bodega');
    await fill('warehouseCode', 'e2e-sur');
    await fill('warehouseName', 'Bodega sur');
    await toggle('storageOnly');
    await click('Guardar');
    await until(
      settled(async () =>
        (await rowOf('E2E-SUR')).includes('Solo almacenamiento'),
      ),
      'the new warehouse',
    );
    const newSupply = async () => {
      await click('Nuevo artículo');
      await fill('articleCode', 'e2e-guante');
      await fill('articleName', 'Guante de práctica');
      await fill('articleStrength', 'talla M');
      await fill('articleKind', 'SUPPLY');
      await click('Guardar');
    };
    await newSupply();
    await until(
      settled(async () => {
        const row = await rowOf('E2E-GUANTE');
        return row.includes('Insumo') && row.includes('talla M');
      }),
      'the new article',
    );
    await newSupply();
    await until(
      settled(() => text('Ya existe un artículo con ese código.')),
      'the refused article code',
    );
    await click('Cancelar');
    await evalInPage(
      `document.querySelector('button[aria-label="Editar Guante de práctica talla M"]')?.click()`,
    );
    await toggle('articleActive');
    await click('Guardar');
    await until(
      settled(async () => (await rowOf('E2E-GUANTE')).includes('Inactivo')),
      'the deactivated article',
    );
    // Someone else changes an article while its form is open: saving sends only
    // what was changed here, and undoes nothing.
    const storedGlove = async (patch) =>
      evalInPage(`(async () => {
        const read = async () => (await (await fetch('/articles', { credentials: 'same-origin' })).json()).data.find((article) => article.code === 'E2E-GUANTE');
        const patch = ${JSON.stringify(patch ?? null)};
        if (patch) await fetch('/articles/' + (await read()).id, {
          method: 'PATCH',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json', 'x-nina-csrf-protection': '1' },
          body: JSON.stringify(patch),
        });
        const { name, minimumStock, criticalStock } = await read();
        return JSON.stringify([name, minimumStock, criticalStock]);
      })()`);
    await evalInPage(
      `document.querySelector('button[aria-label="Editar Guante de práctica talla M"]')?.click()`,
    );
    await until(
      settled(() => hasSelector('[name=minimumStock]')),
      'the form of the article about to change',
    );
    await storedGlove({ name: 'Guante renombrado', minimumStock: 8 });
    // The window gets the focus back, and the catalog is read again.
    await evalInPage("window.dispatchEvent(new Event('visibilitychange'))");
    await until(
      settled(() => text('Editar Guante renombrado')),
      'the article read again under the open form',
    );
    await fill('criticalStock', '3');
    await click('Guardar');
    await until(
      settled(async () => !(await hasSelector('[name=minimumStock]'))),
      'the save over a changed article',
    );
    const gloveNow = await storedGlove();
    if (gloveNow !== JSON.stringify(['Guante renombrado', 8, 3]))
      throw new Error(`Saving undid a change made meanwhile: ${gloveNow}`);
    // A stock level set in the catalog marks the article in the stock.
    const levelled = 'Paracetamol 500 mg (práctica)';
    await evalInPage(
      `document.querySelector(${JSON.stringify(`button[aria-label="Editar ${levelled}"]`)})?.click()`,
    );
    await until(
      settled(() => fill('minimumStock', '100000')),
      'the article form with its levels',
    );
    await toggle('renalPrecaution');
    // These two are only read by the patient reports, further down.
    await toggle('sentinel');
    await toggle('controlled');
    await click('Guardar');
    await until(
      settled(async () => !(await hasSelector('[name=minimumStock]'))),
      'the saved stock level',
    );
    await until(
      settled(async () =>
        (await rowOf('E2E-PARACETAMOL')).includes('Precaución renal'),
      ),
      'the marked article in the catalog',
    );
    // The mark is read as it is now, so what a student wrote before it is warned
    // of, where it is dispatched and in the form that copies it.
    await dev.call(
      'Page.navigate',
      {
        url: `${origin}/app/pharmacy?view=dispatch&prescription=${toDispatch.id}`,
      },
      id,
    );
    await seen(
      'the renal warning where it is dispatched',
      'Con problemas renales',
      `Precaución renal: ${levelled}.`,
    );
    await click('Copiar receta');
    await until(
      settled(
        async () =>
          (await evalInPage(
            `(() => { const form = document.querySelector('form[aria-label="Receta en papel"]'); return form ? [form.querySelector('[name=renal-impairment]').checked, form.querySelector('[role=status]')?.textContent].join() : ''; })()`,
          )) === `true,Precaución renal: ${levelled}.`,
      ),
      'the warning while it is written again',
    );
    await clickLink('Stock');
    await until(
      settled(
        async () =>
          (await text('Mínimo: 100000')) && (await text('Bajo el mínimo')),
      ),
      'the article below its minimum',
    );
    await toggle('stockAlertsOnly');
    await until(
      settled(
        async () =>
          (await evalInPage(
            "JSON.stringify([...document.querySelectorAll('li > h3')].map((heading) => heading.textContent))",
          )) === JSON.stringify([levelled]),
      ),
      'only the marked articles',
    );
    // An instructor annuls the movement, and the units come back.
    await clickLink('Movimientos');
    await until(
      settled(() => hasSelector(openButton)),
      'the movements of an instructor',
    );
    await openFirst();
    await until(
      settled(() => text('Anular movimiento')),
      'the movement an instructor can annul',
    );
    await click('Anular movimiento');
    await fill('annulmentReason', 'Registro equivocado');
    await click('Confirmar anulación');
    await until(
      settled(
        async () =>
          (await text('Anulado el')) &&
          (await text('Motivo: Registro equivocado')),
      ),
      'the annulled movement',
    );
    await clickLink('Stock');
    await until(
      settled(async () => (await receivedUnits()) === '["7"]'),
      'the units back in their lot',
    );
    // The history of an article, reached from its stock: every record of the
    // lot, and a balance that each line continues from the one before it.
    const openHistory = (lot) =>
      evalInPage(
        `[...document.querySelectorAll('li')].find((item) => item.querySelector('h3') && item.textContent.includes(${JSON.stringify(lot)})).querySelector('a[aria-label^="Ver el historial"]').click()`,
      );
    /** `[detail, entry, exit, balance]` of each line, newest first. */
    const historyRows = async () =>
      JSON.parse(
        await evalInPage(
          "JSON.stringify([...document.querySelectorAll('tbody tr')].map((row) => [1, 5, 6, 7].map((cell) => row.children[cell]?.textContent)))",
        ),
      );
    await openHistory('E2E-RECIBIDO');
    await until(
      settled(async () => await text('Saldo inicial')),
      'the history of the article',
    );
    await fill('historyLot', 'E2E-RECIBIDO');
    const wasted = JSON.stringify([
      ['Anulación: Registrar Mermas N.º 1', '2', '', '7'],
      ['Registrar Mermas N.º 1', '', '2', '5'],
      ['Recepción', '7', '', '7'],
      ['Saldo inicial', '', '', '0'],
    ]);
    const receivedLines = async () =>
      JSON.stringify(
        (await historyRows()).map(([detail, ...units]) => [
          detail.replace(/^Recepción N\.º \d+$/, 'Recepción'),
          ...units,
        ]),
      );
    await until(
      settled(async () => (await receivedLines()) === wasted),
      'the reception, the waste and its annulment with their balances',
    );
    const ledgerFile = await exported();
    if (
      !/^historial-E2E-PARACETAMOL-\d{4}-\d{2}-\d{2}\.csv$/.test(
        ledgerFile.name,
      ) ||
      ledgerFile.lines.length !== 5 ||
      ledgerFile.lines[0] !==
        '"Fecha";"Detalle";"Bodega";"Lote";"Vencimiento";"Entrada";"Salida";"Saldo"'
    )
      throw new Error(
        `Wrong export of the history: ${JSON.stringify(ledgerFile)}`,
      );
    await fill('historyTo', '2000-01-01');
    await until(
      settled(
        async () =>
          JSON.stringify(await historyRows()) ===
          JSON.stringify([['Saldo inicial', '', '', '0']]),
      ),
      'no line before the first record',
    );
    await clickLink('Stock');
    await until(
      settled(() => text('E2E-LOT')),
      'the stock before the next history',
    );
    await openHistory('E2E-LOT');
    await until(
      settled(async () => await text('Saldo inicial')),
      'the history of the dispatched article',
    );
    await fill('historyLot', 'E2E-LOT');
    // Twenty units stored by SQL, so no record explains them, then dispatches.
    await until(
      settled(async () => {
        const rows = await historyRows();
        const continues = rows
          .slice(0, -1)
          .every(
            ([, entry, exit, balance], at) =>
              Number(balance) ===
              Number(rows[at + 1][3]) + Number(entry) - Number(exit),
          );
        return (
          rows.length > 1 &&
          continues &&
          rows.at(-1)[0] === 'Saldo inicial' &&
          rows.at(-1)[3] === '20' &&
          rows.some(([detail]) =>
            detail.startsWith('Despacho de la receta N.º'),
          ) &&
          (await hasSelector('tbody a[href*="view=dispatch&prescription="]'))
        );
      }),
      'the dispatches over the unrecorded stock',
    );
    // An order to the central warehouse: proposed from the article under its
    // minimum, saved once although an answer is lost, edited, sent, annulled;
    // later ones are dispatched and received, or rejected.
    await clickLink('Pedidos');
    await until(
      settled(() => text('Todavía no hay pedidos.')),
      'the empty list of orders',
    );
    await click('Nuevo pedido');
    await until(
      settled(() => chooseOption('warehouseId', 'Bodega de farmacia')),
      'the form of a new order',
    );
    await click('Obtener pedido');
    const proposal = `[aria-label="Pedir ${levelled}"]`;
    await until(
      settled(async () => await hasSelector(proposal)),
      'the article under its minimum proposed',
    );
    // [minimum, critical, available, need] of the proposed article.
    const [minimum, , available, need] = JSON.parse(
      await evalInPage(
        `JSON.stringify([...document.querySelector(${JSON.stringify(proposal)}).closest('tr').children].slice(2, 6).map((cell) => Number(cell.textContent)))`,
      ),
    );
    if (minimum !== 100000 || need !== minimum - available)
      throw new Error(
        `The need should be the minimum less the stock: ${JSON.stringify([minimum, available, need])}`,
      );
    await click('Añadir al pedido');
    await until(
      settled(async () => !(await hasSelector(proposal))),
      'the proposed lines in the order',
    );
    const orderedQuantities = JSON.parse(
      await evalInPage(
        `JSON.stringify([...document.querySelectorAll('[name^="quantity-"]')].map((input) => input.value))`,
      ),
    );
    if (!orderedQuantities.includes(String(need)))
      throw new Error(
        `The need was not added: ${JSON.stringify(orderedQuantities)}`,
      );
    await evalInPage("window.__loseAnswer = '/orders'");
    await click('Guardar pedido');
    await until(
      settled(() => text('No se pudo confirmar si el cambio quedó guardado.')),
      'the unconfirmed order explained',
    );
    await click('Guardar pedido');
    const listedOrders = () =>
      evalInPage(
        "[...document.querySelectorAll('table')].find((table) => table.caption?.textContent === 'Pedidos registrados')?.tBodies[0].rows.length ?? 0",
      );
    await until(
      settled(
        async () =>
          (await text('Pedido N.º 1 guardado.')) &&
          (await text('Pedido N.º 1 · Nueva')) &&
          (await listedOrders()) === 1,
      ),
      'the unconfirmed order saved once',
    );
    await click('Editar pedido');
    await until(
      settled(async () => await hasSelector('[name=quantity-0]')),
      'the saved order in its form',
    );
    await fill('quantity-0', '3');
    await fill('priority', 'URGENT');
    await fill('note', 'Pedido de prueba');
    await click('Guardar pedido');
    /** The quantity of the first article of the open order. */
    const orderedUnits = () =>
      evalInPage(
        "[...document.querySelectorAll('table')].find((table) => table.caption?.textContent === 'Artículos pedidos')?.tBodies[0].rows[0].cells[2].textContent",
      );
    await until(
      settled(
        async () =>
          (await text('Prioridad: Urgente')) &&
          (await text('Observación: Pedido de prueba')) &&
          (await orderedUnits()) === '3',
      ),
      'the edited order',
    );
    await click('Enviar solicitud');
    await click('Confirmar envío');
    await until(
      settled(
        async () =>
          (await text('Pedido N.º 1 · En espera despacho')) &&
          (await text('Enviado el')) &&
          !(await text('Editar pedido')) &&
          !(await text('Confirmar envío')) &&
          (await text('Anular pedido')),
      ),
      'the order waiting for its dispatch',
    );
    await click('Anular pedido');
    // On a narrow screen the locked fields stay inside their form: a fieldset
    // is as wide as its content unless told otherwise.
    if (
      !(await atWidth(
        360,
        `(() => {
          const form = document.querySelector('[name=annulmentNote]').closest('form');
          return form.scrollWidth <= form.clientWidth;
        })()`,
      ))
    )
      throw new Error('The annulment spills out of its box on a narrow screen');
    await fill('annulmentReason', 'TYPING_ERROR');
    await click('Confirmar anulación');
    await until(
      settled(
        async () =>
          (await text('Pedido N.º 1 · Anulada')) &&
          (await text('Motivo: Anulado por error de digitación')),
      ),
      'the annulled order',
    );
    // The preliminary lives inside the order form: Enter in it must not save
    // the order without what is still being picked.
    await click('Cerrar');
    await click('Nuevo pedido');
    await until(
      settled(() => chooseOption('warehouseId', 'Bodega de farmacia')),
      'the form of a second order',
    );
    await pick('medicationId-0', levelled, levelled);
    await fitsPhone('medicationId-0', 'order');
    await fill('quantity-0', '4');
    const preliminary = `[aria-label="Cantidad a solicitar de ${levelled}"]`;
    await click('Obtener pedido');
    await until(
      settled(async () => await hasSelector(preliminary)),
      'the preliminary of the second order',
    );
    if (
      !(await atWidth(
        360,
        `(() => {
          const section = document.querySelector('[aria-label="Pedido preliminar"]');
          return section.getBoundingClientRect().right <= section.closest('form').getBoundingClientRect().right;
        })()`,
      ))
    )
      throw new Error('The preliminary crosses its form on a narrow screen');
    await evalInPage(
      `document.querySelector(${JSON.stringify(preliminary)}).focus()`,
    );
    const enter = { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 };
    await dev.call(
      'Input.dispatchKeyEvent',
      { ...enter, type: 'keyDown', text: '\r' },
      id,
    );
    await dev.call('Input.dispatchKeyEvent', { ...enter, type: 'keyUp' }, id);
    await delay(1500);
    if (
      !(await hasSelector(preliminary)) ||
      (await text('Pedido N.º 2 guardado.'))
    )
      throw new Error('Enter in the preliminary saved the order without it');
    await click('Cerrar el preliminar');
    // Nothing can be typed while the order is being saved, so nothing typed is
    // dropped by the save that is already on its way.
    await evalInPage('window.__holdOrders = true');
    await click('Guardar pedido');
    await until(
      settled(() => text('Guardando…')),
      'the second order being saved',
    );
    if (
      !(await evalInPage(
        "document.querySelector('[name=quantity-0]').matches(':disabled, [readonly]')",
      ))
    )
      throw new Error('The order can be changed while it is being saved');
    await evalInPage('window.__holdOrders = false');
    await until(
      settled(() => text('Pedido N.º 2 guardado.')),
      'the second order saved',
    );
    // The central warehouse sends less than asked, and pharmacy receives it:
    // the units count only once they are received.
    const availableUnits = () =>
      evalInPage(
        `fetch('/stock', { credentials: 'same-origin' }).then((response) => response.json()).then((body) => body.data.find((entry) => entry.article.code === 'E2E-PARACETAMOL').available)`,
      );
    const sendOrder = async (number) => {
      await click('Enviar solicitud');
      await click('Confirmar envío');
      await until(
        settled(() => text(`Pedido N.º ${number} · En espera despacho`)),
        `order ${number} waiting for its dispatch`,
      );
    };
    await until(
      settled(() => text('Enviar solicitud')),
      'the second order open',
    );
    await sendOrder(2);
    const beforeSupply = await availableUnits();
    await click('Despachar pedido');
    await until(
      settled(() => hasSelector('[name=lotNumber-0]')),
      'the dispatch form',
    );
    await fill('lotNumber-0', 'E2E-PEDIDO');
    await fill('expirationDate-0', '2035-12-31');
    await fill('quantity-0', '3');
    await fill('unitPrice-0', '150');
    const fits = (label) =>
      atWidth(
        360,
        `(() => {
          const box = document.querySelector('[aria-label="${label}"]');
          return box.scrollWidth <= box.clientWidth;
        })()`,
      );
    if (!(await fits('Despachar pedido')))
      throw new Error('The dispatch spills out of its box on a narrow screen');
    await click('Revisar despacho');
    await until(
      settled(
        async () =>
          (await text('Quedará como Despacho parcial')) &&
          (await text('E2E-PEDIDO')) &&
          (await text('31-12-2035')),
      ),
      'the dispatch to review',
    );
    await click('Confirmar despacho');
    await until(
      settled(
        async () =>
          (await text('Pedido N.º 2 · Despacho parcial')) &&
          (await text('Despachado el')) &&
          (await text('Recepcionar pedido')) &&
          !(await text('Anular pedido')),
      ),
      'the dispatched order',
    );
    if ((await availableUnits()) !== beforeSupply)
      throw new Error('A dispatch changed the stock before being received');
    await click('Recepcionar pedido');
    await until(
      settled(() => hasSelector('[name=documentNumber]')),
      'the reception of the order',
    );
    if (!(await fits('Recepcionar pedido')))
      throw new Error('The reception spills out of its box on a narrow screen');
    const lotTables = await evalInPage(
      "[...document.querySelectorAll('table')].filter((table) => table.textContent.includes('E2E-PEDIDO')).length",
    );
    if (lotTables !== 1)
      throw new Error(`The received lots are listed ${lotTables} times`);
    await fill('documentNumber', 'GUIA-E2E-1');
    await click('Confirmar recepción');
    await until(
      settled(() => text('Elige el motivo de la recepción.')),
      'the reception without a reason refused',
    );
    await fill('reason', 'PURCHASE');
    await click('Confirmar recepción');
    await until(
      settled(
        async () =>
          (await text('Pedido N.º 2 · Recepción completada')) &&
          (await text('Recepción N.º')) &&
          (await text('GUIA-E2E-1')) &&
          !(await text('Recepcionar pedido')),
      ),
      'the received order',
    );
    await printed(
      'Imprimir solicitud',
      'Solicitud de pedido',
      'Recepción completada',
    );
    await printed(
      'Imprimir guía de despacho',
      'Guía de despacho',
      'Bodega Central',
      'Precio total',
    );
    if ((await availableUnits()) !== beforeSupply + 3)
      throw new Error('The received units are not in the stock');
    // A third order waits while its article is deactivated: it is not
    // dispatched, and a student is not offered to answer it.
    await click('Cerrar');
    await click('Nuevo pedido');
    await until(
      settled(() => chooseOption('warehouseId', 'Bodega de farmacia')),
      'the form of a third order',
    );
    await pick('medicationId-0', levelled, levelled);
    await fill('quantity-0', '2');
    await click('Guardar pedido');
    await until(
      settled(() => text('Pedido N.º 3 guardado.')),
      'the third order saved',
    );
    await sendOrder(3);
    const setLevelledActive = (isActive) =>
      evalInPage(`(async () => {
        const articles = (await (await fetch('/articles', { credentials: 'same-origin' })).json()).data;
        const { id } = articles.find((article) => article.code === 'E2E-PARACETAMOL');
        const response = await fetch('/articles/' + id, {
          method: 'PATCH',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json', 'x-nina-csrf-protection': '1' },
          body: JSON.stringify({ isActive: ${isActive} }),
        });
        return response.ok;
      })()`);
    if (!(await setLevelledActive(false)))
      throw new Error('The article could not be deactivated');
    await click('Despachar pedido');
    await until(
      settled(() => hasSelector('[name=lotNumber-0]')),
      'the dispatch of the third order',
    );
    await fill('lotNumber-0', 'E2E-PEDIDO');
    await fill('expirationDate-0', '2035-12-31');
    await fill('unitPrice-0', '150');
    await click('Revisar despacho');
    await click('Confirmar despacho');
    await until(
      settled(() => text('La bodega o un artículo del pedido está inactivo.')),
      'the dispatch of an inactive article refused',
    );
    if (!(await setLevelledActive(true)))
      throw new Error('The article could not be reactivated');
    const openOrder = async (number) => {
      await until(
        settled(() =>
          hasSelector(`button[aria-label="Ver el pedido ${number}"]`),
        ),
        `order ${number} listed`,
      );
      await evalInPage(
        `document.querySelector('button[aria-label="Ver el pedido ${number}"]').click()`,
      );
    };
    const signInToOrders = async (account) => {
      await click('Cerrar sesión');
      await until(
        settled(() => hasSelector('[name=username]')),
        'the sign-in form after logging out of the orders',
      );
      await dev.call(
        'Page.navigate',
        { url: `${origin}/app/pharmacy?view=orders` },
        id,
      );
      await until(
        settled(() => hasSelector('[name=username]')),
        'the sign-in form of the orders',
      );
      await fill('username', account);
      await fill('password', password);
      await click('Ingresar');
      await openOrder(3);
      await until(
        settled(() => text('Pedido N.º 3 · En espera despacho')),
        'the waiting order open',
      );
    };
    await signInToOrders(username);
    await until(
      settled(() => text('Anular pedido')),
      'the actions of a student',
    );
    if ((await text('Despachar pedido')) || (await text('Rechazar solicitud')))
      throw new Error('A student is offered to answer for the warehouse');
    await signInToOrders(process.env.NINA_SIMULATION_INSTRUCTOR_USERNAME);
    await until(
      settled(() => text('Rechazar solicitud')),
      'the order an instructor can reject',
    );
    await click('Rechazar solicitud');
    await fill('rejectionReason', 'Sin stock en la central');
    await click('Confirmar rechazo');
    await until(
      settled(
        async () =>
          (await text('Pedido N.º 3 · Solicitud rechazada')) &&
          (await text('Motivo: Sin stock en la central')) &&
          !(await text('Anular pedido')),
      ),
      'the rejected order',
    );
    // Someone else answers while a form is open: the refusal of the late answer
    // is told and what was typed stays, although the order left that state.
    await click('Cerrar');
    await click('Nuevo pedido');
    await until(
      settled(() => chooseOption('warehouseId', 'Bodega de farmacia')),
      'the form of a fourth order',
    );
    await pick('medicationId-0', levelled, levelled);
    await fill('quantity-0', '1');
    await click('Guardar pedido');
    await until(
      settled(() => text('Pedido N.º 4 guardado.')),
      'the fourth order saved',
    );
    await sendOrder(4);
    const changeElsewhere = async (change, body) => {
      const done = await evalInPage(`(async () => {
        const read = async (path) => (await (await fetch(path, { credentials: 'same-origin' })).json()).data;
        const { id, version } = (await read('/orders')).find((order) => order.number === 4);
        const body = ${JSON.stringify(body)};
        if (body.lines) {
          const [{ medication }] = (await read('/orders/' + id)).lines;
          body.lines = body.lines.map((line) => ({ ...line, medicationId: medication.id }));
        }
        const response = await fetch('/orders/' + id + '/${change}', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json', 'x-nina-csrf-protection': '1' },
          body: JSON.stringify({ version, ...body }),
        });
        return response.ok;
      })()`);
      if (!done) throw new Error(`The rival ${change} was not recorded`);
    };
    const fieldValue = (name) =>
      evalInPage(`document.querySelector('[name=${name}]')?.value ?? ''`);
    const refusedAloud = async (name, value, state, label) =>
      until(
        settled(
          async () =>
            (await text('El estado del pedido ya no permite este cambio.')) &&
            (await text(`Pedido N.º 4 · ${state}`)) &&
            (await fieldValue(name)) === value,
        ),
        label,
      );
    await click('Rechazar solicitud');
    await fill('rejectionReason', 'Motivo que llega tarde');
    await changeElsewhere('dispatch', {
      lines: [
        {
          lotNumber: 'E2E-RIVAL',
          expirationDate: '2035-12-31',
          quantity: 1,
          unitPrice: 150,
        },
      ],
    });
    await click('Confirmar rechazo');
    await refusedAloud(
      'rejectionReason',
      'Motivo que llega tarde',
      'Despacho completado',
      'the late rejection refused aloud',
    );
    await click('No rechazar');
    await click('Recepcionar pedido');
    await until(
      settled(() => hasSelector('[name=documentNumber]')),
      'the reception of the fourth order',
    );
    await fill('documentNumber', 'GUIA-TARDE');
    await fill('reason', 'PURCHASE');
    await changeElsewhere('reception', {
      documentType: 'DISPATCH_GUIDE',
      documentNumber: 'GUIA-RIVAL',
      reason: 'PURCHASE',
    });
    await click('Confirmar recepción');
    await refusedAloud(
      'documentNumber',
      'GUIA-TARDE',
      'Recepción completada',
      'the late reception refused aloud',
    );
    await click('No recepcionar');
    // The reports: each one reads what the day left, and is exported and
    // printed as it is shown.
    await clickLink('Informes');
    await until(
      settled(async () => await hasSelector('[name=reportType]')),
      'the reports',
    );
    const reportRows = async (report) => {
      await fill('reportType', report);
      await until(
        settled(
          async () =>
            await evalInPage(
              "!document.body.innerText.includes('Cargando…') && Boolean(document.querySelector('tbody tr') || document.body.innerText.includes('No hay nada que informar.'))",
            ),
        ),
        `the report ${report}`,
      );
      return JSON.parse(
        await evalInPage(
          "JSON.stringify([...document.querySelectorAll('tbody tr')].map((row) => [...row.children].map((cell) => cell.textContent)))",
        ),
      );
    };
    const expectRows = (report, rows, check) => {
      if (!check(rows))
        throw new Error(`Wrong report ${report}: ${JSON.stringify(rows)}`);
    };
    expectRows('critical', await reportRows('critical'), (rows) =>
      rows.every((row) => Number(row[3]) <= Number(row[5])),
    );
    expectRows('minimum', await reportRows('minimum'), (rows) =>
      rows.every((row) => Number(row[3]) < Number(row[4])),
    );
    expectRows('dispatched', await reportRows('dispatched'), (rows) =>
      rows.some(
        (row) => row[1].startsWith('Paracetamol') && Number(row[2]) > 0,
      ),
    );
    expectRows('pending', await reportRows('pending'), (rows) =>
      rows.every((row) => Number(row[7]) > 0),
    );
    expectRows('consumption', await reportRows('consumption'), (rows) =>
      rows.some(
        (row) => row[1].startsWith('Paracetamol') && Number(row[4]) > 0,
      ),
    );
    const moved = await reportRows('movements');
    expectRows('movements', moved, (rows) =>
      rows.some(
        (row) => row[0] === 'Registrar Mermas' && row[11] === 'Anulado',
      ),
    );
    const movementsFile = await exported();
    if (
      !movementsFile.name.startsWith('informe-por-tipos-de-movimiento-') ||
      movementsFile.lines.length !== moved.length + 1
    )
      throw new Error(
        `Wrong export of the movements: ${JSON.stringify(movementsFile)}`,
      );
    // A wide report scrolls in its own box, not the page.
    const reportWidth = await atWidth(
      360,
      'document.documentElement.scrollWidth',
    );
    if (reportWidth > 360)
      throw new Error(`The report stretches the page to ${reportWidth}px`);
    await printed(
      'Imprimir informe',
      'Informe por tipos de movimiento',
      'Desde',
      'Registrar Mermas',
    );
    // The balance closes with the stock of today, and the month ends so far
    // with the same.
    const stocked = JSON.parse(
      await evalInPage(`(async () => {
        const stock = (await (await fetch('/stock', { credentials: 'same-origin' })).json()).data;
        return JSON.stringify(Object.fromEntries(stock.map((entry) => [entry.article.code, entry.total])));
      })()`),
    );
    const balances = await reportRows('balance');
    expectRows(
      'balance',
      balances,
      (rows) =>
        rows.some((row) => Number(row[5]) > 0) &&
        rows.every(
          (row) =>
            Number(row[2]) + Number(row[3]) - Number(row[4]) ===
              Number(row[5]) && Number(row[5]) === (stocked[row[0]] ?? 0),
        ),
    );
    expectRows(
      'month-end',
      await reportRows('month-end'),
      (rows) =>
        JSON.stringify(rows) ===
        JSON.stringify(balances.map((row) => [row[0], row[1], row[5]])),
    );
    // What was delivered is the same units by article, by value and by hour.
    const unitsIn = (rows, column) =>
      rows.reduce((units, row) => units + Number(row[column]), 0);
    const given = unitsIn(await reportRows('dispatched'), 2);
    expectRows('valued', await reportRows('valued'), (rows) => {
      const total = rows.at(-1);
      const each = rows.slice(0, -1);
      return (
        total[0] === 'Total' &&
        Number(total[3]) === given &&
        unitsIn(each, 3) === given &&
        unitsIn(each, 4) === Number(total[4]) &&
        unitsIn(each, 5) === Number(total[5])
      );
    });
    expectRows(
      'hourly',
      await reportRows('hourly'),
      (rows) => unitsIn(rows, 3) === given,
    );
    expectRows('paper', await reportRows('paper'), (rows) =>
      rows.some((row) => row[2] !== '' && row[7] !== '' && row[8] !== ''),
    );
    const paperWidth = await atWidth(
      360,
      'document.documentElement.scrollWidth',
    );
    if (paperWidth > 360)
      throw new Error(`The paper report stretches to ${paperWidth}px`);
    await printed('Imprimir informe', 'recetas ingresadas', 'Desde', 'Origen');
    // The patient reports: the article marked above is the only sentinel and
    // controlled one, so both tell the units dispatched of it.
    const watched = unitsIn(
      (await reportRows('dispatched')).filter((row) => row[1] === levelled),
      2,
    );
    expectRows('ges', await reportRows('ges'), (rows) =>
      rows.some((row) => row[3] === 'Diabetes mellitus tipo 2'),
    );
    expectRows(
      'sentinel',
      await reportRows('sentinel'),
      (rows) =>
        watched > 0 &&
        rows.every((row) => row[4] === levelled) &&
        unitsIn(rows, 5) === watched,
    );
    const sentinelWidth = await atWidth(
      360,
      'document.documentElement.scrollWidth',
    );
    if (sentinelWidth > 360)
      throw new Error(`The sentinel report stretches to ${sentinelWidth}px`);
    await printed('Imprimir informe', 'centinela', 'Desde', 'Diagnóstico');
    expectRows(
      'monitored',
      await reportRows('monitored'),
      (rows) =>
        rows.every(
          (row) => row[2] === levelled && row[3] === 'Centinela y controlado',
        ) && unitsIn(rows, 5) === watched,
    );
    expectRows(
      'age-diagnosis',
      await reportRows('age-diagnosis'),
      (rows) =>
        rows.length > 0 &&
        rows.every(
          (row) =>
            row[0].includes('años') &&
            row[1] !== '' &&
            Number(row[2]) >= Number(row[3]) &&
            Number(row[3]) > 0,
        ),
    );
    // No pharmacy list stretches a narrow screen.
    const tooWide = [];
    for (const view of [
      'Stock',
      'Despacho',
      'Pedidos',
      'Recepciones',
      'Movimientos',
      'Catálogo y bodegas',
    ]) {
      await clickLink(view);
      await until(
        settled(
          async () =>
            await evalInPage(
              "!document.body.innerText.includes('Cargando') && Boolean(document.querySelector('tbody tr'))",
            ),
        ),
        `the rows of ${view}`,
      );
      const width = await atWidth(360, 'document.documentElement.scrollWidth');
      if (width > 360) tooWide.push(`${view} ${width}px`);
    }
    // The history lists nothing until an article is chosen: its list of them
    // is what could stretch the screen.
    await clickLink('Historial');
    await until(
      settled(() => hasSelector('[name=historyArticle]')),
      'the article search of the history',
    );
    await longMatch('historyArticle');
    const historyWidth = await atWidth(
      360,
      'document.documentElement.scrollWidth',
    );
    if (historyWidth > 360) tooWide.push(`Historial ${historyWidth}px`);
    if (tooWide.length) throw new Error(`Stretched by: ${tooWide.join(', ')}`);
    await clickLink('Informes');
    await until(
      settled(async () => await hasSelector('[name=reportType]')),
      'the reports again',
    );
    // The stock reports are also of one warehouse, by the units it holds.
    await reportRows('minimum');
    await until(
      settled(
        async () =>
          await hasSelector('[name=reportWarehouse] option:nth-child(2)'),
      ),
      'the warehouses of the report',
    );
    const warehouses = JSON.parse(
      await evalInPage(
        "JSON.stringify([...document.querySelector('[name=reportWarehouse]').options].filter((option) => option.value).map((option) => option.value))",
      ),
    );
    let judged = 0;
    for (const warehouse of warehouses) {
      await fill('reportWarehouse', warehouse);
      await reportRows('minimum');
      if (await text('Stock en bodega')) judged += 1;
    }
    if (!judged) throw new Error('No warehouse was judged on its own');
    await reportRows('movements');
    await fill('reportFrom', '2000-01-01');
    await until(
      settled(
        async () => await text('El período puede ser de un año como máximo.'),
      ),
      'a period too long told',
    );
    // The institutional calendar: this week's appointment shows on its day,
    // then next week's Monday is blocked, told on the day with its reason and
    // who did it, shut on the agenda, and unblocked.
    await clickLink('Calendario Institucional');
    await until(
      settled(async () => await hasSelector('[data-day]')),
      'the calendar',
    );
    // The screens work on the Chile date, which can differ from UTC's.
    const calendarToday = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Santiago',
    }).format(new Date());
    const later = (day, count) =>
      new Date(Date.parse(`${day}T00:00:00Z`) + count * 86400000)
        .toISOString()
        .slice(0, 10);
    const thisMonday = later(
      calendarToday,
      -((new Date(`${calendarToday}T00:00:00Z`).getUTCDay() + 6) % 7),
    );
    const nextMonday = later(thisMonday, 7);
    const dayOfGrid = (day) => `[data-day="${day}"]`;
    let shownMonth = calendarToday.slice(0, 7);
    const showMonthOf = async (day) => {
      while (shownMonth !== day.slice(0, 7)) {
        const forward = shownMonth < day.slice(0, 7);
        await evalInPage(
          `document.querySelector('[aria-label="Mes ${forward ? 'siguiente' : 'anterior'}"]').click()`,
        );
        const [year, month] = shownMonth.split('-').map(Number);
        shownMonth = new Date(Date.UTC(year, month - 1 + (forward ? 1 : -1), 1))
          .toISOString()
          .slice(0, 7);
      }
      await until(
        settled(
          async () =>
            await evalInPage(
              `document.querySelector(${JSON.stringify(dayOfGrid(day))})?.disabled === false`,
            ),
        ),
        `the month of ${day}`,
      );
    };
    await showMonthOf(thisMonday);
    await until(
      settled(
        async () =>
          await evalInPage(
            `document.querySelector(${JSON.stringify(dayOfGrid(thisMonday))}).title.includes('Con Agendas: 1 hora dada')`,
          ),
      ),
      'the day with an appointment',
    );
    await showMonthOf(nextMonday);
    const dayButton = dayOfGrid(nextMonday);
    const pressDay = () =>
      evalInPage(
        `document.querySelector(${JSON.stringify(dayButton)}).click()`,
      );
    const dayLabelled = (part) =>
      until(
        settled(
          async () =>
            await evalInPage(
              `document.querySelector(${JSON.stringify(dayButton)}).title.includes(${JSON.stringify(part)})`,
            ),
        ),
        `the day saying ${part}`,
      );
    await pressDay();
    await until(
      settled(async () => await text('Sin bloqueo.')),
      'the free day chosen',
    );
    await click('🔒 Bloquear día');
    await fill('blockType', 'GENERAL');
    await fill('blockReason', 'Feriado de prueba');
    await click('Aceptar');
    await until(
      settled(async () => await text('Se bloqueó el ')),
      'the day blocked',
    );
    await dayLabelled('Motivo: Feriado de prueba · Responsable: ');
    const calendarWidth = await atWidth(
      360,
      'document.documentElement.scrollWidth',
    );
    if (calendarWidth > 360)
      throw new Error(`The calendar stretches the page to ${calendarWidth}px`);
    await clickLink('Agenda');
    await seen('the agenda of the instructor', 'Semana siguiente');
    // An instructor adds who attends, and changes them.
    await click('Administrar profesionales');
    await click('Nuevo profesional');
    await click('Guardar');
    await seen('a professional without a name', 'Escribe el nombre.');
    await fill('professionalName', 'Nueva Práctica');
    await fill('profession', 'MIDWIFE');
    await click('Guardar');
    await seen('the new professional', 'Nueva Práctica · Matronería');
    await evalInPage(
      'document.querySelector(\'button[aria-label="Editar Nueva Práctica"]\').click()',
    );
    await fill('specialty', 'Control prenatal');
    await toggle('professionalActive');
    await click('Guardar');
    await seen(
      'the professional who left',
      'Nueva Práctica · Control prenatal (inactivo)',
    );
    // Someone else puts them back on duty under the open form: saving a new
    // specialty must not take them off again.
    const editAdded = () =>
      evalInPage(
        'document.querySelector(\'button[aria-label="Editar Nueva Práctica"]\').click()',
      );
    // Someone else puts the professional on or off duty, and it is read again.
    const dutyOfAdded = async (isActive) => {
      await evalInPage(`(async () => {
        const list = await (await fetch('/professionals', { credentials: 'same-origin' })).json();
        const found = list.data.find((item) => item.name === 'Nueva Práctica');
        await fetch('/professionals/' + found.id, {
          method: 'PATCH',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json', 'x-nina-csrf-protection': '1' },
          body: JSON.stringify({ isActive: ${isActive} }),
        });
      })()`);
      await evalInPage("window.dispatchEvent(new Event('visibilitychange'))");
    };
    await editAdded();
    await dutyOfAdded(true);
    await until(
      settled(async () => !(await text('Control prenatal (inactivo)'))),
      'the professionals read again under the open form',
    );
    await fill('specialty', 'Matrona de urgencia');
    await click('Guardar');
    await seen('the new specialty', 'Nueva Práctica · Matrona de urgencia');
    if (await text('Matrona de urgencia (inactivo)'))
      throw new Error('Saving undid what someone else changed');
    await editAdded();
    await toggle('professionalActive');
    await click('Guardar');
    await seen('the professional off duty', 'Matrona de urgencia (inactivo)');
    await click('Cerrar administración');
    await chooseOption('agendaProfessional', 'Nueva Práctica');
    await seen('an inactive professional', 'no toma citas nuevas');
    if (await hasSelector('button[aria-label^="Reservar "]'))
      throw new Error('An inactive professional was offered');
    // Taken off duty while a patient is being added to its waitlist.
    await dutyOfAdded(true);
    await seen('the professional back on duty', 'Agregar paciente');
    await click('Agregar paciente');
    await seen('the waitlist form', 'Agregar a la lista');
    await dutyOfAdded(false);
    await seen('the professional off duty again', 'no toma citas nuevas');
    if (await text('Agregar a la lista'))
      throw new Error('A patient could still be added to an inactive one');
    await chooseOption('agendaProfessional', 'Práctica, Profesional');
    await seen('the week of the instructor', 'Semana siguiente');
    await click('Semana siguiente');
    // Twenty slots a day: the blocked Monday offers none.
    await until(
      settled(
        async () =>
          (await text('Agenda cerrada: Feriado de prueba')) &&
          (await evalInPage(
            'document.querySelectorAll(\'button[aria-label^="Reservar "]\').length',
          )) === 120,
      ),
      'the blocked day shut on the agenda',
    );
    await evalInPage(
      "[...document.querySelectorAll('a')].find((a) => a.textContent.trim() === 'Farmacia')?.click()",
    );
    await until(
      settled(async () => await text('Calendario Institucional')),
      'the pharmacy again',
    );
    await clickLink('Calendario Institucional');
    await until(
      settled(async () => await hasSelector('[data-day]')),
      'the calendar again',
    );
    shownMonth = calendarToday.slice(0, 7);
    await showMonthOf(nextMonday);
    await pressDay();
    // The month of next Monday may still be loading.
    await seen('the block of the day', '🔓 Desbloquear día');
    await click('🔓 Desbloquear día');
    await click('Aceptar');
    await until(
      settled(async () => await text('Se desbloqueó el ')),
      'the day unblocked',
    );
    await until(
      settled(
        async () =>
          await evalInPage(
            `!document.querySelector(${JSON.stringify(dayButton)}).title.includes('Motivo')`,
          ),
      ),
      'the day free again',
    );
    // Accounts: an instructor gives a student one, and the student signs in
    // with it but is offered no accounts of their own.
    browserStage = 'accounts';
    const student = 'e2e.student';
    const openAccounts = async () => {
      await clickLink('Cuentas');
      await until(
        settled(() => hasSelector('[name=accountUsername]')),
        'the accounts page',
      );
    };
    const createAccount = async (secret) => {
      await fill('accountUsername', 'E2E.Student');
      await fill('accountPassword', secret);
      await click('Crear cuenta');
    };
    // The menu at one side and, on every screen, the content centred in what it
    // leaves, narrow forms centred inside that. Each gap is in pixels at a
    // desktop width.
    const gaps = (expression) =>
      atWidth(
        1440,
        `(() => { const box = (selector) => document.querySelector(selector).getBoundingClientRect(); const page = document.documentElement.clientWidth; const menu = box('header').right; const inMain = (selector) => Math.round(box(selector).left - box('main').left - (box('main').right - box(selector).right)); return ${expression}; })()`,
      );
    await clickLink('Farmacia');
    await until(
      settled(() => hasSelector('nav[aria-label=Farmacia]')),
      'the pharmacy page',
    );
    const [menu, beside, offColumn] = await gaps(
      "[Math.round(menu), Math.round(box('main').left - menu), Math.round(box('main').left - menu - (page - box('main').right))]",
    );
    if (menu <= 0 || menu > 320 || beside < 0 || offColumn !== 0)
      throw new Error(
        `Pharmacy is not centred beside the menu: ${menu} ${beside} ${offColumn}`,
      );
    await openAccounts();
    const offForm = await gaps("inMain('main form')");
    if (Math.abs(offForm) > 1)
      throw new Error(`The account form is off centre by ${offForm}`);
    await createAccount('12345');
    await seen(
      'the short password told',
      'La contraseña necesita entre 6 y 128 caracteres.',
    );
    await createAccount('123456');
    await seen('the account created', `Cuenta creada: ${student}.`);
    await until(
      settled(() =>
        evalInPage(
          `[...document.querySelectorAll('main li')].some((row) => row.innerText.includes(${JSON.stringify(student)}) && row.innerText.includes('Estudiante'))`,
        ),
      ),
      'the student in the list',
    );
    await createAccount('123456');
    await seen('the taken user name', 'Ese usuario ya existe.');
    // A class from a pasted list: the user names are proposed, a taken one
    // creates none of them, and the created list can be copied and printed.
    await click('Crear curso');
    await fill('courseNames', 'Ana Pérez\nAna Perez\n\nLuis Soto\nEva Díaz');
    await fill('coursePassword', '123456');
    // While the names are on their way the form cannot be closed under them.
    await evalInPage('window.__holdProposal = true');
    await click('Proponer usuarios');
    const courseButton = (label) =>
      `[...document.querySelectorAll('section[aria-label="Crear curso"] button')].find((button) => button.textContent.trim() === ${JSON.stringify(label)})`;
    await until(
      () => evalInPage(`${courseButton('Proponer usuarios')}.disabled`),
      'the proposal on its way',
    );
    if (!(await evalInPage(`${courseButton('Cancelar')}.disabled`)))
      throw new Error('A proposal on its way can still be cancelled');
    await evalInPage('window.__holdProposal = false');
    const proposed = () =>
      evalInPage(
        "[...document.querySelectorAll('[name=courseUsername]')].map((input) => input.value).join(' ')",
      );
    await until(
      settled(
        async () =>
          (await proposed()) === 'ana.perez ana.perez2 luis.soto eva.diaz',
      ),
      'the proposed user names',
    );
    // On a phone each name keeps room to be read, above its user name.
    const narrowest = await atWidth(
      390,
      "Math.min(...[...document.querySelectorAll('[name=courseUsername]')].map((input) => input.parentElement.firstElementChild.getBoundingClientRect().width))",
    );
    if (narrowest < 150)
      throw new Error(`A name is squeezed to ${narrowest} pixels on a phone`);
    await evalInPage(
      `document.querySelector('button[aria-label="Quitar a Eva Díaz"]').click()`,
    );
    const rename = (name, username) =>
      evalInPage(
        `(() => { const input = document.querySelector(${JSON.stringify(`input[aria-label="Usuario de ${name}"]`)}); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${JSON.stringify(username)}); input.dispatchEvent(new Event('input', { bubbles: true })); })()`,
      );
    await rename('Luis Soto', student);
    await click('Crear 3 cuentas');
    await seen(
      'no account created with a taken user name',
      'No se creó ninguna cuenta',
      'Ese usuario ya existe.',
    );
    await rename('Luis Soto', 'luis.soto');
    // The course is saved and the answer lost: pressing again shows it.
    await evalInPage("window.__loseAnswer = '/accounts/course'");
    await click('Crear 3 cuentas');
    await seen(
      'the unconfirmed course',
      'No se pudo confirmar si el curso quedó creado.',
    );
    await until(
      () =>
        evalInPage(
          "[...document.querySelectorAll('button')].some((button) => button.textContent.trim() === 'Crear 3 cuentas' && !button.disabled)",
        ),
      'the course ready to be sent again',
    );
    await click('Crear 3 cuentas');
    await seen('the course created', 'Se crearon 3 cuentas.', 'Ana Perez');
    await evalInPage(
      "window.print = () => { window.__printed = document.querySelector('.print-sheet').innerText; }; navigator.clipboard.writeText = async (value) => { window.__copied = value; };",
    );
    await click('Copiar lista');
    await seen('the list copied', 'Lista copiada.');
    const courseCopy = await evalInPage('window.__copied');
    if (
      courseCopy !==
      'Ana Pérez\tana.perez\nAna Perez\tana.perez2\nLuis Soto\tluis.soto'
    )
      throw new Error(`The course was copied wrong: ${courseCopy}`);
    await click('Imprimir');
    const coursePrint = await evalInPage('window.__printed');
    if (!coursePrint?.includes('ana.perez2') || coursePrint.includes('123456'))
      throw new Error('The printed course list is wrong');
    await click('Listo');
    const signOut = async () => {
      await click('Cerrar sesión');
      await until(
        settled(() => hasSelector('[name=username]')),
        'the sign-in form',
      );
    };
    const signInAs = async (account, secret) => {
      await fill('username', account);
      await fill('password', secret);
      await click('Ingresar');
      await until(
        settled(async () => await text(`${account} · `)),
        `signed in as ${account}`,
      );
    };
    await signOut();
    await signInAs(student, '123456');
    if (
      await evalInPage(
        "[...document.querySelectorAll('nav a')].some((link) => link.textContent.trim() === 'Cuentas')",
      )
    )
      throw new Error('A student is offered the accounts');
    await dev.call('Page.navigate', { url: `${origin}/app/accounts` }, id);
    await until(
      settled(() => text('No tienes acceso a esta página.')),
      'the accounts page refused to a student',
    );
    const refused = await evalInPage(
      "fetch('/accounts', { credentials: 'include' }).then((response) => response.status)",
    );
    if (refused !== 403)
      throw new Error(`The API listed accounts to a student: ${refused}`);
    // An administrator sets the student a new password; the old one is dead.
    await signOut();
    await signInAs(process.env.NINA_SIMULATION_ADMIN_USERNAME, password);
    await openAccounts();
    const changePassword = `button[aria-label="Cambiar contraseña de ${student}"]`;
    await until(
      settled(() => hasSelector(changePassword)),
      'the button to change the password of the student',
    );
    await evalInPage(
      `document.querySelector(${JSON.stringify(changePassword)}).click()`,
    );
    await fill('newPassword', 'nueva-clave');
    await click('Guardar contraseña');
    await seen('the password changed', `Contraseña cambiada para ${student}.`);
    await signOut();
    await fill('username', student);
    await fill('password', '123456');
    await click('Ingresar');
    await seen('the old password refused', 'Usuario o contraseña incorrectos.');
    await signInAs(student, 'nueva-clave');
    await signOut();
    await signInAs('ana.perez2', '123456');
    await signOut();
    passedReal = true;
  } else {
    if (state.registrations !== 1)
      throw new Error('Unexpected registration count');
    browserStage = 'renewal';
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
      await evalInPage(
        "Boolean(document.querySelector('input[type=password]'))",
      )
    )
      throw new Error('Renewal prompted for credentials');
    browserStage = 'registration-uncertainty';
    state.failNext = true;
    await fill('vaccineCode', 'PRACTICE-TWO');
    await fill('dateAdministered', '2026-01-02');
    await click('Guardar registro');
    await until(
      () => state.registrations === 2,
      'the second simulated registration',
    );
    await until(
      () => text('No se pudo confirmar el registro'),
      'unconfirmed registration warning',
    );
    await until(
      () => text('PRACTICE-TWO'),
      'refreshed record after unconfirmed registration',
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
    state.failNext = true;
    state.failNextRead = true;
    await fill('vaccineCode', 'PRACTICE-THREE');
    await fill('dateAdministered', '2026-01-03');
    await click('Guardar registro');
    await until(
      () => state.registrations === 3,
      'third simulated registration',
    );
    await until(
      () => text('No se pudieron cargar los registros'),
      'failed refresh warning',
    );
    if (await text('PRACTICE-ONE'))
      throw new Error('Stale records remain after failed refresh');
    if (state.registrations !== 3)
      throw new Error('Failed refresh repeated a registration');
    await click('Actualizar registros');
    await until(
      () => text('PRACTICE-THREE'),
      'manual refresh after failed read',
    );
    browserStage = 'logout';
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
  }
} catch (error) {
  passedReal = false;
  console.error(error instanceof Error ? error.message : 'Browser test failed');
  if (
    error instanceof Error &&
    error.message === 'Browser interaction failed'
  ) {
    const name = error.browserExceptionClass;
    const allowed = [
      'TypeError',
      'ReferenceError',
      'SyntaxError',
      'RangeError',
      'URIError',
      'EvalError',
    ];
    console.error(
      `Browser diagnostic: stage=${browserStage} class=${allowed.includes(name) ? name : 'UnknownError'}`,
    );
  }
  process.exitCode = 1;
} finally {
  if (socket) socket.close();
  const browserTree = await captureProcessTree(browser?.pid).catch(() => null);
  let browserCleanupError;
  if (browser && process.platform === 'linux') {
    try {
      await stopBrowserGroup(browser, browserClosed);
    } catch (error) {
      browserCleanupError = error;
    }
  } else if (browser) {
    browser.kill('SIGTERM');
    await Promise.race([
      browserClosed,
      delay(1500, undefined, { ref: false }).then(() =>
        browser.kill('SIGKILL'),
      ),
    ]);
    await browserClosed;
  }
  const survivingIds = await survivingProcessIds(browserTree).catch(() => null);
  if (api) {
    api.getHttpServer().closeAllConnections();
    await api.close();
  }
  if (lock) await lock.close();
  if (server) {
    server.closeAllConnections();
    await new Promise((resolveClose) => server.close(resolveClose));
  }
  // The failure of the run was already reported and exitCode set above; a
  // cleanup failure must still fail the run, so it is thrown from finally.
  // eslint-disable-next-line no-unsafe-finally
  if (browserCleanupError) throw browserCleanupError;
  try {
    await rm(temp, { recursive: true, force: true });
  } catch (error) {
    if (error?.code === 'ENOTEMPTY') {
      console.error(
        `Browser descendants before shutdown: ${browserTree === null ? 'unavailable' : browserTree.map((p) => p.id).join(',') || 'none found'}; surviving after direct exit: ${survivingIds === null ? 'unavailable' : survivingIds.join(',') || 'none found'}`,
      );
      const ids = await profileProcessIds(profile).catch(() => null);
      console.error(
        `Browser profile process IDs after cleanup failure: ${ids === null ? 'unavailable' : ids.join(',') || 'none found'}`,
      );
    }
    // eslint-disable-next-line no-unsafe-finally -- same reason as above
    throw error;
  }
  if (passedReal) console.log('SIMULATION_REAL_BROWSER_PASSED');
}
