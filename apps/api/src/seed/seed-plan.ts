import { addDays, chileInstant } from './chile-time';
import type {
  FonasaTierValue,
  HealthInsuranceValue,
} from '../patients/patient-insurance';
import { createRandom } from './prng';
import { formatPracticeRut } from './practice-rut';
import { seedIds } from './seed-ids';
import {
  SEED_PROFESSIONALS,
  type SeedProfessional,
} from './seed-professionals';
import type { SeedOptions } from './seed-options';
import {
  CASES,
  FIRST_NAMES,
  MEDICATIONS,
  SECONDARY_DIAGNOSES,
  SECTORS,
  STREETS,
  SURNAMES,
} from './seed-dictionary';
import type { ShortageReason } from '../modules/pharmacy/dispatch-plan';

export interface PlannedFamily {
  readonly id: string;
  readonly code: string;
  readonly address: string;
  readonly socialRiskLevel: number;
}

export interface PlannedPatient {
  readonly id: string;
  readonly rut: string;
  readonly firstName: string;
  readonly lastName: string;
  readonly dateOfBirth: Date;
  /** Alternates by position, so the random stream, and every other value, stays as before. */
  readonly sex: 'FEMALE' | 'MALE';
  /** By position too (INSURANCE_CYCLE), for the same reason. */
  readonly healthInsurance: HealthInsuranceValue;
  readonly fonasaTier: FonasaTierValue | null;
  /** By position as well (GESTATION_CYCLE); both null when not recorded. */
  readonly gestationalWeeksAtBirth: number | null;
  readonly gestationalDaysAtBirth: number | null;
  /** By position as well (BIRTH_WEIGHT_CYCLE); null when not recorded. */
  readonly birthWeightGrams: number | null;
  readonly familyId: string | null;
}

/**
 * The previsión of each patient, by position. ASSUMPTION: a mix that roughly
 * follows Chile's (most people in FONASA, about one in six in an ISAPRE), with
 * every value present once a run seeds 16 patients or more.
 */
const INSURANCE_CYCLE: ReadonlyArray<
  readonly [HealthInsuranceValue, FonasaTierValue | null]
> = [
  ['FONASA', 'B'],
  ['FONASA', 'A'],
  ['ISAPRE', null],
  ['FONASA', 'C'],
  ['FONASA', 'D'],
  ['FONASA', 'B'],
  ['NONE', null],
  ['FONASA', 'A'],
  ['ISAPRE', null],
  ['FONASA', 'B'],
  ['CAPREDENA', null],
  ['FONASA', 'C'],
  ['FONASA', 'D'],
  ['ISAPRE', null],
  ['FONASA', 'B'],
  ['DIPRECA', null],
  ['FONASA', 'A'],
  ['FONASA', 'C'],
  ['FONASA', 'B'],
  ['FONASA', 'D'],
];

/**
 * The gestational age at birth of each patient, by position, as [weeks, days]
 * or null when not recorded. ASSUMPTION: half the patients have one, two in
 * twelve of them premature (under 37 weeks). By position, not drawn, so the
 * random stream and every other seeded value stay as before. The patients are
 * not newborns, so the sheet shows the gestational age but no corrected age.
 */
const GESTATION_CYCLE: ReadonlyArray<readonly [number, number] | null> = [
  null,
  [32, 4],
  null,
  [39, 2],
  null,
  [40, 0],
  null,
  [36, 6],
  null,
  [38, 5],
  null,
  [41, 1],
];

/**
 * The birth weight of each patient in grams, by position, or null when not
 * recorded. ASSUMPTION: three quarters have one. The weight follows the
 * gestational age of the same position: both premature patients (32+4 and
 * 36+6) are under 2500 g and the 41+1 one is above 4000 g. By position, not
 * drawn, so the random stream and every other seeded value stay as before.
 */
const BIRTH_WEIGHT_CYCLE: ReadonlyArray<number | null> = [
  3450,
  1850,
  null,
  3300,
  2950,
  3600,
  null,
  2400,
  3800,
  3100,
  null,
  4150,
];

export interface PlannedAppointment {
  readonly id: string;
  readonly patientId: string;
  readonly professionalId: string;
  readonly startTime: Date;
  readonly endTime: Date;
  readonly status: 'PENDING' | 'CONFIRMED' | 'CANCELLED';
}

