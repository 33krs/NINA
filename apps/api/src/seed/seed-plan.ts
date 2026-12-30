import type {
  FamilyRelationship,
  PosologyUnit,
  PrescriptionType,
} from '@prisma/client';
import { addDays as moveDay, addMonths } from '../common/calendar-day';
import { SUPERVISION_CONTROL } from '../modules/health-controls/definitions/supervision-control';
import { GENERAL_CONTROL } from '../modules/health-controls/definitions/general-control';
import { vaccinationSchedule } from '../modules/immunization/vaccination-schedule';
import { deliveryUnits } from '../modules/pharmacy/delivery-schedule';
import type { ShortageReason } from '../modules/pharmacy/dispatch-plan';
import {
  defaultValidUntil,
  isSplit,
} from '../modules/pharmacy/prescription-validity';
import { posologyTotal } from '../modules/prescriptions/posology';
import {
  CONTROL_CHOICES,
  controlWindow,
} from '../modules/supervision-calendar/supervision-calendar';
import type { VitalSignValues } from '../modules/vital-signs/vital-signs-rules';
import type { IdentificationTypeValue } from '../patients/patient-identification';
import type {
  FonasaTierValue,
  HealthInsuranceValue,
} from '../patients/patient-insurance';
import { addDays, chileInstant, weekdayOf } from './chile-time';
import { practiceRut } from './practice-rut';
import { MEDICATIONS } from './seed-dictionary';
import { seedIds, uuidV5 } from './seed-ids';
import type { SeedOptions } from './seed-options';
import {
  FAMILIES,
  PATIENTS,
  type Age,
  type CaseItem,
  type CasePatient,
  type ProfessionalKey,
} from './seed-patients';
import {
  SEED_PROFESSIONALS,
  seedProfessionalId,
  type SeedProfessional,
} from './seed-professionals';

export interface PlannedFamily {
  readonly id: string;
  readonly code: string;
  readonly address: string;
  readonly socialRiskLevel: number;
}

export interface PlannedPatient {
  readonly id: string;
  readonly identificationType: IdentificationTypeValue;
  readonly rut: string | null;
  /** The mother of a newborn without RUN. */
  readonly motherId: string | null;
  readonly firstName: string;
  readonly lastName: string;
  readonly dateOfBirth: Date;
  readonly sex: 'FEMALE' | 'MALE';
  readonly healthInsurance: HealthInsuranceValue;
  readonly fonasaTier: FonasaTierValue | null;
  readonly gestationalWeeksAtBirth: number | null;
  readonly gestationalDaysAtBirth: number | null;
  readonly birthWeightGrams: number | null;
  readonly familyId: string | null;
}

export interface PlannedBackground {
  readonly patientId: string;
  readonly surgeries: string | null;
  readonly allergies: string | null;
  readonly regularMedications: string | null;
  readonly habits: string | null;
  readonly other: string | null;
}

export interface PlannedFamilyHistory {
  readonly patientId: string;
  readonly position: number;
  readonly relationship: FamilyRelationship;
  readonly condition: string;
}

export interface PlannedProblem {
  readonly id: string;
  readonly patientId: string;
  readonly code: string;
  readonly status: 'ACTIVE';
  readonly startedOn: Date;
}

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
  readonly symptoms: string;
  readonly soapSubjective: string;
  readonly soapObjective: string;
  readonly soapAssessment: string;
  readonly soapPlan: string;
}

export interface PlannedEncounterDiagnosis {
  readonly id: string;
  readonly encounterId: string;
  readonly code: string | null;
  readonly text: string | null;
  readonly isPrincipal: boolean;
}

export interface PlannedVitals extends VitalSignValues {
  readonly id: string;
  readonly patientId: string;
  readonly encounterId: string;
  readonly recordedAt: Date;
}

export interface PlannedControl {
  readonly id: string;
  readonly patientId: string;
  readonly recordedAt: Date;
  readonly definitionId: string;
  readonly definitionVersion: number;
  readonly answers: Record<string, string>;
}

export interface PlannedImmunization {
  /** The request key of the registration, so a repeat writes nothing. */
  readonly id: string;
  readonly patientId: string;
  readonly vaccineCode: string;
  readonly dateAdministered: string;
}

