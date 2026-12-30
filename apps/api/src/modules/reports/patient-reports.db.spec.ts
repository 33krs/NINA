import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { randomUUID } from 'node:crypto';
import { env } from 'node:process';
import { URL } from 'node:url';
import { PrismaService } from '../../prisma/prisma.service';
import { PatientReportsService } from './patient-reports.service';

// Opt-in like period-reports.db.spec.ts. Rows are told apart by the patients of
// this run: an earlier one may have written in the same years.
const url = env.NINA_APPOINTMENTS_TEST_DATABASE_URL;
const enabled =
  env.NINA_APPOINTMENTS_LIVE_TESTS === '1' &&
  typeof url === 'string' &&
  ['postgresql:', 'postgres:'].includes(new URL(url).protocol) &&
  new URL(url).hostname === '127.0.0.1';
const suite = enabled ? describe : describe.skip;

suite('patient reports against a real database', () => {
  const run = randomUUID().slice(0, 8);
  const userId = randomUUID();
  let prisma: PrismaService;
  let reports: PatientReportsService;
  let warehouseId: string;

  const person = (name: string) => ({
    identificationType: 'RUN',
    rut: `${name}-${run}`,
    firstName: name,
    lastName: `Patient ${run}`,
  });
  const patient = async (
    name: string,
    dateOfBirth: string,
    data: Record<string, unknown> = {},
  ) =>
    (
      await prisma.patient.create({
        data: {
          rut: `${name}-${run}`,
          firstName: name,
          lastName: `Patient ${run}`,
          dateOfBirth: new Date(dateOfBirth),
          isSimulated: true,
          ...data,
        },
      })
    ).id;
  const own = <T extends { patient: { lastName: string } }>(rows: T[]) =>
    rows.filter((row) => row.patient.lastName === `Patient ${run}`);
  const article = async (
    name: string,
    marks: { sentinel?: boolean; controlled?: boolean } = {},
  ) =>
    (
      await prisma.medication.create({
        data: {
          code: `PT-${name}-${run}`,
          name: `${name} ${run}`,
          activePrinciple: 'Test',
          ...marks,
        },
      })
    ).id;
  const lot = async (medicationId: string, lotNumber: string) =>
    (
      await prisma.batch.create({
        data: {
          medicationId,
          warehouseId,
          lotNumber,
          expirationDate: new Date('2060-01-31T00:00:00.000Z'),
          stock: 100,
        },
      })
    ).id;
  const prescription = (
    patientId: string,
    medicationIds: string[],
    data: Record<string, unknown> = {},
  ) =>
    prisma.prescription.create({
      data: {
        patientId,
        status: 'ISSUED',
        ...data,
        items: {
          create: medicationIds.map((medicationId) => ({
            medicationId,
            quantity: 50,
          })),
        },
      },
      include: { items: true },
    });
  type Written = Awaited<ReturnType<typeof prescription>>;
  const dispatch = (
    written: Written,
    at: string,
    taken: [medicationId: string, batchId: string, quantity: number][],
  ) =>
    prisma.prescriptionDispensing.create({
      data: {
        prescriptionId: written.id,
        dispensedAt: new Date(at),
        allocations: {
          create: taken.map(([medicationId, batchId, quantity]) => ({
            prescriptionItemId: written.items.find(
              (item) => item.medicationId === medicationId,
            )!.id,
            batchId,
            quantity,
          })),
        },
      },
    });
  /** A prescription typed from paper, which says its own diagnosis. */
  const onPaper = (day: string, code: string) => ({
    date: new Date(`${day}T12:00:00Z`),
    paperRegisteredAt: new Date(`${day}T13:00:00Z`),
    diagnosisCode: code,
    origin: 'Hospital base',
  });

  beforeAll(async () => {
    prisma = new PrismaService({ datasourceUrl: url });
    await prisma.$connect();
    reports = new PatientReportsService(prisma);
    await prisma.professional.create({
      data: { id: userId, name: 'Synthetic', profession: 'PHYSICIAN' },
    });
    await prisma.user.create({
      data: {
        id: userId,
        username: `pt${run}`,
        passwordHash: 'not-a-real-hash',
        role: 'STUDENT',
      },
    });
    warehouseId = (
      await prisma.warehouse.create({
        data: { code: `PT-${run}`.toUpperCase(), name: `Patients ${run}` },
      })
    ).id;
  });

  afterAll(async () => {
    await prisma?.$disconnect();
  });

  describe('chronic patients with a GES problem', () => {
    const now = new Date('2045-06-15T15:00:00Z');

    beforeAll(async () => {
      const problem = (
        patientId: string,
        code: string,
        data: Record<string, unknown> = {},
      ) =>
        prisma.healthProblem.create({
          data: {
            patientId,
            code,
            startedOn: new Date('2040-03-01'),
            recordedById: userId,
            ...data,
          },
        });
      const medication = await article('Metformin');
      const batch = await lot(medication, 'G1');

      const ana = await patient('Ana', '2000-06-16');
      await problem(ana, 'E11.9');
      await problem(ana, 'I10');
      // Neither is chronic here: pneumonia is acute and depression left out.
      await problem(ana, 'J18.9');
      await problem(ana, 'F32.0');
      await problem(ana, 'E03.9', {
        status: 'RESOLVED',
        resolvedOn: new Date('2041-01-01'),
        resolvedById: userId,
      });
      const first = await prescription(ana, [medication]);
      await dispatch(first, '2045-01-10T12:00:00Z', [[medication, batch, 1]]);
      const second = await prescription(ana, [medication]);
      await dispatch(second, '2045-02-10T12:00:00Z', [[medication, batch, 1]]);

      // Hypertension is a guarantee from 15 years, diabetes at any age.
      const boy = await patient('Boy', '2035-01-01');
      await problem(boy, 'I10');
      await problem(boy, 'E11.9');
      for (const rut of [`Gemma-${run}`, `Gemma2-${run}`]) {
        const gemma = await patient('Gemma', '1980-01-01', { rut });
        await problem(gemma, 'E11.9');
        await problem(gemma, 'I10');
      }
      const passive = await patient('Passive', '1980-01-01', {
        status: 'PASSIVE',
        statusChangedAt: new Date('2044-01-01'),
      });
      await problem(passive, 'E11.9');
    });

    it('lists each active chronic guarantee with the last time they took something', async () => {
      const rows = own(await reports.ges(now));

      expect(
        rows.map((row) => [row.patient.firstName, row.code, row.age]),
      ).toEqual([
        ['Ana', 'E11.9', 44],
        ['Ana', 'I10', 44],
        ['Boy', 'E11.9', 10],
        // Two patients of the same name keep their own rows together.
        ['Gemma', 'E11.9', 65],
        ['Gemma', 'I10', 65],
        ['Gemma', 'E11.9', 65],
        ['Gemma', 'I10', 65],
      ]);
      expect(rows[0]).toEqual({
        patient: person('Ana'),
        age: 44,
        code: 'E11.9',
        gesProblem: 'Diabetes mellitus tipo 2',
        startedOn: '2040-03-01',
        lastDispensedAt: new Date('2045-02-10T12:00:00Z'),
      });
      expect(rows[2].lastDispensedAt).toBeNull();
      expect(rows[3].patient.rut).toBe(rows[4].patient.rut);
    });

    it('counts the variants of a condition once, from the earliest of its problems', async () => {
      const vera = await patient('Vera', '1970-01-01');
      for (const [code, startedOn] of [
        ['E11.9', '2042-01-01'],
        ['E11.2', '2041-01-01'],
        ['I10', '2040-01-01'],
      ])
        await prisma.healthProblem.create({
          data: {
            patientId: vera,
            code,
            startedOn: new Date(startedOn),
            recordedById: userId,
          },
        });

      const rows = own(await reports.ges(now)).filter(
        (row) => row.patient.firstName === 'Vera',
      );

      expect(rows.map((row) => [row.code, row.startedOn])).toEqual([
        ['E11.2', '2041-01-01'],
        ['I10', '2040-01-01'],
      ]);
    });
  });

  describe('sentinel and controlled medications', () => {
    let watched: string;
    let restricted: string;
    let both: string;
    let written: Written;

    beforeAll(async () => {
      watched = await article('Watched', { sentinel: true });
      restricted = await article('Restricted', { controlled: true });
      both = await article('Both', { sentinel: true, controlled: true });
      const plain = await article('Plain');
      const watchedLot = await lot(watched, 'W1');
      const otherWatchedLot = await lot(watched, 'W2');
      const restrictedLot = await lot(restricted, 'R1');
      const bothLot = await lot(both, 'B1');
      const plainLot = await lot(plain, 'P1');
      // Born on the 11th of June: 29 until that day of 2046.
      const cora = await patient('Cora', '2016-06-11');
      written = await prescription(
        cora,
        [watched, restricted, both, plain],
        onPaper('2046-06-01', 'E11.9'),
      );
      await dispatch(written, '2046-06-10T12:00:00Z', [
        [watched, watchedLot, 2],
        [watched, otherWatchedLot, 3],
        [restricted, restrictedLot, 4],
        [plain, plainLot, 9],
      ]);
      await dispatch(written, '2046-06-11T12:00:00Z', [
        [watched, watchedLot, 1],
        [both, bothLot, 6],
      ]);
    });

    it('lists each delivery of a sentinel medication', async () => {
      const rows = own(
        await reports.sentinel({ from: '2046-06-01', to: '2046-06-30' }),
      );

      expect(rows.map((row) => [row.medication, row.units, row.age])).toEqual([
        [`Watched ${run}`, 5, 29],
        [`Both ${run}`, 6, 30],
        [`Watched ${run}`, 1, 30],
      ]);
      expect(rows[0]).toEqual({
        dispensedAt: new Date('2046-06-10T12:00:00Z'),
        patient: person('Cora'),
        age: 29,
        medication: `Watched ${run}`,
        units: 5,
        prescriptionNumber: written.number,
        diagnosis: { code: 'E11.9', name: expect.any(String) },
      });
    });

    it('adds up what each patient took of a sentinel or controlled medication', async () => {
      const rows = own(
        await reports.monitoredPatients({
          from: '2046-06-01',
          to: '2046-06-30',
        }),
      );

      expect(
        rows.map((row) => [
          row.medication.name,
          row.medication.sentinel,
          row.medication.controlled,
          row.retrievals,
          row.units,
          row.lastDispensedAt.toISOString().slice(0, 10),
        ]),
      ).toEqual([
        [`Both ${run}`, true, true, 1, 6, '2046-06-11'],
        [`Restricted ${run}`, false, true, 1, 4, '2046-06-10'],
        [`Watched ${run}`, true, false, 2, 6, '2046-06-11'],
      ]);
      expect(rows[0].patient).toEqual(person('Cora'));
    });

    it('keeps together the rows of each of two patients of the same name', async () => {
      const lots = [
        [watched, await lot(watched, 'T1')],
        [restricted, await lot(restricted, 'T2')],
      ] as const;
      for (const rut of [`Twin-${run}`, `Twin2-${run}`]) {
        const twin = await patient('Twin', '1990-01-01', { rut });
        const taken = await prescription(twin, [watched, restricted]);
        await dispatch(
          taken,
          '2047-06-10T12:00:00Z',
          lots.map(([medication, batch]) => [medication, batch, 1]),
        );
      }

      const rows = own(
        await reports.monitoredPatients({
          from: '2047-06-10',
          to: '2047-06-10',
        }),
      );

      const [first, , second] = rows.map((row) => row.patient.rut);
      expect(first).not.toBe(second);
      expect(rows.map((row) => row.patient.rut)).toEqual([
        first,
        first,
        second,
        second,
      ]);
    });

    it('takes only what was delivered in those days', async () => {
      const day = { from: '2046-06-11', to: '2046-06-11' };

      expect(own(await reports.sentinel(day))).toHaveLength(2);
      expect(
        own(await reports.monitoredPatients(day)).map((row) => row.units),
      ).toEqual([6, 1]);
    });
  });

  describe('prescriptions by age group and diagnosis', () => {
    // Groups add up every patient, so each run takes the first June without any.
    let year = 2100;

    beforeAll(async () => {
      while (
        await prisma.prescription.count({
          where: {
            date: {
              gte: new Date(`${year}-06-01T00:00:00Z`),
              lt: new Date(`${year}-07-02T00:00:00Z`),
            },
          },
        })
      )
        year += 1;
      const medication = await article('Grouped');
      // 9 the day before the 10th of June, 10 that day.
      const child = await patient('Dan', `${year - 10}-06-10`);
      const adult = await patient('Eva', `${year - 30}-01-01`);
      const elder = await patient('Fay', `${year - 65}-01-01`);
      const day = (patientId: string, on: string, code: string, data = {}) =>
        prescription(patientId, [medication], {
          ...onPaper(`${year}-06-${on}`, code),
          ...data,
        });
      await day(child, '09', 'J00');
      await day(child, '10', 'J00');
      await day(adult, '05', 'I10');
      await day(adult, '06', 'I10');
      await day(adult, '07', 'E11.9', {
        status: 'CANCELLED',
      });
      await day(adult, '07', 'J00', {
        status: 'REJECTED',
        closedAt: new Date(`${year}-06-07T15:00:00Z`),
        closedById: userId,
        closureReason: 'Test',
      });
      await day(elder, '08', 'I10');
      const encounter = await prisma.encounter.create({
        data: {
          patientId: elder,
          professionalId: userId,
          date: new Date(`${year}-06-12T13:00:00Z`),
          status: 'COMPLETED',
          diagnoses: { create: [{ code: 'E11.9', isPrincipal: true }] },
        },
      });
      await prescription(elder, [medication], {
        date: new Date(`${year}-06-12T14:00:00Z`),
        encounterId: encounter.id,
      });
      await prescription(elder, [medication], {
        date: new Date(`${year}-06-13T14:00:00Z`),
      });
    });

    it('counts what was written by hand as one, whatever its case', async () => {
      const medication = await article('Written');
      const elder = await patient('Gil', `${year - 65}-01-01`);
      await prescription(elder, [medication], {
        date: new Date(`${year}-08-12T14:00:00Z`),
        paperRegisteredAt: new Date(`${year}-08-12T15:00:00Z`),
        diagnosisText: 'Dolor de mochila',
        origin: 'Hospital base',
      });
      const encounter = await prisma.encounter.create({
        data: {
          patientId: elder,
          professionalId: userId,
          date: new Date(`${year}-08-13T13:00:00Z`),
          status: 'COMPLETED',
          diagnoses: {
            create: [{ text: 'DOLOR DE MOCHILA', isPrincipal: true }],
          },
        },
      });
      await prescription(elder, [medication], {
        date: new Date(`${year}-08-13T14:00:00Z`),
        encounterId: encounter.id,
      });

      const rows = await reports.ageDiagnosis({
        from: `${year}-08-01`,
        to: `${year}-08-31`,
      });

      expect(rows).toMatchObject([
        { fromAge: 65, prescriptions: 2, patients: 1 },
      ]);
      expect(rows[0].diagnosis).toMatchObject({ code: null });
      expect(rows[0].diagnosis?.name).toMatch(/^dolor de mochila$/i);
    });

    it('counts them by the age at their date and what they were for', async () => {
      const rows = await reports.ageDiagnosis({
        from: `${year}-06-01`,
        to: `${year}-06-30`,
      });

      expect(
        rows.map((row) => [
          row.fromAge,
          row.toAge,
          row.diagnosis?.code ?? null,
          row.prescriptions,
          row.patients,
        ]),
      ).toEqual([
        [0, 9, 'J00', 1, 1],
        [10, 19, 'J00', 1, 1],
        [20, 64, 'I10', 2, 1],
        [65, null, 'E11.9', 1, 1],
        [65, null, 'I10', 1, 1],
        // One with nothing to say what it was for is listed last of its group.
        [65, null, null, 1, 1],
      ]);
    });
  });
});
