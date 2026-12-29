import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { randomUUID } from 'node:crypto';
import { env } from 'node:process';
import { addDays, chileDay } from '../../common/calendar-day';
import { diagnosisByCode } from '../encounters/diagnosis-catalog';
import { PrismaService } from '../../prisma/prisma.service';
import { seedProfessional } from '../../testing/professional.fixture';
import type { CreatePaperPrescriptionDto } from './create-prescription.dto';
import { PrescriptionsService } from './prescriptions.service';

const url = env.NINA_APPOINTMENTS_TEST_DATABASE_URL;
const suite =
  env.NINA_APPOINTMENTS_LIVE_TESTS === '1' && url ? describe : describe.skip;

suite('paper prescriptions in the database', () => {
  const run = randomUUID().slice(0, 8);
  const actorId = randomUUID();
  let prisma: PrismaService;
  let service: PrescriptionsService;
  let patientId: string;
  let encounterId: string;
  let strangerEncounterId: string;
  let medicationId: string;
  let depletedId: string;

  const today = chileDay(new Date());
  const daysFromToday = (days: number) =>
    addDays(new Date(`${today}T00:00:00.000Z`), days);

  const patient = (label: string, status: 'ACTIVE' | 'PASSIVE' = 'ACTIVE') =>
    prisma.patient.create({
      data: {
        rut: `${label}-${run}`,
        firstName: 'P',
        lastName: 'P',
        dateOfBirth: new Date('1990-01-01'),
        isSimulated: true,
        status,
        ...(status === 'PASSIVE' ? { statusChangedAt: new Date() } : {}),
      },
    });
  const medication = (label: string, stock: number) =>
    prisma.medication.create({
      data: {
        code: `${label}-${run}`,
        name: `${label} ${run}`,
        activePrinciple: 'S',
        batches: {
          create: [
            {
              lotNumber: `${label}-${run}`,
              expirationDate: new Date('2099-01-01'),
              stock,
            },
          ],
        },
      },
    });
  /** What a request says, with what a test changes. */
  const paper = (
    part: Partial<CreatePaperPrescriptionDto> = {},
  ): CreatePaperPrescriptionDto => ({
    diagnosisCode: 'J00',
    origin: 'Hospital base',
    items: [{ medicationId, quantity: 6 }],
    ...part,
  });
  const register = (part?: Partial<CreatePaperPrescriptionDto>) =>
    service.registerFromPaper(patientId, paper(part), actorId);
  const count = () => prisma.prescription.count({ where: { patientId } });

  beforeAll(async () => {
    prisma = new PrismaService({ datasourceUrl: url });
    await prisma.$connect();
    await prisma.user.create({
      data: {
        id: actorId,
        username: `pap${run}`,
        passwordHash: 'x',
        role: 'STUDENT',
      },
    });
    service = new PrescriptionsService(prisma);
    patientId = (await patient('pap')).id;
    const professionalId = await seedProfessional(prisma, `pap-${run}`);
    const encounter = (of: string) =>
      prisma.encounter.create({
        data: {
          patientId: of,
          professionalId,
          date: new Date('2026-01-15T14:00:00.000Z'),
          status: 'COMPLETED',
          diagnoses: {
            create: [
              { code: 'J00', isPrincipal: false },
              { code: 'I10', isPrincipal: true },
            ],
          },
        },
      });
    encounterId = (await encounter(patientId)).id;
    strangerEncounterId = (await encounter((await patient('pap-other')).id)).id;
    medicationId = (await medication('PAP', 500)).id;
    depletedId = (await medication('PAPNONE', 0)).id;
  });
  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('keeps the date, diagnosis and encounter of one written on paper', async () => {
    const date = daysFromToday(-10);

    const written = await register({
      date,
      encounterId,
      origin: undefined,
    });

    expect(written).toMatchObject({
      state: 'TO_DISPATCH',
      type: 'MORBIDITY',
      // Counted from the date on the paper.
      validUntil: daysFromToday(20),
      encounterId,
      origin: null,
      diagnosis: {
        code: 'J00',
        name: 'Rinofaringitis aguda (resfriado común)',
      },
      recordedById: actorId,
      items: [{ quantity: 6, reservedQuantity: 6 }],
    });
    expect(chileDay(written.date)).toBe(date);
    expect(written.paperRegisteredAt).toBeInstanceOf(Date);
    expect(chileDay(written.paperRegisteredAt!)).toBe(today);
  });

  it('keeps a diagnosis written by hand, without a code', async () => {
    const written = await register({
      diagnosisCode: undefined,
      diagnosisText: ' Dolor  de mochila ',
    });

    expect((await service.get(written.id)).diagnosis).toEqual({
      code: null,
      name: 'Dolor de mochila',
    });
  });

  it('keeps the text it comes from, dated today unless said', async () => {
    const before = Date.now();

    const written = await register();

    expect(written).toMatchObject({
      encounterId: null,
      origin: 'Hospital base',
      validUntil: daysFromToday(30),
    });
    expect(written.date.getTime()).toBeGreaterThanOrEqual(before);
  });

  it('is found in the queue by the date on the paper', async () => {
    const date = daysFromToday(-3);
    const written = await register({ date });

    const found = await service.queue({ patientId, from: date, to: date });

    expect(found.items.map(({ id }) => id)).toEqual([written.id]);
  });

  it('reserves one delivery of a split one, like one written here', async () => {
    const written = await register({
      type: 'CHRONIC',
      items: [
        {
          medicationId,
          posology: {
            dose: 1,
            every: 1,
            everyUnit: 'DAY',
            duration: 90,
            durationUnit: 'DAY',
          },
        },
      ],
    });

    expect(written.items[0]).toMatchObject({
      quantity: 90,
      reservedQuantity: 30,
      deliveryQuantity: 30,
    });
  });

  it('says the encounter it is linked to, to copy it', async () => {
    const linked = await register({ encounterId, origin: undefined });

    expect((await service.get(linked.id)).encounter).toEqual({
      id: encounterId,
      date: new Date('2026-01-15T14:00:00.000Z'),
      diagnosis: { code: 'I10', name: 'Hipertensión esencial (primaria)' },
    });
    expect((await service.get((await register()).id)).encounter).toBeNull();
  });

  it('leaves one written in an encounter without paper data', async () => {
    const open = await prisma.encounter.create({
      data: {
        patientId,
        professionalId: await seedProfessional(prisma, `pap-${run}`),
        date: new Date(),
        status: 'IN_PROGRESS',
      },
    });

    const written = await service.prescribe(
      patientId,
      { encounterId: open.id, items: [{ medicationId, quantity: 1 }] },
      actorId,
    );

    expect(written).toMatchObject({
      paperRegisteredAt: null,
      diagnosis: null,
      origin: null,
      encounterId: open.id,
    });
  });

  it('accepts the copy of a diagnosis the patient had written before the catalog had that name', async () => {
    const copy = (text: string) =>
      register({ diagnosisCode: undefined, diagnosisText: text });
    const refused = { response: { details: [{ field: 'diagnosisText' }] } };
    const onPaper = diagnosisByCode('M79.7')!.name;
    const inEncounter = diagnosisByCode('E11.2')!.name;
    await expect(copy(onPaper)).rejects.toMatchObject(refused);
    await expect(copy(inEncounter)).rejects.toMatchObject(refused);

    // As they were stored when the catalog did not have them yet.
    const earlier = await copy('Dolor difuso');
    await prisma.prescription.update({
      where: { id: earlier.id },
      data: { diagnosisText: onPaper },
    });
    await prisma.encounterDiagnosis.create({
      data: { encounterId, text: inEncounter, isPrincipal: false },
    });

    for (const text of [onPaper, inEncounter])
      await expect(copy(text)).resolves.toMatchObject({
        diagnosis: { code: null, name: text },
      });
  });

  it.each<[string, () => Partial<CreatePaperPrescriptionDto>, string]>([
    ['a date to come', () => ({ date: daysFromToday(1) }), 'date'],
    ['a date over a year old', () => ({ date: daysFromToday(-366) }), 'date'],
    [
      'one whose validity already ended',
      () => ({ date: daysFromToday(-31) }),
      'validUntil',
    ],
    [
      'a validity over a year after its date',
      () => ({ date: daysFromToday(-10), validUntil: daysFromToday(356) }),
      'validUntil',
    ],
    [
      'a diagnosis outside the catalog',
      () => ({ diagnosisCode: 'X99.9' }),
      'diagnosisCode',
    ],
    [
      'a diagnosis both coded and written',
      () => ({ diagnosisText: 'Mareo' }),
      'diagnosisCode',
    ],
    [
      'no diagnosis at all',
      () => ({ diagnosisCode: undefined }),
      'diagnosisCode',
    ],
    [
      'a blank written diagnosis',
      () => ({ diagnosisCode: undefined, diagnosisText: ' ' }),
      'diagnosisText',
    ],
    ['both an encounter and a text', () => ({ encounterId }), 'origin'],
    [
      'neither an encounter nor a text',
      () => ({ origin: undefined }),
      'origin',
    ],
  ])('refuses %s', async (_case, part, field) => {
    const before = await count();

    await expect(register(part())).rejects.toMatchObject({
      response: { details: [{ field }] },
    });
    expect(await count()).toBe(before);
  });

  it('says when the validity its type gives already ended', async () => {
    await expect(register({ date: daysFromToday(-31) })).rejects.toMatchObject({
      response: {
        details: [
          {
            field: 'validUntil',
            message:
              'the validity its type gives from that date already ended: send a validUntil',
          },
        ],
      },
    });
  });

  it('accepts the oldest date with a validity still open', async () => {
    const written = await register({
      date: daysFromToday(-365),
      validUntil: today,
    });

    expect(written).toMatchObject({
      validUntil: today,
      state: 'TO_DISPATCH',
    });
  });

  it('refuses the encounter of another patient', async () => {
    await expect(
      register({ encounterId: strangerEncounterId, origin: undefined }),
    ).rejects.toMatchObject({
      response: { code: 'ENCOUNTER_NOT_FOUND' },
    });
  });

  it('refuses a passive patient and a depleted medication', async () => {
    const passive = await patient('pap-passive', 'PASSIVE');

    await expect(
      service.registerFromPaper(passive.id, paper(), actorId),
    ).rejects.toMatchObject({ response: { code: 'PATIENT_PASSIVE' } });
    await expect(
      register({ items: [{ medicationId: depletedId, quantity: 1 }] }),
    ).rejects.toMatchObject({ response: { code: 'MEDICATION_DEPLETED' } });
    await expect(
      service.registerFromPaper(randomUUID(), paper(), actorId),
    ).rejects.toMatchObject({ response: { code: 'PATIENT_NOT_FOUND' } });
  });

  it('cannot be stored without its diagnosis or with two origins', async () => {
    const data = {
      patientId,
      status: 'ISSUED' as const,
      paperRegisteredAt: new Date(),
    };

    await expect(
      prisma.prescription.create({ data: { ...data, origin: 'x' } }),
    ).rejects.toThrow(/Prescription_paper_check/);
    await expect(
      prisma.prescription.create({
        data: { ...data, diagnosisCode: 'J00', origin: 'x', encounterId },
      }),
    ).rejects.toThrow(/Prescription_paper_check/);
    await expect(
      prisma.prescription.create({
        data: { patientId, status: 'ISSUED', origin: 'x' },
      }),
    ).rejects.toThrow(/Prescription_paper_check/);
  });
});