export interface PlannedAssignment {
  readonly id: string;
  readonly patientId: string;
  readonly vaccineCode: string;
  readonly plannedOn: string | null;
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

export interface PlannedPrescriptionItem {
  readonly id: string;
  readonly medicationId: string;
  readonly quantity: number;
  /** Units come due so far; null when it is delivered whole. */
  readonly releasedQuantity: number | null;
  /** Held for the current delivery, as prescribing in the app does. */
  readonly reservedQuantity: number;
  readonly dose?: number;
  readonly every?: number;
  readonly everyUnit?: PosologyUnit;
  readonly duration?: number;
  readonly durationUnit?: PosologyUnit;
  readonly instructions?: string;
}

export interface PlannedPrescription {
  readonly id: string;
  readonly patientId: string;
  readonly encounterId: string;
  readonly date: Date;
  readonly type: PrescriptionType;
  readonly validUntil: Date;
  readonly items: readonly PlannedPrescriptionItem[];
}

/** One item of a planned dispatch: delivered as due, or left with its reason. */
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
  /** Who attends the appointments; the same ones on every day. */
  readonly professionals: readonly SeedProfessional[];
  readonly families: readonly PlannedFamily[];
  readonly patients: readonly PlannedPatient[];
  readonly backgrounds: readonly PlannedBackground[];
  readonly familyHistory: readonly PlannedFamilyHistory[];
  readonly problems: readonly PlannedProblem[];
  readonly appointments: readonly PlannedAppointment[];
  readonly encounters: readonly PlannedEncounter[];
  readonly encounterDiagnoses: readonly PlannedEncounterDiagnosis[];
  readonly vitals: readonly PlannedVitals[];
  readonly controls: readonly PlannedControl[];
  readonly immunizations: readonly PlannedImmunization[];
  readonly assignments: readonly PlannedAssignment[];
  readonly medications: readonly PlannedMedication[];
  readonly batches: readonly PlannedBatch[];
  readonly prescriptions: readonly PlannedPrescription[];
  readonly dispenses: readonly PlannedDispense[];
}

/** A fixed, random namespace: a medication has one id on every day. */
const MEDICATION_NAMESPACE = 'c7a1f4d2-93be-4a58-8e07-5b2d6c9a1f34';

/** Agenda slots start at 08:00, every 30 minutes, Chile time. */
const FIRST_SLOT_MINUTES = 8 * 60;
const SLOT_MINUTES = 30;
const CONTROL_MINUTES = 10 * 60;
/** A supervision control with no visit of its own: this far into its period. */
const CONTROL_DAYS_IN = 3;
/** The autumn campaign is given from this day of the year. */
const CAMPAIGN_DAY = '04-15';
const CAMPAIGN_FROM_MONTHS = 6;
/** A dose of the child calendar is given this long after it is due. */
const DOSE_DAYS_LATE = 2;
const PARTIAL_REASON: ShortageReason = 'PATIENT_HAS_TREATMENT';

const utcDay = (day: string) => new Date(`${day}T00:00:00.000Z`);

/** Public holidays of fixed date, `MM-DD`, that no visit falls on. */
const HOLIDAYS = new Set(['01-01', '05-01', '09-18', '09-19', '12-25']);

/** The next working day from `day`, going `step` days at a time. */
function workingDay(day: string, step: 1 | -1): string {
  let moved = day;
  while (
    weekdayOf(moved) === 0 ||
    weekdayOf(moved) === 6 ||
    HOLIDAYS.has(moved.slice(5))
  )
    moved = addDays(moved, step);
  return moved;
}

/** The day of birth of someone of this age on `today`. */
function bornOn(
  { years = 0, months = 0, days = 0 }: Age,
  today: string,
): string {
  return addDays(addMonths(utcDay(today), -(years * 12 + months)), -days);
}

/** The day someone born on `born` reached an age. */
function dayAtAge(
  born: string,
  { years = 0, months = 0, days = 0 }: Age,
): string {
  return addDays(addMonths(utcDay(born), years * 12 + months), days);
}

