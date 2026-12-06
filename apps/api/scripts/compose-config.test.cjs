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
