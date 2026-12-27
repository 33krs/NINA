const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const DOCKER_HOST = 'unix:///var/run/docker.sock';
const OWNER_LABEL = 'nina.odontogram-postgres15.owner';
const RUN_LABEL = 'nina.odontogram-postgres15.run';
const OWNER_VALUE = 'nina-suite';
const IMAGE = 'postgres:15-alpine';
const OPERATION_TIMEOUTS = Object.freeze({
  docker: 15_000,
  prisma: 120_000,
  jest: 180_000,
});

function timeoutFor(operation) {
  const timeout = OPERATION_TIMEOUTS[operation];
  if (!Number.isInteger(timeout) || timeout <= 0)
    throw new Error('Unknown bounded subprocess operation');
  return timeout;
}

function createCancellation() {
  let exitCode;
  const controller = new AbortController();
  return {
    request(signal) {
      if (exitCode) return;
      exitCode = signal === 'SIGINT' ? 130 : 143;
      controller.abort();
    },
    signal: controller.signal,
    get exitCode() {
      return exitCode;
    },
    throwIfCancelled() {
      if (exitCode)
        throw new Error('PostgreSQL verification cancelled by signal');
    },
  };
}

async function createPossiblyOwned(state, uncertainKey, create) {
  state[uncertainKey] = true;
  const id = await create();
  state[uncertainKey] = false;
  return id;
}

function dockerArgs(args) {
  return ['--host', DOCKER_HOST, ...args];
}

function subprocessEnvironment({
  path: executablePath,
  home,
  databaseUrl,
  runId,
  proofFile,
}) {
  return {
    PATH: executablePath,
    HOME: home,
    TMPDIR: home,
    DATABASE_URL: databaseUrl,
    PRISMA_GENERATE_SKIP_AUTOINSTALL: '1',
    CHECKPOINT_DISABLE: '1',
    NINA_ODONTOGRAM_PG15_RUN_ID: runId,
    NINA_ODONTOGRAM_PG15_PROOF_FILE: proofFile,
    NINA_ODONTOGRAM_PG15_TESTS: '1',
  };
}

function ownedContainerId(inspect, expectedId, runId) {
  if (
    inspect.Id !== expectedId ||
    inspect.Config?.Image !== IMAGE ||
    inspect.Config?.Labels?.[OWNER_LABEL] !== OWNER_VALUE ||
    inspect.Config?.Labels?.[RUN_LABEL] !== runId
  ) {
    throw new Error(
      'Refusing cleanup: container identity or ownership labels do not match',
    );
  }
  return expectedId;
}

function validateIsolatedClient({ clientPath, tempRoot, schemaEnvPath }) {
  const root = path.resolve(tempRoot) + path.sep;
  const isolatedClient = path.resolve(clientPath);
  const envPath = path.resolve(schemaEnvPath);
  if (!isolatedClient.startsWith(root) || !envPath.startsWith(root)) {
    throw new Error(
      'Prisma client and schema env path must remain inside runner temporary storage',
    );
  }
  if (envPath.includes(`${path.sep}apps${path.sep}api${path.sep}`)) {
    throw new Error(
      'Prisma client must not resolve repository environment files',
    );
  }
  return true;
}

