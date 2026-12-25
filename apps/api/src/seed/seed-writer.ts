import type { PrismaClient } from '@prisma/client';
import { allocateStock } from '../modules/pharmacy/allocate-stock';
import type { PharmacyDispatchService } from '../modules/pharmacy/pharmacy-dispatch.service';
import { prepareEligibleBatches } from '../modules/pharmacy/prepare-eligible-batches';
import { DEFAULT_WAREHOUSE_ID } from '../modules/warehouses/warehouses.service';
import { uuidV5 } from './seed-ids';
import { planCounts, type PlannedDispense, type SeedPlan } from './seed-plan';

/** The seed would not run against this database; its message is for the operator. */
export class SeedRefusedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SeedRefusedError';
  }
}

/** Planned rows are missing after writing; its message says which. */
export class SeedIncompleteError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SeedIncompleteError';
  }
}

/** Rows per statement: far below PostgreSQL's limit of bind parameters. */
const CHUNK = 1000;

function chunks<T>(items: readonly T[]): T[][] {
  const result: T[][] = [];
  for (let start = 0; start < items.length; start += CHUNK)
    result.push(items.slice(start, start + CHUNK));
  return result;
}

const plural = (count: number, one: string, many: string) =>
  `${count} ${count === 1 ? one : many}`;

/** The account id of every professional; refuses unknown or inactive ones. */
async function resolveProfessionals(
  db: PrismaClient,
  usernames: readonly string[],
): Promise<Map<string, string>> {
  const accounts = await db.user.findMany({
    where: { username: { in: [...usernames] } },
    select: { id: true, username: true, isActive: true },
  });
  const active = new Map(
    accounts
      .filter((account) => account.isActive)
      .map((account) => [account.username, account.id]),
  );
  const missing = usernames.filter((username) => !active.has(username));
  if (missing.length > 0)
    throw new SeedRefusedError(
      `Every --professional must be an existing, active account; not found or inactive: ${missing.join(', ')}`,
    );
  return active;
}

/**
 * Rows of other data that hold a unique value of this dataset: a family or
 * medication code, a patient RUT, or the slot of a live appointment. Inserts
 * skip a row that breaks a unique rule without saying so, so the seed refuses
 * before writing anything rather than leave a dataset with holes.
 */
async function findOverlaps(
  db: PrismaClient,
  plan: SeedPlan,
  professionalIds: Map<string, string>,
): Promise<string[]> {
  const others = <Row extends { id: string }>(
    rows: Row[],
    planned: Map<string, string>,
    key: (row: Row) => string,
  ) =>
    new Set(
      rows
        .filter(
          (row) => planned.has(key(row)) && planned.get(key(row)) !== row.id,
        )
        .map(key),
    ).size;

  const familyCodes = new Map(plan.families.map((f) => [f.code, f.id]));
  const patientRuts = new Map(plan.patients.map((p) => [p.rut, p.id]));
  const medicationCodes = new Map(plan.medications.map((m) => [m.code, m.id]));
  const live = plan.appointments.filter((a) => a.status !== 'CANCELLED');
  const slot = (professionalId: string, startTime: Date) =>
    `${professionalId}|${startTime.toISOString()}`;
  const slots = new Map(
    live.map((a) => [
      slot(professionalIds.get(a.professional)!, a.startTime),
      a.id,
    ]),
  );

  const families: { id: string; code: string }[] = [];
  for (const part of chunks([...familyCodes.keys()]))
    families.push(
      ...(await db.family.findMany({
        where: { code: { in: part } },
        select: { id: true, code: true },
      })),
    );
  const patients: { id: string; rut: string }[] = [];
  for (const part of chunks([...patientRuts.keys()]))
    patients.push(
      ...(await db.patient.findMany({
        where: { rut: { in: part } },
        select: { id: true, rut: true },
      })),
    );
  const medications = await db.medication.findMany({
    where: { code: { in: [...medicationCodes.keys()] } },
    select: { id: true, code: true },
  });
  const appointments: {
    id: string;
    professionalId: string;
    startTime: Date;
  }[] = [];
  for (const part of chunks(live))
    appointments.push(
      ...(await db.appointment.findMany({
        where: {
          professionalId: { in: [...professionalIds.values()] },
          status: { not: 'CANCELLED' },
          startTime: { in: part.map((a) => a.startTime) },
        },
        select: { id: true, professionalId: true, startTime: true },
      })),
    );

  const overlaps: string[] = [];
  const add = (count: number, one: string, many: string) => {
    if (count > 0) overlaps.push(plural(count, one, many));
  };
  add(
    others(families, familyCodes, (f) => f.code),
    'family code',
    'family codes',
  );
  add(
    others(patients, patientRuts, (p) => p.rut),
    'patient RUT',
    'patient RUTs',
  );
  add(
    others(medications, medicationCodes, (m) => m.code),
    'medication code',
    'medication codes',
  );
  add(
    others(appointments, slots, (a) => slot(a.professionalId, a.startTime)),
    'taken slot',
    'taken slots',
  );
  return overlaps;
}

