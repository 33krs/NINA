import { describe, expect, it } from '@jest/globals';
import {
  supervisionCalendar,
  type SupervisionControl,
} from './supervision-calendar';

const born = (day: string) => ({
  dateOfBirth: new Date(`${day}T00:00:00.000Z`),
});
const find = (controls: SupervisionControl[], code: string) =>
  controls.find((control) => control.code === code);
const calendar = (dateOfBirth: string, today: string) =>
  supervisionCalendar(born(dateOfBirth), today);
const statusOf = (dateOfBirth: string, today: string, code: string) =>
  find(calendar(dateOfBirth, today).controls, code)?.status;

describe('supervisionCalendar: the controls', () => {
  it('lists the 19 controls and consultations of the norm in age order, with the names of its Figura III-3', () => {
    const { applies, controls } = calendar('2026-01-15', '2026-01-15');

    expect(applies).toBe(true);
    expect(controls.map((control) => [control.code, control.name])).toEqual([
      ['CONTROL_DYAD', 'Control de salud de la díada'],
      ['CONTROL_1M', 'Control de salud infantil del primer mes'],
      ['CONTROL_2M', 'Control de salud infantil de los 2 meses'],
      ['CONTROL_3M', 'Control de salud infantil de los 3 meses'],
      ['CONTROL_4M', 'Control de salud infantil de los 4 meses'],
      ['NUTRITION_5M', 'Consulta nutricional de los 5 meses'],
      ['CONTROL_6M', 'Control de salud infantil de los 6 meses'],
      [
        'CONTROL_8M',
        'Control de salud infantil de los 8 meses + evaluación del DSM',
      ],
      ['CONTROL_12M', 'Control de salud infantil de los 12 meses'],
      [
        'CONTROL_18M',
        'Control de salud infantil de los 18 meses + evaluación del DSM',
      ],
      ['CONTROL_2Y', 'Control de salud infantil de los 2 años'],
      [
        'CONTROL_3Y',
        'Control de salud infantil de los 3 años + evaluación del DSM',
      ],
      ['NUTRITION_3Y6M', 'Consulta nutricional de los 3 años y 6 meses'],
      ['CONTROL_4Y', 'Control de salud infantil de los 4 años'],
      ['CONTROL_5Y', 'Control de salud infantil de los 5 años'],
      ['CONTROL_6Y', 'Control de salud infantil de los 6 años'],
      ['CONTROL_7Y', 'Control de salud infantil de los 7 años'],
      ['CONTROL_8Y', 'Control de salud infantil de los 8 años'],
      ['CONTROL_9Y', 'Control de salud infantil de los 9 años'],
    ]);
    expect(
      controls
        .filter((control) => control.kind === 'NUTRITION')
        .map((c) => c.code),
    ).toEqual(['NUTRITION_5M', 'NUTRITION_3Y6M']);
    expect(new Set(controls.map((control) => control.code)).size).toBe(19);
  });

  it('keeps the periods of the norm, counted from the date of birth (born 2026-01-15)', () => {
    const { controls } = calendar('2026-01-15', '2026-01-15');
    const periods = (code: string) => {
      const control = find(controls, code);
      return [control?.periodFrom, control?.periodTo, control?.lateTo];
    };

    // "Antes de los 10 días de vida" / "Entre 11 a 28 días de vida"
    expect(periods('CONTROL_DYAD')).toEqual([
      '2026-01-15',
      '2026-01-24',
      '2026-02-12',
    ]);
    // "28 días a 1 mes 5 días" / "1 mes 6 días a 1 mes 20 días"
    expect(periods('CONTROL_1M')).toEqual([
      '2026-02-12',
      '2026-02-20',
      '2026-03-07',
    ]);
    // "1 mes 21 días - 2 meses 10 días" / "2 meses 11 días - 2 meses 20 días"
    expect(periods('CONTROL_2M')).toEqual([
      '2026-03-08',
      '2026-03-25',
      '2026-04-04',
    ]);
    // "5 meses a 5 meses 29 días": one period, no late one
    expect(periods('NUTRITION_5M')).toEqual(['2026-06-15', '2026-07-14', null]);
    // "11 meses 21 días - 12 meses 29 días" / "13 meses - 17 meses 20 días"
    expect(periods('CONTROL_12M')).toEqual([
      '2027-01-05',
      '2027-02-13',
      '2027-07-05',
    ]);
    // "42 a 47 meses (3 años 6 meses - 3 años 11 meses y 29 días)"
    expect(periods('NUTRITION_3Y6M')).toEqual([
      '2029-07-15',
      '2030-01-13',
      null,
    ]);
    // "5 años - 5 años 11 meses 29 días": one period
    expect(periods('CONTROL_5Y')).toEqual(['2031-01-15', '2032-01-13', null]);
    expect(periods('CONTROL_9Y')).toEqual(['2035-01-15', '2036-01-13', null]);
  });

  it('adds the months first, ending on a shorter month, and then the days', () => {
    // Born on a 31st: 1 month is February 28 and 2 months is March 31.
    const { controls } = calendar('2026-01-31', '2026-01-31');
    const two = find(controls, 'CONTROL_2M');
    expect([two?.periodFrom, two?.periodTo, two?.lateTo]).toEqual([
      '2026-03-21',
      '2026-04-10',
      '2026-04-20',
    ]);
    // Born on a leap day: 12 months is February 28 of a year without it.
    const twelve = find(
      calendar('2024-02-29', '2024-02-29').controls,
      'CONTROL_12M',
    );
    expect([twelve?.periodFrom, twelve?.periodTo]).toEqual([
      '2025-02-19',
      '2025-03-29',
    ]);
  });
});

