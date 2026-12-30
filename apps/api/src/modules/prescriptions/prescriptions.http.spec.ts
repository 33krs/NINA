import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  jest,
} from '@jest/globals';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import type { AddressInfo } from 'node:net';
import { Prisma } from '@prisma/client';
import { AppModule } from '../../app.module';
import { chileDay } from '../../common/calendar-day';
import { PrismaService } from '../../prisma/prisma.service';
import { BrowserRequestPolicy } from '../auth/browser-request-policy';

const { fetch } = globalThis;
const ORIGIN = 'https://localhost:3001';
const ROLES = ['ADMIN', 'INSTRUCTOR', 'STUDENT'] as const;
const token = (role: string) => `${role.toLowerCase()}.access.token`;
const ACTOR = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
const PATIENT = '44444444-4444-4444-8444-444444444444';
const MISSING = '99999999-9999-4999-8999-999999999999';
const ENCOUNTER = '66666666-6666-4666-8666-666666666666';
const PARACETAMOL = '11111111-1111-4111-8111-111111111111';
const IBUPROFEN = '22222222-2222-4222-8222-222222222222';
const GAUZE = '33333333-3333-4333-8333-333333333333';
const RETIRED = '55555555-5555-4555-8555-555555555555';

type Body = {
  data?: unknown;
  meta?: unknown;
  error?: {
    code: string;
    message?: string;
    details?: { field: string; message: string }[];
  };
};

const CATALOG = [
  {
    id: IBUPROFEN,
    code: 'SEED-IBUPROFENO-400',
    name: 'Ibuprofeno',
    strength: '400 mg',
    form: 'comprimidos',
    activePrinciple: 'Ibuprofeno',
  },
  {
    id: PARACETAMOL,
    code: 'SEED-PARACETAMOL-500',
    name: 'Paracetamol',
    strength: '500 mg',
    form: 'comprimidos',
    activePrinciple: 'Paracetamol',
  },
];

/** Stored but not prescribable: only a query by id can see them. */
const NOT_PRESCRIBABLE = [
  { id: GAUZE, kind: 'SUPPLY', isActive: true },
  { id: RETIRED, kind: 'MEDICATION', isActive: false },
];

const stored = {
  id: 'r1',
  number: 7,
  patientId: PATIENT,
  encounterId: ENCOUNTER,
  recordedById: ACTOR,
  date: '2026-12-23T12:00:00.000Z',
  status: 'ISSUED',
  isExternal: false,
  cancelledAt: null,
  cancelledById: null,
  closedAt: null,
  closedById: null,
  closureReason: null,
  paperRegisteredAt: null,
  origin: null,
  type: 'CHRONIC',
  validUntil: new Date('2999-12-31T00:00:00.000Z') as Date | null,
  items: [
    {
      id: 'i1',
      medicationId: PARACETAMOL,
      quantity: 20,
      reservedQuantity: 0,
      instructions: null,
      medication: { code: CATALOG[0].code, name: CATALOG[0].name },
      dispensingAllocations: [] as { quantity: number }[],
    },
  ],
};

const { isExternal, ...storedFields } = stored;

/** The stored prescription as the API answers it. */
const served = {
  ...storedFields,
  external: isExternal,
  diagnosis: null,
  validUntil: '2999-12-31',
  state: 'TO_DISPATCH',
  nextDispatchDate: null,
  items: stored.items.map(({ dispensingAllocations, ...item }) => ({
    ...item,
    posology: null,
    deliveredQuantity: dispensingAllocations.length,
    unreservedQuantity: item.quantity - dispensingAllocations.length,
    deliveryQuantity: null,
    dueQuantity: item.quantity - dispensingAllocations.length,
  })),
};

/**
 * The real application module and the real service over an in-memory database
 * double: only one simulated patient exists, and the patient and encounter lock
 * queries answer what each test sets.
 */