export interface PlannedEncounter {
  readonly id: string;
  readonly appointmentId: string;
  readonly patientId: string;
  readonly professionalId: string;
  readonly date: Date;
  readonly status: 'COMPLETED';
  readonly soapSubjective: string;
  readonly soapObjective: string;
  readonly soapAssessment: string;
  readonly soapPlan: string;
}

export interface PlannedEncounterDiagnosis {
  readonly id: string;
  readonly encounterId: string;
  readonly code: string;
  readonly isPrincipal: boolean;
}

export interface PlannedMedication {
  readonly id: string;
  readonly code: string;
  readonly name: string;
  readonly strength: string;
  readonly form: string;
  readonly activePrinciple: string;
}

export interface PlannedBatch {
  readonly id: string;
  readonly medicationId: string;
  readonly lotNumber: string;
  readonly expirationDate: Date;
  readonly stock: number;
}

export interface PlannedPrescription {
  readonly id: string;
  readonly patientId: string;
  readonly date: Date;
  readonly items: readonly {
    readonly id: string;
    readonly medicationId: string;
    readonly quantity: number;
  }[];
}

/** One item of a planned dispatch: delivered whole, or left with its reason. */
export interface PlannedDispenseItem {
  readonly itemId: string;
  /** 0 when the item is left pending. */
  readonly quantity: number;
  readonly reason?: ShortageReason;
}

/** One dispatch of a prescription, made through the dispatch service. */
export interface PlannedDispense {
  readonly prescriptionId: string;
  readonly eventId: string;
  /** Every item of the prescription. */
  readonly items: readonly PlannedDispenseItem[];
}

export interface SeedPlan {
  /** Who attends the appointments; the same ones in every dataset. */
  readonly professionals: readonly SeedProfessional[];
  readonly families: readonly PlannedFamily[];
  readonly patients: readonly PlannedPatient[];
  readonly appointments: readonly PlannedAppointment[];
  readonly encounters: readonly PlannedEncounter[];
  readonly encounterDiagnoses: readonly PlannedEncounterDiagnosis[];
  readonly medications: readonly PlannedMedication[];
  readonly batches: readonly PlannedBatch[];
  readonly prescriptions: readonly PlannedPrescription[];
  readonly dispenses: readonly PlannedDispense[];
}

/** Why a partial dispatch leaves items pending, chosen by position. */
const LEFT_REASONS = ['PATIENT_HAS_TREATMENT', 'PATIENT_REFUSES'] as const;

const DAY_MS = 24 * 60 * 60 * 1000;
/** Weeks of history before the anchor and of upcoming agenda from it. */
const WEEKS_BEFORE = 8;
const WEEKS_FROM = 2;
/** Agenda slots of a weekday: 08:00 to 17:30, every 30 minutes, Chile time. */
const SLOTS_PER_DAY = 20;
const FIRST_SLOT_MINUTES = 8 * 60;
const SLOT_MINUTES = 30;
/** At most this share of the free slots is booked, so slots stay to probe. */
const MAX_BOOKED_SHARE = 0.6;

const pad = (value: number, size: number) => String(value).padStart(size, '0');

/** One encounter in this many carries a secondary diagnosis besides the principal. */
const SECONDARY_EVERY = 3;

/**
 * The diagnoses of the encounter in this position: the CIE-10 of its case as
 * the principal and, for every third one, a comorbidity chosen by position. No
 * random number is drawn, so every other value of the dataset is unchanged.
 */
function diagnosesOf(
  id: (kind: string, key: string | number) => string,
  encounterId: string,
  principal: string,
  position: number,
): PlannedEncounterDiagnosis[] {
  const row = (code: string, isPrincipal: boolean) => ({
    id: id('encounter-diagnosis', `${encounterId}:${code}`),
    encounterId,
    code,
    isPrincipal,
  });
  const rows = [row(principal, true)];
  if (position % SECONDARY_EVERY === 0) {
    const start = (position / SECONDARY_EVERY) % SECONDARY_DIAGNOSES.length;
    const secondary = [
      ...SECONDARY_DIAGNOSES.slice(start),
      ...SECONDARY_DIAGNOSES.slice(0, start),
    ].find((code) => code !== principal);
    if (secondary) rows.push(row(secondary, false));
  }
  return rows;
}

/**
 * The whole dataset, computed from the options alone: no clock, no database.
 * The same options always give the same rows, ids included.
 */
