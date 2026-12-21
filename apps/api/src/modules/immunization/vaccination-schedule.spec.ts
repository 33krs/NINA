import { describe, expect, it } from '@jest/globals';
import {
  VACCINATION_SCHEDULE_UNTIL_MONTHS,
  vaccinationSchedule,
} from './vaccination-schedule';

const born = (
  day: string,
  weeks: number | null = 40,
  grams: number | null = null,
) => ({
  dateOfBirth: new Date(`${day}T00:00:00.000Z`),
  gestationalWeeksAtBirth: weeks,
  birthWeightGrams: grams,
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
      status: 'LAPSED',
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

describe('vaccinationSchedule: the birth weight of the BCG', () => {
  // Born 2026-01-15, so the first birthday is 2027-01-15.
  const bcg = (
    grams: number | null,
    today: string,
    registrations: Array<ReturnType<typeof shot>> = [],
  ) =>
    find(
      vaccinationSchedule(born('2026-01-15', 40, grams), registrations, today),
      'BCG',
      1,
    );

  it('defers the BCG of a patient under 2000 g while they are under a year old, whatever the day', () => {
    for (const today of [
      '2026-01-15',
      '2026-02-15',
      '2026-03-20',
      '2027-01-14',
    ])
      expect(bcg(1999, today)?.status).toBe('DEFERRED');
    expect(bcg(1200, '2026-01-15')).toEqual({
      code: 'BCG',
      name: 'BCG',
      dose: 1,
      ageMonths: 0,
      dueOn: '2026-01-15',
      status: 'DEFERRED',
      administeredOn: null,
    });
  });

  it('does not defer it at 2000 g or more, nor when the weight is not recorded', () => {
    for (const grams of [2000, 2001, 3400, null]) {
      expect(bcg(grams, '2026-01-15')?.status).toBe('DUE');
      expect(bcg(grams, '2026-03-20')?.status).toBe('OVERDUE');
    }
  });

  it('goes back to the usual rules from the first birthday', () => {
    expect(bcg(1500, '2027-01-14')?.status).toBe('DEFERRED');
    expect(bcg(1500, '2027-01-15')?.status).toBe('OVERDUE');
    expect(bcg(1500, '2030-01-01')?.status).toBe('OVERDUE');
  });

  it('ends the first year on the last day of a shorter month', () => {
    // Born on a leap day: the first birthday is 2025-02-28.
    const at = (today: string) =>
      find(
        vaccinationSchedule(born('2024-02-29', 40, 1800), [], today),
        'BCG',
        1,
      )?.status;
    expect(at('2025-02-27')).toBe('DEFERRED');
    expect(at('2025-02-28')).toBe('OVERDUE');
  });

  it('is done when it is registered, whatever the weight and the age', () => {
    expect(bcg(1200, '2026-02-01', [shot('BCG', '2026-01-28')])).toMatchObject({
      status: 'DONE',
      administeredOn: '2026-01-28',
    });
    expect(bcg(1200, '2027-03-01', [shot('bcg', '2026-03-01')])).toMatchObject({
      status: 'DONE',
      administeredOn: '2026-03-01',
    });
  });

  it('changes nothing else: every other dose and field is the one of a patient of usual weight', () => {
    const registrations = [shot('HEXAVALENT', '2026-03-16')];
    const light = vaccinationSchedule(
      born('2026-01-15', 40, 1200),
      registrations,
      '2026-05-01',
    );
    const usual = vaccinationSchedule(
      born('2026-01-15', 40, 3300),
      registrations,
      '2026-05-01',
    );

    expect({ ...light, doses: [] }).toEqual({ ...usual, doses: [] });
    expect(light.doses.filter((dose) => dose.code !== 'BCG')).toEqual(
      usual.doses.filter((dose) => dose.code !== 'BCG'),
    );
    expect(dosesOf(light)).toEqual(dosesOf(usual));
  });

  it('does not tie the hepatitis B at birth to the weight: its window is the same under 2000 g', () => {
    const hepB = (grams: number | null, today: string) =>
      find(
        vaccinationSchedule(born('2026-01-15', 40, grams), [], today),
        'HEPB',
        1,
      )?.status;
    for (const grams of [1200, 1999, 2000, null]) {
      expect(hepB(grams, '2026-01-15')).toBe('DUE');
      expect(hepB(grams, '2026-01-22')).toBe('DUE');
      expect(hepB(grams, '2026-01-23')).toBe('LAPSED');
      expect(hepB(grams, '2026-03-20')).toBe('LAPSED');
    }
  });

  it('defers the BCG of a premature patient too, and keeps its extra pneumococcal dose', () => {
    const schedule = vaccinationSchedule(
      born('2026-01-15', 30, 1400),
      [],
      '2026-04-15',
    );

    expect(schedule.premature).toBe(true);
    expect(find(schedule, 'BCG', 1)?.status).toBe('DEFERRED');
    expect(find(schedule, 'PCV', 3)).toMatchObject({ ageMonths: 6 });
    expect(schedule.doses).toHaveLength(19);
    expect(
      find(
        vaccinationSchedule(born('2026-01-15', 30, 2500), [], '2026-04-15'),
        'BCG',
        1,
      )?.status,
    ).toBe('OVERDUE');
  });
});

describe('vaccinationSchedule: the window of the hepatitis B at birth', () => {
  // Born 2026-01-15: the 7th day after birth is 2026-01-22.
  const hepB = (
    today: string,
    registrations: Array<ReturnType<typeof shot>> = [],
    day = '2026-01-15',
  ) => find(vaccinationSchedule(born(day), registrations, today), 'HEPB', 1);

  it('is due from birth up to and including the 7th day, and lapsed after it', () => {
    expect(hepB('2026-01-14')?.status).toBe('UPCOMING');
    for (const today of ['2026-01-15', '2026-01-18', '2026-01-22'])
      expect(hepB(today)?.status).toBe('DUE');
    for (const today of [
      '2026-01-23',
      '2026-02-20',
      '2027-01-15',
      '2031-01-01',
    ])
      expect(hepB(today)?.status).toBe('LAPSED');
    expect(hepB('2026-01-23')).toEqual({
      code: 'HEPB',
      name: 'Hepatitis B',
      dose: 1,
      ageMonths: 0,
      dueOn: '2026-01-15',
      status: 'LAPSED',
      administeredOn: null,
    });
  });

  it('counts days, not months: the 7th day crosses a month and a leap day', () => {
    // Born 2026-01-31: day 7 is 2026-02-07.
    expect(hepB('2026-02-07', [], '2026-01-31')?.status).toBe('DUE');
    expect(hepB('2026-02-08', [], '2026-01-31')?.status).toBe('LAPSED');
    // Born 2024-02-25 (a leap year): day 7 is 2024-03-03.
    expect(hepB('2024-03-03', [], '2024-02-25')?.status).toBe('DUE');
    expect(hepB('2024-03-04', [], '2024-02-25')?.status).toBe('LAPSED');
    // Born 2025-02-25 (not a leap year): day 7 is 2025-03-04.
    expect(hepB('2025-03-04', [], '2025-02-25')?.status).toBe('DUE');
    expect(hepB('2025-03-05', [], '2025-02-25')?.status).toBe('LAPSED');
  });

  it('is done when it is registered, whatever the day it was given or read', () => {
    expect(hepB('2026-01-20', [shot('HEPB', '2026-01-16')])).toMatchObject({
      status: 'DONE',
      administeredOn: '2026-01-16',
    });
    // Given late, after its window: the registration still counts.
    expect(hepB('2026-03-01', [shot(' hepb ', '2026-02-20')])).toMatchObject({
      status: 'DONE',
      administeredOn: '2026-02-20',
    });
  });

  it('changes nothing else: the hexavalent that carries the hepatitis B and every other dose stay as they were', () => {
    const at = (today: string) =>
      vaccinationSchedule(born('2026-01-15'), [], today);

    expect(find(at('2026-03-20'), 'HEXAVALENT', 1)?.status).toBe('DUE');
    expect(find(at('2026-04-20'), 'HEXAVALENT', 1)?.status).toBe('OVERDUE');
    expect(find(at('2026-04-20'), 'BCG', 1)?.status).toBe('OVERDUE');
    expect(
      at('2026-04-20').doses.filter((dose) => dose.code === 'HEPB'),
    ).toHaveLength(1);
    // Neither the weight nor prematurity moves its window.
    expect(
      find(
        vaccinationSchedule(born('2026-01-15', 30, 1400), [], '2026-01-23'),
        'HEPB',
        1,
      )?.status,
    ).toBe('LAPSED');
  });
});
