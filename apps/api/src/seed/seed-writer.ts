import type { PrismaClient } from '@prisma/client';
import { allocateStock } from '../modules/pharmacy/allocate-stock';
import type { SimulatedImmunizationPostgresRepository } from '../modules/immunization/simulated-immunization-postgres';
import type { PharmacyDispatchService } from '../modules/pharmacy/pharmacy-dispatch.service';
import { prepareEligibleBatches } from '../modules/pharmacy/prepare-eligible-batches';
import { DEFAULT_WAREHOUSE_ID } from '../modules/warehouses/warehouses.service';
import { uuidV5 } from './seed-ids';
import { planCounts, type PlannedDispense, type SeedPlan } from './seed-plan';

/** What the writer goes through, so the data is what the app would store. */
export interface SeedServices {
  readonly dispatches: PharmacyDispatchService;
  readonly immunizations: SimulatedImmunizationPostgresRepository;
}

const NO_SIGNER =
  'The records of the practice patients are signed by an administrator account: create one first (account:create, or nina account), then run the seed again.';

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

/**
 * Rows of other data that hold a unique value of this dataset: a family code,
 * a patient RUT, or the slot of a live appointment. Inserts
 * skip a row that breaks a unique rule without saying so, so the seed refuses
 * before writing anything rather than leave a dataset with holes.
 */
