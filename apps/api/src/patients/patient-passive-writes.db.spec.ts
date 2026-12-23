import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { ConflictException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { env } from 'node:process';
import { setTimeout as delay } from 'node:timers/promises';
import { URL } from 'node:url';
import {
  AppointmentStatus,
  EncounterStatus,
  type Prisma,
} from '@prisma/client';
import { AppointmentsService } from '../modules/appointments/appointments.service';
import { EncountersService } from '../modules/encounters/encounters.service';
import { HealthControlsService } from '../modules/health-controls/health-controls.service';
import { SimulatedImmunizationPostgresRepository } from '../modules/immunization/simulated-immunization-postgres';
import { createSimulatedImmunizationDatabase } from '../modules/immunization/simulated-immunization.module';
import { OdontogramService } from '../modules/odontogram/odontogram.service';
import { PharmacyDispensingService } from '../modules/pharmacy/pharmacy-dispensing.service';
import { VitalSignsService } from '../modules/vital-signs/vital-signs.service';
import { PrismaService } from '../prisma/prisma.service';
import { PatientsService } from './patients.service';
import {
  professionalIdOf,
  seedProfessional,
} from '../testing/professional.fixture';

// Opt-in like patient-status.db.spec.ts: a private loopback database that
// already ran `prisma migrate deploy`. The real services and the real schema
// decide, so the row locks are exercised: a write must wait for a passivation
// in flight and then be refused, never land on a patient that became passive.
const url = env.NINA_APPOINTMENTS_TEST_DATABASE_URL;
const enabled =
  env.NINA_APPOINTMENTS_LIVE_TESTS === '1' &&
  typeof url === 'string' &&
  ['postgresql:', 'postgres:'].includes(new URL(url).protocol) &&
  new URL(url).hostname === '127.0.0.1';
const suite = enabled ? describe : describe.skip;

suite('a passive patient against a real database', () => {
  const run = randomUUID().slice(0, 8);
  const patientId = randomUUID();
  const actorId = randomUUID();
  const professionalId = professionalIdOf(`pw-${run}`);
  let prisma: PrismaService;
  // An independent connection that only watches the database's lock waits.
  let monitor: PrismaService;
  let patients: PatientsService;
  let vitalSigns: VitalSignsService;
  let healthControls: HealthControlsService;
  let odontogram: OdontogramService;
  let encounters: EncountersService;
  let appointments: AppointmentsService;
  let immunizations: SimulatedImmunizationPostgresRepository;
  let dispensing: PharmacyDispensingService;
  let prescriptionId: string;
  let prescriptionItemId: string;
  let cancellableId: string;
  // One appointment per encounter created: an appointment records one.
  let freshAppointments: string[] = [];
  let encounterId: string;
  let counter = 0;

  const slot = () => {
    const start = new Date(Date.UTC(2040, 0, 1, 8, 0) + counter++ * 3_600_000);
    return {
      startTime: start.toISOString(),
      endTime: new Date(start.getTime() + 1_800_000).toISOString(),
    };
  };
  const newAppointment = () => {
    const { startTime, endTime } = slot();
    return prisma.appointment.create({
      data: {
        patientId,
        professionalId,
        startTime: new Date(startTime),
        endTime: new Date(endTime),
        status: AppointmentStatus.PENDING,
      },
    });
  };

  // Every write a passive patient refuses. Each call is valid for an active one.
  const writes: Array<[string, () => Promise<unknown>]> = [
    [
      'reserving an appointment',
      () =>
        appointments.reserve({
          patientId,
          professionalId,
          ...slot(),
          status: AppointmentStatus.PENDING,
        }),
    ],
    [
      'creating an encounter',
      () =>
        encounters.create({
          appointmentId: freshAppointments.shift()!,
          status: EncounterStatus.IN_PROGRESS,
        }),
    ],
    [
      'updating an encounter',
      () => encounters.update(encounterId, { soapSubjective: 'edited' }),
    ],
    [
      'recording vital signs',
      () => vitalSigns.record(patientId, { heartRateBpm: 72 }, actorId),
    ],
    [
      'recording a health control',
      () =>
        healthControls.record(
          patientId,
          {
            definitionId: 'practice-adult',
            answers: { smoker: false, physicalActivity: 'REGULAR' },
          },
          actorId,
        ),
    ],
    [
      'registering an immunization',
      () =>
        immunizations.insert(
          {
            patientId,
            vaccineCode: `PW-${run}-${counter++}`,
            dateAdministered: '2026-01-01',
          },
          actorId,
        ),
    ],
    [
      'dispensing a prescription item',
      () =>
        dispensing.dispenseItem({
          prescriptionId,
          itemId: prescriptionItemId,
          quantity: 1,
          eventId: randomUUID(),
        }),
    ],
    [
      'saving the odontogram',
      () => odontogram.replaceCurrent(patientId, { '11': 'ok' }),
    ],
    [
      'updating the patient data',
      () => patients.update(patientId, { firstName: `Edit${counter++}` }),
    ],
  ];

  const rowsOfThePatient = async () => ({
    appointments: await prisma.appointment.count({ where: { patientId } }),
    encounters: await prisma.encounter.findMany({
      where: { patientId },
      select: { id: true, soapSubjective: true },
      orderBy: { id: 'asc' },
    }),
    vitalSigns: await prisma.vitalSignsReading.count({ where: { patientId } }),
    healthControls: await prisma.healthControlRecord.count({
      where: { patientId },
    }),
    immunizations: await prisma.simulatedImmunization.count({
      where: { patientId },
    }),
    odontograms: await prisma.odontogram.count({ where: { patientId } }),
    dispensings: await prisma.prescriptionDispensing.count({
      where: { prescription: { patientId } },
    }),
    patient: await prisma.patient.findUniqueOrThrow({
      where: { id: patientId },
      select: { firstName: true },
    }),
  });

  const code = async (work: () => Promise<unknown>) => {
    try {
      await work();
    } catch (error) {
      if (error instanceof ConflictException)
        return (error.getResponse() as { code: string }).code;
      throw error;
    }
    return null;
  };

  /**
   * Waits until a backend is blocked on a lock in a statement about the patient
   * row, seen from an independent connection. A promise that is still pending
   * after a while could also mean the write has not started yet, and then the
   * refusal that follows would pass even without the row lock.
   */
  const blockedOnThePatient = async () => {
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const [{ waiting }] = await monitor.$queryRaw<{ waiting: number }[]>`
        SELECT count(*)::int AS "waiting" FROM pg_stat_activity
        WHERE datname = current_database() AND pid <> pg_backend_pid()
          AND wait_event_type = 'Lock' AND query LIKE '%"Patient"%'`;
      if (waiting > 0) return;
      await delay(50);
    }
    throw new Error('no statement ever waited for the patient row lock');
  };

  /**
   * Holds a transaction on the patient row until `release` is called. The
   * holder gives up on its own after a few seconds, so a failing test cannot
   * keep the row locked for the tests that follow it.
   */
  const holdRow = async (
    take: (tx: Prisma.TransactionClient) => Promise<unknown>,
  ) => {
    let release!: () => void;
    let held!: () => void;
    const holding = new Promise<void>((resolve) => (held = resolve));
    const finished = prisma.$transaction(
      async (tx) => {
        await take(tx);
        await new Promise<void>((resolve) => {
          release = resolve;
          held();
        });
      },
      { timeout: 8_000, maxWait: 8_000 },
    );
    // A holder that failed before it held anything must not hang the test.
    await Promise.race([holding, finished]);
    return { release: () => release?.(), finished };
  };
  /** A passivation that has not committed, the way `passivate` locks the row. */
  const holdPassivation = () =>
    holdRow(
      (tx) =>
        tx.$executeRaw`UPDATE "Patient" SET "status" = 'PASSIVE', "statusChangedAt" = now() WHERE "id" = ${patientId}`,
    );
  /** What each write transaction does first: share-lock the patient row. */
  const holdWrite = () =>
    holdRow(
      (tx) =>
        tx.$queryRaw`SELECT "id" FROM "Patient" WHERE "id" = ${patientId} FOR SHARE`,
    );

  beforeAll(async () => {
    prisma = new PrismaService({ datasourceUrl: url });
    await seedProfessional(prisma, `pw-${run}`);
    monitor = new PrismaService({ datasourceUrl: url });
    await prisma.$connect();
    await monitor.$connect();
    patients = new PatientsService(prisma);
    vitalSigns = new VitalSignsService(prisma);
    healthControls = new HealthControlsService(prisma);
    odontogram = new OdontogramService(prisma);
    encounters = new EncountersService(prisma);
    // The slot lock lives in Redis: this suite does not exercise it.
    appointments = new AppointmentsService(prisma, {
      acquire: async () => true,
      release: async () => undefined,
    } as never);
    immunizations = new SimulatedImmunizationPostgresRepository(
      createSimulatedImmunizationDatabase(prisma),
    );
    dispensing = new PharmacyDispensingService(prisma);
    await prisma.user.create({
      data: {
        id: actorId,
        username: `pw${run}`,
        passwordHash: 'not-a-real-hash',
        role: 'STUDENT',
      },
    });
    await prisma.patient.create({
      data: {
        id: patientId,
        rut: professionalIdOf(`pw-${run}`),
        firstName: 'Passive',
        lastName: `Writes-${run}`,
        dateOfBirth: new Date('1990-01-01'),
        isSimulated: true,
      },
    });
    const medication = await prisma.medication.create({
      data: {
        code: `PW-${run}`,
        name: 'Practice medication',
        activePrinciple: 'practice',
      },
    });
    await prisma.batch.create({
      data: {
        medicationId: medication.id,
        lotNumber: `PW-${run}`,
        expirationDate: new Date('2099-01-01T00:00:00Z'),
        stock: 1000,
      },
    });
    const prescription = await prisma.prescription.create({
      data: {
        patientId,
        status: 'ISSUED',
        items: { create: { medicationId: medication.id, quantity: 1000 } },
      },
      include: { items: true },
    });
    prescriptionId = prescription.id;
    prescriptionItemId = prescription.items[0].id;
    cancellableId = (await newAppointment()).id;
    freshAppointments = await Promise.all(
      [1, 2, 3, 4].map(async () => (await newAppointment()).id),
    );
    encounterId = (
      await prisma.encounter.create({
        data: {
          patientId,
          professionalId,
          date: new Date('2040-02-01T10:00:00Z'),
          status: EncounterStatus.IN_PROGRESS,
        },
      })
    ).id;
  });

  afterAll(async () => {
    // The audit events of the registered immunizations are append-only and pin
    // the patient and the actor, so those rows stay: this is a private database
    // that is thrown away, like the other opt-in database specs.
    await prisma?.$disconnect();
    await monitor?.$disconnect();
  });

  it.each(writes)(
    'refuses %s with 409 PATIENT_PASSIVE and writes nothing',
    async (_name, write) => {
      await patients.passivate(patientId);
      const before = await rowsOfThePatient();

      expect(await code(write)).toBe('PATIENT_PASSIVE');

      expect(await rowsOfThePatient()).toEqual(before);
      await patients.reactivate(patientId);
    },
  );

  it.each(writes)(
    'lets %s through again once the patient is reactivated',
    async (_name, write) => {
      await patients.passivate(patientId);
      await patients.reactivate(patientId);

      await expect(write()).resolves.toBeDefined();
    },
  );

  it('answers the retry of a registration or a delivery made before the passivation', async () => {
    const key = randomUUID();
    const record = {
      patientId,
      vaccineCode: `PW-${run}-retry`,
      dateAdministered: '2026-01-01',
    };
    const delivery = {
      prescriptionId,
      itemId: prescriptionItemId,
      quantity: 1,
      eventId: randomUUID(),
    };
    const registered = await immunizations.insert(record, actorId, key);
    const delivered = await dispensing.dispenseItem(delivery);
    await patients.passivate(patientId);
    const before = await rowsOfThePatient();

    await expect(immunizations.insert(record, actorId, key)).resolves.toEqual(
      registered,
    );
    await expect(dispensing.dispenseItem(delivery)).resolves.toEqual(delivered);
    // A new key is a new registration, and that one is refused.
    expect(
      await code(() => immunizations.insert(record, actorId, randomUUID())),
    ).toBe('PATIENT_PASSIVE');

    expect(await rowsOfThePatient()).toEqual(before);
    await patients.reactivate(patientId);
  });

  it('keeps reading a passive patient and lets its appointments be cancelled', async () => {
    await patients.passivate(patientId);

    await expect(patients.findOne(patientId)).resolves.toMatchObject({
      status: 'PASSIVE',
    });
    await expect(vitalSigns.listForPatient(patientId)).resolves.toBeDefined();
    await expect(
      healthControls.listForPatient(patientId),
    ).resolves.toBeDefined();
    await expect(odontogram.getCurrent(patientId)).resolves.toBeDefined();
    await expect(encounters.listForPatient(patientId)).resolves.toBeDefined();
    await expect(appointments.listForPatient(patientId)).resolves.toBeDefined();
    // Cancelling frees the slot, so it stays allowed.
    await expect(appointments.cancel(cancellableId)).resolves.toMatchObject({
      status: AppointmentStatus.CANCELLED,
    });

    await patients.reactivate(patientId);
  });

  it.each(writes)(
    'makes %s wait for a passivation in flight, then refuses it',
    async (_name, write) => {
      const before = await rowsOfThePatient();
      const gate = await holdPassivation();
      let settled = false;
      const pending = code(write).finally(() => (settled = true));
      try {
        // A write that did not take the patient's row lock would already be done.
        await blockedOnThePatient();
        expect(settled).toBe(false);
      } finally {
        gate.release();
        await gate.finished.catch(() => undefined);
      }

      expect(await pending).toBe('PATIENT_PASSIVE');
      expect(await rowsOfThePatient()).toEqual(before);
      await patients.reactivate(patientId);
    },
    20_000,
  );

  it('makes a passivation wait for a delivery in flight', async () => {
    const { medicationId } = await prisma.prescriptionItem.findUniqueOrThrow({
      where: { id: prescriptionItemId },
    });
    // The delivery pauses on the batch lock, after it locked the patient row.
    const batches = await holdRow(
      (tx) =>
        tx.$queryRaw`SELECT "id" FROM "Batch" WHERE "medicationId" = ${medicationId} FOR UPDATE`,
    );
    const order: string[] = [];
    const delivered = dispensing
      .dispenseItem({
        prescriptionId,
        itemId: prescriptionItemId,
        quantity: 1,
        eventId: randomUUID(),
      })
      .then(() => order.push('delivery'));
    const passivated = patients
      .passivate(patientId)
      .then(() => order.push('passivation'));
    try {
      for (let attempt = 0; ; attempt += 1) {
        const [{ waiting }] = await monitor.$queryRaw<{ waiting: number }[]>`
          SELECT count(*)::int AS "waiting" FROM pg_stat_activity
          WHERE datname = current_database() AND wait_event_type = 'Lock'
            AND query LIKE 'UPDATE "public"."Patient"%'`;
        if (waiting > 0) break;
        if (attempt > 100) throw new Error('the passivation never waited');
        await delay(50);
      }
    } finally {
      batches.release();
      await batches.finished.catch(() => undefined);
    }
    await Promise.all([delivered, passivated]);
    expect(order).toEqual(['delivery', 'passivation']);
    await patients.reactivate(patientId);
  }, 20_000);

  it('makes a passivation wait for a write in flight', async () => {
    const gate = await holdWrite();
    let settled = false;
    const passivation = patients.passivate(patientId).finally(() => {
      settled = true;
    });
    try {
      await blockedOnThePatient();
      expect(settled).toBe(false);
    } finally {
      gate.release();
      await gate.finished.catch(() => undefined);
    }

    await expect(passivation).resolves.toMatchObject({ status: 'PASSIVE' });
    await patients.reactivate(patientId);
  }, 20_000);
});
