import { describe, expect, it } from '@jest/globals';
import type { PrismaClient } from '@prisma/client';
import type {
  DispatchRequest,
  PharmacyDispatchService,
} from '../modules/pharmacy/pharmacy-dispatch.service';
import { DEFAULT_WAREHOUSE_ID } from '../modules/warehouses/warehouses.service';
import type { SimulatedImmunizationPostgresRepository } from '../modules/immunization/simulated-immunization-postgres';
import { buildSeedPlan, planCounts } from './seed-plan';
import { SeedRefusedError, writeSeed } from './seed-writer';

const plan = buildSeedPlan({ anchor: '2026-12-30' });
const SIGNER = 'administrator-id';
const TABLES = [
  'professional',
  'family',
  'patient',
  'patientBackground',
  'familyHistoryEntry',
  'healthProblem',
  'appointment',
  'encounter',
  'encounterDiagnosis',
  'vitalSignsReading',
  'healthControlRecord',
  'vaccineAssignment',
  'medication',
  'batch',
  'prescription',
  'prescriptionItem',
  'prescriptionDispensing',
  'simulatedImmunization',
] as const;

type Existing = Partial<Record<(typeof TABLES)[number], object[]>>;
type Row = Record<string, unknown> & { id: string };
interface Args {
  where: {
    id: { in: string[] };
    patientId: { in: string[] };
    medicationId?: string;
  };
  data: Row[];
  skipDuplicates: boolean;
}
interface Call {
  table: string;
  method: string;
  args: Args;
}

/** A stand-in for the Prisma client that records every call it receives. */
function fakeDatabase(
  existing: Existing = {},
  delivered: ReadonlySet<string> = new Set(),
  signer: string | null = SIGNER,
) {
  const calls: Call[] = [];
  const written = new Map<string, Set<string>>();
  const batches: Row[] = [];
  const doses: Row[] = [...((existing.simulatedImmunization ?? []) as Row[])];
  const db: Record<string, unknown> = {};
  db.user = {
    findFirst: async (args: unknown) => {
      calls.push({ table: 'user', method: 'findFirst', args: args as Args });
      return signer === null ? null : { id: signer };
    },
  };
  // Which of the items asked for already have units delivered.
  db.prescriptionDispensingAllocation = {
    findMany: async (args: {
      where: { prescriptionItemId: Args['where']['id'] };
    }) =>
      args.where.prescriptionItemId.in
        .filter((id) => delivered.has(id))
        .map((prescriptionItemId) => ({ prescriptionItemId })),
  };
  for (const table of TABLES) {
    written.set(table, new Set());
    db[table] = {
      findMany: async (args: Args) => {
        calls.push({ table, method: 'findMany', args });
        // The lots of an article, asked for to dispatch from them.
        if (table === 'batch' && args.where.medicationId)
          return batches.filter(
            (row) => row.medicationId === args.where.medicationId,
          );
        return existing[table] ?? [];
      },
      createMany: async (args: Args) => {
        calls.push({ table, method: 'createMany', args });
        for (const row of args.data)
          written.get(table)!.add((row.id ?? row.patientId) as string);
        if (table === 'batch') batches.push(...args.data);
        return { count: args.data.length };
      },
      count: async (args: Args) => {
        calls.push({ table, method: 'count', args });
        const ids = args.where.id ?? args.where.patientId;
        // Each row of the family history counts, not each patient of it.
        if (table === 'familyHistoryEntry')
          return plan.familyHistory.filter(
            (row) =>
              ids.in.includes(row.patientId) &&
              written.get(table)!.has(row.patientId),
          ).length;
        return ids.in.filter((id: string) => written.get(table)!.has(id))
          .length;
      },
    };
  }
  // The registrations, as the repository below stores them.
  db.simulatedImmunization = { findMany: async () => doses };
  return { db: db as unknown as PrismaClient, calls, written, doses };
}