type Table =
  | 'family'
  | 'patient'
  | 'appointment'
  | 'encounter'
  | 'encounterDiagnosis'
  | 'medication'
  | 'batch'
  | 'prescription'
  | 'prescriptionItem'
  | 'prescriptionDispensing';

/** Inserts rows in chunks; a row whose id is already there is left as it is. */
async function insert(
  db: PrismaClient,
  table: Exclude<Table, 'prescriptionDispensing'>,
  rows: readonly object[],
): Promise<void> {
  // Every delegate has the same createMany; the union of their argument
  // types is too wide to call through, so the call goes through one shape.
  const delegate = db[table] as unknown as {
    createMany(args: {
      data: object[];
      skipDuplicates: boolean;
    }): Promise<unknown>;
  };
  for (const part of chunks(rows))
    await delegate.createMany({ data: part, skipDuplicates: true });
}

async function countPresent(
  db: PrismaClient,
  table: Table,
  ids: readonly string[],
): Promise<number> {
  const delegate = db[table] as unknown as {
    count(args: { where: { id: { in: string[] } } }): Promise<number>;
  };
  let present = 0;
  for (const part of chunks(ids))
    present += await delegate.count({ where: { id: { in: part } } });
  return present;
}

/**
 * The lots a planned dispatch takes, the first to expire first, from what the
 * default warehouse holds now: the planned batches land there.
 */
/**
 * What is left of a planned dispatch, or null. A dispatch is stored whole, but a
 * run made before dispatches delivered one item at a time, under the event id of
 * the first: stopped halfway, it left the other items pending.
 */
async function stillToDeliver(
  db: PrismaClient,
  { eventId, items }: PlannedDispense,
) {
  if (!(await countPresent(db, 'prescriptionDispensing', [eventId])))
    return { eventId, items };
  const allocations = await db.prescriptionDispensingAllocation.findMany({
    where: { prescriptionItemId: { in: items.map((item) => item.itemId) } },
    select: { prescriptionItemId: true },
  });
  const delivered = new Set(allocations.map((row) => row.prescriptionItemId));
  const left = items.filter((item) => !delivered.has(item.itemId));
  const first = left.find((item) => item.quantity > 0);
  return first ? { eventId: uuidV5(eventId, first.itemId), items: left } : null;
}

async function withLots(
  db: PrismaClient,
  medicationIds: ReadonlyMap<string, string>,
  items: PlannedDispense['items'],
) {
  const requested = [];
  for (const { itemId, quantity, reason } of items) {
    if (reason) {
      requested.push({ itemId, lots: [], reason });
      continue;
    }
    const medicationId = medicationIds.get(itemId)!;
    const batches = await db.batch.findMany({
      where: { medicationId, warehouseId: DEFAULT_WAREHOUSE_ID },
      select: {
        id: true,
        medicationId: true,
        expirationDate: true,
        stock: true,
      },
    });
    const eligible = prepareEligibleBatches(batches, medicationId, new Date());
    requested.push({
      itemId,
      lots: [...allocateStock(eligible, quantity)],
    });
  }
  return requested;
}

