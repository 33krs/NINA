import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateRealTestOrigin } from './simulation-real-origin.mjs';

test('accepts only an HTTPS loopback origin with an explicit port', () => {
  assert.equal(validateRealTestOrigin('https://localhost:34567'), 'https://localhost:34567');
  for (const value of ['http://localhost:34567', 'https://example.com:34567', 'https://localhost', 'https://localhost:34567/path', 'https://user@localhost:34567', 'https://localhost:0', 'https://localhost:65536', 'https://localhost:443', 'https://localhost:00001', null]) {
    assert.throws(() => validateRealTestOrigin(value));
  }
});