async function findOverlaps(
  db: PrismaClient,
  plan: SeedPlan,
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
  // A newborn without RUN has none to overlap.
  const patientRuts = new Map(
    plan.patients.flatMap((p) => (p.rut ? [[p.rut, p.id] as const] : [])),
  );
  const live = plan.appointments.filter((a) => a.status !== 'CANCELLED');
  const slot = (professionalId: string, startTime: Date) =>
    `${professionalId}|${startTime.toISOString()}`;
  const slots = new Map(
    live.map((a) => [slot(a.professionalId, a.startTime), a.id]),
  );

  const families: { id: string; code: string }[] = [];
  for (const part of chunks([...familyCodes.keys()]))
    families.push(
      ...(await db.family.findMany({
        where: { code: { in: part } },
        select: { id: true, code: true },
      })),
    );
  const patients: { id: string; rut: string | null }[] = [];
  for (const part of chunks([...patientRuts.keys()]))
    patients.push(
      ...(await db.patient.findMany({
        where: { rut: { in: part } },
        select: { id: true, rut: true },
      })),
    );
  const appointments: {
    id: string;
    professionalId: string;
    startTime: Date;
  }[] = [];
  for (const part of chunks(live))
    appointments.push(
      ...(await db.appointment.findMany({
        where: {
          professionalId: { in: plan.professionals.map((p) => p.id) },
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
    others(patients, patientRuts, (p) => p.rut!),
    'patient RUT',
    'patient RUTs',
  );
  add(
    others(appointments, slots, (a) => slot(a.professionalId, a.startTime)),
    'taken slot',
    'taken slots',
  );
  return overlaps;
}

type Table =
  | 'professional'
  | 'family'
  | 'patient'
  | 'patientBackground'
  | 'familyHistoryEntry'
  | 'healthProblem'
  | 'appointment'
  | 'encounter'
  | 'encounterDiagnosis'
  | 'vitalSignsReading'
  | 'healthControlRecord'
  | 'vaccineAssignment'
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

/** How many of these rows are stored, told apart by `key`. */
async function countPresent(
  db: PrismaClient,
  table: Table,
  ids: readonly string[],
  key: 'id' | 'patientId' = 'id',
): Promise<number> {
  const delegate = db[table] as unknown as {
    count(args: { where: Record<string, { in: string[] }> }): Promise<number>;
  };
  let present = 0;
  for (const part of chunks(ids))
    present += await delegate.count({ where: { [key]: { in: part } } });
  return present;
}

/**
 * The medication already stored under each planned code, by planned id. The
 * pharmacy of an earlier dataset is kept: its codes are this one's too.
 */
async function storedMedications(db: PrismaClient, plan: SeedPlan) {
  const stored = await db.medication.findMany({
    where: { code: { in: plan.medications.map((m) => m.code) } },
    select: { id: true, code: true },
  });
  const byCode = new Map(stored.map((m) => [m.code, m.id]));
  return new Map(
    plan.medications.flatMap((m) => {
      const found = byCode.get(m.code);
      return found && found !== m.id ? [[m.id, found] as const] : [];
    }),
  );
}

/** One dose of one patient, whoever registered it. */
const doseKey = (dose: {
  patientId: string;
  vaccineCode: string;
  dateAdministered: string;
}) => `${dose.patientId}|${dose.vaccineCode}|${dose.dateAdministered}`;

/** The planned doses that are not registered yet. */
async function missingDoses(db: PrismaClient, plan: SeedPlan) {
  const stored = await db.simulatedImmunization.findMany({
    where: { patientId: { in: plan.patients.map((p) => p.id) } },
    select: { patientId: true, vaccineCode: true, dateAdministered: true },
  });
  const present = new Set(stored.map(doseKey));
  return plan.immunizations.filter((dose) => !present.has(doseKey(dose)));
}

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

/**
 * The lots a planned dispatch takes, the first to expire first, from what the
 * default warehouse holds now: the planned batches land there.
 */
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
 * Writes the plan: professionals, families, patients and their background and
 * problems, appointments, SOAP encounters with their diagnoses and vital signs,
 * health controls, pending vaccines, medications and batches, prescriptions,
 * then the vaccines given and the deliveries through the services of the app
 * (so the RNI payload, the audit, the stock, the allocations and the outbox
 * stay consistent). Every row has the id the plan gave it, so running the same
 * plan again writes nothing new: what is already stored is left as it is.
 */
export async function writeSeed(
  db: PrismaClient,
  { dispatches, immunizations }: SeedServices,
  plan: SeedPlan,
) {
  const overlaps = await findOverlaps(db, plan);
  if (overlaps.length > 0)
    throw new SeedRefusedError(
      `The database already holds other data that overlaps this dataset: ${overlaps.join(', ')}. Seed an empty database, or repeat the exact options of the dataset it holds.`,
    );
  const signer = await db.user.findFirst({
    where: { role: 'ADMIN', isActive: true },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { id: true },
  });
  if (!signer) throw new SeedRefusedError(NO_SIGNER);
  const signed = <Row extends object>(
    rows: readonly Row[],
    column: 'recordedById' | 'updatedById' | 'createdById',
  ) => rows.map((row) => ({ ...row, [column]: signer.id }));

  const reused = await storedMedications(db, plan);
  const medicationId = (planned: string) => reused.get(planned) ?? planned;
  const items = plan.prescriptions.flatMap((prescription) =>
    prescription.items.map((item) => ({
      ...item,
      medicationId: medicationId(item.medicationId),
      prescriptionId: prescription.id,
    })),
  );

  await insert(db, 'professional', plan.professionals);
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
    'patientBackground',
    signed(plan.backgrounds, 'updatedById'),
  );
  await insert(db, 'familyHistoryEntry', plan.familyHistory);
  await insert(db, 'healthProblem', signed(plan.problems, 'recordedById'));
  await insert(db, 'appointment', plan.appointments);
  await insert(db, 'encounter', signed(plan.encounters, 'recordedById'));
  await insert(db, 'encounterDiagnosis', plan.encounterDiagnoses);
  await insert(db, 'vitalSignsReading', signed(plan.vitals, 'recordedById'));
  await insert(
    db,
    'healthControlRecord',
    signed(plan.controls, 'recordedById'),
  );
  await insert(
    db,
    'vaccineAssignment',
    signed(plan.assignments, 'createdById'),
  );
  await insert(
    db,
    'medication',
    plan.medications.filter((medication) => !reused.has(medication.id)),
  );
  await insert(
    db,
    'batch',
    plan.batches.map((batch) => ({
      ...batch,
      medicationId: medicationId(batch.medicationId),
    })),
  );
  await insert(
    db,
    'prescription',
    signed(
      plan.prescriptions.map(
        ({ id, patientId, encounterId, date, type, validUntil }) => ({
          id,
          patientId,
          encounterId,
          date,
          type,
          validUntil,
          status: 'ISSUED',
        }),
      ),
      'recordedById',
    ),
  );
  await insert(db, 'prescriptionItem', items);
  // One at a time: each registration is its own transaction, with its audit.
  for (const {
    id,
    patientId,
    vaccineCode,
    dateAdministered,
  } of await missingDoses(db, plan))
    await immunizations.insert(
      { patientId, vaccineCode, dateAdministered },
      signer.id,
      id,
    );
  const medicationIds = new Map(
    items.map((item) => [item.id, item.medicationId] as const),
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
      dispensedById: signer.id,
      items: await withLots(db, medicationIds, due.items),
    });
  }

  const ids = (rows: readonly { id: string }[]) => rows.map((row) => row.id);
  const expected: [Table, readonly string[], ('id' | 'patientId')?][] = [
    ['professional', ids(plan.professionals)],
    ['family', ids(plan.families)],
    ['patient', ids(plan.patients)],
    [
      'patientBackground',
      plan.backgrounds.map((row) => row.patientId),
      'patientId',
    ],
    [
      'familyHistoryEntry',
      [...new Set(plan.familyHistory.map((row) => row.patientId))],
      'patientId',
    ],
    ['healthProblem', ids(plan.problems)],
    ['appointment', ids(plan.appointments)],
    ['encounter', ids(plan.encounters)],
    ['encounterDiagnosis', ids(plan.encounterDiagnoses)],
    ['vitalSignsReading', ids(plan.vitals)],
    ['healthControlRecord', ids(plan.controls)],
    ['vaccineAssignment', ids(plan.assignments)],
    ['medication', plan.medications.map((row) => medicationId(row.id))],
    ['batch', ids(plan.batches)],
    ['prescription', ids(plan.prescriptions)],
    ['prescriptionItem', ids(items)],
    ['prescriptionDispensing', plan.dispenses.map((row) => row.eventId)],
  ];
  const short: string[] = [];
  for (const [table, keys, key] of expected) {
    const present = await countPresent(db, table, keys, key);
    // A patient has one row of family history for each relative.
    const wanted =
      table === 'familyHistoryEntry' ? plan.familyHistory.length : keys.length;
    if (present !== wanted) short.push(`${table} ${present} of ${wanted}`);
  }
  const unregistered = (await missingDoses(db, plan)).length;
  if (unregistered > 0)
    short.push(
      `simulatedImmunization ${plan.immunizations.length - unregistered} of ${plan.immunizations.length}`,
    );
  if (short.length > 0)
    throw new SeedIncompleteError(
      `The seed could not write every planned row: ${short.join(', ')}`,
    );
  return planCounts(plan);
}