function fakeImmunizations(doses: Row[] = []) {
  const requests: unknown[][] = [];
  const repository = {
    insert: async (
      input: Record<string, unknown>,
      actorId: string,
      requestKey: string,
    ) => {
      requests.push([input, actorId, requestKey]);
      doses.push({ id: `retry:${requestKey}`, ...input });
      return { id: `retry:${requestKey}`, ...input, payloadRNI: {} };
    },
  } as unknown as SimulatedImmunizationPostgresRepository;
  return { repository, requests };
}

function fakeDispatches(written?: Map<string, Set<string>>) {
  const requests: DispatchRequest[] = [];
  const service = {
    dispatch: async (request: DispatchRequest) => {
      requests.push(request);
      written?.get('prescriptionDispensing')!.add(request.eventId);
    },
  } as unknown as PharmacyDispatchService;
  return { service, requests };
}

/** The services the writer goes through; vaccines land nowhere unless told. */
const services = (dispatches: PharmacyDispatchService, doses: Row[] = []) => ({
  dispatches,
  immunizations: fakeImmunizations(doses).repository,
});

const creates = (calls: Call[]) =>
  calls.filter((call) => call.method === 'createMany');

describe('writeSeed', () => {
  it('refuses a database whose data overlaps the dataset, saying what overlaps, writing nothing', async () => {
    const live = plan.appointments.find((a) => a.status !== 'CANCELLED')!;
    const { db, calls, doses } = fakeDatabase({
      family: [{ id: 'another', code: plan.families[0].code }],
      patient: [
        { id: 'another-1', rut: plan.patients[1].rut },
        { id: 'another-2', rut: plan.patients[2].rut },
        // The dataset's own row, written by an earlier run, is no overlap.
        { id: plan.patients[3].id, rut: plan.patients[3].rut },
      ],
      appointment: [
        {
          id: 'another',
          professionalId: live.professionalId,
          startTime: live.startTime,
        },
      ],
    });
    const { service, requests } = fakeDispatches();
    await expect(writeSeed(db, services(service, doses), plan)).rejects.toEqual(
      new SeedRefusedError(
        'The database already holds other data that overlaps this dataset: 1 family code, 2 patient RUTs, 1 taken slot. Seed an empty database, or repeat the exact options of the dataset it holds.',
      ),
    );
    expect(creates(calls)).toEqual([]);
    expect(requests).toEqual([]);
  });

  it('writes in the order of the plan, skipping rows that exist, with simulated families and patients', async () => {
    const { db, calls, written, doses } = fakeDatabase();
    const { service } = fakeDispatches(written);
    await writeSeed(db, services(service, doses), plan);
    expect(creates(calls).map((call) => call.table)).toEqual([
      'professional',
      'family',
      'patient',
      'patientBackground',
      'familyHistoryEntry',
      'healthProblem',
      'appointment',
      'encounter',
      'encounterDiagnosis',
      'vitalSignsReading',
      'healthControlRecord',
      'vaccineAssignment',
      'medication',
      'batch',
      'prescription',
      'prescriptionItem',
    ]);
    for (const call of creates(calls)) {
      expect(call.args.skipDuplicates).toBe(true);
      expect(call.args.data.length).toBeLessThanOrEqual(1000);
    }
    const rows = (table: string) =>
      creates(calls)
        .filter((call) => call.table === table)
        .flatMap((call) => call.args.data);
    expect(rows('family').every((row) => row.isSimulated === true)).toBe(true);
    expect(rows('patient').every((row) => row.isSimulated === true)).toBe(true);
    expect(rows('prescription').every((row) => row.status === 'ISSUED')).toBe(
      true,
    );
  });

  it('signs what needs an author with the administrator', async () => {
    const { db, calls, written, doses } = fakeDatabase();
    const { service, requests } = fakeDispatches(written);
    const immunizations = fakeImmunizations(doses);
    await writeSeed(
      db,
      { dispatches: service, immunizations: immunizations.repository },
      plan,
    );
    const signedBy = (table: string, column: string) =>
      new Set(
        creates(calls)
          .filter((call) => call.table === table)
          .flatMap((call) => call.args.data)
          .map((row) => row[column]),
      );
    for (const [table, column] of [
      ['patientBackground', 'updatedById'],
      ['healthProblem', 'recordedById'],
      ['encounter', 'recordedById'],
      ['vitalSignsReading', 'recordedById'],
      ['healthControlRecord', 'recordedById'],
      ['vaccineAssignment', 'createdById'],
      ['prescription', 'recordedById'],
    ])
      expect([table, signedBy(table, column)]).toEqual([
        table,
        new Set([SIGNER]),
      ]);
    expect(requests.every((r) => r.dispensedById === SIGNER)).toBe(true);
    expect(immunizations.requests).toEqual(
      plan.immunizations.map(
        ({ id, patientId, vaccineCode, dateAdministered }) => [
          { patientId, vaccineCode, dateAdministered },
          SIGNER,
          id,
        ],
      ),
    );
  });

  it('refuses a database without an administrator to sign, writing nothing', async () => {
    const { db, calls, doses } = fakeDatabase({}, new Set(), null);
    const { service } = fakeDispatches();
    await expect(writeSeed(db, services(service, doses), plan)).rejects.toEqual(
      new SeedRefusedError(
        'The records of the practice patients are signed by an administrator account: create one first (account:create, or nina account), then run the seed again.',
      ),
    );
    expect(creates(calls)).toEqual([]);
  });

  it('uses the medications the pharmacy already has under the same codes', async () => {
    const stored = plan.medications[0];
    const { db, calls, written, doses } = fakeDatabase({
      medication: [{ id: 'already-there', code: stored.code }],
    });
    const { service } = fakeDispatches(written);
    written.get('medication')!.add('already-there');
    await writeSeed(db, services(service, doses), plan);
    const rows = (table: string) =>
      creates(calls)
        .filter((call) => call.table === table)
        .flatMap((call) => call.args.data);
    expect(rows('medication').map((row) => row.code)).not.toContain(
      stored.code,
    );
    for (const table of ['batch', 'prescriptionItem'])
      expect(rows(table).map((row) => row.medicationId)).not.toContain(
        stored.id,
      );
    expect(rows('batch').map((row) => row.medicationId)).toContain(
      'already-there',
    );
  });

  it('registers no vaccine twice when it runs again', async () => {
    const { db, written } = fakeDatabase({
      simulatedImmunization: plan.immunizations.map((dose) => ({
        ...dose,
        id: `stored:${dose.id}`,
      })),
    });
    const { service } = fakeDispatches(written);
    const immunizations = fakeImmunizations();
    await writeSeed(
      db,
      { dispatches: service, immunizations: immunizations.repository },
      plan,
    );
    expect(immunizations.requests).toEqual([]);
  });

  it('writes its professionals and names them in appointments and encounters', async () => {
    const { db, calls, written, doses } = fakeDatabase();
    const { service } = fakeDispatches(written);
    await writeSeed(db, services(service, doses), plan);
    const rows = (table: string) =>
      creates(calls)
        .filter((call) => call.table === table)
        .flatMap((call) => call.args.data);
    const professionals = rows('professional').map((row) => row.id);
    expect(rows('professional')).toEqual(plan.professionals);
    for (const row of [...rows('appointment'), ...rows('encounter')])
      expect(professionals).toContain(row.professionalId);
  });

  it('writes the planned diagnoses of the encounters, with their planned ids', async () => {
    const { db, calls, written, doses } = fakeDatabase();
    const { service } = fakeDispatches(written);
    await writeSeed(db, services(service, doses), plan);
    const rows = creates(calls)
      .filter((call) => call.table === 'encounterDiagnosis')
      .flatMap((call) => call.args.data);
    expect(rows).toEqual(plan.encounterDiagnoses);
    expect(rows.length).toBeGreaterThan(0);
    // After the encounters they point at, before anything that follows them.
    const order = creates(calls).map((call) => call.table);
    expect(order.indexOf('encounterDiagnosis')).toBeGreaterThan(
      order.indexOf('encounter'),
    );
  });

  it('dispatches in plan order, from the lot that expires first, with the planned event ids', async () => {
    const { db, written, doses } = fakeDatabase();
    const { service, requests } = fakeDispatches(written);
    await writeSeed(db, services(service, doses), plan);
    const medications = new Map(
      plan.prescriptions.flatMap((prescription) =>
        prescription.items.map((item) => [item.id, item.medicationId] as const),
      ),
    );
    const firstToExpire = (itemId: string) =>
      plan.batches
        .filter((batch) => batch.medicationId === medications.get(itemId))
        .sort((a, b) => +a.expirationDate - +b.expirationDate)[0];
    expect(requests).toEqual(
      plan.dispenses.map(({ prescriptionId, eventId, items }) => ({
        prescriptionId,
        eventId,
        warehouseId: DEFAULT_WAREHOUSE_ID,
        dispensedById: SIGNER,
        items: items.map(({ itemId, quantity, reason }) => {
          if (reason) return { itemId, lots: [], reason };
          const lot = firstToExpire(itemId);
          expect(lot.stock).toBeGreaterThanOrEqual(quantity);
          return { itemId, lots: [{ batchId: lot.id, quantity }] };
        }),
      })),
    );
  });

  /** Runs the seed over a database that already holds every planned event. */
  async function rerun(delivered: ReadonlySet<string>) {
    const { db, written, doses } = fakeDatabase({}, delivered);
    for (const { eventId } of plan.dispenses)
      written.get('prescriptionDispensing')!.add(eventId);
    const { service, requests } = fakeDispatches(written);
    await writeSeed(db, services(service, doses), plan);
    return requests;
  }
  const deliveredItems = () =>
    plan.dispenses
      .flatMap((dispense) => dispense.items)
      .filter((item) => item.quantity > 0)
      .map((item) => item.itemId);

  it('leaves a dispatch that is already stored as it is', async () => {
    // Some of its dispatches leave items pending.
    expect(
      plan.dispenses.some(({ items }) => items.some((item) => item.reason)),
    ).toBe(true);

    await expect(rerun(new Set(deliveredItems()))).resolves.toEqual([]);
  });

  // A run made before dispatches delivered one item at a time, under the event
  // id of the first: stopped halfway, it left the others pending.
  it('delivers what an interrupted earlier run left of a stored dispatch', async () => {
    const half = plan.dispenses.find(
      ({ items }) => items.filter((item) => item.quantity > 0).length > 1,
    )!;
    const rest = half.items.slice(1).map((item) => item.itemId);
    const delivered = new Set(
      deliveredItems().filter((itemId) => !rest.includes(itemId)),
    );

    const [request, ...others] = await rerun(delivered);

    expect(others).toEqual([]);
    expect(request.prescriptionId).toBe(half.prescriptionId);
    expect(request.items.map((item) => item.itemId)).toEqual(rest);
    expect(request.items.every((item) => item.lots.length > 0)).toBe(true);
    expect(request.eventId).not.toBe(half.eventId);
    // The same options give the same id, so sending it again changes nothing.
    expect((await rerun(delivered))[0].eventId).toBe(request.eventId);
  });

  it('returns the counts of the plan once every planned row is in the database', async () => {
    const { db, written, doses } = fakeDatabase();
    const { service } = fakeDispatches(written);
    await expect(
      writeSeed(
        db,
        {
          dispatches: service,
          immunizations: fakeImmunizations(doses).repository,
        },
        plan,
      ),
    ).resolves.toEqual(planCounts(plan));
  });

  it('fails when a planned row is still missing after writing', async () => {
    const { db, written, doses } = fakeDatabase();
    const { service } = fakeDispatches(); // deliveries never reach the database
    await expect(writeSeed(db, services(service, doses), plan)).rejects.toThrow(
      `The seed could not write every planned row: prescriptionDispensing 0 of ${plan.dispenses.length}`,
    );
    expect(written.get('prescriptionItem')!.size).toBeGreaterThan(0);
  });
});
