import { describe, expect, it } from '@jest/globals';
import {
  VACCINATION_SCHEDULE_UNTIL_MONTHS,
  vaccinationSchedule,
} from './vaccination-schedule';

const born = (day: string, weeks: number | null = 40) => ({
  dateOfBirth: new Date(`${day}T00:00:00.000Z`),
  gestationalWeeksAtBirth: weeks,
});
const shot = (vaccineCode: string, dateAdministered: string) => ({
  vaccineCode,
  dateAdministered,
});
const dosesOf = (schedule: ReturnType<typeof vaccinationSchedule>) =>
  schedule.doses.map(
    ({ code, dose, ageMonths }) => `${code}#${dose}@${ageMonths}`,
  );
const find = (
  schedule: ReturnType<typeof vaccinationSchedule>,
  code: string,
  dose: number,
) => schedule.doses.find((d) => d.code === code && d.dose === dose);

describe('vaccinationSchedule: the calendar', () => {
  it('lists the doses of a patient born at term, from birth to 36 months, in age order', () => {
    const schedule = vaccinationSchedule(born('2026-01-15'), [], '2026-01-15');

    expect(schedule.applies).toBe(true);
    expect(schedule.premature).toBe(false);
    expect(dosesOf(schedule)).toEqual([
      'BCG#1@0',
      'HEPB#1@0',
      'HEXAVALENT#1@2',
      'PCV#1@2',
      'MENB#1@2',
      'HEXAVALENT#2@4',
      'PCV#2@4',
      'MENB#2@4',
      'HEXAVALENT#3@6',
      'PCV#3@12',
      'MENACWY#1@12',
      'MMR#1@12',
      'HEXAVALENT#4@18',
      'MENB#3@18',
      'HEPA#1@18',
      'VARICELLA#1@18',
      'MMR#2@36',
      'VARICELLA#2@36',
    ]);
  });

  it('names each vaccine in Spanish and gives the due date of each dose', () => {
    const schedule = vaccinationSchedule(born('2026-01-15'), [], '2026-01-15');

    expect(find(schedule, 'HEXAVALENT', 1)).toMatchObject({
      name: 'Hexavalente',
      ageMonths: 2,
      dueOn: '2026-03-15',
    });
    expect(find(schedule, 'MMR', 2)).toMatchObject({
      name: 'Tres Vírica',
      dueOn: '2029-01-15',
    });
  });

  it('ends a month on the last day of a shorter one', () => {
    const fromTheThirtyFirst = vaccinationSchedule(
      born('2026-01-31'),
      [],
      '2026-01-31',
    );
    expect(find(fromTheThirtyFirst, 'HEXAVALENT', 1)?.dueOn).toBe('2026-03-31');
    expect(find(fromTheThirtyFirst, 'HEXAVALENT', 2)?.dueOn).toBe('2026-05-31');
    const inDecember = vaccinationSchedule(
      born('2025-12-31'),
      [],
      '2025-12-31',
    );
    expect(find(inDecember, 'HEXAVALENT', 1)?.dueOn).toBe('2026-02-28');
    const leap = vaccinationSchedule(born('2023-12-31'), [], '2023-12-31');
    expect(find(leap, 'HEXAVALENT', 1)?.dueOn).toBe('2024-02-29');
  });
});

describe('vaccinationSchedule: prematurity', () => {
  it('adds the pneumococcal dose at 6 months and makes the one at 12 months the fourth, under 37 weeks', () => {
    const schedule = vaccinationSchedule(
      born('2026-01-15', 36),
      [],
      '2026-01-15',
    );

    expect(schedule.premature).toBe(true);
    expect(dosesOf(schedule).filter((dose) => dose.startsWith('PCV'))).toEqual([
      'PCV#1@2',
      'PCV#2@4',
      'PCV#3@6',
      'PCV#4@12',
    ]);
    expect(schedule.doses).toHaveLength(19);
  });

  it('keeps the term calendar at 37 weeks, with no gestational age, and for any term birth', () => {
    for (const weeks of [37, 40, 42, null]) {
      const schedule = vaccinationSchedule(
        born('2026-01-15', weeks),
        [],
        '2026-01-15',
      );
      expect(schedule.premature).toBe(false);
      expect(schedule.doses).toHaveLength(18);
    }
  });

  it('counts every age from birth: the corrected age moves nothing', () => {
    const early = vaccinationSchedule(born('2026-01-15', 28), [], '2026-01-15');
    const term = vaccinationSchedule(born('2026-01-15', 40), [], '2026-01-15');

    for (const dose of term.doses)
      expect(
        early.doses.find(
          (d) => d.code === dose.code && d.ageMonths === dose.ageMonths,
        )?.dueOn,
      ).toBe(dose.dueOn);
  });
});

