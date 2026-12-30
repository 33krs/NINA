'use strict';

/*
 * The live proof of the seed command (`--suite=seed` of
 * verify-odontogram-postgres.cjs). The runner gives it an owned, migrated and
 * empty PostgreSQL 15 database: `psql` runs SQL there and `runSeed` runs the
 * compiled `dist/seed/seed.js` against it, rejecting when the command fails.
 */

const assert = require('node:assert/strict');
const path = require('node:path');

const TABLES = [
  'Professional',
  'Family',
  'Patient',
  'PatientBackground',
  'FamilyHistoryEntry',
  'HealthProblem',
  'VitalSignsReading',
  'HealthControlRecord',
  'SimulatedImmunization',
  'SimulationAuditEvent',
  'VaccineAssignment',
  'Appointment',
  'Encounter',
  'EncounterDiagnosis',
  'Medication',
  'Batch',
  'Prescription',
  'PrescriptionItem',
  'PrescriptionDispensing',
  'PrescriptionDispensingAllocation',
  'PrescriptionDispensedOutbox',
];

/** Row counts of every seeded table, the stock left and the delivered prescriptions. */
async function snapshot(psql) {
  const values = (
    await psql(
      `SELECT ${[
        ...TABLES.map((table) => `(SELECT count(*) FROM "${table}")`),
        `(SELECT coalesce(sum("stock"), 0) FROM "Batch")`,
        `(SELECT count(*) FROM "Prescription" WHERE "status" = 'DISPENSED')`,
      ].join(" || ',' || ")}`,
    )
  )
    .split(',')
    .map(Number);
  return Object.fromEntries(
    [...TABLES, 'stock', 'dispensedPrescriptions'].map((name, index) => [
      name,
      values[index],
    ]),
  );
}

async function refused(runSeed, args, env, message) {
  await assert.rejects(runSeed(args, env), (error) => {
    assert.match(error.stderr ?? '', message);
    return true;
  });
}

