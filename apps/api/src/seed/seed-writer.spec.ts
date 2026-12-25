import { describe, expect, it } from '@jest/globals';
import type { PrismaClient } from '@prisma/client';
import type {
  DispatchRequest,
  PharmacyDispatchService,
} from '../modules/pharmacy/pharmacy-dispatch.service';
import { DEFAULT_WAREHOUSE_ID } from '../modules/warehouses/warehouses.service';
import { buildSeedPlan, planCounts } from './seed-plan';
import { SEED_DEFAULTS } from './seed-options';
import { SeedRefusedError, writeSeed } from './seed-writer';

const plan = buildSeedPlan({
  ...SEED_DEFAULTS,
  professionals: ['ana', 'bruno'],
  families: 4,
  patients: 15,
});
const ACCOUNTS = [
  { id: 'id-ana', username: 'ana', isActive: true },
  { id: 'id-bruno', username: 'bruno', isActive: true },
];
const TABLES = [
  'family',
  'patient',
  'appointment',
  'encounter',
  'encounterDiagnosis',
  'medication',
  'batch',
  'prescription',
  'prescriptionItem',
  'prescriptionDispensing',
] as const;

type Existing = Partial<Record<(typeof TABLES)[number], object[]>>;
type Row = Record<string, unknown> & { id: string };
interface Args {
  where: {
    username: { in: string[] };
    id: { in: string[] };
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
  accounts = ACCOUNTS,
  existing: Existing = {},
  delivered: ReadonlySet<string> = new Set(),
) {
  const calls: Call[] = [];
  const written = new Map<string, Set<string>>();
  const batches: Row[] = [];
  const db: Record<string, unknown> = {
    user: {
      findMany: async (args: Args) => {
        calls.push({ table: 'user', method: 'findMany', args });
        return accounts.filter((a) =>
          args.where.username.in.includes(a.username),
        );
      },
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
        for (const row of args.data) written.get(table)!.add(row.id);
        if (table === 'batch') batches.push(...args.data);
        return { count: args.data.length };
      },
      count: async (args: Args) => {
        calls.push({ table, method: 'count', args });
        return args.where.id.in.filter((id: string) =>
          written.get(table)!.has(id),
        ).length;
      },
    };
  }
  return { db: db as unknown as PrismaClient, calls, written };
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

const creates = (calls: Call[]) =>
  calls.filter((call) => call.method === 'createMany');

describe('writeSeed', () => {
  it('refuses professionals that are not existing active accounts, writing nothing', async () => {
    const { db, calls } = fakeDatabase([
      { id: 'id-ana', username: 'ana', isActive: true },
      { id: 'id-bruno', username: 'bruno', isActive: false },
    ]);
    const { service, requests } = fakeDispatches();
    await expect(writeSeed(db, service, plan)).rejects.toEqual(
      new SeedRefusedError(
        'Every --professional must be an existing, active account; not found or inactive: bruno',
      ),
    );
    expect(creates(calls)).toEqual([]);
    expect(requests).toEqual([]);
  });

  it('refuses a named professional even when the plan gives them no appointment', async () => {
    const small = buildSeedPlan({
      ...SEED_DEFAULTS,
      professionals: ['ana', 'bruno', 'carla', 'dora'],
      families: 1,
      patients: 1,
    });
    expect(
      new Set(small.appointments.map((a) => a.professional)).size,
    ).toBeLessThan(4);
    const { db, calls } = fakeDatabase();
    const { service } = fakeDispatches();
    await expect(writeSeed(db, service, small)).rejects.toEqual(
      new SeedRefusedError(
        'Every --professional must be an existing, active account; not found or inactive: carla, dora',
      ),
    );
    expect(creates(calls)).toEqual([]);
  });

  it('refuses a database whose data overlaps the dataset, saying what overlaps, writing nothing', async () => {
    const live = plan.appointments.find((a) => a.status !== 'CANCELLED')!;
    const { db, calls } = fakeDatabase(ACCOUNTS, {
      family: [{ id: 'another', code: plan.families[0].code }],
      patient: [
        { id: 'another-1', rut: plan.patients[0].rut },
        { id: 'another-2', rut: plan.patients[1].rut },
        // The dataset's own row, written by an earlier run, is no overlap.
        { id: plan.patients[2].id, rut: plan.patients[2].rut },
      ],
      medication: [{ id: 'another', code: plan.medications[0].code }],
      appointment: [
        {
          id: 'another',
          professionalId: live.professional === 'ana' ? 'id-ana' : 'id-bruno',
          startTime: live.startTime,
        },
      ],
    });
    const { service, requests } = fakeDispatches();
    await expect(writeSeed(db, service, plan)).rejects.toEqual(
      new SeedRefusedError(
        'The database already holds other data that overlaps this dataset: 1 family code, 2 patient RUTs, 1 medication code, 1 taken slot. Seed an empty database, or repeat the exact options of the dataset it holds.',
      ),
    );
    expect(creates(calls)).toEqual([]);
    expect(requests).toEqual([]);
  });

  it('writes in the order of the plan, skipping rows that exist, with simulated families and patients', async () => {
    const { db, calls, written } = fakeDatabase();
    const { service } = fakeDispatches(written);
    await writeSeed(db, service, plan);
    expect(creates(calls).map((call) => call.table)).toEqual([
      'family',
      'patient',
      'appointment',
      'encounter',
      'encounterDiagnosis',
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

  it('gives appointments and encounters the id of the account named as professional', async () => {
    const { db, calls, written } = fakeDatabase();
    const { service } = fakeDispatches(written);
    await writeSeed(db, service, plan);
    const rows = (table: string) =>
      creates(calls)
        .filter((call) => call.table === table)
        .flatMap((call) => call.args.data);
    expect(rows('appointment').map((row) => row.professionalId)).toEqual(
      plan.appointments.map((a) => `id-${a.professional}`),
    );
    expect(rows('encounter').map((row) => row.professionalId)).toEqual(
      plan.encounters.map((e) => `id-${e.professional}`),
    );
  });

  it('writes the planned diagnoses of the encounters, with their planned ids', async () => {
    const { db, calls, written } = fakeDatabase();
    const { service } = fakeDispatches(written);
    await writeSeed(db, service, plan);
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
    const { db, written } = fakeDatabase();
    const { service, requests } = fakeDispatches(written);
    await writeSeed(db, service, plan);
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
  async function rerun(seeded: typeof plan, delivered: ReadonlySet<string>) {
    const { db, written } = fakeDatabase(ACCOUNTS, {}, delivered);
    for (const { eventId } of seeded.dispenses)
      written.get('prescriptionDispensing')!.add(eventId);
    const { service, requests } = fakeDispatches(written);
    await writeSeed(db, service, seeded);
    return requests;
  }
  const deliveredBy = (seeded: typeof plan) =>
    seeded.dispenses
      .flatMap((dispense) => dispense.items)
      .filter((item) => item.quantity > 0)
      .map((item) => item.itemId);

  it('leaves a dispatch that is already stored as it is', async () => {
    // The default size: it has dispatches that leave items pending.
    const full = buildSeedPlan({
      ...SEED_DEFAULTS,
      professionals: ['ana', 'bruno'],
    });
    expect(
      full.dispenses.some(({ items }) => items.some((item) => item.reason)),
    ).toBe(true);

    await expect(rerun(full, new Set(deliveredBy(full)))).resolves.toEqual([]);
  });

  // A run made before dispatches delivered one item at a time, under the event
  // id of the first: stopped halfway, it left the others pending.
  it('delivers what an interrupted earlier run left of a stored dispatch', async () => {
    const half = plan.dispenses.find(
      ({ items }) => items.filter((item) => item.quantity > 0).length > 1,
    )!;
    const rest = half.items.slice(1).map((item) => item.itemId);
    const delivered = new Set(
      deliveredBy(plan).filter((itemId) => !rest.includes(itemId)),
    );

    const [request, ...others] = await rerun(plan, delivered);

    expect(others).toEqual([]);
    expect(request.prescriptionId).toBe(half.prescriptionId);
    expect(request.items.map((item) => item.itemId)).toEqual(rest);
    expect(request.items.every((item) => item.lots.length > 0)).toBe(true);
    expect(request.eventId).not.toBe(half.eventId);
    // The same options give the same id, so sending it again changes nothing.
    expect((await rerun(plan, delivered))[0].eventId).toBe(request.eventId);
  });

  it('returns the counts of the plan once every planned row is in the database', async () => {
    const { db, written } = fakeDatabase();
    const { service } = fakeDispatches(written);
    await expect(writeSeed(db, service, plan)).resolves.toEqual(
      planCounts(plan),
    );
  });

  it('fails when a planned row is still missing after writing', async () => {
    const { db, written } = fakeDatabase();
    const { service } = fakeDispatches(); // deliveries never reach the database
    await expect(writeSeed(db, service, plan)).rejects.toThrow(
      `The seed could not write every planned row: prescriptionDispensing 0 of ${plan.dispenses.length}`,
    );
    expect(written.get('prescriptionItem')!.size).toBeGreaterThan(0);
  });
});