describe('supervisionCalendar: the states', () => {
  // Born 2026-01-15: the 2 month control is in period from 2026-03-08 to
  // 2026-03-25 and late from 2026-03-26 to 2026-04-04.
  it.each([
    ['2026-03-07', 'UPCOMING'],
    ['2026-03-08', 'IN_PERIOD'],
    ['2026-03-25', 'IN_PERIOD'],
    ['2026-03-26', 'LATE'],
    ['2026-04-04', 'LATE'],
    ['2026-04-05', 'CLOSED'],
  ])('the 2 month control on %s is %s', (today, expected) => {
    expect(statusOf('2026-01-15', today, 'CONTROL_2M')).toBe(expected);
  });

  it('counts the 10th day of life as late for the dyad control: the norm leaves it in neither period', () => {
    expect(statusOf('2026-01-15', '2026-01-14', 'CONTROL_DYAD')).toBe(
      'UPCOMING',
    );
    expect(statusOf('2026-01-15', '2026-01-15', 'CONTROL_DYAD')).toBe(
      'IN_PERIOD',
    );
    expect(statusOf('2026-01-15', '2026-01-24', 'CONTROL_DYAD')).toBe(
      'IN_PERIOD',
    );
    expect(statusOf('2026-01-15', '2026-01-25', 'CONTROL_DYAD')).toBe('LATE');
    expect(statusOf('2026-01-15', '2026-02-12', 'CONTROL_DYAD')).toBe('LATE');
    expect(statusOf('2026-01-15', '2026-02-13', 'CONTROL_DYAD')).toBe('CLOSED');
  });

  it('never says late for a control the norm gives one period: it is in period, then closed', () => {
    expect(statusOf('2026-01-15', '2026-06-14', 'NUTRITION_5M')).toBe(
      'UPCOMING',
    );
    expect(statusOf('2026-01-15', '2026-06-15', 'NUTRITION_5M')).toBe(
      'IN_PERIOD',
    );
    expect(statusOf('2026-01-15', '2026-07-14', 'NUTRITION_5M')).toBe(
      'IN_PERIOD',
    );
    expect(statusOf('2026-01-15', '2026-07-15', 'NUTRITION_5M')).toBe('CLOSED');
    expect(statusOf('2026-01-15', '2031-06-01', 'CONTROL_5Y')).toBe(
      'IN_PERIOD',
    );
  });

  it('starts the late period the day after the ideal one ends, even where the norm counts 30-day months', () => {
    // The 12 month control ends in period on 2027-02-13; the norm's "13 meses"
    // would be 2027-02-15, which would leave 2027-02-14 in neither period.
    expect(statusOf('2026-01-15', '2027-02-13', 'CONTROL_12M')).toBe(
      'IN_PERIOD',
    );
    expect(statusOf('2026-01-15', '2027-02-14', 'CONTROL_12M')).toBe('LATE');
    expect(statusOf('2026-01-15', '2027-07-05', 'CONTROL_12M')).toBe('LATE');
    expect(statusOf('2026-01-15', '2027-07-06', 'CONTROL_12M')).toBe('CLOSED');
  });

  it('reads a baby on the day of birth: the dyad control corresponds and everything else is upcoming', () => {
    const { controls } = calendar('2026-01-15', '2026-01-15');
    expect(find(controls, 'CONTROL_DYAD')?.status).toBe('IN_PERIOD');
    expect(
      controls
        .filter((c) => c.code !== 'CONTROL_DYAD')
        .every((c) => c.status === 'UPCOMING'),
    ).toBe(true);
  });

  it('says what corresponds at 12 months and 5 days: the control of its age, the earlier ones closed and the later ones upcoming', () => {
    // 2027-01-20 is 12 months and 5 days old.
    const { controls } = calendar('2026-01-15', '2027-01-20');
    const states = Object.fromEntries(controls.map((c) => [c.code, c.status]));
    expect(states).toMatchObject({
      CONTROL_DYAD: 'CLOSED',
      CONTROL_6M: 'CLOSED',
      CONTROL_8M: 'CLOSED',
      CONTROL_12M: 'IN_PERIOD',
      CONTROL_18M: 'UPCOMING',
      CONTROL_2Y: 'UPCOMING',
      CONTROL_9Y: 'UPCOMING',
    });
  });

  it('derives every state from the periods it answers, on every day of 10 years', () => {
    const start = Date.parse('2026-01-15T00:00:00Z');
    for (let offset = -2; offset <= 3660; offset += 1) {
      const today = new Date(start + offset * 864e5).toISOString().slice(0, 10);
      const { applies, controls } = calendar('2026-01-15', today);
      if (!applies) {
        expect(controls).toEqual([]);
        continue;
      }
      for (const control of controls) {
        const expected =
          today < control.periodFrom
            ? 'UPCOMING'
            : today <= control.periodTo
              ? 'IN_PERIOD'
              : control.lateTo !== null && today <= control.lateTo
                ? 'LATE'
                : 'CLOSED';
        if (control.status !== expected)
          throw new Error(
            `${control.code} on ${today}: ${control.status} not ${expected}`,
          );
      }
    }
  });
});

describe('supervisionCalendar: when it applies', () => {
  it('stops applying the day after the last period of the norm, 9 years 11 months 29 days', () => {
    // Born 2026-01-15: 9 years 11 months is 2035-12-15 and its 29th day 2036-01-13.
    const last = calendar('2026-01-15', '2036-01-13');
    expect(last.applies).toBe(true);
    expect(find(last.controls, 'CONTROL_9Y')?.status).toBe('IN_PERIOD');

    expect(calendar('2026-01-15', '2036-01-14')).toEqual({
      applies: false,
      controls: [],
    });
    expect(calendar('2026-01-15', '2040-06-01')).toEqual({
      applies: false,
      controls: [],
    });
  });

  it('answers one exact control, with every field', () => {
    expect(
      find(calendar('2026-01-15', '2026-03-10').controls, 'CONTROL_2M'),
    ).toEqual({
      code: 'CONTROL_2M',
      name: 'Control de salud infantil de los 2 meses',
      kind: 'CONTROL',
      periodFrom: '2026-03-08',
      periodTo: '2026-03-25',
      lateTo: '2026-04-04',
      status: 'IN_PERIOD',
    });
  });
});