async function reconcileOwnedResources({
  docker,
  runId,
  name,
  containerId,
  networkId,
  containerCreateUncertain,
  networkCreateUncertain,
}) {
  let safeContainerId = containerId;
  let safeNetworkId = networkId;
  if (containerCreateUncertain && !safeContainerId) {
    const inspected = await inspectOptional(() => docker(['inspect', name]));
    if (inspected) {
      if (inspected.Name?.replace(/^\//, '') !== name) {
        throw new Error(
          'Refusing cleanup: container name does not match this run',
        );
      }
      safeContainerId = ownedContainerId(inspected, inspected.Id, runId);
    }
  }
  if (safeContainerId) {
    const inspected = JSON.parse(await docker(['inspect', safeContainerId]))[0];
    ownedContainerId(inspected, safeContainerId, runId);
    await docker(['rm', '--force', safeContainerId]);
    await assertMissing(
      () => docker(['inspect', safeContainerId]),
      'owned container must be removed',
    );
  }

  if (networkCreateUncertain && !safeNetworkId) {
    const inspected = await inspectOptional(() =>
      docker(['network', 'inspect', name]),
    );
    if (inspected) {
      if (
        inspected.Name !== name ||
        inspected.Labels?.[OWNER_LABEL] !== OWNER_VALUE ||
        inspected.Labels?.[RUN_LABEL] !== runId
      ) {
        throw new Error(
          'Refusing cleanup: network identity or ownership labels do not match',
        );
      }
      safeNetworkId = inspected.Id;
    }
  }
  if (safeNetworkId) {
    const inspected = JSON.parse(
      await docker(['network', 'inspect', safeNetworkId]),
    )[0];
    if (
      inspected.Id !== safeNetworkId ||
      inspected.Name !== name ||
      inspected.Labels?.[OWNER_LABEL] !== OWNER_VALUE ||
      inspected.Labels?.[RUN_LABEL] !== runId
    ) {
      throw new Error(
        'Refusing cleanup: network identity or ownership labels do not match',
      );
    }
    await docker(['network', 'rm', safeNetworkId]);
    await assertMissing(
      () => docker(['network', 'inspect', safeNetworkId]),
      'owned network must be removed',
    );
  }
  return { containerId: safeContainerId, networkId: safeNetworkId };
}

async function inspectOptional(inspect) {
  try {
    return JSON.parse(await inspect())[0];
  } catch (error) {
    if (
      error.status === 1 &&
      /No such object|not found/i.test(error.stderr || '')
    )
      return undefined;
    throw error;
  }
}

async function assertMissing(inspect, message) {
  assert.equal(await inspectOptional(inspect), undefined, message);
}

function parseSuite(args) {
  if (args.length === 0) return 'odontogram';
  if (args.length === 1 && args[0] === '--suite=simulation-postgres')
    return 'simulation-postgres';
  if (args.length === 1 && args[0] === '--suite=simulation-real')
    return 'simulation-real';
  if (args.length === 1 && args[0] === '--suite=pharmacy-ledger')
    return 'pharmacy-ledger';
  if (args.length === 1 && args[0] === '--suite=pharmacy-dispensing')
    return 'pharmacy-dispensing';
  if (args.length === 1 && args[0] === '--suite=auth-session-revocation')
    return 'auth-session-revocation';
  if (args.length === 1 && args[0] === '--suite=seed') return 'seed';
  throw new Error(
    'Unsupported arguments: use no arguments, --suite=pharmacy-ledger, --suite=pharmacy-dispensing, --suite=auth-session-revocation, --suite=simulation-postgres, --suite=simulation-real or --suite=seed',
  );
}

function writePostgresEnvironment(root, database, user, password) {
  const file = path.join(root, 'postgres.env');
  fs.writeFileSync(
    file,
    [
      `POSTGRES_DB=${database}`,
      `POSTGRES_USER=${user}`,
      `POSTGRES_PASSWORD=${password}`,
      'POSTGRES_HOST_AUTH_METHOD=scram-sha-256',
      'POSTGRES_INITDB_ARGS=--auth-host=scram-sha-256',
      `PGPASSWORD=${password}`,
      '',
    ].join('\n'),
    { mode: 0o600, flag: 'wx' },
  );
  return file;
}

function redact(value, secrets = []) {
  return secrets
    .filter(Boolean)
    .sort((a, b) => b.length - a.length)
    .reduce(
      (text, secret) => text.split(secret).join('[REDACTED]'),
      String(value),
    );
}

function stdoutPreservationOption(options) {
  let value;
  try {
    value = options?.preserveStdout;
  } catch {
    throw new Error('Invalid stdout preservation option');
  }
  if (value !== undefined && typeof value !== 'boolean')
    throw new Error('Invalid stdout preservation option');
  return value === true;
}

async function run(command, args, options = {}) {
  const preserveStdout = stdoutPreservationOption(options);
  const stage = options.stage;
  if (
    stage !== undefined &&
    !['prisma-generate', 'migrate-predecessors', 'migrate-history'].includes(
      stage,
    )
  )
    throw new Error('Unknown diagnostic stage');
  options.guard?.();
  options.signal?.throwIfAborted();
  const timeout =
    options.timeout ??
    timeoutFor(path.basename(command) === 'docker' ? 'docker' : 'prisma');
  assert.ok(
    Number.isInteger(timeout) && timeout > 0,
    'subprocess timeout must be finite and positive',
  );
  if (stage) console.log(`PG15_STAGE_STARTED ${stage}`);
  const result = await new Promise((resolve) => {
    // A dedicated process group lets cancellation stop only this command's descendants.
    const grouped = process.platform !== 'win32';
    const child = spawn(command, args, {
      cwd: options.cwd,
      env: options.env,
      detached: grouped,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const output = { stdout: [], stderr: [] };
    const sizes = { stdout: 0, stderr: 0 };
    let failure;
    let killTimer;
    const kill = (signal) => {
      try {
        if (grouped && child.pid) process.kill(-child.pid, signal);
        else child.kill(signal);
      } catch (error) {
        if (error.code !== 'ESRCH') failure ??= error;
      }
    };
    const stop = (error) => {
      if (killTimer) return;
      failure ??= error;
      kill('SIGTERM');
      killTimer = setTimeout(() => kill('SIGKILL'), 500);
    };
    const abort = () =>
      stop(new Error('PostgreSQL verification cancelled by signal'));
    options.signal?.addEventListener('abort', abort, { once: true });
    const timer = setTimeout(
      () =>
        stop(
          Object.assign(
            new Error(`${path.basename(command)} timed out after ${timeout}ms`),
            { code: 'ETIMEDOUT', killed: true },
          ),
        ),
      timeout,
    );
    for (const stream of ['stdout', 'stderr']) {
      child[stream].on('data', (chunk) => {
        sizes[stream] += chunk.length;
        if (sizes[stream] > 8 * 1024 * 1024) {
          stop(
            Object.assign(
              new Error(`${stream} exceeded subprocess maxBuffer`),
              {
                code: 'ENOBUFS',
                killed: true,
              },
            ),
          );
        } else output[stream].push(chunk);
      });
    }
    child.once('error', (error) => {
      failure ??= error;
    });
    child.once('close', (status, signal) => {
      clearTimeout(timer);
      if (killTimer) kill('SIGKILL');
      clearTimeout(killTimer);
      options.signal?.removeEventListener('abort', abort);
      resolve({
        status,
        signal,
        error: failure,
        stdout: Buffer.concat(output.stdout).toString('utf8'),
        stderr: Buffer.concat(output.stderr).toString('utf8'),
      });
    });
    if (options.signal?.aborted) abort();
  });
  options.guard?.();
  result.stderr = redact(result.stderr || '', options.redactions);
  if (result.error || result.status !== 0) {
    // Never forward raw spawn errors: their message/path/spawnargs may contain secrets.
    const error = new Error(
      redact(
        result.error?.message ??
          `${path.basename(command)} exited ${result.status}: ${result.stderr.trim()}`,
        options.redactions,
      ),
    );
    error.code = result.error?.code;
    error.killed = result.error?.killed;
    error.status = result.status;
    error.stderr = result.stderr;
    if (stage) {
      error.stage = stage;
      console.log(`PG15_STAGE_FAILED ${stage}`);
    }
    throw error;
  }
  options.guard?.();
  if (stage) console.log(`PG15_STAGE_PASSED ${stage}`);
  return preserveStdout ? result.stdout : (result.stdout || '').trim();
}

function docker(args, options = {}) {
  return run('docker', dockerArgs(args), {
    ...options,
    env: { PATH: process.env.PATH, HOME: options.home ?? os.tmpdir() },
  });
}

function waitForPostgres(port, timeoutMs = 30_000, guard) {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve, reject) => {
    const attempt = () => {
      try {
        guard?.();
      } catch (error) {
        reject(error);
        return;
      }
      const socket = net.createConnection({ host: '127.0.0.1', port });
      socket.setTimeout(500);
      socket.once('connect', () => {
        socket.destroy();
        resolve();
      });
      socket.once('error', () => {
        socket.destroy();
        if (Date.now() >= deadline)
          reject(new Error('PostgreSQL did not accept a loopback connection'));
        else setTimeout(attempt, 200);
      });
      socket.once('timeout', () => {
        socket.destroy();
        if (Date.now() >= deadline)
          reject(new Error('PostgreSQL readiness timed out'));
        else setTimeout(attempt, 200);
      });
    };
    attempt();
  });
}

async function waitForServerInsideContainer(
  containerId,
  user,
  database,
  home,
  timeoutMs = 30_000,
  guard,
  signal,
) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    guard?.();
    try {
      await run(
        'docker',
        dockerArgs([
          'exec',
          containerId,
          'pg_isready',
          '-q',
          '-h',
          '127.0.0.1',
          '-p',
          '5432',
          '-U',
          user,
          '-d',
          database,
        ]),
        {
          env: { PATH: process.env.PATH, HOME: home },
          timeout: 5_000,
          guard,
          signal,
        },
      );
      return;
    } catch (error) {
      if (
        error.message.includes('cancelled') ||
        error.code === 'ETIMEDOUT' ||
        error.killed
      )
        throw error;
    }
    const details = JSON.parse(
      await docker(['inspect', containerId], { home, guard, signal }),
    )[0];
    if (details.State?.Status !== 'running') {
      throw new Error(
        `PostgreSQL container is ${details.State?.Status}: ${details.State?.Error || ''}`,
      );
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error('PostgreSQL did not become ready inside the owned container');
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      server.close((error) => (error ? reject(error) : resolve(address.port)));
    });
  });
}

