import { describe, expect, it } from '@jest/globals';
import { addMonths } from '../common/calendar-day';
import { diagnosisByCode } from '../modules/encounters/diagnosis-catalog';
import {
  appliesTo,
  validateAnswers,
} from '../modules/health-controls/health-control-definitions';
import { HEALTH_CONTROL_DEFINITIONS } from '../modules/health-controls/definitions';
import { findVaccine } from '../modules/immunization/vaccine-catalog';
import { vaccinationSchedule } from '../modules/immunization/vaccination-schedule';
import {
  deliveryUnits,
  DELIVERY_DAYS,
} from '../modules/pharmacy/delivery-schedule';
import { isSplit } from '../modules/pharmacy/prescription-validity';
import { posologyTotal } from '../modules/prescriptions/posology';
import {
  crossFieldViolations,
  PLAUSIBLE_RANGES,
  VITAL_SIGN_FIELDS,
} from '../modules/vital-signs/vital-signs-rules';
import { addDays, chileWallClock, weekdayOf } from './chile-time';
import { rutCheckDigit } from './practice-rut';
import { buildSeedPlan, planCounts, type SeedPlan } from './seed-plan';

/** A Wednesday, so the week of the agenda has both past and upcoming days. */
const ANCHOR = '2026-12-30';
const plan = buildSeedPlan({ anchor: ANCHOR });

