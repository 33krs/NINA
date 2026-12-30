'use strict';

const { execFileSync, spawnSync } = require('node:child_process');
const { resolve } = require('node:path');
const { test } = require('node:test');
const assert = require('node:assert/strict');

test('Compose passes the configured passwords under the image environment keys', () => {
  const output = execFileSync(
    'docker',
    ['compose', 'config', '--format', 'json'],
    {
      cwd: resolve(__dirname, '../../..'),
      env: {
        ...process.env,
        POSTGRES_PASSWORD: 'test-postgres',
        RABBITMQ_DEFAULT_PASS: 'test-rabbitmq',
      },
      encoding: 'utf8',
    },
  );
  const services = JSON.parse(output).services;
  assert.equal(
    services.postgres.environment.POSTGRES_PASSWORD,
    'test-postgres',
  );
  assert.equal(
    services.rabbitmq.environment.RABBITMQ_DEFAULT_PASS,
    'test-rabbitmq',
  );
  assert.ok(
    !Object.hasOwn(services.postgres.environment, 'POSTGRES_PASSWORD:'),
  );
  assert.ok(
    !Object.hasOwn(services.rabbitmq.environment, 'RABBITMQ_DEFAULT_PASS:'),
  );
  for (const [name, expected] of Object.entries({
    postgres: ['5432'],
    redis: ['6379'],
    rabbitmq: ['5672', '15672'],
  })) {
    assert.deepEqual(
      services[name].ports.map((port) => port.published).sort(),
      expected.sort(),
    );
    for (const port of services[name].ports) {
      assert.equal(port.host_ip, '127.0.0.1');
      assert.equal(String(port.target), port.published);
    }
  }
});

test('the install stack needs no settings and publishes only the app, to this computer', () => {
  const env = { ...process.env };
  delete env.POSTGRES_PASSWORD;
  delete env.RABBITMQ_DEFAULT_PASS;
  const output = execFileSync(
    'docker',
    ['compose', '-f', 'compose.app.yml', 'config', '--format', 'json'],
    { cwd: resolve(__dirname, '../../..'), env, encoding: 'utf8' },
  );
  const { name, services } = JSON.parse(output);
  // Its own project, so its volumes never are the developer's database.
  assert.equal(name, 'nina-app');
  assert.deepEqual(
    Object.values(services)
      .flatMap((service) => service.ports ?? [])
      .map((port) => [port.host_ip, port.published, port.target]),
    [['127.0.0.1', '3001', 3001]],
  );
  assert.deepEqual(
    Object.keys(services).filter((service) => services[service].ports),
    ['app'],
  );
  // No container depends on another one's network: any of them can restart.
  for (const service of ['app', 'postgres', 'redis'])
    assert.equal(services[service].network_mode, undefined);
  assert.equal(services.postgres.environment.POSTGRES_PASSWORD, undefined);
  // Only the app writes its keys, right before serving them.
  assert.deepEqual(
    Object.keys(services).filter((service) =>
      services[service].volumes?.some((volume) => volume.source === 'keys'),
    ),
    ['app'],
  );
  // A stop waits for the migrations instead of cutting one in half.
  assert.equal(services.app.stop_grace_period, '2m0s');
  // Docker shutting down stops every container at once: on SIGTERM PostgreSQL
  // lets the migrating session finish, which its own signal would abort.
  assert.equal(services.postgres.stop_signal, 'SIGTERM');
  assert.equal(services.postgres.stop_grace_period, '1m0s');
});

test('environment variants are ignored while the example remains trackable', () => {
  const cwd = resolve(__dirname, '../../..');
  const ignored = execFileSync(
    'git',
    [
      'check-ignore',
      '--no-index',
      '--',
      '.env',
      '.env.production',
      '.env.production.local',
    ],
    { cwd, encoding: 'utf8' },
  );
  assert.deepEqual(ignored.trim().split('\n'), [
    '.env',
    '.env.production',
    '.env.production.local',
  ]);
  assert.equal(
    spawnSync(
      'git',
      ['check-ignore', '--no-index', '--quiet', '.env.example'],
      { cwd },
    ).status,
    1,
  );
});
