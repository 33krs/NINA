const { randomBytes, randomUUID } = require('node:crypto');

// Generates data only; the isolated runner owns database writes and cleanup.
async function createSimulationFixtures(hashPassword) {
  const password = randomBytes(24).toString('base64url');
  const username = `test-${randomBytes(12).toString('hex')}`;
  // Owns the seeded appointments: not the account that signs in.
  const professionalId = randomUUID();
  return {
    password,
    user: {
      id: randomUUID(),
      username,
      passwordHash: await hashPassword(password),
      role: 'STUDENT',
    },
    professional: {
      id: professionalId,
      name: 'Práctica, Profesional',
    },
    // Signs in last, to change the pharmacy catalog; same password.
    instructor: {
      id: randomUUID(),
      username: `ins-${randomBytes(12).toString('hex')}`,
    },
    // Changes passwords; same password.
    administrator: {
      id: randomUUID(),
      username: `adm-${randomBytes(12).toString('hex')}`,
    },
    family: {
      id: randomUUID(),
      code: `synthetic-family-${randomUUID()}`,
      address: 'Synthetic Street 1',
      socialRiskLevel: 2,
    },
    appointment: {
      id: randomUUID(),
      professionalId,
      startTime: new Date('2026-03-02T14:00:00.000Z'),
      endTime: new Date('2026-03-02T14:30:00.000Z'),
    },
    // A day earlier, so the page lists it after the open one.
    cancelledAppointment: {
      id: randomUUID(),
      professionalId,
      startTime: new Date('2026-03-01T14:00:00.000Z'),
      endTime: new Date('2026-03-01T14:30:00.000Z'),
    },
    // Two more open appointments, older than the others, so the page lists them
    // last: the proof opens the form of one while the save of the other is held.
    openAppointments: [
      {
        id: randomUUID(),
        professionalId,
        startTime: new Date('2026-02-02T14:00:00.000Z'),
        endTime: new Date('2026-02-02T14:30:00.000Z'),
      },
      {
        id: randomUUID(),
        professionalId,
        startTime: new Date('2026-02-01T14:00:00.000Z'),
        endTime: new Date('2026-02-01T14:30:00.000Z'),
      },
    ],
    patient: {
      id: randomUUID(),
      rut: `synthetic-${randomUUID()}`,
      firstName: 'Synthetic',
      lastName: 'Patient',
      dateOfBirth: new Date('2000-01-01T00:00:00.000Z'),
      isSimulated: true,
    },
  };
}