/** What one item of a prescription says: units from the posology, or containers. */
function prescriptionItem(
  id: string,
  type: PrescriptionType,
  medicationId: string,
  { posology, quantity, instructions }: CaseItem,
): PlannedPrescriptionItem {
  const units = posology ? posologyTotal(posology) : quantity!;
  const releasedQuantity = isSplit(type)
    ? deliveryUnits(posology, units)
    : null;
  return {
    id,
    medicationId,
    quantity: units,
    releasedQuantity,
    // The seeded stock covers every delivery: all of it can be held.
    reservedQuantity: releasedQuantity ?? units,
    ...posology,
    ...(instructions !== undefined && { instructions }),
  };
}

/**
 * The whole dataset, computed from the day of loading alone: no clock, no
 * database. The same day always gives the same rows, ids included.
 */
export function buildSeedPlan({ anchor }: SeedOptions): SeedPlan {
  const id = seedIds({ version: 2, anchor });

  const medications = MEDICATIONS.map(
    ({ key, name, strength, form, activePrinciple }) => ({
      id: uuidV5(MEDICATION_NAMESPACE, key),
      code: `SEED-${key}`,
      name,
      strength,
      form,
      activePrinciple,
    }),
  );
  const medicationIds = new Map(
    MEDICATIONS.map(({ key }, index) => [key, medications[index].id]),
  );
  const medicationId = (key: string) => {
    const found = medicationIds.get(key);
    if (!found) throw new Error(`Unknown medication ${key}`);
    return found;
  };

  const families = FAMILIES.map(({ address, socialRiskLevel }, index) => ({
    id: id('family', index),
    code: `SEED-F${String(index + 1).padStart(5, '0')}`,
    address,
    socialRiskLevel,
  }));
  const familyIds = new Map(
    FAMILIES.map(({ key }, index) => [key, families[index].id]),
  );
  const patientIds = new Map(
    PATIENTS.map(({ key }) => [key, id('patient', key)]),
  );

  const patients: PlannedPatient[] = [];
  const backgrounds: PlannedBackground[] = [];
  const familyHistory: PlannedFamilyHistory[] = [];
  const problems: PlannedProblem[] = [];
  const appointments: PlannedAppointment[] = [];
  const encounters: PlannedEncounter[] = [];
  const encounterDiagnoses: PlannedEncounterDiagnosis[] = [];
  const vitals: PlannedVitals[] = [];
  const controls: PlannedControl[] = [];
  const immunizations: PlannedImmunization[] = [];
  const assignments: PlannedAssignment[] = [];
  const prescriptions: PlannedPrescription[] = [];
  const dispenses: PlannedDispense[] = [];

  // Each professional takes the next free slot of a day, so none overlaps.
  const taken = new Map<string, number>();
  const book = (
    patientId: string,
    key: string,
    professional: ProfessionalKey,
    date: string,
    status: PlannedAppointment['status'],
  ) => {
    const professionalId = seedProfessionalId(professional);
    const day = `${professionalId}|${date}`;
    const slot = taken.get(day) ?? 0;
    taken.set(day, slot + 1);
    const startTime = chileInstant(
      date,
      FIRST_SLOT_MINUTES + slot * SLOT_MINUTES,
    );
    const appointment = {
      id: id('appointment', key),
      patientId,
      professionalId,
      startTime,
      endTime: new Date(startTime.getTime() + SLOT_MINUTES * 60 * 1000),
      status,
    };
    appointments.push(appointment);
    return appointment;
  };

  const planEncounters = (patient: CasePatient, patientId: string) =>
    patient.encounters.map((visit, position) => {
      const key = `${patient.key}:${position}`;
      const date = workingDay(addDays(anchor, -visit.daysAgo), -1);
      const appointment = book(patientId, key, visit.by, date, 'CONFIRMED');
      const encounterId = id('encounter', key);
      encounters.push({
        id: encounterId,
        appointmentId: appointment.id,
        patientId,
        professionalId: appointment.professionalId,
        date: appointment.startTime,
        status: 'COMPLETED',
        symptoms: visit.symptoms,
        soapSubjective: visit.subjective,
        soapObjective: visit.objective,
        soapAssessment: visit.assessment,
        soapPlan: visit.plan,
      });
      visit.diagnoses.forEach((diagnosis, index) =>
        encounterDiagnoses.push({
          id: id('encounter-diagnosis', `${key}:${index}`),
          encounterId,
          code: 'code' in diagnosis ? diagnosis.code : null,
          text: 'text' in diagnosis ? diagnosis.text : null,
          isPrincipal: index === 0,
        }),
      );
      vitals.push({
        ...visit.vitals,
        id: id('vitals', key),
        patientId,
        encounterId,
        recordedAt: appointment.startTime,
      });
      if (visit.prescription) {
        const { type = 'MORBIDITY', delivery, items } = visit.prescription;
        const prescriptionId = id('prescription', key);
        const planned = items.map((item, index) =>
          prescriptionItem(
            id('prescription-item', `${key}:${index}`),
            type,
            medicationId(item.medication),
            item,
          ),
        );
        prescriptions.push({
          id: prescriptionId,
          patientId,
          encounterId,
          date: appointment.startTime,
          type,
          validUntil: utcDay(defaultValidUntil(type, appointment.startTime)),
          items: planned,
        });
        if (delivery !== 'PENDING')
          dispenses.push({
            prescriptionId,
            eventId: id('dispense', key),
            items: planned.map((item, index) =>
              delivery === 'PARTIAL' && index > 0
                ? { itemId: item.id, quantity: 0, reason: PARTIAL_REASON }
                : {
                    itemId: item.id,
                    quantity: item.releasedQuantity ?? item.quantity,
                  },
            ),
          });
      }
      return { date, control: visit.diagnoses.some(isChildCheckUp) };
    });

  const addControl = (
    patientId: string,
    key: string,
    date: string,
    definition: { id: string; version: number },
    answers: Record<string, string>,
  ) =>
    controls.push({
      id: id('control', key),
      patientId,
      recordedAt: chileInstant(date, CONTROL_MINUTES),
      definitionId: definition.id,
      definitionVersion: definition.version,
      answers,
    });

  for (const patient of PATIENTS) {
    const patientId = patientIds.get(patient.key)!;
    const born = bornOn(patient.age, anchor);
    const dateOfBirth = utcDay(born);
    patients.push({
      id: patientId,
      identificationType: patient.mother ? 'NEWBORN_NO_RUN' : 'RUN',
      rut: patient.rut === undefined ? null : practiceRut(patient.rut),
      motherId: patient.mother ? patientIds.get(patient.mother)! : null,
      firstName: patient.firstName,
      lastName: patient.lastName,
      dateOfBirth,
      sex: patient.sex,
      healthInsurance: patient.insurance[0],
      fonasaTier: patient.insurance[1],
      gestationalWeeksAtBirth: patient.birth?.weeks ?? null,
      gestationalDaysAtBirth: patient.birth?.days ?? null,
      birthWeightGrams: patient.birth?.grams ?? null,
      familyId: patient.family ? familyIds.get(patient.family)! : null,
    });

    const { familyHistory: relatives = [], ...texts } = patient.background;
    backgrounds.push({
      patientId,
      surgeries: texts.surgeries ?? null,
      allergies: texts.allergies ?? null,
      regularMedications: texts.regularMedications ?? null,
      habits: texts.habits ?? null,
      other: texts.other ?? null,
    });
    relatives.forEach(([relationship, condition], position) =>
      familyHistory.push({ patientId, position, relationship, condition }),
    );
    for (const { code, since } of patient.problems ?? [])
      problems.push({
        id: id('problem', `${patient.key}:${code}`),
        patientId,
        code,
        status: 'ACTIVE',
        startedOn: utcDay(dayAtAge(born, since)),
      });

    const visits = planEncounters(patient, patientId);
    patient.upcoming?.forEach(
      ({ inDays, by, status = 'CONFIRMED' }, position) =>
        book(
          patientId,
          `${patient.key}:upcoming:${position}`,
          by,
          workingDay(addDays(anchor, inDays), 1),
          status,
        ),
    );

    if (patient.supervision !== undefined)
      for (const { code } of CONTROL_CHOICES) {
        const window = controlWindow(code, dateOfBirth)!;
        const unattended = addDays(window.from, CONTROL_DAYS_IN);
        if (unattended > anchor) continue;
        const visit = visits.find(
          ({ date, control }) =>
            control && date >= window.from && date <= window.to,
        );
        const performedOn = visit?.date ?? unattended;
        addControl(
          patientId,
          `${patient.key}:${code}`,
          performedOn,
          SUPERVISION_CONTROL,
          { control: code, performedOn, notes: patient.supervision },
        );
      }
    patient.controls?.forEach(
      ({ daysAgo, performedBy, observations }, position) =>
        addControl(
          patientId,
          `${patient.key}:general:${position}`,
          workingDay(addDays(anchor, -daysAgo), -1),
          GENERAL_CONTROL,
          { performedBy, observations },
        ),
    );

    const give = (vaccineCode: string, dateAdministered: string) =>
      immunizations.push({
        id: id(
          'immunization',
          `${patient.key}:${vaccineCode}:${dateAdministered}`,
        ),
        patientId,
        vaccineCode,
        dateAdministered,
      });
    // Which doses the child calendar has for this patient, and since when.
    const calendar = vaccinationSchedule(
      {
        dateOfBirth,
        gestationalWeeksAtBirth: patient.birth?.weeks ?? null,
        birthWeightGrams: patient.birth?.grams ?? null,
      },
      [],
      anchor,
    );
    for (const { code, dose, ageMonths, dueOn } of calendar.doses) {
      if (dueOn > anchor || patient.missedDoses?.includes(`${code}:${dose}`))
        continue;
      const late = moveDay(utcDay(dueOn), ageMonths === 0 ? 0 : DOSE_DAYS_LATE);
      give(code, late > anchor ? anchor : late);
    }
    for (const vaccine of patient.vaccines ?? []) {
      if ('at' in vaccine) give(vaccine.code, dayAtAge(born, vaccine.at));
      else if ('daysAgo' in vaccine)
        give(vaccine.code, addDays(anchor, -vaccine.daysAgo));
      else {
        const thisYear = `${anchor.slice(0, 4)}-${CAMPAIGN_DAY}`;
        const campaign =
          thisYear <= anchor
            ? thisYear
            : `${Number(anchor.slice(0, 4)) - 1}-${CAMPAIGN_DAY}`;
        // A baby too young on that day waited for the next campaign.
        if (campaign >= dayAtAge(born, { months: CAMPAIGN_FROM_MONTHS }))
          give(vaccine.code, campaign);
      }
    }
    for (const { code, inDays } of patient.pendingVaccines ?? [])
      assignments.push({
        id: id('assignment', `${patient.key}:${code}`),
        patientId,
        vaccineCode: code,
        plannedOn: workingDay(addDays(anchor, inDays), 1),
      });
  }

  // Two batches per medication, each able to cover everything prescribed,
  // expiring one to two years after the day of loading.
  const prescribed = new Map<string, number>();
  for (const item of prescriptions.flatMap(({ items }) => items))
    prescribed.set(
      item.medicationId,
      (prescribed.get(item.medicationId) ?? 0) + item.quantity,
    );
  const batches = medications.flatMap((medication) =>
    [
      { lot: 1, days: 500, spare: 40 },
      { lot: 2, days: 800, spare: 100 },
    ].map(({ lot, days, spare }) => ({
      id: id('batch', `${medication.code}:${lot}`),
      medicationId: medication.id,
      lotNumber: `${medication.code}-P${lot}`,
      expirationDate: utcDay(addDays(anchor, days)),
      stock: (prescribed.get(medication.id) ?? 0) + spare,
    })),
  );

  return {
    professionals: SEED_PROFESSIONALS,
    families,
    patients,
    backgrounds,
    familyHistory,
    problems,
    appointments,
    encounters,
    encounterDiagnoses,
    vitals,
    controls,
    immunizations,
    assignments,
    medications,
    batches,
    prescriptions,
    dispenses,
  };
}

/** A visit for the check-up of a well child, which a control can be done in. */
function isChildCheckUp(diagnosis: { code: string } | { text: string }) {
  return 'code' in diagnosis && diagnosis.code === 'Z00.1';
}

/** How many rows of each kind the plan writes, plus the prescriptions it completes. */
export function planCounts(plan: SeedPlan) {
  const delivered = new Map(
    plan.dispenses
      .flatMap((dispense) => dispense.items)
      .map((item) => [item.itemId, item.quantity]),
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
    // Nothing left to deliver, now or by periods.
    completedPrescriptions: plan.prescriptions.filter((prescription) =>
      prescription.items.every(
        (item) => delivered.get(item.id) === item.quantity,
      ),
    ).length,
    problems: plan.problems.length,
    vitals: plan.vitals.length,
    controls: plan.controls.length,
    immunizations: plan.immunizations.length,
    assignments: plan.assignments.length,
  };
}