async function waitForPublishedPort(
  containerId,
  home,
  timeoutMs = 30_000,
  guard,
  signal,
) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    guard?.();
    const details = JSON.parse(
      await docker(['inspect', containerId], { home, guard, signal }),
    )[0];
    const binding = details.NetworkSettings?.Ports?.['5432/tcp']?.[0];
    if (binding?.HostIp === '127.0.0.1' && /^\d+$/.test(binding.HostPort)) {
      return Number(binding.HostPort);
    }
    if (details.State?.Status !== 'running') {
      throw new Error(
        `PostgreSQL container is ${details.State?.Status}: ${details.State?.Error || ''}`,
      );
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(
    'Docker did not publish the requested loopback PostgreSQL port',
  );
}

function prepareIsolatedClient(schemaPath, tempRoot) {
  const root = fs.realpathSync(tempRoot);
  const stats = fs.lstatSync(tempRoot);
  if (
    !stats.isDirectory() ||
    (stats.mode & 0o077) !== 0 ||
    !fs.realpathSync(schemaPath).startsWith(root + path.sep)
  )
    throw new Error('Prisma generation requires private temporary storage');
  const apiRoot = path.resolve(__dirname, '..');
  const packageFile = require.resolve('@prisma/client/package.json', {
    paths: [apiRoot],
  });
  const installed = fs.realpathSync(path.dirname(packageFile));
  const localRoots = [
    path.join(apiRoot, 'node_modules'),
    path.resolve(apiRoot, '../../node_modules'),
  ];
  if (
    !localRoots.some(
      (local) =>
        path.dirname(packageFile).startsWith(local + path.sep) &&
        installed.startsWith(local + path.sep),
    ) ||
    JSON.parse(fs.readFileSync(packageFile, 'utf8')).name !== '@prisma/client'
  )
    throw new Error(
      'Prisma client must resolve from installed local dependencies',
    );
  // The copied schema cannot resolve project packages from its temporary ancestry.
  // Link only this installed package; never let generation auto-install dependencies.
  const modules = path.join(root, 'node_modules');
  fs.mkdirSync(modules, { mode: 0o700 });
  fs.mkdirSync(path.join(modules, '@prisma'), { mode: 0o700 });
  fs.symlinkSync(installed, path.join(modules, '@prisma', 'client'), 'dir');
  let schema = fs.readFileSync(schemaPath, 'utf8');
  let found = false;
  schema = schema.replace(
    /generator\s+client\s*\{([\s\S]*?)\}/,
    (_block, body) => {
      found = true;
      if (/^\s*output\s*=/m.test(body))
        throw new Error('Unexpected Prisma generator output in copied schema');
      return `generator client {${body}\n  output = "../isolated-client"\n}`;
    },
  );
  if (!found)
    throw new Error('Prisma client generator was not found in copied schema');
  fs.writeFileSync(schemaPath, schema);
  const clientPath = path.join(tempRoot, 'isolated-client', 'index.js');
  validateIsolatedClient({
    clientPath,
    tempRoot,
    schemaEnvPath: path.join(tempRoot, 'prisma', '.env'),
  });
  return clientPath;
}

function copyMigrationStage(
  apiRoot,
  tempRoot,
  includeHistory,
  suite = 'odontogram',
) {
  const source = path.join(apiRoot, 'prisma');
  const target = path.join(tempRoot, 'prisma');
  fs.mkdirSync(path.join(target, 'migrations'), { recursive: true });
  fs.copyFileSync(
    path.join(source, 'schema.prisma'),
    path.join(target, 'schema.prisma'),
  );
  fs.copyFileSync(
    path.join(source, 'migrations', 'migration_lock.toml'),
    path.join(target, 'migrations', 'migration_lock.toml'),
  );
  for (const name of fs.readdirSync(path.join(source, 'migrations')).sort()) {
    if (name === 'migration_lock.toml') continue;
    const omitted =
      suite !== 'odontogram'
        ? [
            '20261010140000_add_prescription_dispensing',
            // Alters a table of the migration above.
            '20261228120000_dispensed_by',
            // Alters that table too, and adds one that refers to it.
            '20261231100000_prescription_dispatch',
            // And this one adds a column to it.
            '20261231130100_periodic_dispatch',
            // Adds another column, and a table that refers to it.
            '20261231235000_dispatch_reversal',
            // And two more columns.
            '20261231235500_dispatch_previous_periods',
          ]
        : ['20261010130000_add_odontogram_history'];
    if (
      suite !== 'auth-session-revocation' &&
      suite !== 'simulation-postgres' &&
      suite !== 'simulation-real' &&
      suite !== 'seed' &&
      !includeHistory &&
      omitted.includes(name)
    )
      continue;
    fs.cpSync(
      path.join(source, 'migrations', name),
      path.join(target, 'migrations', name),
      { recursive: true },
    );
  }
  return path.join(target, 'schema.prisma');
}

function jestScenario(suite) {
  if (suite === 'auth-session-revocation')
    return {
      testPath: 'src/modules/auth/refresh-session-revocation.live.spec.ts',
      expectedTests: 18,
    };
  if (suite === 'odontogram')
    return {
      testPath: 'src/modules/odontogram/odontogram.live.spec.ts',
      expectedTests: 12,
    };
  throw new Error('Unsupported Jest suite');
}

function proofAuth(suite) {
  return suite !== 'odontogram' ? 'isolated-scram' : 'isolated-trust';
}

function assertProof(proof) {
  assert.equal(proof.owner, OWNER_VALUE);
  assert.equal(proof.image, IMAGE);
  assert.equal(proof.networkIsolated, true);
  assert.equal(proof.networkMembers, 1);
  assert.equal(proof.publishedHost, '127.0.0.1');
  assert.equal(proof.auth, 'isolated-trust');
}