function fixtureSql({
  user,
  professional,
  instructor,
  administrator,
  patient,
  family,
  appointment,
  cancelledAppointment,
  openAppointments,
}) {
  const uuid =
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
  const hash =
    /^\$nina\$scrypt\$v=1\$N=131072,r=8,p=1\$[A-Za-z0-9_-]{22}\$[A-Za-z0-9_-]{86}$/;
  if (
    !uuid.test(user.id) ||
    !uuid.test(professional.id) ||
    professional.name !== 'Práctica, Profesional' ||
    !uuid.test(instructor.id) ||
    !/^ins-[0-9a-f]{24}$/.test(instructor.username) ||
    !uuid.test(administrator.id) ||
    !/^adm-[0-9a-f]{24}$/.test(administrator.username) ||
    !uuid.test(patient.id) ||
    !uuid.test(family.id) ||
    !/^synthetic-family-[0-9a-f-]{36}$/.test(family.code) ||
    family.address !== 'Synthetic Street 1' ||
    family.socialRiskLevel !== 2 ||
    !uuid.test(appointment.id) ||
    appointment.professionalId !== professional.id ||
    !(appointment.startTime instanceof Date) ||
    appointment.startTime.toISOString() !== '2026-03-02T14:00:00.000Z' ||
    !(appointment.endTime instanceof Date) ||
    appointment.endTime.toISOString() !== '2026-03-02T14:30:00.000Z' ||
    !uuid.test(cancelledAppointment.id) ||
    cancelledAppointment.professionalId !== professional.id ||
    !(cancelledAppointment.startTime instanceof Date) ||
    cancelledAppointment.startTime.toISOString() !==
      '2026-03-01T14:00:00.000Z' ||
    !(cancelledAppointment.endTime instanceof Date) ||
    cancelledAppointment.endTime.toISOString() !== '2026-03-01T14:30:00.000Z' ||
    openAppointments.length !== 2 ||
    openAppointments.some(
      (open, index) =>
        !uuid.test(open.id) ||
        open.professionalId !== professional.id ||
        !(open.startTime instanceof Date) ||
        open.startTime.toISOString() !==
          ['2026-02-02T14:00:00.000Z', '2026-02-01T14:00:00.000Z'][index] ||
        !(open.endTime instanceof Date) ||
        open.endTime.toISOString() !==
          ['2026-02-02T14:30:00.000Z', '2026-02-01T14:30:00.000Z'][index],
    ) ||
    !/^test-[0-9a-f]{24}$/.test(user.username) ||
    !hash.test(user.passwordHash) ||
    user.role !== 'STUDENT' ||
    !/^synthetic-[0-9a-f-]{36}$/.test(patient.rut) ||
    !uuid.test(patient.rut.slice(10)) ||
    patient.isSimulated !== true ||
    patient.firstName !== 'Synthetic' ||
    patient.lastName !== 'Patient' ||
    !(patient.dateOfBirth instanceof Date) ||
    patient.dateOfBirth.toISOString() !== '2000-01-01T00:00:00.000Z'
  )
    throw new Error('Invalid synthetic fixtures');
  return `BEGIN; INSERT INTO "User" ("id", "username", "passwordHash", "role", "updatedAt") VALUES ('${user.id}', '${user.username}', '${user.passwordHash}', 'STUDENT', NOW()), ('${instructor.id}', '${instructor.username}', '${user.passwordHash}', 'INSTRUCTOR', NOW()), ('${administrator.id}', '${administrator.username}', '${user.passwordHash}', 'ADMIN', NOW()); INSERT INTO "Professional" ("id", "name", "profession") VALUES ('${professional.id}', '${professional.name}', 'PHYSICIAN'), (gen_random_uuid(), 'Práctica, Segunda', 'NURSE'); INSERT INTO "Family" ("id", "code", "address", "socialRiskLevel", "isSimulated") VALUES ('${family.id}', '${family.code}', 'Synthetic Street 1', 2, true); INSERT INTO "Patient" ("id", "rut", "firstName", "lastName", "dateOfBirth", "isSimulated", "familyId", "updatedAt") VALUES ('${patient.id}', '${patient.rut}', 'Synthetic', 'Patient', '2000-01-01', true, '${family.id}', NOW()); INSERT INTO "Appointment" ("id", "patientId", "professionalId", "startTime", "endTime", "status") VALUES ('${appointment.id}', '${patient.id}', '${professional.id}', '2026-03-02T14:00:00.000Z', '2026-03-02T14:30:00.000Z', 'CONFIRMED'), ('${cancelledAppointment.id}', '${patient.id}', '${professional.id}', '2026-03-01T14:00:00.000Z', '2026-03-01T14:30:00.000Z', 'CANCELLED'), ('${openAppointments[0].id}', '${patient.id}', '${professional.id}', '2026-02-02T14:00:00.000Z', '2026-02-02T14:30:00.000Z', 'CONFIRMED'), ('${openAppointments[1].id}', '${patient.id}', '${professional.id}', '2026-02-01T14:00:00.000Z', '2026-02-01T14:30:00.000Z', 'CONFIRMED'); INSERT INTO "Patient" ("id", "rut", "firstName", "lastName", "dateOfBirth", "isSimulated", "updatedAt") SELECT gen_random_uuid()::text, 'zeta-seed-' || lpad(n::text, 2, '0'), 'Seed ' || lpad(n::text, 2, '0'), 'Zeta', '2000-01-01', true, NOW() FROM generate_series(1, 20) AS n; INSERT INTO "SimulatedImmunization" ("id", "patientId", "vaccineCode", "dateAdministered") SELECT gen_random_uuid()::text, '${patient.id}', 'SEED-' || lpad(n::text, 2, '0'), '2025-01-' || lpad(n::text, 2, '0') FROM generate_series(1, 20) AS n; INSERT INTO "Medication" ("id", "code", "name", "strength", "form", "activePrinciple") VALUES (gen_random_uuid()::text, 'E2E-PARACETAMOL', 'Paracetamol', '500 mg', '(práctica)', 'Paracetamol'); INSERT INTO "Batch" ("id", "medicationId", "lotNumber", "expirationDate", "stock") SELECT gen_random_uuid()::text, "id", 'E2E-LOT', '2099-01-01', 20 FROM "Medication" WHERE "code" = 'E2E-PARACETAMOL'; INSERT INTO "Medication" ("id", "code", "name", "activePrinciple") VALUES (gen_random_uuid()::text, 'E2E-DEPLETED', 'Ibuprofeno agotado (práctica)', 'Ibuprofeno'); COMMIT;`;
}

module.exports = { createSimulationFixtures, fixtureSql };
