import { describe, expect, it } from '@jest/globals';
import type { PrismaClient } from '@prisma/client';
import type {
  DispenseItemRequest,
  PharmacyDispensingService,
} from '../modules/pharmacy/pharmacy-dispensing.service';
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
  where: { username: { in: string[] }; id: { in: string[] } };
  data: Row[];
  skipDuplicates: boolean;
}
interface Call {
  table: string;
  method: string;
  args: Args;
}

/** A stand-in for the Prisma client that records every call it receives. */
function fakeDatabase(accounts = ACCOUNTS, existing: Existing = {}) {
  const calls: Call[] = [];
  const written = new Map<string, Set<string>>();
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
  for (const table of TABLES) {
    written.set(table, new Set());
    db[table] = {
      findMany: async (args: Args) => {
        calls.push({ table, method: 'findMany', args });
        return existing[table] ?? [];
      },
      createMany: async (args: Args) => {
        calls.push({ table, method: 'createMany', args });
        for (const row of args.data) written.get(table)!.add(row.id);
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

function fakeDispensing(written?: Map<string, Set<string>>) {
  const requests: DispenseItemRequest[] = [];
  const service = {
    dispenseItem: async (request: DispenseItemRequest) => {
      requests.push(request);
      written?.get('prescriptionDispensing')!.add(request.eventId);
      return { eventId: request.eventId, allocations: [] };
    },
  } as unknown as PharmacyDispensingService;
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
    const { service, requests } = fakeDispensing();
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
    const { service } = fakeDispensing();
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
    const { service, requests } = fakeDispensing();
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
    const { service } = fakeDispensing(written);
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
    const { service } = fakeDispensing(written);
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
    const { service } = fakeDispensing(written);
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

  it('delivers through the dispensing service, in plan order, with the planned event ids', async () => {
    const { db, written } = fakeDatabase();
    const { service, requests } = fakeDispensing(written);
    await writeSeed(db, service, plan);
    expect(requests).toEqual(
      plan.dispenses.map(({ prescriptionId, itemId, quantity, eventId }) => ({
        prescriptionId,
        itemId,
        quantity,
        eventId,
      })),
    );
  });

  it('returns the counts of the plan once every planned row is in the database', async () => {
    const { db, written } = fakeDatabase();
    const { service } = fakeDispensing(written);
    await expect(writeSeed(db, service, plan)).resolves.toEqual(
      planCounts(plan),
    );
  });

  it('fails when a planned row is still missing after writing', async () => {
    const { db, written } = fakeDatabase();
    const { service } = fakeDispensing(); // deliveries never reach the database
    await expect(writeSeed(db, service, plan)).rejects.toThrow(
      `The seed could not write every planned row: prescriptionDispensing 0 of ${plan.dispenses.length}`,
    );
    expect(written.get('prescriptionItem')!.size).toBeGreaterThan(0);
  });
});
