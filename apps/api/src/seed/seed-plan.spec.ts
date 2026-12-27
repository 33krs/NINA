import { describe, expect, it } from '@jest/globals';
import { diagnosisByCode } from '../modules/encounters/diagnosis-catalog';
import {
  BIRTH_WEIGHT_GRAMS_MAX,
  BIRTH_WEIGHT_GRAMS_MIN,
} from '../patients/patient-birth-weight';
import { chileWallClock, weekdayOf } from './chile-time';
import { rutCheckDigit } from './practice-rut';
import { CASES, SECONDARY_DIAGNOSES } from './seed-dictionary';
import { buildSeedPlan, planCounts, type SeedPlan } from './seed-plan';
import { SEED_DEFAULTS, type SeedOptions } from './seed-options';

const options: SeedOptions = {
  ...SEED_DEFAULTS,
  families: 12,
  patients: 40,
};
const plan = buildSeedPlan(options);
const UUID_V5 =
  /^[\da-f]{8}-[\da-f]{4}-5[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/;

function ids(value: SeedPlan): string[] {
  return [
    ...value.families,
    ...value.patients,
    ...value.appointments,
    ...value.encounters,
    ...value.encounterDiagnoses,
    ...value.medications,
    ...value.batches,
    ...value.prescriptions,
    ...value.prescriptions.flatMap((prescription) => prescription.items),
  ].map((row) => row.id);
}

/** The lines of a plan's dispatches that take units. */
const delivered = (plan: SeedPlan) =>
  plan.dispenses
    .flatMap((dispense) => dispense.items)
    .filter((line) => line.quantity > 0);

describe('buildSeedPlan', () => {
  it('builds the same dataset for the same options', () => {
    expect(buildSeedPlan(options)).toEqual(plan);
  });

  it('builds another dataset, with other ids, when an option changes', () => {
    for (const changed of [
      { ...options, seed: options.seed + 1 },
      { ...options, anchor: '2026-12-21' },
    ]) {
      const other = buildSeedPlan(changed);
      expect(ids(other).some((id) => ids(plan).includes(id))).toBe(false);
    }
  });

  it('names the same professionals in every dataset, so one agenda holds them all', () => {
    const other = buildSeedPlan({ ...options, seed: options.seed + 1 });
    expect(other.professionals).toEqual(plan.professionals);
    expect(new Set(plan.professionals.map(({ id }) => id)).size).toBe(6);
  });

  it('keeps the counts of the completion line as they were before the diagnoses', () => {
    // The SEED_COMPLETED line prints these keys in this order; the diagnoses are not one of them.
    expect(Object.keys(planCounts(plan))).toEqual([
      'families',
      'patients',
      'appointments',
      'encounters',
      'medications',
      'batches',
      'prescriptions',
      'prescriptionItems',
      'dispensings',
      'completedPrescriptions',
    ]);
  });

  it('creates as many families and patients as asked, and some of everything else', () => {
    const counts = planCounts(plan);
    expect(counts.families).toBe(12);
    expect(counts.patients).toBe(40);
    for (const key of Object.keys(counts) as (keyof typeof counts)[])
      expect(counts[key]).toBeGreaterThan(0);
  });

  it('gives every row its own name-based id', () => {
    const all = ids(plan);
    expect(new Set(all).size).toBe(all.length);
    expect(all.every((id) => UUID_V5.test(id))).toBe(true);
    const events = plan.dispenses.map((dispense) => dispense.eventId);
    expect(new Set(events).size).toBe(events.length);
    expect(events.every((id) => UUID_V5.test(id) && !all.includes(id))).toBe(
      true,
    );
  });

  it('records a sex for every patient, women and men alike', () => {
    const sexes = plan.patients.map((patient) => patient.sex);
    expect(new Set(sexes)).toEqual(new Set(['FEMALE', 'MALE']));
  });

  it('records a previsión for every patient, mostly FONASA, a tier exactly for FONASA', () => {
    const insurances = plan.patients.map((patient) => patient.healthInsurance);
    expect(new Set(insurances)).toEqual(
      new Set(['FONASA', 'ISAPRE', 'CAPREDENA', 'DIPRECA', 'NONE']),
    );
    const fonasa = plan.patients.filter(
      (patient) => patient.healthInsurance === 'FONASA',
    );
    expect(fonasa.length * 2).toBeGreaterThan(plan.patients.length);
    expect(new Set(fonasa.map((patient) => patient.fonasaTier))).toEqual(
      new Set(['A', 'B', 'C', 'D']),
    );
    for (const patient of plan.patients)
      expect(patient.fonasaTier !== null).toBe(
        patient.healthInsurance === 'FONASA',
      );
  });

  it('records a gestational age for some patients, some of them premature, both numbers or neither', () => {
    const recorded = plan.patients.filter(
      (patient) => patient.gestationalWeeksAtBirth !== null,
    );
    expect(recorded.length).toBeGreaterThan(0);
    expect(recorded.length).toBeLessThan(plan.patients.length);
    expect(
      recorded.some((patient) => patient.gestationalWeeksAtBirth! < 37),
    ).toBe(true);
    expect(
      recorded.some((patient) => patient.gestationalWeeksAtBirth! >= 37),
    ).toBe(true);
    for (const patient of plan.patients) {
      expect(patient.gestationalDaysAtBirth !== null).toBe(
        patient.gestationalWeeksAtBirth !== null,
      );
      if (patient.gestationalWeeksAtBirth === null) continue;
      expect(patient.gestationalWeeksAtBirth).toBeGreaterThanOrEqual(22);
      expect(patient.gestationalWeeksAtBirth).toBeLessThanOrEqual(44);
      expect(patient.gestationalDaysAtBirth).toBeGreaterThanOrEqual(0);
      expect(patient.gestationalDaysAtBirth).toBeLessThanOrEqual(6);
    }
  });

  it('draws no random number for the gestational age: every other value is unchanged', () => {
    const { gestationalWeeksAtBirth, gestationalDaysAtBirth } =
      plan.patients[1];
    expect([gestationalWeeksAtBirth, gestationalDaysAtBirth]).toEqual([32, 4]);
    expect(plan.patients[0].gestationalWeeksAtBirth).toBeNull();
  });

  it('records a birth weight for some patients: low, usual and macrosomia, all in the accepted range', () => {
    const recorded = plan.patients.filter(
      (patient) => patient.birthWeightGrams !== null,
    );
    expect(recorded.length).toBeGreaterThan(0);
    expect(recorded.length).toBeLessThan(plan.patients.length);
    const grams = recorded.map((patient) => patient.birthWeightGrams!);
    expect(grams.some((value) => value < 2500)).toBe(true);
    expect(grams.some((value) => value >= 2500 && value < 4000)).toBe(true);
    expect(grams.some((value) => value >= 4000)).toBe(true);
    for (const value of grams) {
      expect(Number.isInteger(value)).toBe(true);
      expect(value).toBeGreaterThanOrEqual(BIRTH_WEIGHT_GRAMS_MIN);
      expect(value).toBeLessThanOrEqual(BIRTH_WEIGHT_GRAMS_MAX);
    }
  });

  it('keeps the weight plausible for the gestational age: every premature patient weighs under 2500 g', () => {
    const premature = plan.patients.filter(
      (patient) =>
        patient.gestationalWeeksAtBirth !== null &&
        patient.gestationalWeeksAtBirth < 37,
    );
    expect(premature.length).toBeGreaterThan(0);
    for (const patient of premature) {
      expect(patient.birthWeightGrams).not.toBeNull();
      expect(patient.birthWeightGrams!).toBeLessThan(2500);
    }
  });

  it('draws no random number for the birth weight: every other value is unchanged', () => {
    expect(plan.patients[0].birthWeightGrams).toBe(3450);
    expect(plan.patients[1].birthWeightGrams).toBe(1850);
    expect(plan.patients[2].birthWeightGrams).toBeNull();
  });

  it('makes every patient a practice patient with a valid, unique RUT', () => {
    const ruts = plan.patients.map((patient) => patient.rut);
    expect(new Set(ruts).size).toBe(ruts.length);
    for (const rut of ruts) {
      const match = /^(3\d)\.(\d{3})\.(\d{3})-([\dK])$/.exec(rut);
      expect(match).not.toBeNull();
      const [, a, b, c, digit] = match!;
      expect(rutCheckDigit(`${a}${b}${c}`)).toBe(digit);
    }
    expect(
      plan.families.every((family) => family.code.startsWith('SEED-')),
    ).toBe(true);
    expect(
      plan.families.every(
        (family) => family.socialRiskLevel >= 1 && family.socialRiskLevel <= 5,
      ),
    ).toBe(true);
  });

  it('puts every family to use and links patients only to planned families', () => {
    const familyIds = new Set(plan.families.map((family) => family.id));
    for (const patient of plan.patients)
      if (patient.familyId !== null)
        expect(familyIds.has(patient.familyId)).toBe(true);
    for (const family of plan.families)
      expect(
        plan.patients.some((patient) => patient.familyId === family.id),
      ).toBe(true);
  });

  it('places appointments on the agenda grid, never two live ones in one slot', () => {
    const patientIds = new Set(plan.patients.map((patient) => patient.id));
    const taken = new Set<string>();
    for (const appointment of plan.appointments) {
      expect(plan.professionals.map(({ id }) => id)).toContain(
        appointment.professionalId,
      );
      expect(patientIds.has(appointment.patientId)).toBe(true);
      const { date, minutes } = chileWallClock(appointment.startTime);
      expect(weekdayOf(date)).toBeGreaterThanOrEqual(1);
      expect(weekdayOf(date)).toBeLessThanOrEqual(5);
      expect(minutes % 30).toBe(0);
      expect(minutes).toBeGreaterThanOrEqual(8 * 60);
      expect(minutes).toBeLessThanOrEqual(17 * 60 + 30);
      expect(
        appointment.endTime.getTime() - appointment.startTime.getTime(),
      ).toBe(30 * 60 * 1000);
      if (appointment.status === 'CANCELLED') continue;
      const slot = `${appointment.professionalId}|${appointment.startTime.toISOString()}`;
      expect(taken.has(slot)).toBe(false);
      taken.add(slot);
    }
  });

  it('records one completed encounter for each live appointment before the anchor, and none after', () => {
    const anchor = new Date(`${options.anchor}T00:00:00-03:00`).getTime();
    const expected = plan.appointments.filter(
      (appointment) =>
        appointment.status !== 'CANCELLED' &&
        appointment.startTime.getTime() < anchor,
    );
    expect(plan.appointments.some((a) => a.startTime.getTime() >= anchor)).toBe(
      true,
    );
    expect(plan.encounters.map((encounter) => encounter.appointmentId)).toEqual(
      expected.map((appointment) => appointment.id),
    );
    for (const encounter of plan.encounters) {
      const appointment = expected.find(
        (a) => a.id === encounter.appointmentId,
      )!;
      expect(encounter).toMatchObject({
        patientId: appointment.patientId,
        professionalId: appointment.professionalId,
        date: appointment.startTime,
        status: 'COMPLETED',
      });
      expect(encounter.soapSubjective.length).toBeGreaterThan(0);
      expect(encounter.soapPlan.length).toBeGreaterThan(0);
    }
  });

  it('gives every encounter the CIE-10 of its clinical case as the principal diagnosis', () => {
    expect(plan.encounters.length).toBeGreaterThan(0);
    for (const encounter of plan.encounters) {
      const chosen = CASES.find(
        (candidate) => candidate.assessment === encounter.soapAssessment,
      )!;
      const rows = plan.encounterDiagnoses.filter(
        (row) => row.encounterId === encounter.id,
      );
      const principals = rows.filter((row) => row.isPrincipal);
      expect(principals.map((row) => row.code)).toEqual([chosen.diagnosis]);
      expect(new Set(rows.map((row) => row.code)).size).toBe(rows.length);
      expect(rows.length).toBeLessThanOrEqual(2);
    }
  });

  it('gives some encounters a secondary diagnosis, never the principal again, and not all of them', () => {
    const secondary = plan.encounterDiagnoses.filter((row) => !row.isPrincipal);
    const withSecondary = new Set(secondary.map((row) => row.encounterId));
    expect(withSecondary.size).toBeGreaterThan(0);
    expect(withSecondary.size).toBeLessThan(plan.encounters.length);
    for (const row of secondary)
      expect(SECONDARY_DIAGNOSES).toContain(row.code);
    expect(plan.encounterDiagnoses.length).toBe(
      plan.encounters.length + secondary.length,
    );
  });

  it('only uses diagnoses of the catalog, and plans rows only for planned encounters', () => {
    const encounterIds = new Set(plan.encounters.map((row) => row.id));
    for (const row of plan.encounterDiagnoses) {
      expect(diagnosisByCode(row.code)).toBeDefined();
      expect(encounterIds.has(row.encounterId)).toBe(true);
    }
    for (const chosen of CASES)
      expect(diagnosisByCode(chosen.diagnosis)).toBeDefined();
    for (const code of SECONDARY_DIAGNOSES)
      expect(diagnosisByCode(code)).toBeDefined();
  });

  it('draws no random number for the diagnoses: every value after them is unchanged', () => {
    // The diagnoses are chosen by position: a draw in the encounter loop would
    // move every prescription and delivery after it. The ids and the slots come
    // from the six professionals of the seed.
    expect(plan.encounters).toHaveLength(57);
    expect(plan.prescriptions).toHaveLength(32);
    const lines = delivered(plan);
    expect(lines).toHaveLength(29);
    expect(lines.reduce((sum, line) => sum + line.quantity, 0)).toBe(707);
    expect(plan.encounters[0].soapAssessment).toBe('Crisis asmática leve');
    expect(plan.dispenses.at(-1)!.eventId).toBe(
      '69b5daa2-e7d9-5cd3-80dd-1305eeac811e',
    );
  });

  it('prescribes only after an encounter, with planned medications', () => {
    const medications = new Set(plan.medications.map((m) => m.id));
    for (const prescription of plan.prescriptions) {
      const encounter = plan.encounters.find(
        (e) =>
          e.patientId === prescription.patientId &&
          e.date.getTime() === prescription.date.getTime(),
      );
      expect(encounter).toBeDefined();
      expect(prescription.items.length).toBeGreaterThan(0);
      for (const item of prescription.items) {
        expect(medications.has(item.medicationId)).toBe(true);
        expect(item.quantity).toBeGreaterThan(0);
      }
    }
  });

  it('keeps more stock than every delivery needs, in batches valid for a year after the anchor', () => {
    const anchor = new Date(`${options.anchor}T00:00:00Z`).getTime();
    for (const medication of plan.medications) {
      const stock = plan.batches
        .filter((batch) => batch.medicationId === medication.id)
        .reduce((sum, batch) => sum + batch.stock, 0);
      const taken = delivered(plan)
        .filter(
          (line) =>
            plan.prescriptions
              .flatMap((p) => p.items)
              .find((item) => item.id === line.itemId)!.medicationId ===
            medication.id,
        )
        .reduce((sum, line) => sum + line.quantity, 0);
      expect(stock).toBeGreaterThan(taken);
    }
    for (const batch of plan.batches)
      expect(batch.expirationDate.getTime() - anchor).toBeGreaterThan(
        365 * 24 * 60 * 60 * 1000,
      );
  });

  it('dispatches whole prescriptions, delivering each item or saying why not', () => {
    // Large enough to hold prescriptions delivered only in part.
    const large = buildSeedPlan(SEED_DEFAULTS);
    const prescriptions = new Map(large.prescriptions.map((p) => [p.id, p]));
    for (const dispense of large.dispenses) {
      const { items } = prescriptions.get(dispense.prescriptionId)!;
      expect(dispense.items.map((line) => line.itemId)).toEqual(
        items.map((item) => item.id),
      );
      for (const [index, line] of dispense.items.entries())
        if (line.reason) expect(line.quantity).toBe(0);
        else expect(line.quantity).toBe(items[index].quantity);
      expect(dispense.items.some((line) => line.quantity > 0)).toBe(true);
    }
    expect(
      new Set(large.dispenses.map((dispense) => dispense.prescriptionId)).size,
    ).toBe(large.dispenses.length);
    const complete = large.dispenses.filter((dispense) =>
      dispense.items.every((line) => !line.reason),
    );
    expect(complete.length).toBeGreaterThan(0);
    expect(complete.length).toBeLessThan(large.dispenses.length);
    expect(planCounts(large).completedPrescriptions).toBe(complete.length);
    expect(
      new Set(
        large.dispenses.flatMap((dispense) =>
          dispense.items.flatMap((line) => line.reason ?? []),
        ),
      ),
    ).toEqual(new Set(['PATIENT_HAS_TREATMENT', 'PATIENT_REFUSES']));
  });

  it('caps appointments well below the free slots, so a small agenda still fits', () => {
    const crowded = buildSeedPlan({
      ...options,
      families: 1,
      patients: 6000,
    });
    // Six professionals have 10 weeks x 5 days x 20 slots each = 6000 slots.
    expect(crowded.appointments.length).toBeLessThanOrEqual(3600);
    expect(crowded.appointments.length).toBeGreaterThan(3000);
  });
});
