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
  assert.notEqual(first.family.code, second.family.code);
  assert.notEqual(first.appointment.id, second.appointment.id);
  assert.notEqual(first.cancelledAppointment.id, first.appointment.id);
  assert.equal(first.openAppointments.length, 2);
  assert.equal(
    new Set([first.appointment.id, ...first.openAppointments.map((a) => a.id)])
      .size,
    3,
  );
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
  assert.match(sql, /INSERT INTO "Professional"/);
  assert.match(sql, /INSERT INTO "Family"/);
  assert.match(sql, /INSERT INTO "Patient"/);
  assert.match(sql, /INSERT INTO "Appointment"/);
  // One medication, so the catalog has something to prescribe.
  assert.match(sql, /INSERT INTO "Medication" .*'E2E-PARACETAMOL'/);
  // Less stock than the scenario prescribes, so the sheet shows the shortage.
  assert.match(sql, /INSERT INTO "Batch" .*'E2E-LOT'.*, 20 FROM "Medication"/);
  assert.equal(sql.match(/'CONFIRMED'\)/g).length, 3);
  for (const open of fixture.openAppointments)
    assert.ok(sql.includes(`'${open.id}', '${fixture.patient.id}'`));
  assert.equal(sql.match(/'CANCELLED'\)/g).length, 1);
  // Twenty older immunizations, so with the one the practice flow registers the
  // patient has a second page (the API pages immunizations by 20).
  assert.match(
    sql,
    new RegExp(
      `INSERT INTO "SimulatedImmunization" \\("id", "patientId", "vaccineCode", "dateAdministered"\\) SELECT gen_random_uuid\\(\\)::text, '${fixture.patient.id}', 'SEED-' \\|\\| lpad\\(n::text, 2, '0'\\), '2025-01-' \\|\\| lpad\\(n::text, 2, '0'\\) FROM generate_series\\(1, 20\\) AS n;`,
    ),
  );
  assert.ok(
    sql.indexOf('INSERT INTO "Patient"') <
      sql.indexOf('INSERT INTO "SimulatedImmunization"'),
    'the patient must exist before its immunizations',
  );
  // Twenty more simulated patients, sorted after the others by surname, so with
  // the fixture patient the list has a second page (the API pages patients by
  // 20) and the patients the flow uses stay on the first one. Their RUTs do not
  // contain the word the flow searches for.
  assert.ok(
    sql.includes(
      `INSERT INTO "Patient" ("id", "rut", "firstName", "lastName", "dateOfBirth", "isSimulated", "updatedAt") SELECT gen_random_uuid()::text, 'zeta-seed-' || lpad(n::text, 2, '0'), 'Seed ' || lpad(n::text, 2, '0'), 'Zeta', '2000-01-01', true, NOW() FROM generate_series(1, 20) AS n;`,
    ),
    'twenty simulated patients that sort last',
  );
  assert.ok(
    !/zeta-seed-[^']*synthetic/i.test(sql),
    'the seeded RUTs must not match the search of the flow',
  );
  assert.ok(
    sql.includes(
      `'${fixture.cancelledAppointment.id}', '${fixture.patient.id}'`,
    ),
    'the cancelled appointment belongs to the patient',
  );
  assert.ok(
    sql.indexOf('INSERT INTO "Family"') < sql.indexOf('INSERT INTO "Patient"'),
    'the family must exist before the patient that points at it',
  );
  assert.ok(
    sql.includes(`"familyId"`) && sql.includes(`'${fixture.family.id}', NOW()`),
  );
  assert.match(sql, /COMMIT;/);
  fixture.user.username = 'x\'); DROP TABLE "User"; --';
  assert.throws(() => fixtureSql(fixture));
  fixture.user.username = `test-${'a'.repeat(24)}`;
  fixture.family.code = 'x\'); DROP TABLE "Family"; --';
  assert.throws(() => fixtureSql(fixture));
  fixture.family.code = `synthetic-family-${'a'.repeat(36)}`;
  fixture.appointment.professionalId = 'x\'); DROP TABLE "Appointment"; --';
  assert.throws(() => fixtureSql(fixture));
  fixture.appointment.professionalId = fixture.professional.id;
  fixture.cancelledAppointment.id = 'x\'); DROP TABLE "Appointment"; --';
  assert.throws(() => fixtureSql(fixture));
  fixture.cancelledAppointment.id = '11111111-1111-4111-8111-111111111111';
  fixture.openAppointments[1].id = 'x\'); DROP TABLE "Appointment"; --';
  assert.throws(() => fixtureSql(fixture));
});