async function main() {
  const suite = parseSuite(process.argv.slice(2));
  const simulationReal = suite === 'simulation-real';
  const dispensing = suite === 'pharmacy-dispensing';
  const pharmacy = suite === 'pharmacy-ledger' || dispensing;
  const simulationPostgres = suite === 'simulation-postgres' || simulationReal;
  const auth = suite === 'auth-session-revocation' || simulationPostgres;
  const seed = suite === 'seed';
  const scram = pharmacy || auth || seed;
  const apiRoot = path.resolve(__dirname, '..');
  const runId = crypto.randomUUID();
  const name = `nina-odontogram-pg15-${runId.slice(0, 12)}`;
  const tempRoot = fs.mkdtempSync(
    path.join(os.tmpdir(), 'nina-odontogram-pg15-'),
  );
  const proofFile = path.join(tempRoot, 'container-proof.json');
  const database = `nina_${runId.replaceAll('-', '').slice(0, 16)}`;
  const user = `nina_${runId.replaceAll('-', '').slice(16, 28)}`;
  const password = scram ? crypto.randomBytes(32).toString('hex') : '';
  const redactions = [password];
  const url = `postgresql://${user}${scram ? ':' + password : ''}@127.0.0.1:`;
  const authArgs = scram
    ? ['--env-file', path.join(tempRoot, 'postgres.env')]
    : [
        '--env',
        `POSTGRES_DB=${database}`,
        '--env',
        `POSTGRES_USER=${user}`,
        '--env',
        'POSTGRES_HOST_AUTH_METHOD=trust',
      ];
  const psqlAuth = scram ? ['-h', '127.0.0.1'] : [];
  let networkId;
  let containerId;
  let imageId;
  let serverVersion;
  let port;
  let cleanupFailure;
  const creationState = {
    networkCreateUncertain: false,
    containerCreateUncertain: false,
  };
  const cancellation = createCancellation();
  const guard = cancellation.throwIfCancelled;
  const commandOptions = {
    home: tempRoot,
    guard,
    signal: cancellation.signal,
    redactions,
  };
  let passed = false;

  const cleanup = async () => {
    let outcome = { containerId, networkId };
    try {
      outcome = await reconcileOwnedResources({
        docker: (args) => docker(args, { home: tempRoot, redactions }),
        runId,
        name,
        containerId,
        networkId,
        containerCreateUncertain: creationState.containerCreateUncertain,
        networkCreateUncertain: creationState.networkCreateUncertain,
      });
      containerId = outcome.containerId;
      networkId = outcome.networkId;
    } catch (error) {
      cleanupFailure = error;
      console.error(`CLEANUP_FAILED ${redact(error.message, redactions)}`);
    }
    fs.rmSync(tempRoot, { recursive: true, force: true });
    const complete = !cleanupFailure;
    console.log(
      `CLEANUP_ASSERTED container_id=${outcome.containerId ?? 'none'} container=${complete ? 'removed-owned-id-or-not-created' : 'FAILED'} network_id=${outcome.networkId ?? 'none'} network=${complete ? 'removed-owned-id-or-not-created' : 'FAILED'}`,
    );
    if (cleanupFailure) throw cleanupFailure;
  };
  const signalHandler = (signal) => {
    cancellation.request(signal);
  };
  process.on('SIGINT', signalHandler);
  process.on('SIGTERM', signalHandler);

  try {
    if (scram) writePostgresEnvironment(tempRoot, database, user, password);
    imageId = await docker(
      ['image', 'inspect', '--format', '{{.Id}}', IMAGE],
      commandOptions,
    );
    assert.ok(
      imageId,
      'required PostgreSQL image must already exist; pulls are disabled',
    );
    guard();
    port = await freePort();
    guard();
    networkId = await createPossiblyOwned(
      creationState,
      'networkCreateUncertain',
      () =>
        docker(
          [
            'network',
            'create',
            '--label',
            `${OWNER_LABEL}=${OWNER_VALUE}`,
            '--label',
            `${RUN_LABEL}=${runId}`,
            name,
          ],
          commandOptions,
        ),
    );
    containerId = await createPossiblyOwned(
      creationState,
      'containerCreateUncertain',
      () =>
        docker(
          [
            'create',
            '--pull=never',
            '--name',
            name,
            '--network',
            name,
            '--tmpfs',
            '/var/lib/postgresql/data:rw,noexec,nosuid,size=256m',
            '--publish',
            `127.0.0.1:${port}:5432`,
            ...authArgs,
            '--label',
            `${OWNER_LABEL}=${OWNER_VALUE}`,
            '--label',
            `${RUN_LABEL}=${runId}`,
            IMAGE,
          ],
          commandOptions,
        ),
    );
    await docker(['start', containerId], commandOptions);

    const details = JSON.parse(
      await docker(['inspect', containerId], commandOptions),
    )[0];
    assert.equal(details.Id, containerId);
    if (scram) {
      for (const entry of [
        'POSTGRES_HOST_AUTH_METHOD=scram-sha-256',
        'POSTGRES_INITDB_ARGS=--auth-host=scram-sha-256',
        `POSTGRES_PASSWORD=${password}`,
      ]) {
        if (!details.Config.Env?.includes(entry))
          throw new Error('Owned SCRAM authentication configuration mismatch');
      }
    }
    assert.equal(details.Config.Image, IMAGE);
    assert.equal(details.Config.Labels?.[OWNER_LABEL], OWNER_VALUE);
    assert.equal(details.Config.Labels?.[RUN_LABEL], runId);
    assert.equal(details.NetworkSettings.Networks[name]?.NetworkID, networkId);
    assert.equal(details.HostConfig.NetworkMode, name);
    const mounts = details.Mounts ?? [];
    assert.ok(
      mounts.every(
        (mount) =>
          mount.Type === 'tmpfs' &&
          mount.Destination === '/var/lib/postgresql/data',
      ),
    );
    assert.ok(
      mounts.length <= 1,
      'the container must have no bind mounts or persistent volumes',
    );
    assert.ok(details.HostConfig.Tmpfs?.['/var/lib/postgresql/data']);
    assert.equal(
      details.HostConfig.PortBindings['5432/tcp'][0].HostIp,
      '127.0.0.1',
    );
    assert.equal(
      details.HostConfig.PortBindings['5432/tcp'][0].HostPort,
      String(port),
    );
    const publishedPort = await waitForPublishedPort(
      containerId,
      tempRoot,
      30_000,
      guard,
      cancellation.signal,
    );
    assert.equal(
      publishedPort,
      port,
      'published PostgreSQL port must match the reserved loopback port',
    );
    assert.ok(Number.isInteger(port) && port > 0);
    const network = JSON.parse(
      await docker(['network', 'inspect', name], commandOptions),
    )[0];
    assert.equal(network.Id, networkId);
    assert.equal(
      network.Internal,
      false,
      'each run uses its own dedicated Docker network',
    );
    assert.equal(network.Labels?.[OWNER_LABEL], OWNER_VALUE);
    assert.equal(network.Labels?.[RUN_LABEL], runId);
    assert.deepEqual(Object.keys(network.Containers ?? {}), [containerId]);
    const proof = {
      suite,
      owner: OWNER_VALUE,
      runId,
      containerId,
      networkId,
      networkName: name,
      image: IMAGE,
      imageId,
      networkIsolated: true,
      networkMembers: 1,
      publishedHost: '127.0.0.1',
      publishedPort: port,
      database,
      user,
      auth: scram ? 'isolated-scram' : 'isolated-trust',
      baselinePatient: crypto.randomUUID(),
      baselineOdontogram: crypto.randomUUID(),
      baselineTime: '2026-01-02T03:04:05.678Z',
      baselineJson: JSON.stringify({
        synthetic: ['baseline', null, 7],
        intact: true,
      }),
    };
    if (!scram) assertProof(proof);
    fs.writeFileSync(proofFile, JSON.stringify(proof), {
      mode: 0o600,
      flag: 'wx',
    });
    await waitForServerInsideContainer(
      containerId,
      user,
      database,
      tempRoot,
      30_000,
      guard,
      cancellation.signal,
    );
    await waitForPostgres(port, 30_000, guard);
    serverVersion = await docker(
      [
        'exec',
        containerId,
        'psql',
        ...psqlAuth,
        '-At',
        '-U',
        user,
        '-d',
        database,
        '-c',
        'SHOW server_version',
      ],
      commandOptions,
    );
    assert.match(
      serverVersion,
      /^15\./,
      'the actual server major version must be PostgreSQL 15',
    );

    const databaseUrl = `${url}${port}/${database}?schema=public`;
    redactions.push(databaseUrl);
    const isolatedEnv = subprocessEnvironment({
      path: process.env.PATH,
      home: tempRoot,
      databaseUrl,
      runId,
      proofFile,
    });
    const schema = copyMigrationStage(apiRoot, tempRoot, false, suite);
    if (!pharmacy || dispensing)
      isolatedEnv.NINA_ODONTOGRAM_PG15_PRISMA_CLIENT = prepareIsolatedClient(
        schema,
        tempRoot,
      );
    const prismaCli = path.join(
      apiRoot,
      'node_modules',
      'prisma',
      'build',
      'index.js',
    );
    const migrate = (stage) =>
      run(
        process.execPath,
        [prismaCli, 'migrate', 'deploy', '--schema', schema],
        {
          cwd: tempRoot,
          env: isolatedEnv,
          guard,
          signal: cancellation.signal,
          redactions,
          stage,
        },
      );
    if (!pharmacy || dispensing)
      await run(process.execPath, [prismaCli, 'generate', '--schema', schema], {
        cwd: tempRoot,
        env: isolatedEnv,
        timeout: timeoutFor('prisma'),
        stage: 'prisma-generate',
        guard,
        signal: cancellation.signal,
        redactions,
      });
    await migrate('migrate-predecessors');
    const psql = (sql) =>
      docker(
        [
          'exec',
          containerId,
          'psql',
          ...psqlAuth,
          '-At',
          '-v',
          'ON_ERROR_STOP=1',
          '-U',
          user,
          '-d',
          database,
          '-c',
          sql,
        ],
        commandOptions,
      );
    if (scram) {
      assert.equal(
        await psql(
          "SELECT bool_and(auth_method = 'scram-sha-256') FROM pg_hba_file_rules WHERE type = 'host'",
        ),
        't',
        'all host authentication rules must use SCRAM',
      );
    }
    if (seed) {
      const { verifySeed } = require('./verify-seed-postgres.cjs');
      const seedCli = path.join(apiRoot, 'dist', 'seed', 'seed.js');
      console.log(
        await verifySeed({
          psql,
          apiRoot,
          runSeed: (args, env = {}) =>
            run(process.execPath, [seedCli, ...args], {
              ...commandOptions,
              cwd: tempRoot,
              env: { ...isolatedEnv, ...env },
              timeout: timeoutFor('jest'),
            }),
        }),
      );
      passed = true;
      return;
    }
    if (simulationPostgres) {
      const {
        createSimulationFixtures,
        fixtureSql,
      } = require('./simulation-real-fixtures.cjs');
      const { hashPassword } = require('../dist/modules/auth/password-hash.js');
      const fixtures = await createSimulationFixtures(hashPassword);
      redactions.push(fixtures.password, fixtures.user.passwordHash);
      await psql(fixtureSql(fixtures));
      const verified = await psql(
        `SELECT (SELECT count(*) FROM "User" WHERE "id" = '${fixtures.user.id}' AND "username" = '${fixtures.user.username}' AND "passwordHash" = '${fixtures.user.passwordHash}' AND "role" = 'STUDENT') = 1 AND (SELECT count(*) FROM "Patient" WHERE "id" = '${fixtures.patient.id}' AND "isSimulated" = true) = 1`,
      );
      assert.equal(
        verified,
        't',
        'synthetic fixtures must persist in owned PostgreSQL',
      );
      console.log('SIMULATION_POSTGRES_FIXTURES_PASSED');
      if (simulationReal) {
        const output = await run(
          process.execPath,
          [
            path.join(
              apiRoot,
              '../frontend/scripts/simulation-browser.e2e.mjs',
            ),
          ],
          {
            ...commandOptions,
            cwd: tempRoot,
            env: {
              ...isolatedEnv,
              NINA_SIMULATION_REAL_BROWSER: '1',
              NINA_SIMULATION_USERNAME: fixtures.user.username,
              NINA_SIMULATION_INSTRUCTOR_USERNAME: fixtures.instructor.username,
              NINA_SIMULATION_ADMIN_USERNAME: fixtures.administrator.username,
              NINA_SIMULATION_PASSWORD: fixtures.password,
              NINA_SIMULATION_PATIENT_ID: fixtures.patient.id,
            },
            timeout: timeoutFor('jest'),
          },
        );
        assert.equal(
          output.split('\n').at(-1),
          'SIMULATION_REAL_BROWSER_PASSED',
        );
        const proof = await psql(`SELECT
          (SELECT count(*) FROM "SimulatedImmunization" WHERE "patientId" = '${fixtures.patient.id}' AND "vaccineCode" = 'PRACTICE-ONE' AND "dateAdministered" = '2026-01-01') = 1
          AND (SELECT count(*) FROM "SimulationAuditEvent" a JOIN "SimulatedImmunization" i ON i.id = a."immunizationId" WHERE a."actorId" = '${fixtures.user.id}' AND a."patientId" = '${fixtures.patient.id}' AND a.action = 'IMMUNIZATION_CREATED' AND i."patientId" = a."patientId" AND i."vaccineCode" = 'PRACTICE-ONE') = 1
          AND NOT EXISTS (SELECT 1 FROM "Immunization" WHERE "patientId" = '${fixtures.patient.id}')
          AND (SELECT count(*) = 3 AND bool_and("revokedAt" IS NOT NULL) FROM "AuthSession" WHERE "userId" = '${fixtures.user.id}')
          AND (SELECT count(*) FROM "RefreshToken" t JOIN "AuthSession" s ON s.id = t."sessionId" WHERE s."userId" = '${fixtures.user.id}') = 4
          AND (SELECT count(*) FROM "Encounter" WHERE "patientId" = '${fixtures.patient.id}' AND "appointmentId" = '${fixtures.appointment.id}' AND "professionalId" = '${fixtures.professional.id}' AND "date" = '2026-03-02T14:00:00.000Z' AND "status" = 'COMPLETED' AND "symptoms" = 'Dolor de muela hace dos días' AND "soapSubjective" = 'Dolor al masticar' AND "soapObjective" = 'Caries en 36' AND "soapAssessment" = 'Caries profunda' AND "soapPlan" = 'Control en 7 días') = 1
          AND (SELECT count(*) FROM "Encounter" WHERE "patientId" = '${fixtures.patient.id}' AND "appointmentId" = '${fixtures.openAppointments[0].id}' AND "date" = '2026-02-02T14:00:00.000Z' AND "soapSubjective" = 'Guardado lento' AND "status" = 'COMPLETED' AND "soapPlan" IS NULL) = 1
          AND (SELECT count(*) FROM "Encounter" WHERE "patientId" = '${fixtures.patient.id}' AND "appointmentId" = '${fixtures.openAppointments[1].id}' AND "date" = '2026-02-01T14:00:00.000Z' AND "soapSubjective" = 'Segunda abierta' AND "soapObjective" = 'Objetivo de esta pestaña' AND "soapPlan" = 'Plan de la otra pestaña' AND "status" = 'COMPLETED') = 1
          AND (SELECT count(*) FROM "VitalSignsReading") = 2
          AND (SELECT count(*) FROM "HealthControlRecord") = 3
          AND (SELECT count(*) FROM "HealthControlRecord" r JOIN "Patient" b ON b.id = r."patientId" WHERE b."firstName" = 'Bebé' AND b."lastName" = 'Lovelace' AND r."patientSimulated" = true AND r."recordedById" = '${fixtures.user.id}' AND r."encounterId" IS NULL AND r."definitionId" = 'supervision-control' AND r."definitionVersion" = 1 AND r."answers" = jsonb_build_object('control', 'CONTROL_3M', 'performedOn', to_char(b."dateOfBirth" + interval '2 months' + interval '21 days', 'YYYY-MM-DD'))) = 1
          AND (SELECT count(*) FROM "HealthControlRecord" WHERE "patientId" = '${fixtures.patient.id}' AND "patientSimulated" = true AND "recordedById" = '${fixtures.user.id}' AND "encounterId" IS NULL AND "definitionId" = 'general-control' AND "definitionVersion" = 1 AND "answers" = '{"performedBy": "NURSE", "observations": "Control de prueba"}'::jsonb) = 1
          AND (SELECT count(*) FROM "HealthControlRecord" WHERE "patientId" = '${fixtures.patient.id}' AND "encounterId" IS NULL AND "answers" = '{"performedBy": "PHYSICIAN", "observations": "Sin novedades"}'::jsonb) = 1
          AND (SELECT count(*) FROM "VitalSignsReading" WHERE "patientId" = '${fixtures.patient.id}' AND "patientSimulated" = true AND "recordedById" = '${fixtures.user.id}' AND "encounterId" IS NULL AND "systolicMmHg" = 150 AND "diastolicMmHg" = 95 AND "heartRateBpm" = 110 AND "temperatureC" = 38.5 AND "temperatureSite" = 'AXILLARY' AND "weightKg" = 70.25 AND "heightCm" = 175.5 AND "painScale" = 0 AND "waistCm" IS NULL) = 1
          AND (SELECT count(*) FROM "VitalSignsReading" r JOIN "Encounter" e ON e.id = r."encounterId" WHERE r."patientId" = '${fixtures.patient.id}' AND r."recordedById" = '${fixtures.user.id}' AND e."appointmentId" = '${fixtures.openAppointments[1].id}' AND r."heartRateBpm" = 72 AND r."systolicMmHg" IS NULL) = 1
          AND (SELECT count(*) FROM "Encounter") = 3
          AND (SELECT count(*) FROM "Patient" WHERE "firstName" = 'Ada' AND "lastName" = 'Lovelace' AND "isSimulated" = true AND "familyId" IS NULL AND "rut" ~ '^3[0-9][.][0-9]{3}[.][0-9]{3}-[0-9K]$' AND "identificationType" = 'RUN' AND "sex" = 'FEMALE' AND "healthInsurance" = 'FONASA' AND "fonasaTier" = 'B' AND "gestationalWeeksAtBirth" IS NULL AND "gestationalDaysAtBirth" IS NULL AND "birthWeightGrams" IS NULL AND "status" = 'ACTIVE' AND "statusChangedAt" IS NOT NULL) = 1
          AND (SELECT count(*) FROM "Patient" WHERE "status" = 'PASSIVE') = 0
          AND (SELECT count(*) FROM "Patient" WHERE "statusChangedAt" IS NOT NULL) = 1
          AND (SELECT count(*) FROM "Patient" WHERE "firstName" = 'Rosa' AND "lastName" = 'Quispe' AND "isSimulated" = true AND "identificationType" = 'FOREIGN_NO_RUN' AND "rut" IS NULL AND "motherId" IS NULL AND "foreignDocumentNumber" = 'AB123456' AND "foreignDocumentCountry" = 'PE' AND "sex" = 'FEMALE' AND "healthInsurance" = 'NONE' AND "fonasaTier" IS NULL AND "gestationalWeeksAtBirth" IS NULL AND "gestationalDaysAtBirth" IS NULL AND "birthWeightGrams" IS NULL) = 1
          AND (SELECT count(*) FROM "Patient" b JOIN "Patient" m ON m.id = b."motherId" WHERE b."firstName" = 'Bebé' AND b."lastName" = 'Lovelace' AND b."isSimulated" = true AND b."identificationType" = 'NEWBORN_NO_RUN' AND b."rut" IS NULL AND b."foreignDocumentNumber" IS NULL AND b."sex" = 'INDETERMINATE' AND b."healthInsurance" = 'ISAPRE' AND b."fonasaTier" IS NULL AND b."gestationalWeeksAtBirth" = 30 AND b."gestationalDaysAtBirth" = 2 AND b."birthWeightGrams" = 1400 AND m."firstName" = 'Ada' AND m."lastName" = 'Lovelace' AND m."isSimulated" = true) = 1
          AND (SELECT count(*) FROM "Prescription") = 5
          AND (SELECT count(*) FROM "Medication" WHERE "code" = 'E2E-PARACETAMOL' AND "renalPrecaution" AND "sentinel" AND "controlled") = 1
          AND (SELECT count(*) FROM "Prescription" p JOIN "Encounter" e ON e.id = p."encounterId" JOIN "PrescriptionItem" i ON i."prescriptionId" = p.id WHERE p."patientId" = '${fixtures.patient.id}' AND p."isExternal" AND p."status" = 'CANCELLED' AND p."cancelledById" = '${fixtures.user.id}' AND e."appointmentId" = '${fixtures.openAppointments[1].id}' AND p."type" = 'CHRONIC' AND p."nextDispatchDate" IS NULL AND i."quantity" = 40 AND i."releasedQuantity" IS NULL AND i."reservedQuantity" = 0) = 1
          AND (SELECT count(*) FROM "Prescription" p WHERE p."patientId" = '${fixtures.patient.id}' AND p."recordedById" = '${fixtures.user.id}' AND p."paperRegisteredAt" IS NOT NULL AND p."diagnosisCode" = 'J00' AND p."origin" = 'Hospital sintético' AND p."encounterId" IS NULL AND p."date" < p."paperRegisteredAt" - interval '4 days') = 1
          AND (SELECT count(*) FROM "Prescription" p WHERE p."patientId" = '${fixtures.patient.id}' AND p."recordedById" = '${fixtures.user.id}' AND p."paperRegisteredAt" IS NOT NULL AND p."diagnosisCode" = 'J00' AND p."origin" IS NULL AND p."encounterId" IS NOT NULL) = 1
          AND (SELECT count(*) FROM "Prescription" p JOIN "Encounter" e ON e.id = p."encounterId" JOIN "PrescriptionItem" i ON i."prescriptionId" = p.id JOIN "Medication" m ON m.id = i."medicationId" WHERE p."patientId" = '${fixtures.patient.id}' AND p."recordedById" = '${fixtures.user.id}' AND p."status" = 'CANCELLED' AND p."cancelledById" = '${fixtures.user.id}' AND e."appointmentId" = '${fixtures.openAppointments[1].id}' AND m."code" = 'E2E-PARACETAMOL' AND i."quantity" = 60 AND i."releasedQuantity" = 30 AND i."reservedQuantity" = 0 AND p."nextDispatchDate" IS NOT NULL AND p."renalImpairment") = 1
          AND (SELECT count(*) FROM "PrescriptionDispensing" d JOIN "Prescription" p ON p.id = d."prescriptionId" WHERE d."nextDispatchDate" = p."nextDispatchDate") = 1
          AND (SELECT count(*) FROM "Prescription" p JOIN "PrescriptionItem" i ON i."prescriptionId" = p.id WHERE p."patientId" = '${fixtures.patient.id}' AND p."status" = 'REJECTED' AND p."closedById" = '${fixtures.user.id}' AND p."closureReason" = 'Receta sintética ilegible' AND i."quantity" = 1 AND i."reservedQuantity" = 0) = 1
          AND (SELECT count(*) FROM "PrescriptionDispensing") = 4
          AND (SELECT string_agg(v."reason", '|' ORDER BY v."createdAt") FROM "PrescriptionDispensingReversal" v WHERE v."reversedById" = '${fixtures.user.id}') = 'Cantidad equivocada|Era a domicilio'
          AND (SELECT count(*) FROM "PrescriptionDispensing" d JOIN "PrescriptionDispensingAllocation" a ON a."dispensingId" = d.id JOIN "PrescriptionDispensingShortage" s ON s."dispensingId" = d.id WHERE d."dispensedById" = '${fixtures.user.id}' AND d."warehouseId" IS NOT NULL AND d."recipientName" = 'Persona Sintética' AND d."homeDeliveryBy" IS NULL AND d."pickedUpByPatient" IS NULL AND a."quantity" = 3 AND s."reason" = 'OUT_OF_STOCK') = 1
          AND (SELECT count(*) FROM "PrescriptionDispensing" d JOIN "PrescriptionDispensingAllocation" a ON a."dispensingId" = d.id JOIN "PrescriptionDispensingShortage" s ON s."dispensingId" = d.id JOIN "PrescriptionDispensingReversal" v ON v."dispensingId" = d.id WHERE d."warehouseId" IS NOT NULL AND d."pickedUpByPatient" AND a."quantity" = 2 AND s."reason" = 'PATIENT_HAS_TREATMENT') = 2
          AND (SELECT count(*) FROM "PrescriptionDispensing" d JOIN "PrescriptionDispensingAllocation" a ON a."dispensingId" = d.id LEFT JOIN "PrescriptionDispensingReversal" v ON v."dispensingId" = d.id WHERE v."dispensingId" IS NULL AND d."homeDeliveryBy" = 'Encargado Sintético' AND d."homeDeliveryAt" = '2026-12-26T13:00:00.000Z' AND d."pickedUpByPatient" IS NULL AND a."quantity" = 2) = 1
          AND (SELECT count(*) FROM "Patient" WHERE "firstName" = 'Nieve' AND "identificationType" = 'NEWBORN_NO_RUN' AND "motherId" IS NULL AND "motherName" = 'Marta Sintética' AND "motherRut" = '30.111.222-3') = 1
          AND (SELECT count(*) FROM "PatientBackground") = 1
          AND (SELECT count(*) FROM "PatientBackground" b JOIN "Patient" p ON p.id = b."patientId" JOIN "FamilyHistoryEntry" f ON f."patientId" = b."patientId" WHERE p."firstName" = 'Rosa' AND b."version" = 3 AND b."allergies" = 'Penicilina y látex' AND b."habits" = 'No fuma' AND b."surgeries" IS NULL AND b."updatedById" = '${fixtures.user.id}' AND f."condition" = 'Diabetes' AND f."relationship" = 'MOTHER') = 1
          AND (SELECT count(*) FROM "HealthProblem" h JOIN "Patient" p ON p.id = h."patientId" WHERE p."firstName" = 'Rosa' AND h."code" LIKE 'J45%' AND h."status" = 'ACTIVE' AND h."recordedById" = '${fixtures.user.id}') = 1
          AND (SELECT count(*) FROM "HealthProblem" h JOIN "Patient" p ON p.id = h."patientId" WHERE p."firstName" = 'Rosa' AND h."code" IS NULL AND h."text" = 'Mareo al levantarse' AND h."status" = 'ACTIVE') = 1
          AND (SELECT count(*) FROM "HealthProblem") = 4
          AND (SELECT count(*) FROM "HealthProblem" p JOIN "Patient" pt ON pt.id = p."patientId" WHERE pt."firstName" = 'Ada' AND pt."lastName" = 'Lovelace' AND p."patientSimulated" = true AND p."code" = 'I10' AND p."status" = 'RESOLVED' AND p."startedOn" = '2024-03-01' AND p."recordedById" = '${fixtures.user.id}' AND p."resolvedById" = '${fixtures.user.id}' AND p."resolvedOn" >= p."startedOn" AND p."resolvedOn" <= (now() AT TIME ZONE 'America/Santiago')::date) = 1
          AND (SELECT count(*) FROM "HealthProblem" p JOIN "Patient" pt ON pt.id = p."patientId" WHERE pt."firstName" = 'Ada' AND pt."lastName" = 'Lovelace' AND p."patientSimulated" = true AND p."code" = 'E11.9' AND p."status" = 'ACTIVE' AND p."recordedById" = '${fixtures.user.id}' AND p."resolvedOn" IS NULL AND p."resolvedById" IS NULL AND p."startedOn" <= (now() AT TIME ZONE 'America/Santiago')::date) = 1
          AND (SELECT count(*) FROM "StockOrder") = 4
          AND (SELECT count(*) FROM "StockOrder" o JOIN "StockOrderDispatchLine" d ON d."orderId" = o.id JOIN "StockReception" r ON r.id = o."receptionId" JOIN "StockReceptionLine" l ON l."receptionId" = r.id JOIN "Batch" b ON b.id = l."batchId" WHERE o."status" = 'RECEIVED' AND d."lotNumber" = 'E2E-PEDIDO' AND d."quantity" = 3 AND b."lotNumber" = d."lotNumber" AND l."quantity" = 3 AND r."documentNumber" = 'GUIA-E2E-1' AND r."originName" = 'Bodega Central') = 1
          AND (SELECT count(*) FROM "StockOrder" WHERE "status" = 'REJECTED' AND "rejectionReason" = 'Sin stock en la central' AND "receptionId" IS NULL) = 1
          AND (SELECT count(*) FROM "StockOrder" o JOIN "StockReception" r ON r.id = o."receptionId" WHERE o."status" = 'RECEIVED' AND r."documentNumber" = 'GUIA-RIVAL') = 1
          AND (SELECT count(*) FROM "StockOrderDispatchLine") = 2`);
        // Three sessions: the /practice one, which is renewed once (two refresh
        // tokens), the /app shell one and the student's look at the orders (one
        // refresh token each). All are revoked.
        assert.equal(
          proof,
          't',
          'Expected simulated record, audit, refresh, three revoked sessions, the edited encounter, the two encounters of the held save (one completed elsewhere, its refused edit not stored; the other holding what two tabs saved, each its own section, and completed elsewhere after a vital signs reading was saved inside it), the external prescription of the open encounter (cancelled, holding nothing) and its two others, one cancelled after two standing dispatches and two undone ones (the delivery whose answer was lost recorded once) and one rejected (the quantity of 0 and the one after completion not stored), the two typed from paper (one with an origin, its copy with an encounter), the two vital signs readings (the saturation of 101 and the save into the completed encounter not stored), the two health control records (the yes/no answered as text not stored) one created practice patient and the two health problems of the second patient (hypertension resolved, diabetes active, none of the refused ones stored) and the four orders to the central warehouse (one annulled, one dispatched in part and received, one rejected, one whose late rejection and reception were refused)',
        );
        console.log('SIMULATION_REAL_BROWSER_PASSED');
      }
      passed = true;
      return;
    }
    if (pharmacy) {
      if (dispensing) {
        copyMigrationStage(apiRoot, tempRoot, true, suite);
        await migrate('migrate-history');
        const output = await run(
          process.execPath,
          [path.join(__dirname, 'verify-pharmacy-dispensing.cjs')],
          {
            ...commandOptions,
            cwd: tempRoot,
            env: { ...isolatedEnv, NINA_PHARMACY_DISPENSING_PG15: '1' },
            timeout: timeoutFor('jest'),
          },
        );
        assert.equal(
          output,
          'PHARMACY_SERVICE_BASELINE_PASSED deliveries=3 expiry_rejections=1',
        );
        console.log(output);
        passed = true;
        return;
      }
      const {
        seedLegacy,
        verifyLedger,
      } = require('./verify-pharmacy-ledger.cjs');
      const snapshot = await seedLegacy(psql);
      copyMigrationStage(apiRoot, tempRoot, true, suite);
      await migrate();
      await verifyLedger(psql, snapshot);
      passed = true;
      return;
    }
    if (!auth) {
      await psql(
        `INSERT INTO "Patient" ("id","rut","firstName","lastName","dateOfBirth","updatedAt") VALUES ('${proof.baselinePatient}','synthetic-${proof.baselinePatient}','Synthetic','Verification','1990-01-01 00:00:00','2026-01-02 03:04:05.678')`,
      );
      await psql(
        `INSERT INTO "Odontogram" ("id","patientId","teethStates","updatedAt") VALUES ('${proof.baselineOdontogram}','${proof.baselinePatient}','${proof.baselineJson}'::jsonb,'2026-01-02 03:04:05.678')`,
      );
      copyMigrationStage(apiRoot, tempRoot, true);
      await migrate('migrate-history');
    }

    const jestPackage = path.dirname(
      path.dirname(require.resolve('jest', { paths: [apiRoot] })),
    );
    const jestCli = path.join(jestPackage, 'bin', 'jest.js');
    const jestReport = path.join(tempRoot, 'jest-results.json');
    const scenario = jestScenario(suite);
    await run(
      process.execPath,
      [
        jestCli,
        '--runInBand',
        '--runTestsByPath',
        scenario.testPath,
        '--json',
        '--outputFile',
        jestReport,
      ],
      {
        cwd: apiRoot,
        env: {
          ...isolatedEnv,
          ...(auth ? { NINA_AUTH_SESSION_REVOCATION_PG15: '1' } : {}),
        },
        timeout: timeoutFor('jest'),
        redactions,
        guard,
        signal: cancellation.signal,
      },
    );
    const testSummary = JSON.parse(fs.readFileSync(jestReport, 'utf8'));
    assert.equal(
      testSummary.numPassedTests,
      scenario.expectedTests,
      'all selected PostgreSQL regression scenarios must pass',
    );
    assert.equal(testSummary.numFailedTests, 0);
    assert.equal(testSummary.numPendingTests, 0);
    console.log(
      `JEST_TESTS passed=${testSummary.numPassedTests} failed=${testSummary.numFailedTests} pending=${testSummary.numPendingTests}`,
    );
    passed = true;
  } catch (error) {
    console.error(`PG15_SUITE_FAILED ${redact(error.message, redactions)}`);
    process.exitCode = 1;
  } finally {
    try {
      await cleanup();
    } catch (error) {
      cleanupFailure = error;
      console.error(`CLEANUP_FAILED ${redact(error.message, redactions)}`);
      process.exitCode = 1;
    }
    process.removeListener('SIGINT', signalHandler);
    process.removeListener('SIGTERM', signalHandler);
    if (cancellation.exitCode) process.exitCode = cancellation.exitCode;
    if (cleanupFailure) process.exitCode = 1;
    if (passed && !cleanupFailure && !cancellation.exitCode) {
      console.log(
        `PG15_SUITE_PASSED server=${serverVersion} image=${IMAGE} image_id=${imageId} container_id=${containerId} network_id=${networkId} port=127.0.0.1:${port} auth=${proofAuth(suite)} network=dedicated storage=tmpfs`,
      );
    }
  }
}

if (require.main === module) {
  main().catch((error) => {
    console.error(`PG15_SUITE_FAILED ${error.message}`);
    process.exitCode = 1;
  });
}

module.exports = {
  prepareIsolatedClient,
  parseSuite,
  jestScenario,
  writePostgresEnvironment,
  copyMigrationStage,
  createCancellation,
  createPossiblyOwned,
  dockerArgs,
  ownedContainerId,
  reconcileOwnedResources,
  run,
  subprocessEnvironment,
  timeoutFor,
  validateIsolatedClient,
};
