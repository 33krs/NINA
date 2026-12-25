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
  'Family',
  'Patient',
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
const VOLUME = ['--families', '6', '--patients', '30'];
const ACTIVE = 'seed_pro_active';
const INACTIVE = 'seed_pro_inactive';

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
  // The seed never creates accounts: the professionals already exist. Their
  // password hash is unusable on purpose; the seed only reads the username.
  await psql(
    `INSERT INTO "User" ("id","username","passwordHash","role","isActive","updatedAt") VALUES (gen_random_uuid(),'${ACTIVE}','!','INSTRUCTOR',true,now()),(gen_random_uuid(),'${INACTIVE}','!','INSTRUCTOR',false,now())`,
  );
  const empty = await snapshot(psql);
  assert.ok(
    Object.values(empty).every((value) => value === 0),
    'the database must start without seeded rows',
  );

  await refused(
    runSeed,
    ['--professional', 'nobody', ...VOLUME],
    {},
    /not found or inactive: nobody/,
  );
  await refused(
    runSeed,
    ['--professional', INACTIVE, ...VOLUME],
    {},
    /not found or inactive: seed_pro_inactive/,
  );
  await refused(
    runSeed,
    ['--professional', ACTIVE, ...VOLUME],
    { DATABASE_URL: 'postgresql://nina@db.example.com:5432/nina' },
    /only runs against a database on this machine/,
  );
  assert.deepEqual(
    await snapshot(psql),
    empty,
    'a refused run must write nothing',
  );

  // The expected rows come from the same compiled plan the command uses.
  const { buildSeedPlan, planCounts } = require(
    path.join(apiRoot, 'dist/seed/seed-plan.js'),
  );
  const { parseSeedArgs } = require(
    path.join(apiRoot, 'dist/seed/seed-options.js'),
  );
  const args = ['--professional', ACTIVE, ...VOLUME];
  const plan = buildSeedPlan(parseSeedArgs(args));
  const counts = planCounts(plan);
  const completed = `SEED_COMPLETED ${Object.entries(counts)
    .map(([name, count]) => `${name}=${count}`)
    .join(' ')}`;

  assert.equal(await runSeed(args), completed);
  const first = await snapshot(psql);
  const principalCodes = new Set(
    plan.encounterDiagnoses
      .filter((diagnosis) => diagnosis.isPrincipal)
      .map((diagnosis) => diagnosis.code),
  ).size;
  const stock = plan.batches.reduce((sum, batch) => sum + batch.stock, 0);
  const delivered = plan.dispenses
    .flatMap((dispense) => dispense.items)
    .reduce((sum, item) => sum + item.quantity, 0);
  const left = plan.dispenses
    .flatMap((dispense) => dispense.items)
    .filter((item) => item.reason).length;
  assert.deepEqual(first, {
    Family: counts.families,
    Patient: counts.patients,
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
  assert.equal(
    await psql(`SELECT
      (SELECT bool_and("isSimulated") FROM "Patient")
      AND (SELECT bool_and("isSimulated") FROM "Family")
      AND (SELECT count(*) FROM "Appointment" a JOIN "User" u ON u."id" = a."professionalId" WHERE u."username" = '${ACTIVE}') = (SELECT count(*) FROM "Appointment")
      AND NOT EXISTS (SELECT 1 FROM "Encounter" e JOIN "Appointment" a ON a."id" = e."appointmentId" WHERE a."status" = 'CANCELLED' OR a."professionalId" <> e."professionalId" OR a."patientId" <> e."patientId" OR a."startTime" <> e."date")
      AND NOT EXISTS (SELECT 1 FROM "PrescriptionItem" i JOIN (SELECT "prescriptionItemId", sum("quantity") AS delivered FROM "PrescriptionDispensingAllocation" GROUP BY 1) d ON d."prescriptionItemId" = i."id" WHERE d.delivered <> i."quantity")
      AND (SELECT min("stock") FROM "Batch") >= 0
      AND (SELECT count(*) FROM "PrescriptionDispensing" WHERE "warehouseId" IS NULL) = 0
      AND (SELECT count(*) FROM "PrescriptionDispensingShortage") = ${left}
      AND NOT EXISTS (SELECT 1 FROM "PrescriptionDispensing" d JOIN "PrescriptionItem" i ON i."prescriptionId" = d."prescriptionId" WHERE NOT EXISTS (SELECT 1 FROM "PrescriptionDispensingAllocation" a WHERE a."dispensingId" = d."id" AND a."prescriptionItemId" = i."id") AND NOT EXISTS (SELECT 1 FROM "PrescriptionDispensingShortage" s WHERE s."dispensingId" = d."id" AND s."prescriptionItemId" = i."id"))
      AND (SELECT count(*) FROM "Patient" WHERE "healthInsurance" IS NULL) = 0
      AND (SELECT count(DISTINCT "healthInsurance") FROM "Patient") = 5
      AND (SELECT count(*) FROM "Patient" WHERE "gestationalWeeksAtBirth" IS NOT NULL AND "gestationalWeeksAtBirth" < 37) > 0
      AND (SELECT count(*) FROM "Patient" WHERE "gestationalWeeksAtBirth" >= 37) > 0
      AND (SELECT count(*) FROM "Patient" WHERE "gestationalWeeksAtBirth" IS NULL) > 0
      AND (SELECT count(*) FROM "Patient" WHERE ("gestationalWeeksAtBirth" IS NULL) <> ("gestationalDaysAtBirth" IS NULL)) = 0
      AND (SELECT count(*) FROM "Patient" WHERE "birthWeightGrams" IS NULL) > 0
      AND (SELECT count(*) FROM "Patient" WHERE "birthWeightGrams" < 2500) > 0
      AND (SELECT count(*) FROM "Patient" WHERE "birthWeightGrams" >= 2500 AND "birthWeightGrams" < 4000) > 0
      AND (SELECT count(*) FROM "Patient" WHERE "birthWeightGrams" >= 4000) > 0
      AND (SELECT count(*) FROM "Patient" WHERE "gestationalWeeksAtBirth" < 37 AND ("birthWeightGrams" IS NULL OR "birthWeightGrams" >= 2500)) = 0
      AND NOT EXISTS (SELECT 1 FROM "Encounter" e WHERE (SELECT count(*) FROM "EncounterDiagnosis" d WHERE d."encounterId" = e."id" AND d."isPrincipal") <> 1)
      AND NOT EXISTS (SELECT 1 FROM "EncounterDiagnosis" d LEFT JOIN "Encounter" e ON e."id" = d."encounterId" WHERE e."id" IS NULL)
      AND (SELECT count(*) FROM "EncounterDiagnosis" WHERE NOT "isPrincipal") > 0
      AND (SELECT count(*) FROM "EncounterDiagnosis" WHERE NOT "isPrincipal") < (SELECT count(*) FROM "Encounter")
      AND NOT EXISTS (SELECT 1 FROM "Encounter" e JOIN "EncounterDiagnosis" d ON d."encounterId" = e."id" AND d."isPrincipal" GROUP BY e."soapAssessment" HAVING count(DISTINCT d."code") > 1)
      AND (SELECT count(DISTINCT d."code") FROM "EncounterDiagnosis" d WHERE d."isPrincipal") = ${principalCodes}`),
    't',
    'every patient and family simulated, appointments of the named account, encounters matching their live appointment, items delivered whole or left with a reason, every dispatch from a warehouse, no negative stock, every patient with a previsión and all five present, a gestational age on some (premature and term) and both numbers or neither, a birth weight on some (low, usual and macrosomia, none for others, every premature one under 2500 g), every encounter with exactly one principal diagnosis (the same code for the same assessment, as many codes as the plan has) and some with a secondary, none without its encounter',
  );

  assert.equal(
    await runSeed(args),
    completed,
    'a second run with the same options reports the same dataset',
  );
  assert.deepEqual(
    await snapshot(psql),
    first,
    'a second run with the same options writes nothing new',
  );

  await refused(
    runSeed,
    ['--professional', ACTIVE, ...VOLUME, '--seed', '1'],
    {},
    /overlaps this dataset: .*medication codes/,
  );
  assert.deepEqual(
    await snapshot(psql),
    first,
    'a refused run must write nothing',
  );

  return `SEED_SUITE_PASSED families=${first.Family} patients=${first.Patient} appointments=${first.Appointment} encounters=${first.Encounter} diagnoses=${first.EncounterDiagnosis} prescriptions=${first.Prescription} dispensings=${first.PrescriptionDispensing} runs=2 refusals=4`;
}

module.exports = { verifySeed };
