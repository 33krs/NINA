import { describe, expect, it } from '@jest/globals';
import { addDays } from '../../common/calendar-day';
import { supervisionCalendar } from '../supervision-calendar/supervision-calendar';
import { findDefinition, latestDefinitions } from './definitions';
import { SUPERVISION_CONTROL } from './definitions/supervision-control';
import {
  appliesTo,
  publicDefinition,
  validateAnswers,
} from './health-control-definitions';

const day = (value: string) => new Date(`${value}T00:00:00.000Z`);

describe('the supervision control definition', () => {
  it('is registered with the other controls, the newest version offered', () => {
    expect(findDefinition('supervision-control', 2)).toBe(SUPERVISION_CONTROL);
    expect(latestDefinitions().map((definition) => definition.id)).toEqual(
      expect.arrayContaining(['general-control', 'supervision-control']),
    );
  });

  it('is offered from birth to the age of 9 full years, to every sex, and has no score', () => {
    const born = day('2026-01-15');
    expect(SUPERVISION_CONTROL.score).toBeUndefined();
    expect(SUPERVISION_CONTROL.sexes).toBeUndefined();
    expect(appliesTo(SUPERVISION_CONTROL, born, day('2026-01-15'))).toBe(true);
    expect(appliesTo(SUPERVISION_CONTROL, born, day('2035-12-30'))).toBe(true);
    expect(appliesTo(SUPERVISION_CONTROL, born, day('2036-01-15'))).toBe(false);
    expect(
      appliesTo(SUPERVISION_CONTROL, born, day('2026-02-01'), 'MALE'),
    ).toBe(true);
  });

  it('asks which control, on what day and notes, and offers the controls of the calendar with its names, in its order', () => {
    const calendar = supervisionCalendar(
      { dateOfBirth: day('2026-01-15') },
      '2026-01-15',
    );
    const [control, performedOn, notes] = SUPERVISION_CONTROL.fields;

    expect(SUPERVISION_CONTROL.fields.map((field) => field.key)).toEqual([
      'control',
      'performedOn',
      'notes',
    ]);
    expect([control.type, control.required]).toEqual(['select', true]);
    expect([performedOn.type, performedOn.required]).toEqual(['date', true]);
    expect([notes.type, notes.required]).toEqual(['text', undefined]);
    expect(control.type === 'select' ? control.options : null).toEqual(
      calendar.controls.map(({ code, name }) => ({ value: code, label: name })),
    );
    expect(control.type === 'select' ? control.options : []).toHaveLength(19);
  });

  it('accepts a control with its day and refuses an unknown control or a missing day', () => {
    expect(
      validateAnswers(SUPERVISION_CONTROL, {
        control: 'CONTROL_2M',
        performedOn: '2026-03-09',
        notes: '  Sin observaciones  ',
      }),
    ).toEqual({
      answers: {
        control: 'CONTROL_2M',
        performedOn: '2026-03-09',
        notes: 'Sin observaciones',
      },
      violations: [],
    });

    const unknown = validateAnswers(SUPERVISION_CONTROL, {
      control: 'CONTROL_77Y',
      performedOn: '2026-03-09',
    });
    expect(unknown.violations.map((v) => v.field)).toEqual(['answers.control']);

    const missing = validateAnswers(SUPERVISION_CONTROL, {
      control: 'CONTROL_2M',
    });
    expect(missing.violations).toEqual([
      { field: 'answers.performedOn', message: 'performedOn is required' },
    ]);
  });

  it('does not hand the check to a client', () => {
    expect(typeof SUPERVISION_CONTROL.check).toBe('function');
    const shown = publicDefinition(SUPERVISION_CONTROL);
    expect('check' in shown).toBe(false);
    expect(JSON.parse(JSON.stringify(shown))).toMatchObject({
      id: 'supervision-control',
      version: 2,
      minAgeYears: 0,
      maxAgeYears: 9,
    });
  });
});

describe('the supervision control day check', () => {
  // Born 2026-01-15: the 2 month control runs from 2026-03-08 to 2026-03-25 in
  // period and to 2026-04-04 late; the 5 month nutritional consultation from
  // 2026-06-15 to 2026-07-14 and has no late period.
  const check = (
    control: string,
    performedOn: string,
    today: string,
    dateOfBirth = '2026-01-15',
  ) =>
    SUPERVISION_CONTROL.check?.(
      { control, performedOn },
      { dateOfBirth: day(dateOfBirth), today },
    );

  it.each([
    ['2026-03-08', '2026-04-10'],
    ['2026-03-25', '2026-04-10'],
    ['2026-03-26', '2026-04-10'],
    ['2026-04-04', '2026-04-10'],
    ['2026-03-08', '2026-03-08'],
  ])(
    'accepts the 2 month control done on %s, looked at on %s',
    (done, today) => {
      expect(check('CONTROL_2M', done, today)).toEqual([]);
    },
  );

  it.each([
    ['2026-03-07', '2026-04-10'],
    ['2026-04-05', '2026-04-10'],
    ['2026-01-20', '2026-04-10'],
  ])(
    'refuses the 2 month control done on %s, outside its periods',
    (done, today) => {
      expect(check('CONTROL_2M', done, today)).toEqual([
        {
          field: 'answers.performedOn',
          message:
            'performedOn must be from 2026-03-08 to 2026-04-04, the periods of this control',
        },
      ]);
    },
  );

  it('refuses a day after today, also inside the periods', () => {
    expect(check('CONTROL_2M', '2026-03-20', '2026-03-19')).toEqual([
      {
        field: 'answers.performedOn',
        message: 'performedOn cannot be in the future',
      },
    ]);
  });

  it('ends at the ideal period for a control the norm gives no late period', () => {
    expect(check('NUTRITION_5M', '2026-06-15', '2026-08-01')).toEqual([]);
    expect(check('NUTRITION_5M', '2026-07-14', '2026-08-01')).toEqual([]);
    expect(
      check('NUTRITION_5M', '2026-07-15', '2026-08-01')?.map((v) => v.field),
    ).toEqual(['answers.performedOn']);
  });

  it('counts the periods from the date of birth of the patient, month ends included', () => {
    // Born on January 31 the months end on shorter days (February 28): the
    // check keeps the periods the calendar answers, down to their first and last day.
    const calendar = supervisionCalendar(
      { dateOfBirth: day('2026-01-31') },
      '2026-01-31',
    );
    const two = calendar.controls.find((c) => c.code === 'CONTROL_2M');
    expect(two).toBeDefined();
    expect(
      check('CONTROL_2M', two?.periodFrom ?? '', '2026-12-01', '2026-01-31'),
    ).toEqual([]);
    expect(
      check('CONTROL_2M', two?.lateTo ?? '', '2026-12-01', '2026-01-31'),
    ).toEqual([]);
    expect(
      check(
        'CONTROL_2M',
        addDays(day(two?.lateTo ?? ''), 1),
        '2026-12-01',
        '2026-01-31',
      ),
    ).toHaveLength(1);
  });
});
