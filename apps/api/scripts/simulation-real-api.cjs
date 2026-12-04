const { generateKeyPairSync } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { writeFileSync } = require('node:fs');
const assert = require('node:assert/strict');
const Module = require('node:module');
const { ownedConfig } = require('./verify-pharmacy-dispensing.cjs');
const { dockerArgs } = require('./verify-odontogram-postgres.cjs');

async function startSimulationApi({ key, cert, signingKey }) {
  const env = process.env;
  const config = await ownedConfig(
    env,
    (args, { root }) => {
      // Keep inspection in the browser command's process group on cancellation.
      try {
        return JSON.parse(
          execFileSync('docker', dockerArgs(args), {
            env: { PATH: env.PATH, HOME: root },
            stdio: ['ignore', 'pipe', 'ignore'],
            timeout: 5000,
            maxBuffer: 1024 * 1024,
            encoding: 'utf8',
          }),
        );
      } catch {
        throw new Error('Could not reverify the owned PostgreSQL resources');
      }
    },
    'simulation-real',
  );
  const entry = require.resolve('@prisma/client');
  assert.ok(!require.cache[entry], 'Installed client must not be loaded');
  const binding = new Module(entry);
  binding.filename = entry;
  binding.loaded = true;
  binding.exports = require(config.clientPath);
  require.cache[entry] = binding;

  const signing = generateKeyPairSync('rsa', { modulusLength: 2048 });
  writeFileSync(
    signingKey,
    signing.privateKey.export({ type: 'pkcs8', format: 'pem' }),
    { mode: 0o600, flag: 'wx' },
  );
  const { startLocalApi } = require('../dist/local-bootstrap.js');
  return startLocalApi({
    NINA_TLS_KEY_FILE: key,
    NINA_TLS_CERT_FILE: cert,
    NINA_SIGNING_KEY_FILE: signingKey,
    NINA_AUTH_ISSUER: 'simulation-proof',
    NINA_AUTH_AUDIENCE: 'simulation-browser',
    NINA_AUTH_ACCESS_SECONDS: '60',
    NINA_AUTH_REFRESH_SECONDS: '3600',
    NINA_AUTH_JSON_MAX_BYTES: '4096',
    NINA_AUTH_JSON_TIMEOUT_MS: '1000',
    NINA_AUTH_ATTEMPT_WINDOW_MS: '60000',
    NINA_AUTH_ATTEMPTS_PER_USER: '10',
    NINA_AUTH_ATTEMPTS_GLOBAL: '100',
    NINA_AUTH_TRACKED_USERS: '100',
  });
}
module.exports = { startSimulationApi };