async function verifySeed({ psql, runSeed, apiRoot }) {
  const empty = await snapshot(psql);
  assert.ok(
    Object.values(empty).every((value) => value === 0),
    'the database must start without seeded rows',
  );

  await refused(runSeed, ['--patients', '30'], {}, /Unknown option --patients/);
  await refused(
    runSeed,
    [],
    { DATABASE_URL: 'postgresql://nina@db.example.com:5432/nina' },
    /only runs against a database on this machine/,
  );
  await refused(runSeed, [], {}, /signed by an administrator account/);
  assert.deepEqual(
    await snapshot(psql),
    empty,
    'a refused run must write nothing',
  );
  // The seed creates no account: it signs with the one that is there.
  await psql(
    `INSERT INTO "User" ("id", "username", "passwordHash", "role", "updatedAt") VALUES (gen_random_uuid(), 'seed-proof', 'no-login', 'ADMIN', now())`,
  );

  // The expected rows come from the same compiled plan the command uses.
  const { buildSeedPlan, planCounts } = require(
    path.join(apiRoot, 'dist/seed/seed-plan.js'),
  );
  const { parseSeedArgs } = require(
    path.join(apiRoot, 'dist/seed/seed-options.js'),
  );
  const { chileWallClock, addDays } = require(
    path.join(apiRoot, 'dist/seed/chile-time.js'),
  );
  const today = chileWallClock(new Date()).date;
  const args = ['--anchor', today];
  const plan = buildSeedPlan(parseSeedArgs(args));
  const counts = planCounts(plan);
  const completed = `SEED_COMPLETED ${Object.entries(counts)
    .map(([name, count]) => `${name}=${count}`)
    .join(' ')}`;

  assert.equal(await runSeed(args), completed);
  const first = await snapshot(psql);
  const stock = plan.batches.reduce((sum, batch) => sum + batch.stock, 0);
  const delivered = plan.dispenses
    .flatMap((dispense) => dispense.items)
    .reduce((sum, item) => sum + item.quantity, 0);
  const left = plan.dispenses
    .flatMap((dispense) => dispense.items)
    .filter((item) => item.reason).length;
  assert.deepEqual(first, {
    Professional: plan.professionals.length,
    Family: counts.families,
    Patient: counts.patients,
    PatientBackground: plan.backgrounds.length,
    FamilyHistoryEntry: plan.familyHistory.length,
    HealthProblem: counts.problems,
    VitalSignsReading: counts.vitals,
    HealthControlRecord: counts.controls,
    SimulatedImmunization: counts.immunizations,
    SimulationAuditEvent: counts.immunizations,
    VaccineAssignment: counts.assignments,
    Appointment: counts.appointments,
    Encounter: counts.encounters,
    EncounterDiagnosis: plan.encounterDiagnoses.length,
    Medication: counts.medications,
    Batch: counts.batches,
    Prescription: counts.prescriptions,
    PrescriptionItem: counts.prescriptionItems,
    PrescriptionDispensing: counts.dispensings,
    // FIFO may split one delivery across batches, never leave one empty.
    PrescriptionDispensingAllocation: Math.max(
      first.PrescriptionDispensingAllocation,
      counts.dispensings,
    ),
    PrescriptionDispensedOutbox: counts.completedPrescriptions,
    stock: stock - delivered,
    dispensedPrescriptions: counts.completedPrescriptions,
  });
  const age = `date_part('year', age(date '${today}', "dateOfBirth"))`;
  assert.equal(
    await psql(`SELECT
      (SELECT count(*) FROM "Patient") = 20
      AND (SELECT bool_and("isSimulated") FROM "Patient")
      AND (SELECT bool_and("isSimulated") FROM "Family")
      AND (SELECT count(*) FROM "User") = 1
      AND (SELECT count(*) FROM "Patient" WHERE "dateOfBirth" >= date '${today}' - 28) = 1
      AND (SELECT count(*) FROM "Patient" p JOIN "Patient" m ON m."id" = p."motherId" WHERE p."rut" IS NULL AND m."sex" = 'FEMALE') = 1
      AND (SELECT count(*) FROM "Patient" WHERE ${age} < 2) >= 3
      AND (SELECT count(*) FROM "Patient" WHERE ${age} BETWEEN 2 AND 5) >= 1
      AND (SELECT count(*) FROM "Patient" WHERE ${age} BETWEEN 6 AND 12) >= 1
      AND (SELECT count(*) FROM "Patient" WHERE ${age} BETWEEN 13 AND 19) >= 1
      AND (SELECT count(*) FROM "Patient" WHERE ${age} BETWEEN 20 AND 39) >= 1
      AND (SELECT count(*) FROM "Patient" WHERE ${age} BETWEEN 40 AND 64) >= 1
      AND (SELECT count(*) FROM "Patient" WHERE ${age} >= 65) >= 1
      AND NOT EXISTS (SELECT 1 FROM "Encounter" e JOIN "Appointment" a ON a."id" = e."appointmentId" WHERE a."status" = 'CANCELLED' OR a."professionalId" <> e."professionalId" OR a."patientId" <> e."patientId" OR a."startTime" <> e."date")
      AND NOT EXISTS (SELECT 1 FROM "Encounter" e WHERE (SELECT count(*) FROM "EncounterDiagnosis" d WHERE d."encounterId" = e."id" AND d."isPrincipal") <> 1)
      AND NOT EXISTS (SELECT 1 FROM "Encounter" e WHERE (SELECT count(*) FROM "VitalSignsReading" v WHERE v."encounterId" = e."id") <> 1)
      AND (SELECT count(*) FROM "SimulatedImmunization" WHERE "payloadRNI" IS NULL) = 0
      AND (SELECT min("stock") FROM "Batch") >= 0
      AND NOT EXISTS (SELECT 1 FROM "PrescriptionItem" i WHERE NOT EXISTS (SELECT 1 FROM "PrescriptionDispensingAllocation" a WHERE a."prescriptionItemId" = i."id") AND i."reservedQuantity" <> COALESCE(i."releasedQuantity", i."quantity"))
      AND (SELECT count(*) FROM "PrescriptionDispensing" WHERE "warehouseId" IS NULL OR "dispensedById" IS NULL) = 0
      AND (SELECT count(*) FROM "PrescriptionDispensingShortage") = ${left}
      AND NOT EXISTS (SELECT 1 FROM "PrescriptionDispensing" d JOIN "PrescriptionItem" i ON i."prescriptionId" = d."prescriptionId" WHERE NOT EXISTS (SELECT 1 FROM "PrescriptionDispensingAllocation" a WHERE a."dispensingId" = d."id" AND a."prescriptionItemId" = i."id") AND NOT EXISTS (SELECT 1 FROM "PrescriptionDispensingShortage" s WHERE s."dispensingId" = d."id" AND s."prescriptionItemId" = i."id"))`),
    't',
    'twenty simulated patients of every age group, one newborn without RUN linked to its mother, no account created, encounters matching their live appointment, each with one principal diagnosis and its vital signs, every dose with its RNI payload, no negative stock, every dispatch from a warehouse and signed, items delivered or left with a reason, and what was not delivered held reserved',
  );

  assert.equal(
    await runSeed(args),
    completed,
    'a second run for the same day reports the same dataset',
  );
  assert.deepEqual(
    await snapshot(psql),
    first,
    'a second run for the same day writes nothing new',
  );

  await refused(
    runSeed,
    ['--anchor', addDays(today, -1)],
    {},
    /overlaps this dataset: .*patient RUTs/,
  );
  assert.deepEqual(
    await snapshot(psql),
    first,
    'a refused run must write nothing',
  );

  return `SEED_SUITE_PASSED families=${first.Family} patients=${first.Patient} appointments=${first.Appointment} encounters=${first.Encounter} diagnoses=${first.EncounterDiagnosis} prescriptions=${first.Prescription} dispensings=${first.PrescriptionDispensing} runs=2 refusals=4`;
}

module.exports = { verifySeed };
