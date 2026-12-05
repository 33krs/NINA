'use strict';

const { execFileSync } = require('node:child_process');
const { resolve } = require('node:path');
const { test } = require('node:test');
const assert = require('node:assert/strict');

test('Compose passes the configured passwords under the image environment keys', () => {
  const output = execFileSync('docker', ['compose', 'config', '--format', 'json'], {
    cwd: resolve(__dirname, '../../..'),
    env: { ...process.env, POSTGRES_PASSWORD: 'test-postgres', RABBITMQ_DEFAULT_PASS: 'test-rabbitmq' },
    encoding: 'utf8',
  });
  const services = JSON.parse(output).services;
  assert.equal(services.postgres.environment.POSTGRES_PASSWORD, 'test-postgres');
  assert.equal(services.rabbitmq.environment.RABBITMQ_DEFAULT_PASS, 'test-rabbitmq');
  assert.ok(!Object.hasOwn(services.postgres.environment, 'POSTGRES_PASSWORD:'));
  assert.ok(!Object.hasOwn(services.rabbitmq.environment, 'RABBITMQ_DEFAULT_PASS:'));
});
