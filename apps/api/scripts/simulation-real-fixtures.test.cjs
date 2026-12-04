const test = require('node:test');
const assert = require('node:assert/strict');
const { createSimulationFixtures } = require('./simulation-real-fixtures.cjs');

test('creates distinct synthetic student and simulated patient fixtures with hashed credentials', async () => {
  const hash = async (password) => `synthetic-hash:${password}`;
  const first = await createSimulationFixtures(hash);
  const second = await createSimulationFixtures(hash);
  assert.equal(first.user.role, 'STUDENT');
  assert.equal(first.patient.isSimulated, true);
  assert.equal(first.user.passwordHash, `synthetic-hash:${first.password}`);
  assert.notEqual(first.user.username, second.user.username);
  assert.notEqual(first.password, second.password);
  assert.notEqual(first.patient.rut, second.patient.rut);
  assert.ok(first.password.length >= 15);
});

test('builds a fixed synthetic fixture insert with validated values', async () => {
  const { fixtureSql } = require('./simulation-real-fixtures.cjs');
  const fixture = await createSimulationFixtures(
    async () =>
      '$nina$scrypt$v=1$N=131072,r=8,p=1$aaaaaaaaaaaaaaaaaaaaaa$' +
      'a'.repeat(86),
  );
  const sql = fixtureSql(fixture);
  assert.match(sql, /BEGIN;/);
  assert.match(sql, /INSERT INTO "User"/);
  assert.match(sql, /INSERT INTO "Patient"/);
  assert.match(sql, /COMMIT;/);
  fixture.user.username = 'x\'); DROP TABLE "User"; --';
  assert.throws(() => fixtureSql(fixture));
});