export function buildSeedPlan(options: SeedOptions): SeedPlan {
  const id = seedIds({
    version: 1,
    professionals: SEED_PROFESSIONALS.map((professional) => professional.id),
    families: options.families,
    patients: options.patients,
    seed: options.seed,
    anchor: options.anchor,
  });
  const random = createRandom(options.seed);
  const anchorInstant = chileInstant(options.anchor, 0).getTime();
  const anchorDay = new Date(`${options.anchor}T00:00:00Z`).getTime();

  const familySurnames: string[] = [];
  const families = Array.from({ length: options.families }, (_, index) => {
    familySurnames.push(random.pick(SURNAMES));
    return {
      id: id('family', index),
      code: `SEED-F${pad(index + 1, 5)}`,
      address: `${random.pick(STREETS)} ${random.int(100, 9999)}, ${random.pick(SECTORS)}`,
      socialRiskLevel: random.int(1, 5),
    };
  });

  const ruts = new Set<string>();
  const patients = Array.from({ length: options.patients }, (_, index) => {
    // The first patients give every family a member; the rest join one or none.
    const family =
      index < families.length
        ? index
        : random.chance(0.85)
          ? random.int(0, families.length - 1)
          : null;
    let rut = formatPracticeRut(random.next());
    while (ruts.has(rut)) rut = formatPracticeRut(random.next());
    ruts.add(rut);
    const firstSurname =
      family === null ? random.pick(SURNAMES) : familySurnames[family];
    return {
      id: id('patient', index),
      rut,
      firstName: random.pick(FIRST_NAMES),
      lastName: `${firstSurname} ${random.pick(SURNAMES)}`,
      dateOfBirth: new Date(anchorDay - random.int(1, 90 * 365) * DAY_MS),
      sex: index % 2 === 0 ? ('FEMALE' as const) : ('MALE' as const),
      healthInsurance: INSURANCE_CYCLE[index % INSURANCE_CYCLE.length][0],
      fonasaTier: INSURANCE_CYCLE[index % INSURANCE_CYCLE.length][1],
      gestationalWeeksAtBirth:
        GESTATION_CYCLE[index % GESTATION_CYCLE.length]?.[0] ?? null,
      gestationalDaysAtBirth:
        GESTATION_CYCLE[index % GESTATION_CYCLE.length]?.[1] ?? null,
      birthWeightGrams: BIRTH_WEIGHT_CYCLE[index % BIRTH_WEIGHT_CYCLE.length],
      familyId: family === null ? null : families[family].id,
    };
  });

  const days: string[] = [];
  for (let week = -WEEKS_BEFORE; week < WEEKS_FROM; week++)
    for (let day = 0; day < 5; day++)
      days.push(addDays(options.anchor, week * 7 + day));
  const professionals = SEED_PROFESSIONALS;
  const capacity = professionals.length * days.length * SLOTS_PER_DAY;
  const booked = new Set<number>();
  const appointments: PlannedAppointment[] = [];
  const target = Math.min(
    patients.length * 2,
    Math.floor(capacity * MAX_BOOKED_SHARE),
  );
  for (let index = 0; index < target; index++) {
    const patient = patients[random.int(0, patients.length - 1)];
    // A slot is (professional, day, time); a taken one moves to the next free.
    let slot = random.int(0, capacity - 1);
    while (booked.has(slot)) slot = (slot + 1) % capacity;
    booked.add(slot);
    const professionalId = professionals[slot % professionals.length].id;
    const daySlot = Math.floor(slot / professionals.length);
    const startTime = chileInstant(
      days[Math.floor(daySlot / SLOTS_PER_DAY)],
      FIRST_SLOT_MINUTES + (daySlot % SLOTS_PER_DAY) * SLOT_MINUTES,
    );
    const past = startTime.getTime() < anchorInstant;
    appointments.push({
      id: id('appointment', index),
      patientId: patient.id,
      professionalId,
      startTime,
      endTime: new Date(startTime.getTime() + SLOT_MINUTES * 60 * 1000),
      status: random.chance(past ? 0.1 : 0.05)
        ? 'CANCELLED'
        : !past && random.chance(0.1)
          ? 'PENDING'
          : 'CONFIRMED',
    });
  }

  const medications = MEDICATIONS.map((medication) => ({
    id: id('medication', medication.key),
    code: `SEED-${medication.key}`,
    name: medication.name,
    strength: medication.strength,
    form: medication.form,
    activePrinciple: medication.activePrinciple,
  }));
  const medicationIds = new Map(
    MEDICATIONS.map((medication, index) => [
      medication.key,
      medications[index].id,
    ]),
  );

  const encounters: PlannedEncounter[] = [];
  const encounterDiagnoses: PlannedEncounterDiagnosis[] = [];
  const prescriptions: PlannedPrescription[] = [];
  const dispenses: PlannedDispense[] = [];
  for (const appointment of appointments) {
    if (
      appointment.status === 'CANCELLED' ||
      appointment.startTime.getTime() >= anchorInstant
    )
      continue;
    const chosen = random.pick(CASES);
    const encounterId = id('encounter', appointment.id);
    encounterDiagnoses.push(
      ...diagnosesOf(id, encounterId, chosen.diagnosis, encounters.length),
    );
    encounters.push({
      id: encounterId,
      appointmentId: appointment.id,
      patientId: appointment.patientId,
      professionalId: appointment.professionalId,
      date: appointment.startTime,
      status: 'COMPLETED',
      soapSubjective: chosen.subjective,
      soapObjective: chosen.objective,
      soapAssessment: chosen.assessment,
      soapPlan: chosen.plan,
    });
    if (chosen.medications.length === 0 || !random.chance(0.6)) continue;
    const prescriptionId = id('prescription', encounterId);
    const items = chosen.medications.map((medication, index) => ({
      id: id('prescription-item', `${prescriptionId}:${index}`),
      medicationId: medicationIds.get(medication.key)!,
      quantity: medication.quantity,
    }));
    prescriptions.push({
      id: prescriptionId,
      patientId: appointment.patientId,
      date: appointment.startTime,
      items,
    });
    // Most prescriptions are delivered whole, some only their first item, the
    // rest not at all, so every prescription status shows up in the data.
    const share = random.next();
    const delivered =
      share < 0.7
        ? items
        : share < 0.85 && items.length > 1
          ? items.slice(0, 1)
          : [];
    if (delivered.length === 0) continue;
    const reason = LEFT_REASONS[dispenses.length % LEFT_REASONS.length];
    dispenses.push({
      prescriptionId,
      // Named after its first item, so a database seeded before a dispatch
      // covered every item finds these deliveries again.
      eventId: id('dispense', items[0].id),
      items: items.map((item) =>
        delivered.includes(item)
          ? { itemId: item.id, quantity: item.quantity }
          : { itemId: item.id, quantity: 0, reason },
      ),
    });
  }

  const demand = new Map<string, number>();
  const itemMedication = new Map(
    prescriptions.flatMap((prescription) =>
      prescription.items.map((item) => [item.id, item.medicationId] as const),
    ),
  );
  for (const { itemId, quantity } of dispenses.flatMap((d) => d.items)) {
    const medicationId = itemMedication.get(itemId)!;
    demand.set(medicationId, (demand.get(medicationId) ?? 0) + quantity);
  }
  // Two batches per medication, each able to cover 60 % of what is delivered,
  // expiring one to three years after the anchor.
  const batches = medications.flatMap((medication) =>
    [1, 2].map((lot) => ({
      id: id('batch', `${medication.code}:${lot}`),
      medicationId: medication.id,
      lotNumber: `${medication.code}-L${lot}`,
      expirationDate: new Date(
        anchorDay +
          (lot === 1 ? random.int(400, 700) : random.int(701, 1100)) * DAY_MS,
      ),
      stock:
        Math.ceil((demand.get(medication.id) ?? 0) * 0.6) + random.int(20, 80),
    })),
  );

  return {
    professionals,
    families,
    patients,
    appointments,
    encounters,
    encounterDiagnoses,
    medications,
    batches,
    prescriptions,
    dispenses,
  };
}

/** How many rows of each kind the plan writes, plus the prescriptions it completes. */
export function planCounts(plan: SeedPlan) {
  const delivered = new Set(
    plan.dispenses
      .flatMap((dispense) => dispense.items)
      .filter((item) => item.quantity > 0)
      .map((item) => item.itemId),
  );
  return {
    families: plan.families.length,
    patients: plan.patients.length,
    appointments: plan.appointments.length,
    encounters: plan.encounters.length,
    medications: plan.medications.length,
    batches: plan.batches.length,
    prescriptions: plan.prescriptions.length,
    prescriptionItems: plan.prescriptions.reduce(
      (sum, prescription) => sum + prescription.items.length,
      0,
    ),
    dispensings: plan.dispenses.length,
    completedPrescriptions: plan.prescriptions.filter((prescription) =>
      prescription.items.every((item) => delivered.has(item.id)),
    ).length,
  };
}