const UUID_V5 =
  /^[\da-f]{8}-[\da-f]{4}-5[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/;

type Patient = SeedPlan['patients'][number];

const day = (date: Date) => date.toISOString().slice(0, 10);
const name = (patient: Patient) => `${patient.firstName} ${patient.lastName}`;

/** Completed months from the birth to a day. */
function monthsOld(patient: Patient, on: string): number {
  let months = 0;
  while (addMonths(patient.dateOfBirth, months + 1) <= on) months++;
  return months;
}
const yearsOld = (patient: Patient, on: string) =>
  Math.floor(monthsOld(patient, on) / 12);
const daysOld = (patient: Patient, on: string) =>
  Math.round(
    (Date.parse(on) - patient.dateOfBirth.getTime()) / (24 * 60 * 60 * 1000),
  );

const AGE_GROUPS: ReadonlyArray<
  readonly [string, (patient: Patient, on: string) => boolean]
> = [
  ['newborn', (p, on) => daysOld(p, on) <= 28],
  ['infant', (p, on) => daysOld(p, on) > 28 && monthsOld(p, on) < 24],
  ['preschool', (p, on) => yearsOld(p, on) >= 2 && yearsOld(p, on) <= 5],
  ['school age', (p, on) => yearsOld(p, on) >= 6 && yearsOld(p, on) <= 12],
  ['adolescent', (p, on) => yearsOld(p, on) >= 13 && yearsOld(p, on) <= 19],
  ['young adult', (p, on) => yearsOld(p, on) >= 20 && yearsOld(p, on) <= 39],
  ['adult', (p, on) => yearsOld(p, on) >= 40 && yearsOld(p, on) <= 64],
  ['older person', (p, on) => yearsOld(p, on) >= 65],
];

const patientById = new Map(plan.patients.map((p) => [p.id, p]));
const of = <Row extends { patientId: string }>(
  rows: readonly Row[],
  patient: Patient,
) => rows.filter((row) => row.patientId === patient.id);

/**
 * What a diagnosis asks of the patient, by CIE-10 code. Every code of the
 * dataset is listed here, so a case cannot bring one that nobody checked.
 */
const FITS: Readonly<
  Record<string, { sex?: 'FEMALE' | 'MALE'; min?: number; max?: number }>
> = {
  'Z00.0': { min: 18 },
  'Z00.1': { max: 9 },
  'Z34.9': { sex: 'FEMALE', min: 15, max: 49 },
  'Z39.2': { sex: 'FEMALE', min: 15, max: 49 },
  'O99.0': { sex: 'FEMALE', min: 15, max: 49 },
  'N94.6': { sex: 'FEMALE', min: 10, max: 55 },
  'N95.1': { sex: 'FEMALE', min: 45, max: 60 },
  N40: { sex: 'MALE', min: 50 },
  'D50.9': {},
  'E03.9': { min: 12 },
  'E11.9': { min: 30 },
  'E66.9': { min: 6 },
  'E78.5': { min: 30 },
  'F32.9': { min: 14 },
  'F41.9': { min: 14 },
  'G43.9': { min: 10 },
  'G47.0': { min: 18 },
  'H66.9': { max: 12 },
  I10: { min: 30 },
  'J06.9': {},
  'J21.9': { max: 1 },
  'J30.4': { min: 4 },
  'J44.9': { min: 45 },
  'J45.9': { min: 4 },
  'K02.9': { min: 3 },
  'K21.9': { min: 18 },
  'L70.0': { min: 11, max: 35 },
  'M17.9': { min: 50 },
  'M54.5': { min: 16 },
  'S93.4': { min: 6 },
};

/** The presentations a child under 12 can be given. */
const FOR_CHILDREN = ['gotas', 'jarabe', 'suspensión', 'inhalador'];

/** ASSUMPTION: wide bands, to catch an adult value on a child and back. */
const VITAL_BANDS = [
  {
    untilMonths: 1,
    weightKg: [2.5, 5],
    heightCm: [45, 58],
    heartRateBpm: [100, 180],
    respiratoryRatePerMin: [30, 60],
  },
  {
    untilMonths: 24,
    weightKg: [4, 15],
    heightCm: [52, 92],
    heartRateBpm: [90, 170],
    respiratoryRatePerMin: [24, 55],
  },
  {
    untilMonths: 72,
    weightKg: [10, 28],
    heightCm: [82, 125],
    heartRateBpm: [70, 140],
    respiratoryRatePerMin: [18, 34],
  },
  {
    untilMonths: 156,
    weightKg: [16, 75],
    heightCm: [105, 170],
    heartRateBpm: [60, 120],
    respiratoryRatePerMin: [14, 26],
  },
  {
    untilMonths: Infinity,
    weightKg: [40, 140],
    heightCm: [140, 200],
    heartRateBpm: [50, 110],
    respiratoryRatePerMin: [12, 24],
  },
] as const;

/** Vaccines of the child calendar, given to nobody past preschool age. */
const INFANT_VACCINES = [
  'BCG',
  'HEPB',
  'HEXAVALENT',
  'PCV',
  'MENB',
  'MMR',
  'MENACWY',
  'HEPA',
  'VARICELLA',
];

describe('buildSeedPlan', () => {
  it('has exactly 20 patients, each with a valid practice identification', () => {
    expect(plan.patients).toHaveLength(20);
    const ruts = plan.patients.flatMap((p) => (p.rut ? [p.rut] : []));
    expect(new Set(ruts).size).toBe(ruts.length);
    for (const rut of ruts) {
      const match = /^(3\d)\.(\d{3})\.(\d{3})-([\dK])$/.exec(rut);
      expect(match).not.toBeNull();
      const [, a, b, c, digit] = match!;
      expect(rutCheckDigit(`${a}${b}${c}`)).toBe(digit);
    }
    for (const patient of plan.patients.filter((p) => !p.rut)) {
      expect(patient.identificationType).toBe('NEWBORN_NO_RUN');
      expect(patient.motherId).not.toBeNull();
      expect(daysOld(patient, ANCHOR)).toBeLessThanOrEqual(28);
    }
  });

  it.each(['2026-12-30', '2027-05-03'])(
    'covers every age group and a pregnant woman, counted from %s',
    (anchor) => {
      const built = buildSeedPlan({ anchor });
      for (const [group, is] of AGE_GROUPS)
        expect([group, built.patients.some((p) => is(p, anchor))]).toEqual([
          group,
          true,
        ]);
      const pregnant = built.problems.filter(
        (problem) => problem.code === 'Z34.9' && problem.status === 'ACTIVE',
      );
      expect(pregnant.length).toBeGreaterThan(0);
    },
  );

  it('gives every patient a background, encounters with symptoms, vital signs, a principal diagnosis and vaccines', () => {
    for (const patient of plan.patients) {
      const encounters = of(plan.encounters, patient);
      expect([name(patient), encounters.length > 0]).toEqual([
        name(patient),
        true,
      ]);
      expect(of(plan.backgrounds, patient)).toHaveLength(1);
      expect(
        of(plan.immunizations, patient).length +
          of(plan.assignments, patient).length,
      ).toBeGreaterThan(0);
      for (const encounter of encounters) {
        expect(encounter.symptoms).not.toBe('');
        expect(
          plan.vitals.filter((v) => v.encounterId === encounter.id),
        ).toHaveLength(1);
        expect(
          plan.encounterDiagnoses.filter(
            (d) => d.encounterId === encounter.id && d.isPrincipal,
          ),
        ).toHaveLength(1);
      }
    }
  });

  it('gives no diagnosis or health problem outside the age or sex of the patient', () => {
    const rows = [
      ...plan.encounterDiagnoses.map((d) => ({
        code: d.code,
        patientId: plan.encounters.find((e) => e.id === d.encounterId)!
          .patientId,
      })),
      ...plan.problems,
    ].filter((row) => row.code);
    expect(rows.length).toBeGreaterThan(30);
    for (const { code, patientId } of rows) {
      const patient = patientById.get(patientId)!;
      const age = yearsOld(patient, ANCHOR);
      expect([code, diagnosisByCode(code!) !== undefined]).toEqual([
        code,
        true,
      ]);
      const rule = FITS[code!];
      expect([code, rule !== undefined]).toEqual([code, true]);
      expect([
        code,
        name(patient),
        (rule.sex ?? patient.sex) === patient.sex,
        age >= (rule.min ?? 0),
        age <= (rule.max ?? 200),
      ]).toEqual([code, name(patient), true, true, true]);
    }
  });

  it('dates every health problem within the life of the patient, one active per code', () => {
    const active = new Set<string>();
    for (const problem of plan.problems) {
      const patient = patientById.get(problem.patientId)!;
      expect(problem.startedOn >= patient.dateOfBirth).toBe(true);
      expect(day(problem.startedOn) <= ANCHOR).toBe(true);
      if (problem.status !== 'ACTIVE') continue;
      const key = `${problem.patientId}:${problem.code}`;
      expect(active.has(key)).toBe(false);
      active.add(key);
    }
  });

  it('records vital signs the API would accept and that fit the age', () => {
    for (const reading of plan.vitals) {
      const patient = patientById.get(reading.patientId)!;
      const on = chileWallClock(reading.recordedAt).date;
      const months = monthsOld(patient, on);
      expect(crossFieldViolations(reading)).toEqual([]);
      for (const field of VITAL_SIGN_FIELDS) {
        const value = reading[field];
        if (value === undefined || value === null) continue;
        const { min, max } = PLAUSIBLE_RANGES[field];
        expect([field, value >= min && value <= max]).toEqual([field, true]);
      }
      const band = VITAL_BANDS.find((b) => months < b.untilMonths)!;
      for (const field of [
        'weightKg',
        'heightCm',
        'heartRateBpm',
        'respiratoryRatePerMin',
      ] as const) {
        const value = reading[field];
        if (value === undefined || value === null) continue;
        const [min, max] = band[field];
        expect([name(patient), field, value >= min && value <= max]).toEqual([
          name(patient),
          field,
          true,
        ]);
      }
      // The head is measured in the first three years, pressure after them.
      if (reading.headCircumferenceCm != null) expect(months).toBeLessThan(36);
      if (reading.systolicMmHg != null)
        expect(months).toBeGreaterThanOrEqual(36);
    }
  });

  it('prescribes presentations fit for the age, and nothing the patient is allergic to', () => {
    const medications = new Map(plan.medications.map((m) => [m.id, m]));
    expect(plan.prescriptions.length).toBeGreaterThan(8);
    for (const prescription of plan.prescriptions) {
      const patient = patientById.get(prescription.patientId)!;
      const [background] = of(plan.backgrounds, patient);
      const allergies = (background.allergies ?? '').toLowerCase();
      const given = prescription.items.map((item) => item.medicationId);
      expect(new Set(given).size).toBe(given.length);
      for (const item of prescription.items) {
        const medication = medications.get(item.medicationId)!;
        if (yearsOld(patient, ANCHOR) < 12)
          expect([medication.name, FOR_CHILDREN]).toEqual([
            medication.name,
            expect.arrayContaining([medication.form]),
          ]);
        expect(allergies).not.toContain(
          medication.activePrinciple.toLowerCase(),
        );
        if (allergies.includes('penicilina'))
          expect(medication.activePrinciple).not.toBe('Amoxicilina');
        if (item.dose !== undefined && item.dose !== null)
          expect(item.quantity).toBe(
            posologyTotal({
              dose: item.dose,
              every: item.every!,
              everyUnit: item.everyUnit!,
              duration: item.duration!,
              durationUnit: item.durationUnit!,
            }),
          );
        else expect(item.instructions).not.toBe('');
        const posology = {
          dose: item.dose ?? null,
          every: item.every,
          everyUnit: item.everyUnit,
          duration: item.duration ?? null,
          durationUnit: item.durationUnit ?? null,
        };
        expect(item.releasedQuantity).toBe(
          isSplit(prescription.type)
            ? deliveryUnits(posology, item.quantity)
            : null,
        );
        // Held like the app holds it, so the sheet shows no stock shortage.
        expect(item.reservedQuantity).toBe(
          item.releasedQuantity ?? item.quantity,
        );
      }
    }
    expect(DELIVERY_DAYS).toBe(30);
  });

  it('keeps every prescription in force for a week, so it can be dispensed', () => {
    for (const prescription of plan.prescriptions)
      expect(day(prescription.validUntil) >= addDays(ANCHOR, 7)).toBe(true);
    const delivered = new Set(plan.dispenses.map((d) => d.prescriptionId));
    // Some are already delivered, some wait for the students.
    expect(delivered.size).toBeGreaterThan(0);
    expect(delivered.size).toBeLessThan(plan.prescriptions.length);
  });

  it('dispatches what is due of each item, or says why not', () => {
    const items = new Map(
      plan.prescriptions.flatMap((p) =>
        p.items.map((item) => [item.id, item] as const),
      ),
    );
    for (const dispense of plan.dispenses) {
      const prescription = plan.prescriptions.find(
        (p) => p.id === dispense.prescriptionId,
      )!;
      expect(dispense.items.map((i) => i.itemId)).toEqual(
        prescription.items.map((i) => i.id),
      );
      for (const delivery of dispense.items) {
        const item = items.get(delivery.itemId)!;
        const due = item.releasedQuantity ?? item.quantity;
        expect(delivery.quantity).toBe(delivery.reason ? 0 : due);
      }
    }
  });

  it('vaccinates with the catalogue, on days within the life of the patient, fit for the age', () => {
    expect(plan.immunizations.length).toBeGreaterThan(60);
    for (const dose of plan.immunizations) {
      const patient = patientById.get(dose.patientId)!;
      expect([dose.vaccineCode, findVaccine(dose.vaccineCode)?.code]).toEqual([
        dose.vaccineCode,
        dose.vaccineCode,
      ]);
      expect(dose.dateAdministered >= day(patient.dateOfBirth)).toBe(true);
      expect(dose.dateAdministered <= ANCHOR).toBe(true);
      const age = yearsOld(patient, dose.dateAdministered);
      if (INFANT_VACCINES.includes(dose.vaccineCode))
        expect([name(patient), dose.vaccineCode, age < 6]).toEqual([
          name(patient),
          dose.vaccineCode,
          true,
        ]);
      if (dose.vaccineCode === 'PPSV23') expect(age).toBeGreaterThanOrEqual(65);
      if (dose.vaccineCode === 'HPV') expect(age).toBeGreaterThanOrEqual(9);
      if (dose.vaccineCode === 'DTPA' && patient.sex === 'MALE')
        expect(age).toBeGreaterThanOrEqual(6);
    }
    expect(plan.assignments.length).toBeGreaterThan(0);
    for (const assignment of plan.assignments) {
      expect(findVaccine(assignment.vaccineCode)).toBeDefined();
      expect(
        assignment.plannedOn === null || assignment.plannedOn >= ANCHOR,
      ).toBe(true);
    }
  });

  it('leaves no child dose overdue or due unless it is assigned as pending', () => {
    let children = 0;
    for (const patient of plan.patients) {
      const schedule = vaccinationSchedule(
        patient,
        of(plan.immunizations, patient),
        ANCHOR,
      );
      if (!schedule.applies) continue;
      children++;
      const pending = of(plan.assignments, patient).map((a) => a.vaccineCode);
      for (const dose of schedule.doses)
        if (dose.status === 'OVERDUE' || dose.status === 'DUE')
          expect([name(patient), dose.code, pending]).toEqual([
            name(patient),
            dose.code,
            expect.arrayContaining([dose.code]),
          ]);
    }
    expect(children).toBeGreaterThanOrEqual(5);
  });

  it('records health controls the API would accept at that age', () => {
    expect(plan.controls.length).toBeGreaterThan(20);
    for (const record of plan.controls) {
      const patient = patientById.get(record.patientId)!;
      const on = chileWallClock(record.recordedAt).date;
      expect(on >= day(patient.dateOfBirth) && on <= ANCHOR).toBe(true);
      const definition = HEALTH_CONTROL_DEFINITIONS.find(
        (d) =>
          d.id === record.definitionId &&
          d.version === record.definitionVersion,
      )!;
      expect(definition).toBeDefined();
      expect(definition.retired).not.toBe(true);
      expect(
        appliesTo(definition, patient.dateOfBirth, new Date(on), patient.sex),
      ).toBe(true);
      const { answers, violations } = validateAnswers(
        definition,
        record.answers,
      );
      expect([name(patient), violations]).toEqual([name(patient), []]);
      expect(
        definition.check?.(answers, {
          dateOfBirth: patient.dateOfBirth,
          today: on,
        }) ?? [],
      ).toEqual([]);
    }
  });

  it('builds believable families: mothers are women of fit age, and every member shares a surname with another', () => {
    for (const patient of plan.patients) {
      if (!patient.motherId) continue;
      const mother = patientById.get(patient.motherId)!;
      expect(mother.sex).toBe('FEMALE');
      expect(mother.familyId).toBe(patient.familyId);
      const gap = yearsOld(mother, day(patient.dateOfBirth));
      expect(gap).toBeGreaterThanOrEqual(15);
      expect(gap).toBeLessThanOrEqual(49);
    }
    expect(plan.families.length).toBeGreaterThanOrEqual(5);
    for (const family of plan.families) {
      const members = plan.patients.filter((p) => p.familyId === family.id);
      expect(members.length).toBeGreaterThanOrEqual(2);
      for (const member of members) {
        const surnames = member.lastName.split(' ');
        expect([
          name(member),
          members.some(
            (other) =>
              other.id !== member.id &&
              other.lastName.split(' ').some((s) => surnames.includes(s)),
          ),
        ]).toEqual([name(member), true]);
      }
    }
    expect(new Set(plan.families.map((f) => f.address)).size).toBe(
      plan.families.length,
    );
  });

  it('places appointments on weekdays, completed ones in the past and more from the day of loading', () => {
    const slots = new Set<string>();
    let upcoming = 0;
    for (const appointment of plan.appointments) {
      const { date } = chileWallClock(appointment.startTime);
      expect([1, 2, 3, 4, 5]).toContain(weekdayOf(date));
      // Nobody is seen on a public holiday of fixed date.
      expect(['01-01', '05-01', '09-18', '09-19', '12-25']).not.toContain(
        date.slice(5),
      );
      if (appointment.status !== 'CANCELLED') {
        const slot = `${appointment.professionalId}|${appointment.startTime.toISOString()}`;
        expect(slots.has(slot)).toBe(false);
        slots.add(slot);
      }
      const encounters = plan.encounters.filter(
        (e) => e.appointmentId === appointment.id,
      );
      if (date >= ANCHOR) {
        upcoming++;
        expect(encounters).toEqual([]);
      } else if (appointment.status !== 'CANCELLED') {
        expect(encounters).toHaveLength(1);
        expect(encounters[0].date).toEqual(appointment.startTime);
      }
    }
    expect(upcoming).toBeGreaterThanOrEqual(8);
  });

  it('keeps more stock than every delivery needs, in batches valid for a year', () => {
    for (const medication of plan.medications) {
      const batches = plan.batches.filter(
        (b) => b.medicationId === medication.id,
      );
      const needed = plan.prescriptions
        .flatMap((p) => p.items)
        .filter((item) => item.medicationId === medication.id)
        .reduce((sum, item) => sum + item.quantity, 0);
      expect(batches.length).toBeGreaterThan(0);
      for (const batch of batches) {
        expect(batch.stock).toBeGreaterThan(needed);
        expect(day(batch.expirationDate) > addDays(ANCHOR, 365)).toBe(true);
      }
    }
  });

  it('numbers its lots apart from the L1 and L2 of the earlier seed', () => {
    for (const batch of buildSeedPlan({ anchor: ANCHOR }).batches)
      expect(batch.lotNumber).toMatch(/-P[12]$/);
  });

  it('builds the same rows, ids included, for the same day, and other ids for another', () => {
    expect(buildSeedPlan({ anchor: ANCHOR })).toEqual(plan);
    const later = buildSeedPlan({ anchor: '2026-12-31' });
    const ids = (value: SeedPlan) =>
      [
        ...value.families,
        ...value.patients,
        ...value.appointments,
        ...value.encounters,
        ...value.encounterDiagnoses,
        ...value.batches,
        ...value.problems,
        ...value.vitals,
        ...value.controls,
        ...value.assignments,
        ...value.prescriptions,
        ...value.prescriptions.flatMap((p) => p.items),
      ].map((row) => row.id);
    const first = ids(plan);
    expect(new Set(first).size).toBe(first.length);
    expect(first.every((id) => UUID_V5.test(id))).toBe(true);
    expect(ids(later).some((id) => first.includes(id))).toBe(false);
    // Medications and professionals are the same ones on every day.
    expect(later.medications).toEqual(plan.medications);
    expect(later.professionals).toEqual(plan.professionals);
  });

  it('counts the rows the completion line reports', () => {
    expect(planCounts(plan)).toMatchObject({
      families: plan.families.length,
      patients: 20,
      appointments: plan.appointments.length,
      encounters: plan.encounters.length,
      prescriptions: plan.prescriptions.length,
      dispensings: plan.dispenses.length,
      problems: plan.problems.length,
      vitals: plan.vitals.length,
      controls: plan.controls.length,
      immunizations: plan.immunizations.length,
      assignments: plan.assignments.length,
    });
  });
});