/**
 * Writes the plan: families, patients, appointments, SOAP encounters and their
 * diagnoses, medications and batches, prescriptions, then deliveries through the
 * dispatch service (so stock, allocations, reasons and the outbox stay
 * consistent). Every row has the id the plan gave it, so running the same plan
 * again writes nothing new: a delivery already stored is left as it is.
 */
export async function writeSeed(
  db: PrismaClient,
  dispatches: PharmacyDispatchService,
  plan: SeedPlan,
) {
  const professionalIds = await resolveProfessionals(db, plan.professionals);
  const overlaps = await findOverlaps(db, plan, professionalIds);
  if (overlaps.length > 0)
    throw new SeedRefusedError(
      `The database already holds other data that overlaps this dataset: ${overlaps.join(', ')}. Seed an empty database, or repeat the exact options of the dataset it holds.`,
    );

  await insert(
    db,
    'family',
    plan.families.map((family) => ({ ...family, isSimulated: true })),
  );
  await insert(
    db,
    'patient',
    plan.patients.map((patient) => ({ ...patient, isSimulated: true })),
  );
  await insert(
    db,
    'appointment',
    plan.appointments.map(({ professional, ...appointment }) => ({
      ...appointment,
      professionalId: professionalIds.get(professional)!,
    })),
  );
  await insert(
    db,
    'encounter',
    plan.encounters.map(({ professional, ...encounter }) => ({
      ...encounter,
      professionalId: professionalIds.get(professional)!,
    })),
  );
  await insert(db, 'encounterDiagnosis', plan.encounterDiagnoses);
  await insert(db, 'medication', plan.medications);
  await insert(db, 'batch', plan.batches);
  await insert(
    db,
    'prescription',
    plan.prescriptions.map((prescription) => ({
      id: prescription.id,
      patientId: prescription.patientId,
      date: prescription.date,
      status: 'ISSUED',
    })),
  );
  await insert(
    db,
    'prescriptionItem',
    plan.prescriptions.flatMap((prescription) =>
      prescription.items.map((item) => ({
        ...item,
        prescriptionId: prescription.id,
      })),
    ),
  );
  const medicationIds = new Map(
    plan.prescriptions.flatMap((prescription) =>
      prescription.items.map((item) => [item.id, item.medicationId] as const),
    ),
  );
  // One at a time, in plan order: each dispatch takes from what the earlier
  // ones left.
  for (const planned of plan.dispenses) {
    const due = await stillToDeliver(db, planned);
    if (!due) continue;
    await dispatches.dispatch({
      prescriptionId: planned.prescriptionId,
      eventId: due.eventId,
      warehouseId: DEFAULT_WAREHOUSE_ID,
      items: await withLots(db, medicationIds, due.items),
    });
  }

  const expected: [Table, readonly string[]][] = [
    ['family', plan.families.map((row) => row.id)],
    ['patient', plan.patients.map((row) => row.id)],
    ['appointment', plan.appointments.map((row) => row.id)],
    ['encounter', plan.encounters.map((row) => row.id)],
    ['encounterDiagnosis', plan.encounterDiagnoses.map((row) => row.id)],
    ['medication', plan.medications.map((row) => row.id)],
    ['batch', plan.batches.map((row) => row.id)],
    ['prescription', plan.prescriptions.map((row) => row.id)],
    [
      'prescriptionItem',
      plan.prescriptions.flatMap((row) => row.items.map((item) => item.id)),
    ],
    ['prescriptionDispensing', plan.dispenses.map((row) => row.eventId)],
  ];
  const short: string[] = [];
  for (const [table, ids] of expected) {
    const present = await countPresent(db, table, ids);
    if (present !== ids.length)
      short.push(`${table} ${present} of ${ids.length}`);
  }
  if (short.length > 0)
    throw new SeedIncompleteError(
      `The seed could not write every planned row: ${short.join(', ')}`,
    );
  return planCounts(plan);
}