describe('prescriptions over HTTP', () => {
  const lock: {
    patient: string;
    encounter: string | null;
    prescription?: string;
    validUntil?: string | null;
  } = {
    patient: 'ACTIVE',
    encounter: 'IN_PROGRESS',
  };
  const prisma = {
    patient: {
      findUnique: jest.fn(
        async ({ where }: { where: { id: string; isSimulated?: boolean } }) =>
          where.id === PATIENT && where.isSimulated === true
            ? { id: PATIENT }
            : null,
      ),
    },
    medication: {
      findMany: jest.fn(
        async (query?: {
          where?: { id?: { in: string[] }; isActive?: boolean; kind?: string };
          select?: { batches?: unknown };
        }) => {
          if (query?.where?.id)
            return [
              ...CATALOG.map(({ id }) => ({
                id,
                kind: 'MEDICATION',
                isActive: true,
              })),
              ...NOT_PRESCRIBABLE,
            ].filter((entry) => query.where!.id!.in.includes(entry.id));
          return query?.select?.batches
            ? CATALOG.map((entry) => ({
                ...entry,
                batches: [
                  {
                    id: `batch-${entry.id}`,
                    medicationId: entry.id,
                    expirationDate: new Date('2040-01-01'),
                    stock: shelf[entry.id] ?? 0,
                  },
                ],
              }))
            : CATALOG;
        },
      ),
    },
    prescription: {
      create: jest.fn<(query: unknown) => Promise<unknown>>(async () => stored),
      findMany: jest.fn<(query: unknown) => Promise<unknown[]>>(async () => [
        stored,
      ]),
      count: jest.fn<(query: unknown) => Promise<number>>(async () => 1),
      update: jest.fn<(query: unknown) => Promise<unknown>>(async () => stored),
      findFirst: jest.fn<(query: unknown) => Promise<unknown>>(
        async () => stored,
      ),
    },
    prescriptionDispensingAllocation: { count: jest.fn(async () => delivered) },
    prescriptionDispensing: { findMany: jest.fn(async () => []) },
    prescriptionItem: {
      groupBy: jest.fn(async () => []),
      findMany: jest.fn(async () => [{ medicationId: PARACETAMOL }]),
      updateMany: jest.fn(async () => ({ count: 1 })),
    },
    $queryRaw: jest.fn(async (strings: TemplateStringsArray) => {
      if (strings.join('?').includes('FROM "Batch"'))
        return Object.entries(shelf).map(([medicationId, units]) => ({
          id: `batch-${medicationId}`,
          medicationId,
          warehouseId: 'warehouse',
          expirationDate: new Date('2040-01-01'),
          stock: units,
        }));
      if (strings.join('?').includes('FROM "Warehouse"'))
        return [{ id: 'warehouse', isActive: true, storageOnly: false }];
      if (strings.join('?').includes('FROM "Prescription"'))
        return lock.prescription
          ? [{ status: lock.prescription, validUntil: lock.validUntil }]
          : [];
      if (strings.join('?').includes('FROM "Patient"'))
        return [{ status: lock.patient }];
      return lock.encounter ? [{ status: lock.encounter }] : [];
    }),
    $transaction: jest.fn(async (work: unknown) =>
      typeof work === 'function'
        ? (work as (tx: unknown) => Promise<unknown>)(prisma)
        : Promise.all(work as Promise<unknown>[]),
    ),
  };
  let shelf: Record<string, number> = {};
  let delivered = 0;
  let app: INestApplication;
  let url: string;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        AppModule.withAccessBoundary(() => ({
          verifier: {
            verifySession: async (value: unknown) => {
              const role = ROLES.find(
                (candidate) => token(candidate) === value,
              );
              return role
                ? {
                    sessionId: '0f8fad5b-d9cb-469f-a165-70867728950e',
                    account: {
                      id: ACTOR,
                      username: role.toLowerCase(),
                      role,
                      authVersion: 0,
                    },
                  }
                : null;
            },
          },
          admission: new BrowserRequestPolicy(ORIGIN),
        })),
      ],
    })
      .overrideProvider(PrismaService)
      .useValue(prisma)
      .overrideProvider('APPOINTMENT_REDIS')
      .useValue({ isOpen: false })
      .compile();
    app = moduleRef.createNestApplication({ logger: false });
    await app.listen(0, '127.0.0.1');
    url = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
  });

  beforeEach(() => {
    jest.clearAllMocks();
    lock.patient = 'ACTIVE';
    lock.encounter = 'IN_PROGRESS';
    lock.prescription = 'ISSUED';
    lock.validUntil = null;
    delivered = 0;
    shelf = { [PARACETAMOL]: 100, [IBUPROFEN]: 5 };
  });

  afterAll(async () => app?.close());

  const get = async (path: string, role: string | null = 'STUDENT') => {
    const response = await fetch(`${url}${path}`, {
      headers: role ? { cookie: `__Host-nina-access=${token(role)}` } : {},
    });
    return { status: response.status, body: (await response.json()) as Body };
  };
  const prescribe = async (
    body: unknown,
    { role = 'STUDENT', patient = PATIENT, path = '' } = {} as {
      role?: string | null;
      patient?: string;
      path?: string;
    },
  ) => {
    const prescriptions = `${url}/patients/${patient}/prescriptions${path}`;
    const response = await fetch(prescriptions, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: ORIGIN,
        'x-nina-csrf-protection': '1',
        ...(role ? { cookie: `__Host-nina-access=${token(role)}` } : {}),
      },
      body: JSON.stringify(body),
    });
    return { status: response.status, body: (await response.json()) as Body };
  };
  const item = (medicationId = PARACETAMOL, quantity: unknown = 20) => ({
    medicationId,
    quantity,
  });
  const valid = { encounterId: ENCOUNTER, items: [item()] };
  const writes = () => prisma.prescription.create.mock.calls.length;
  /** The day `plusDays` after today on a Chile clock, as it is stored. */
  const dayAhead = (plusDays: number) =>
    new Date(
      Date.parse(`${chileDay(new Date())}T00:00:00Z`) + plusDays * 864e5,
    );
  const textAhead = (plusDays: number) =>
    dayAhead(plusDays).toISOString().slice(0, 10);

  it.each([
    ['a list inside the list', [[item()]]],
    ['an empty list inside the list', [[]]],
    ['a list next to an item', [item(), []]],
  ])('refuses %s before reading the catalog', async (_label, items) => {
    const result = await prescribe({ encounterId: ENCOUNTER, items });

    expect(result.status).toBe(400);
    expect(result.body.error?.code).toBe('VALIDATION_FAILED');
    expect(prisma.medication.findMany).not.toHaveBeenCalled();
    expect(writes()).toBe(0);
  });

  describe('GET /medications', () => {
    it('lists the catalog by name for a clinical role', async () => {
      const result = await get('/medications');

      expect(result.status).toBe(200);
      expect(result.body).toEqual({ data: CATALOG });
      expect(prisma.medication.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { isActive: true, kind: 'MEDICATION' },
        }),
      );
    });

    it('asks for a session', async () => {
      expect((await get('/medications', null)).status).toBe(401);
    });
  });

  describe('GET /medications/depleted', () => {
    it('lists only the medications without a unit, without their batches', async () => {
      shelf[IBUPROFEN] = 0;

      const result = await get('/medications/depleted');

      expect(result.status).toBe(200);
      expect(result.body).toEqual({
        data: CATALOG.filter((entry) => entry.id === IBUPROFEN),
      });
      expect(prisma.medication.findMany).toHaveBeenLastCalledWith(
        expect.objectContaining({
          where: { isActive: true, kind: 'MEDICATION' },
        }),
      );
    });

    it('asks for a session', async () => {
      expect((await get('/medications/depleted', null)).status).toBe(401);
    });
  });

  describe('POST /patients/:id/prescriptions/paper', () => {
    const paper = { diagnosisCode: 'J00', origin: ' Hospital base ' };
    const register = (part: object, options = {}) =>
      prescribe(
        { ...paper, items: [item()], ...part },
        { ...options, path: '/paper' },
      );

    it('stores one typed from paper with who recorded it', async () => {
      const result = await register({});

      expect(result.status).toBe(201);
      expect(prisma.prescription.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            patientId: PATIENT,
            recordedById: ACTOR,
            diagnosisCode: 'J00',
            origin: 'Hospital base',
            date: expect.any(Date),
            paperRegisteredAt: expect.any(Date),
            validUntil: dayAhead(30),
          }),
        }),
      );
    });

    it('needs a session', async () => {
      expect((await register({}, { role: null })).status).toBe(401);
    });

    it.each([
      ['no diagnosis', { diagnosisCode: undefined }],
      ['a diagnosis that is not a text', { diagnosisCode: 7 }],
      ['an origin of spaces', { origin: '   ' }],
      ['an origin over 200 characters', { origin: 'x'.repeat(201) }],
      ['a null encounter', { encounterId: null }],
      ['a date that does not exist', { date: '2026-02-30' }],
      ['a date with a time', { date: '2026-12-01T10:00:00Z' }],
      ['no items', { items: [] }],
      ['a status of its own', { status: 'DISPENSED' }],
    ])('refuses %s without writing', async (_case, part) => {
      const before = writes();

      expect((await register(part)).status).toBe(400);
      expect(writes()).toBe(before);
    });
  });

  describe('the renal condition of the patient', () => {
    it('is stored with the prescription', async () => {
      const result = await prescribe({ ...valid, renalImpairment: true });

      expect(result.status).toBe(201);
      expect(prisma.prescription.create).toHaveBeenLastCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ renalImpairment: true }),
        }),
      );
    });

    it.each([
      ['a text', 'true'],
      ['a number', 1],
      ['null', null],
    ])('is refused as %s', async (_case, renalImpairment) => {
      const before = writes();

      expect((await prescribe({ ...valid, renalImpairment })).status).toBe(400);
      expect(writes()).toBe(before);
    });
  });

  describe('an external prescription', () => {
    it('is stored from an encounter holding nothing', async () => {
      const result = await prescribe({ ...valid, external: true });

      expect(result.status).toBe(201);
      expect(prisma.prescription.create).toHaveBeenLastCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            isExternal: true,
            items: {
              create: [
                {
                  medicationId: PARACETAMOL,
                  quantity: 20,
                  reservedQuantity: 0,
                },
              ],
            },
          }),
        }),
      );
    });

    it.each([
      ['a text', 'true'],
      ['a number', 1],
      ['null', null],
    ])('is refused as %s', async (_case, external) => {
      const before = writes();

      expect((await prescribe({ ...valid, external })).status).toBe(400);
      expect(writes()).toBe(before);
    });

    it('is not typed from paper', async () => {
      const before = writes();
      const result = await prescribe(
        {
          diagnosisCode: 'J00',
          origin: 'Hospital base',
          items: [item()],
          external: true,
        },
        { path: '/paper' },
      );

      expect(result.status).toBe(400);
      expect(writes()).toBe(before);
    });
  });

  describe('POST /patients/:id/prescriptions', () => {
    it('stores an issued prescription of the encounter with who recorded it', async () => {
      const result = await prescribe({
        encounterId: ENCOUNTER,
        items: [item(), item(IBUPROFEN, 1000)],
      });

      expect(result.status).toBe(201);
      expect(result.body.data).toEqual(served);
      expect(prisma.prescription.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: {
            patientId: PATIENT,
            encounterId: ENCOUNTER,
            recordedById: ACTOR,
            status: 'ISSUED',
            type: 'MORBIDITY',
            validUntil: dayAhead(30),
            items: {
              create: [
                // The double's shelf has 100 and 5 units.
                {
                  medicationId: PARACETAMOL,
                  quantity: 20,
                  reservedQuantity: 20,
                },
                {
                  medicationId: IBUPROFEN,
                  quantity: 1000,
                  reservedQuantity: 5,
                },
              ],
            },
          },
        }),
      );
    });

    it.each([
      [{ type: 'CONTROLLED' }, 'CONTROLLED', 180],
      [{ type: 'CHRONIC', validUntil: () => textAhead(90) }, 'CHRONIC', 90],
      [{ validUntil: () => textAhead(0) }, 'MORBIDITY', 0],
      [{ validUntil: () => textAhead(365) }, 'MORBIDITY', 365],
    ])('takes the type and validity of %j', async (chosen, type, days) => {
      const { validUntil, ...rest } = chosen as {
        type?: string;
        validUntil?: () => string;
      };

      const result = await prescribe({
        ...valid,
        ...rest,
        validUntil: validUntil?.(),
      });

      expect(result.status).toBe(201);
      expect(prisma.prescription.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            type,
            validUntil: dayAhead(days),
          }),
        }),
      );
    });

    const posology = {
      dose: 1,
      every: 8,
      everyUnit: 'HOUR',
      duration: 7,
      durationUnit: 'DAY',
    };

    it('computes the quantity of a posology and stores what was prescribed', async () => {
      const result = await prescribe({
        encounterId: ENCOUNTER,
        items: [
          {
            medicationId: PARACETAMOL,
            posology,
            instructions: '  Con las comidas  ',
          },
          {
            medicationId: IBUPROFEN,
            posology: { dose: 0.5, duration: 3, durationUnit: 'TIMES' },
          },
        ],
      });

      expect(result.status).toBe(201);
      expect(prisma.prescription.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            items: {
              create: [
                {
                  medicationId: PARACETAMOL,
                  quantity: 21,
                  reservedQuantity: 21,
                  ...posology,
                  instructions: 'Con las comidas',
                },
                {
                  medicationId: IBUPROFEN,
                  quantity: 2,
                  reservedQuantity: 2,
                  dose: 0.5,
                  duration: 3,
                  durationUnit: 'TIMES',
                },
              ],
            },
          }),
        }),
      );
    });

    it.each([
      ['fewer units than "vez" adds up to', { dose: 1, duration: 20 }, 1],
      [
        'units for a "vez" that adds up to too many',
        { dose: 100, duration: 20 },
        2,
      ],
    ])('takes %s', async (_label, amount, quantity) => {
      const vez = { ...amount, durationUnit: 'TIMES' };

      const result = await prescribe({
        encounterId: ENCOUNTER,
        items: [{ medicationId: PARACETAMOL, posology: vez, quantity }],
      });

      expect(result.status).toBe(201);
      expect(prisma.prescription.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            items: {
              create: [
                {
                  medicationId: PARACETAMOL,
                  quantity,
                  reservedQuantity: quantity,
                  ...vez,
                },
              ],
            },
          }),
        }),
      );
    });

    const prescribed = (part: object) => ({
      items: [{ medicationId: PARACETAMOL, ...part }],
    });
    const changed = (part: object) =>
      prescribed({ posology: { ...posology, ...part } });

    it.each<[string, object]>([
      ['a quantity and a posology', prescribed({ quantity: 21, posology })],
      ['neither a quantity nor a posology', prescribed({})],
      ['a null posology', prescribed({ quantity: 1, posology: null })],
      ['a posology that is a list', prescribed({ posology: [posology] })],
      [
        'units over 1000 with "vez"',
        prescribed({
          posology: { dose: 1, duration: 3, durationUnit: 'TIMES' },
          quantity: 1001,
        }),
      ],
      ['a dose of nothing', changed({ dose: 0 })],
      ['a dose of three decimals', changed({ dose: 0.125 })],
      ['a dose over the limit', changed({ dose: 1001 })],
      ['a dose written with an exponent', changed({ dose: 1e-7 })],
      ['a dose that is text', changed({ dose: '1' })],
      ['a time without "cada"', changed({ every: undefined })],
      ['an interval without unit', changed({ everyUnit: undefined })],
      ['"vez" with "cada"', changed({ durationUnit: 'TIMES' })],
      ['"vez" as the interval', changed({ everyUnit: 'TIMES' })],
      ['an unknown unit', changed({ durationUnit: 'YEAR' })],
      ['half a day', changed({ duration: 0.5 })],
      [
        'a total over 1000 units',
        changed({ duration: 12, durationUnit: 'MONTH' }),
      ],
      ['null instructions', prescribed({ quantity: 1, instructions: null })],
      ['blank instructions', prescribed({ quantity: 1, instructions: ' ' })],
      [
        'endless instructions',
        prescribed({ quantity: 1, instructions: 'a'.repeat(501) }),
      ],
    ])('refuses %s', async (_label, part) => {
      const result = await prescribe({ ...valid, ...part });

      expect(result.status).toBe(400);
      expect(result.body.error?.code).toBe('VALIDATION_FAILED');
      expect(writes()).toBe(0);
    });

    it.each([
      ['an unknown type', () => ({ type: 'NOPE' })],
      ['a null type', () => ({ type: null })],
      ['a null validity', () => ({ validUntil: null })],
      ['a validity already over', () => ({ validUntil: textAhead(-1) })],
      ['a validity over a year', () => ({ validUntil: textAhead(366) })],
      ['an impossible day', () => ({ validUntil: '2999-02-30' })],
      ['an instant', () => ({ validUntil: `${textAhead(5)}T00:00:00Z` })],
    ])('refuses %s', async (_label, part) => {
      const result = await prescribe({ ...valid, ...part() });

      expect(result.status).toBe(400);
      expect(result.body.error?.code).toBe('VALIDATION_FAILED');
      expect(writes()).toBe(0);
    });

    it('refuses a depleted medication', async () => {
      shelf[IBUPROFEN] = 0;

      const result = await prescribe({
        encounterId: ENCOUNTER,
        items: [item(), item(IBUPROFEN, 1)],
      });

      expect(result.status).toBe(409);
      expect(result.body.error?.code).toBe('MEDICATION_DEPLETED');
      expect(writes()).toBe(0);
    });

    it.each([
      ['no encounter', { items: [item()] }, 'encounterId'],
      ['no items', { encounterId: ENCOUNTER }, 'items'],
      ['an empty list', { ...valid, items: [] }, 'items'],
      [
        'eleven items',
        {
          ...valid,
          items: Array.from({ length: 11 }, () => item()),
        },
        'items',
      ],
      ['a medication twice', { ...valid, items: [item(), item()] }, 'items'],
      [
        'a medication that does not exist',
        { ...valid, items: [item(MISSING)] },
        'items',
      ],
      ['a supply', { ...valid, items: [item(GAUZE)] }, 'items'],
      [
        'a deactivated medication',
        { ...valid, items: [item(RETIRED)] },
        'items',
      ],
      ['a quantity of 0', { ...valid, items: [item(PARACETAMOL, 0)] }, 'items'],
      [
        'a quantity of 1001',
        { ...valid, items: [item(PARACETAMOL, 1001)] },
        'items',
      ],
      [
        'a fractional quantity',
        { ...valid, items: [item(PARACETAMOL, 1.5)] },
        'items',
      ],
      [
        'a quantity as text',
        { ...valid, items: [item(PARACETAMOL, '2')] },
        'items',
      ],
      ['an item that is not an object', { ...valid, items: ['x'] }, 'items'],
      ['a status', { ...valid, status: 'DISPENSED' }, 'status'],
    ])('refuses %s', async (_name, body, field) => {
      const result = await prescribe(body);

      expect(result.status).toBe(400);
      expect(result.body.error?.code).toBe('VALIDATION_FAILED');
      expect(
        result.body.error?.details?.every((detail) =>
          detail.field.startsWith(field),
        ),
      ).toBe(true);
      expect(writes()).toBe(0);
    });

    it('answers 404 for a real or missing patient', async () => {
      const result = await prescribe(valid, { patient: MISSING });

      expect(result.status).toBe(404);
      expect(result.body.error?.code).toBe('PATIENT_NOT_FOUND');
      expect(writes()).toBe(0);
    });

    it.each([
      ['a passive patient', 'PASSIVE', 'IN_PROGRESS', 409, 'PATIENT_PASSIVE'],
      [
        'a completed encounter',
        'ACTIVE',
        'COMPLETED',
        409,
        'ENCOUNTER_COMPLETED',
      ],
      [
        'an encounter the patient does not have',
        'ACTIVE',
        null,
        404,
        'ENCOUNTER_NOT_FOUND',
      ],
    ])('refuses %s', async (_name, patient, encounter, status, code) => {
      lock.patient = patient;
      lock.encounter = encounter;

      const result = await prescribe(valid);

      expect(result.status).toBe(status);
      expect(result.body.error?.code).toBe(code);
      expect(writes()).toBe(0);
    });

    it('asks for a session', async () => {
      expect((await prescribe(valid, { role: null })).status).toBe(401);
      expect(writes()).toBe(0);
    });
  });

  describe('POST /patients/:id/prescriptions/:prescriptionId/cancel', () => {
    const RECIPE = '55555555-5555-4555-8555-555555555555';
    const cancel = async (
      { role = 'STUDENT', patient = PATIENT, id = RECIPE } = {} as {
        role?: string | null;
        patient?: string;
        id?: string;
      },
    ) => {
      const response = await fetch(
        `${url}/patients/${patient}/prescriptions/${id}/cancel`,
        {
          method: 'POST',
          body: '{}',
          headers: {
            'content-type': 'application/json',
            origin: ORIGIN,
            'x-nina-csrf-protection': '1',
            ...(role ? { cookie: `__Host-nina-access=${token(role)}` } : {}),
          },
        },
      );
      return { status: response.status, body: (await response.json()) as Body };
    };

    it('cancels it, frees its reservation and records who did it', async () => {
      const result = await cancel();

      expect(result.status).toBe(200);
      expect(result.body.data).toEqual(served);
      expect(prisma.prescriptionItem.updateMany).toHaveBeenCalledWith({
        where: { prescriptionId: RECIPE },
        data: { reservedQuantity: 0 },
      });
      expect(prisma.prescription.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: {
            status: 'CANCELLED',
            cancelledAt: expect.any(Date),
            cancelledById: ACTOR,
          },
        }),
      );
    });

    it.each([
      ['an unknown prescription', undefined, 404, 'PRESCRIPTION_NOT_FOUND'],
      ['a dispensed one', 'DISPENSED', 409, 'PRESCRIPTION_NOT_ISSUED'],
      ['a cancelled one', 'CANCELLED', 409, 'PRESCRIPTION_NOT_ISSUED'],
    ])('refuses %s', async (_label, status, expected, code) => {
      lock.prescription = status;

      const result = await cancel();

      expect(result.status).toBe(expected);
      expect(result.body.error?.code).toBe(code);
      expect(prisma.prescription.update).not.toHaveBeenCalled();
    });

    it('refuses an expired one', async () => {
      lock.validUntil = '2000-01-01';

      const result = await cancel();

      expect(result.status).toBe(409);
      expect(result.body.error?.code).toBe('PRESCRIPTION_EXPIRED');
      expect(prisma.prescription.update).not.toHaveBeenCalled();
    });

    it('refuses a passive patient and a missing one', async () => {
      lock.patient = 'PASSIVE';
      expect((await cancel()).body.error?.code).toBe('PATIENT_PASSIVE');
      expect((await cancel({ patient: MISSING })).status).toBe(404);
      expect(prisma.prescription.update).not.toHaveBeenCalled();
    });

    it('refuses a malformed id and asks for a session', async () => {
      expect((await cancel({ id: 'nope' })).status).toBe(400);
      expect((await cancel({ role: null })).status).toBe(401);
      expect(prisma.prescription.update).not.toHaveBeenCalled();
    });
  });

  describe('closing and rejecting', () => {
    const RECIPE = '55555555-5555-4555-8555-555555555555';
    const LONG = 'La persona se trasladó';
    const end = async (
      action: string,
      body: unknown,
      { role = 'STUDENT', patient = PATIENT, id = RECIPE } = {} as {
        role?: string | null;
        patient?: string;
        id?: string;
      },
    ) => {
      const response = await fetch(
        `${url}/patients/${patient}/prescriptions/${id}/${action}`,
        {
          method: 'POST',
          body: JSON.stringify(body),
          headers: {
            'content-type': 'application/json',
            origin: ORIGIN,
            'x-nina-csrf-protection': '1',
            ...(role ? { cookie: `__Host-nina-access=${token(role)}` } : {}),
          },
        },
      );
      return { status: response.status, body: (await response.json()) as Body };
    };

    it.each([
      ['close', 'CLOSED', LONG],
      ['reject', 'REJECTED', 'Falta la dosis'],
    ])('%s ends it as %s with its reason', async (action, status, reason) => {
      const result = await end(action, { reason: `  ${reason} ` });

      expect(result.status).toBe(200);
      expect(result.body.data).toEqual(served);
      expect(prisma.prescriptionItem.updateMany).toHaveBeenCalledWith({
        where: { prescriptionId: RECIPE },
        data: { reservedQuantity: 0 },
      });
      expect(prisma.prescription.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: {
            status,
            closedAt: expect.any(Date),
            closedById: ACTOR,
            closureReason: reason,
          },
        }),
      );
    });

    it.each([
      ['close', {}],
      ['close', { reason: 'x'.repeat(19) }],
      ['close', { reason: `${'x'.repeat(19)}   ` }],
      ['close', { reason: 'x'.repeat(501) }],
      ['reject', {}],
      ['reject', { reason: '   ' }],
      ['reject', { reason: 5 }],
      ['reject', { reason: 'x'.repeat(501) }],
      ['reject', { reason: 'x', extra: 1 }],
    ])('%s refuses the body %j', async (action, body) => {
      expect((await end(action, body)).status).toBe(400);
      expect(prisma.prescription.update).not.toHaveBeenCalled();
    });

    it('rejects nothing that was delivered in part, but closes it', async () => {
      delivered = 1;

      const refused = await end('reject', { reason: 'Falta la dosis' });
      expect(refused.status).toBe(409);
      expect(refused.body.error?.code).toBe('PRESCRIPTION_HAS_DELIVERIES');
      expect(prisma.prescription.update).not.toHaveBeenCalled();
      expect((await end('close', { reason: LONG })).status).toBe(200);
    });

    it.each([
      ['cancel', 'cancelled'],
      ['close', 'closed'],
      ['reject', 'rejected'],
    ])('%s says what an ended one cannot be', async (action, verb) => {
      lock.prescription = 'DISPENSED';

      const result = await end(action, { reason: LONG });

      expect(result.body.error?.message).toBe(
        `Only an issued prescription can be ${verb}`,
      );
    });

    it.each(['close', 'reject'])(
      '%s refuses what cannot end',
      async (action) => {
        const body = { reason: LONG };
        for (const status of ['DISPENSED', 'CANCELLED', 'CLOSED', 'REJECTED']) {
          lock.prescription = status;
          expect((await end(action, body)).body.error?.code).toBe(
            'PRESCRIPTION_NOT_ISSUED',
          );
        }
        lock.prescription = undefined;
        expect((await end(action, body)).status).toBe(404);
        expect((await end(action, body, { patient: MISSING })).status).toBe(
          404,
        );
        expect((await end(action, body, { id: 'nope' })).status).toBe(400);
        expect((await end(action, body, { role: null })).status).toBe(401);
        lock.patient = 'PASSIVE';
        expect((await end(action, body)).body.error?.code).toBe(
          'PATIENT_PASSIVE',
        );
        expect(prisma.prescription.update).not.toHaveBeenCalled();
      },
    );
  });

  describe('GET /prescriptions', () => {
    const whereOf = () =>
      (prisma.prescription.findMany.mock.calls[0][0] as { where: unknown })
        .where;

    it('lists only simulated patients, newest first', async () => {
      const result = await get('/prescriptions?page=2');

      expect(result.status).toBe(200);
      expect(result.body).toEqual({
        data: [served],
        meta: { total: 1, page: 2, pageSize: 20 },
      });
      expect(prisma.prescription.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          orderBy: [{ date: 'desc' }, { number: 'desc' }],
          skip: 20,
          take: 20,
        }),
      );
      expect(whereOf()).toMatchObject({ patient: { isSimulated: true } });
    });

    it('filters by patient, number, article and Chile days', async () => {
      await get(
        `/prescriptions?patientId=${PATIENT}&number=7&medicationId=${PARACETAMOL}&from=2026-12-01&to=2026-12-02`,
      );

      expect(whereOf()).toMatchObject({
        patientId: PATIENT,
        number: 7,
        AND: [{ items: { some: { medicationId: PARACETAMOL } } }],
        date: {
          gte: new Date('2026-12-01T03:00:00Z'),
          lt: new Date('2026-12-03T03:00:00Z'),
        },
      });
    });

    it('tells the issued states apart by their deliveries', async () => {
      const delivered = { some: { dispensingAllocations: { some: {} } } };

      await get(
        '/prescriptions?state=TO_DISPATCH&state=PARTIAL&state=EXPIRED&state=CLOSED',
      );

      expect(whereOf()).toMatchObject({
        OR: [
          {
            status: 'ISSUED',
            NOT: { items: delivered },
            OR: [{ validUntil: null }, { validUntil: { gte: dayAhead(0) } }],
          },
          {
            status: 'ISSUED',
            items: delivered,
            OR: [{ validUntil: null }, { validUntil: { gte: dayAhead(0) } }],
          },
          { status: 'ISSUED', validUntil: { lt: dayAhead(0) } },
          { status: 'CLOSED' },
        ],
      });
    });

    it.each([
      'state=NOPE',
      'state=ISSUED',
      'state=CLOSED&state=CLOSED',
      'number=0',
      'number=1e2',
      'number=2147483648',
      'patientId=x',
      'medicationId=x',
      'from=2026-02-30',
      'to=0020-01-01',
      'other=1',
    ])('refuses %s', async (query) => {
      expect((await get(`/prescriptions?${query}`)).status).toBe(400);
      expect(prisma.prescription.findMany).not.toHaveBeenCalled();
    });

    it('opens one, and only of a simulated patient', async () => {
      expect((await get(`/prescriptions/${ENCOUNTER}`)).body.data).toEqual({
        ...served,
        encounter: null,
        dispatches: [],
      });
      expect(prisma.prescription.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: ENCOUNTER, patient: { isSimulated: true } },
        }),
      );
      prisma.prescription.findFirst.mockResolvedValueOnce(null);
      const missing = await get(`/prescriptions/${MISSING}`);
      expect(missing.status).toBe(404);
      expect(missing.body.error?.code).toBe('PRESCRIPTION_NOT_FOUND');
      expect((await get('/prescriptions/nope')).status).toBe(400);
    });

    it('serves the posology of an item, its dose as a number', async () => {
      prisma.prescription.findFirst.mockResolvedValueOnce({
        ...stored,
        items: [
          {
            ...stored.items[0],
            dose: new Prisma.Decimal('0.50'),
            every: null,
            everyUnit: null,
            duration: 3,
            durationUnit: 'TIMES',
            instructions: 'En la noche',
          },
        ],
      } as never);

      const result = await get(`/prescriptions/${ENCOUNTER}`);

      expect((result.body.data as { items: object[] }).items[0]).toEqual({
        ...served.items[0],
        posology: {
          dose: 0.5,
          every: null,
          everyUnit: null,
          duration: 3,
          durationUnit: 'TIMES',
        },
        instructions: 'En la noche',
      });
    });

    it('serves an expired one as such, holding no stock', async () => {
      prisma.prescription.findFirst.mockResolvedValueOnce({
        ...stored,
        validUntil: new Date('2000-01-01T00:00:00.000Z'),
        items: [{ ...stored.items[0], reservedQuantity: 20 }],
      });

      const result = await get(`/prescriptions/${ENCOUNTER}`);

      expect(result.body.data).toMatchObject({
        state: 'EXPIRED',
        validUntil: '2000-01-01',
        items: [{ reservedQuantity: 0, unreservedQuantity: 0 }],
      });
    });

    it('offers nothing to dispatch of an expired one', async () => {
      prisma.prescription.findFirst.mockResolvedValueOnce({
        ...stored,
        validUntil: new Date('2000-01-01T00:00:00.000Z'),
      });

      const result = await get(`/prescriptions/${ENCOUNTER}/dispatch-options`);

      expect(result.status).toBe(409);
      expect(result.body.error?.code).toBe('PRESCRIPTION_EXPIRED');
    });

    it('asks for a session', async () => {
      expect((await get('/prescriptions', null)).status).toBe(401);
      expect((await get(`/prescriptions/${ENCOUNTER}`, null)).status).toBe(401);
    });
  });

  describe('GET /patients/:id/prescriptions', () => {
    it('lists them newest first, a page at a time', async () => {
      const result = await get(`/patients/${PATIENT}/prescriptions?page=2`);

      expect(result.status).toBe(200);
      expect(result.body).toEqual({
        data: [served],
        meta: { total: 1, page: 2, pageSize: 20 },
      });
      expect(prisma.prescription.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { patientId: PATIENT },
          orderBy: [{ date: 'desc' }, { id: 'desc' }],
          skip: 20,
          take: 20,
        }),
      );
    });

    it('answers 404 for a real or missing patient', async () => {
      const result = await get(`/patients/${MISSING}/prescriptions`);

      expect(result.status).toBe(404);
    });
  });
});