describe('vaccinationSchedule: the status of a dose', () => {
  const at = (today: string) =>
    find(vaccinationSchedule(born('2026-01-15'), [], today), 'HEXAVALENT', 1)
      ?.status;

  it('is upcoming before the due date, due from it, and overdue from one month after', () => {
    expect(at('2026-03-14')).toBe('UPCOMING');
    expect(at('2026-03-15')).toBe('DUE');
    expect(at('2026-04-14')).toBe('DUE');
    expect(at('2026-04-15')).toBe('OVERDUE');
    expect(at('2030-01-01')).toBe('OVERDUE');
  });

  it('makes the birth doses due on the day of birth', () => {
    const schedule = vaccinationSchedule(born('2026-01-15'), [], '2026-01-15');

    expect(find(schedule, 'BCG', 1)?.status).toBe('DUE');
    expect(find(schedule, 'HEPB', 1)?.status).toBe('DUE');
    expect(find(schedule, 'HEXAVALENT', 1)?.status).toBe('UPCOMING');
  });

  it('leaves every dose upcoming for a date of birth in the future', () => {
    const schedule = vaccinationSchedule(born('2026-06-01'), [], '2026-01-15');

    expect(schedule.doses.every((dose) => dose.status === 'UPCOMING')).toBe(
      true,
    );
  });
});

describe('vaccinationSchedule: the registrations', () => {
  it('marks a dose done with the day it was given, even one given before its due date', () => {
    const schedule = vaccinationSchedule(
      born('2026-01-15'),
      [shot('BCG', '2026-01-16'), shot('HEXAVALENT', '2026-02-20')],
      '2026-02-25',
    );

    expect(find(schedule, 'BCG', 1)).toMatchObject({
      status: 'DONE',
      administeredOn: '2026-01-16',
    });
    expect(find(schedule, 'HEXAVALENT', 1)).toMatchObject({
      status: 'DONE',
      administeredOn: '2026-02-20',
    });
    expect(find(schedule, 'HEPB', 1)).toMatchObject({
      status: 'OVERDUE',
      administeredOn: null,
    });
  });

  it('matches the code ignoring case and surrounding spaces', () => {
    const schedule = vaccinationSchedule(
      born('2026-01-15'),
      [shot(' bcg ', '2026-01-16'), shot('Hexavalent', '2026-03-16')],
      '2026-03-20',
    );

    expect(find(schedule, 'BCG', 1)?.status).toBe('DONE');
    expect(find(schedule, 'HEXAVALENT', 1)?.status).toBe('DONE');
  });

  it('covers the doses of a code in the order of its registrations, whatever the order they come in', () => {
    const schedule = vaccinationSchedule(
      born('2026-01-15'),
      [
        shot('HEXAVALENT', '2026-07-20'),
        shot('HEXAVALENT', '2026-03-16'),
        shot('HEXAVALENT', '2026-05-18'),
      ],
      '2026-08-01',
    );

    expect(find(schedule, 'HEXAVALENT', 1)?.administeredOn).toBe('2026-03-16');
    expect(find(schedule, 'HEXAVALENT', 2)?.administeredOn).toBe('2026-05-18');
    expect(find(schedule, 'HEXAVALENT', 3)?.administeredOn).toBe('2026-07-20');
    expect(find(schedule, 'HEXAVALENT', 4)?.status).toBe('UPCOMING');
  });

  it('ignores a code that is not in the calendar and the registrations beyond its doses', () => {
    const schedule = vaccinationSchedule(
      born('2026-01-15'),
      [
        shot('practice-vaccine', '2026-01-16'),
        shot('BCG', '2026-01-16'),
        shot('BCG', '2026-02-16'),
      ],
      '2026-02-20',
    );

    expect(schedule.doses).toHaveLength(18);
    expect(find(schedule, 'BCG', 1)?.administeredOn).toBe('2026-01-16');
    expect(schedule.doses.filter((dose) => dose.code === 'BCG')).toHaveLength(
      1,
    );
  });

  it('numbers the pneumococcal doses of a premature patient so the third registration covers the one at 6 months', () => {
    const registrations = [
      shot('PCV', '2026-03-16'),
      shot('PCV', '2026-05-16'),
      shot('PCV', '2026-07-16'),
    ];
    const premature = vaccinationSchedule(
      born('2026-01-15', 33),
      registrations,
      '2026-08-01',
    );
    const term = vaccinationSchedule(
      born('2026-01-15', 39),
      registrations,
      '2026-08-01',
    );

    expect(find(premature, 'PCV', 3)).toMatchObject({
      ageMonths: 6,
      status: 'DONE',
    });
    expect(find(premature, 'PCV', 4)).toMatchObject({
      ageMonths: 12,
      status: 'UPCOMING',
    });
    expect(find(term, 'PCV', 3)).toMatchObject({
      ageMonths: 12,
      status: 'DONE',
    });
  });
});

describe('vaccinationSchedule: who it applies to', () => {
  it('stops applying at 6 years, where the doses that are not modeled begin', () => {
    expect(VACCINATION_SCHEDULE_UNTIL_MONTHS).toBe(72);
    const almost = vaccinationSchedule(born('2020-01-15'), [], '2026-01-14');
    const reached = vaccinationSchedule(born('2020-01-15'), [], '2026-01-15');

    expect(almost.applies).toBe(true);
    expect(almost.doses).toHaveLength(18);
    expect(reached).toEqual({ applies: false, premature: false, doses: [] });
  });

  it('reports a premature adult as not applying, with its prematurity', () => {
    expect(
      vaccinationSchedule(born('1990-01-15', 30), [], '2026-01-15'),
    ).toEqual({ applies: false, premature: true, doses: [] });
  });
});
