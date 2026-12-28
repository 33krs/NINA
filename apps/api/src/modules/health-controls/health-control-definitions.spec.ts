import { describe, expect, it } from '@jest/globals';
import {
  ageInYears,
  appliesTo,
  publicDefinition,
  scoreOf,
  validateAnswers,
  type HealthControlDefinition,
} from './health-control-definitions';
import {
  HEALTH_CONTROL_DEFINITIONS,
  findDefinition,
  latestDefinitions,
} from './definitions';
import { GENERAL_CONTROL } from './definitions/general-control';
import { PRACTICE_ADULT_CONTROL } from './definitions/practice-adult';
import { SUPERVISION_CONTROL } from './definitions/supervision-control';
import { CONTROL_CHOICES } from '../supervision-calendar/supervision-calendar';

/** One field of every type, to test the engine apart from any real control. */
const SAMPLE: HealthControlDefinition = {
  id: 'sample',
  version: 1,
  title: 'Sample',
  description: 'Every field type',
  minAgeYears: 18,
  maxAgeYears: 64,
  fields: [
    { key: 'seenOn', label: 'Seen on', type: 'date' },
    { key: 'smoker', label: 'Smoker', type: 'boolean', required: true },
    {
      key: 'waistCm',
      label: 'Waist',
      type: 'number',
      min: 40,
      max: 200,
      decimals: 1,
      unit: 'cm',
    },
    {
      key: 'activity',
      label: 'Activity',
      type: 'select',
      required: true,
      options: [
        { value: 'NONE', label: 'None' },
        { value: 'REGULAR', label: 'Regular' },
      ],
    },
    {
      key: 'symptoms',
      label: 'Symptoms',
      type: 'multiselect',
      options: [
        { value: 'A', label: 'A' },
        { value: 'B', label: 'B' },
      ],
    },
    { key: 'notes', label: 'Notes', type: 'text', maxLength: 10 },
  ],
  score: {
    label: 'Points',
    compute: (answers) =>
      (answers.smoker === true ? 2 : 0) +
      ((answers.symptoms as string[] | undefined)?.length ?? 0),
    results: [
      { min: 0, code: 'LOW', label: 'Low' },
      { min: 2, code: 'HIGH', label: 'High' },
    ],
  },
};

const fieldsOf = (answers: unknown) =>
  validateAnswers(SAMPLE, answers).violations.map(
    (violation) => violation.field,
  );

describe('validateAnswers', () => {
  it('accepts a complete set of answers and keeps them as given', () => {
    const answers = {
      seenOn: '2026-12-16',
      smoker: false,
      waistCm: 88.5,
      activity: 'REGULAR',
      symptoms: ['A', 'B'],
      notes: 'ok',
    };

    expect(validateAnswers(SAMPLE, answers)).toEqual({
      answers,
      violations: [],
    });
  });

  it('drops absent optional answers: missing, null, empty text or empty list', () => {
    const result = validateAnswers(SAMPLE, {
      smoker: true,
      activity: 'NONE',
      seenOn: null,
      symptoms: [],
      notes: '   ',
    });

    expect(result).toEqual({
      answers: { smoker: true, activity: 'NONE' },
      violations: [],
    });
  });

  it('trims free text before storing it', () => {
    expect(
      validateAnswers(SAMPLE, {
        smoker: true,
        activity: 'NONE',
        notes: '  hola  ',
      }).answers.notes,
    ).toBe('hola');
  });

  it('requires the required fields', () => {
    expect(fieldsOf({})).toEqual(['answers.smoker', 'answers.activity']);
  });

  it('refuses answers that are not an object', () => {
    for (const answers of [null, [], 'x', 3])
      expect(fieldsOf(answers)).toEqual(['answers']);
  });

  it('refuses a key that is not a field of the control', () => {
    expect(fieldsOf({ smoker: true, activity: 'NONE', extra: 1 })).toEqual([
      'answers.extra',
    ]);
  });

  it('refuses a date that is not a calendar day in YYYY-MM-DD', () => {
    for (const seenOn of ['2026-02-30', '16-12-2026', '2026-12-16T00:00', 7])
      expect(fieldsOf({ smoker: true, activity: 'NONE', seenOn })).toEqual([
        'answers.seenOn',
      ]);
  });

  it('refuses a yes/no answer that is not a boolean', () => {
    expect(fieldsOf({ smoker: 'yes', activity: 'NONE' })).toEqual([
      'answers.smoker',
    ]);
  });

  it('refuses a number out of range, with too many decimals or not a number', () => {
    for (const waistCm of [39.9, 200.1, 88.55, '88', Number.NaN])
      expect(fieldsOf({ smoker: true, activity: 'NONE', waistCm })).toEqual([
        'answers.waistCm',
      ]);
  });

  it('refuses a choice that is not one of the options', () => {
    expect(fieldsOf({ smoker: true, activity: 'SOME' })).toEqual([
      'answers.activity',
    ]);
  });

  it('refuses a multiple choice with an unknown, repeated or non-text option', () => {
    for (const symptoms of [['C'], ['A', 'A'], [1], 'A'])
      expect(fieldsOf({ smoker: true, activity: 'NONE', symptoms })).toEqual([
        'answers.symptoms',
      ]);
  });

  it('refuses free text over its length or not text', () => {
    for (const notes of ['x'.repeat(11), 5])
      expect(fieldsOf({ smoker: true, activity: 'NONE', notes })).toEqual([
        'answers.notes',
      ]);
  });

  it('requires at least one option in a required multiple choice', () => {
    const definition: HealthControlDefinition = {
      ...SAMPLE,
      fields: [{ ...SAMPLE.fields[4], required: true }],
      score: undefined,
    };

    expect(
      validateAnswers(definition, { symptoms: [] }).violations.map(
        (violation) => violation.field,
      ),
    ).toEqual(['answers.symptoms']);
  });
});

describe('scoreOf', () => {
  it('computes the score and picks the highest result band it reaches', () => {
    expect(scoreOf(SAMPLE, { smoker: false, symptoms: ['A'] })).toEqual({
      label: 'Points',
      value: 1,
      code: 'LOW',
      result: 'Low',
    });
    expect(scoreOf(SAMPLE, { smoker: true })).toEqual({
      label: 'Points',
      value: 2,
      code: 'HIGH',
      result: 'High',
    });
  });

  it('is null for a control without a score', () => {
    expect(scoreOf({ ...SAMPLE, score: undefined }, {})).toBeNull();
  });
});

describe('age and applicability', () => {
  const today = new Date('2026-12-16T12:00:00.000Z');

  it('counts full years, the birthday itself included', () => {
    expect(ageInYears(new Date('2008-12-16T00:00:00.000Z'), today)).toBe(18);
    expect(ageInYears(new Date('2008-12-17T00:00:00.000Z'), today)).toBe(17);
  });

  it('offers a control only inside its age range', () => {
    expect(appliesTo(SAMPLE, new Date('2008-12-17T00:00:00.000Z'), today)).toBe(
      false,
    );
    expect(appliesTo(SAMPLE, new Date('2008-12-16T00:00:00.000Z'), today)).toBe(
      true,
    );
    expect(appliesTo(SAMPLE, new Date('1961-12-17T00:00:00.000Z'), today)).toBe(
      true,
    );
    expect(appliesTo(SAMPLE, new Date('1961-12-16T00:00:00.000Z'), today)).toBe(
      false,
    );
  });
});

describe('sex', () => {
  const today = new Date('2026-12-16T12:00:00.000Z');
  const adult = new Date('1990-01-01T00:00:00.000Z');
  const womenOnly: HealthControlDefinition = {
    ...SAMPLE,
    sexes: ['FEMALE'],
  };

  it('offers a control limited by sex only to a patient of that sex', () => {
    expect(appliesTo(womenOnly, adult, today, 'FEMALE')).toBe(true);
    expect(appliesTo(womenOnly, adult, today, 'MALE')).toBe(false);
    expect(appliesTo(womenOnly, adult, today, 'INDETERMINATE')).toBe(false);
  });

  it('offers a patient without a registered sex only controls without a sex filter', () => {
    expect(appliesTo(womenOnly, adult, today, null)).toBe(false);
    expect(appliesTo(SAMPLE, adult, today, null)).toBe(true);
  });

  it('still applies the age range to a control limited by sex', () => {
    expect(
      appliesTo(
        womenOnly,
        new Date('2010-01-01T00:00:00.000Z'),
        today,
        'FEMALE',
      ),
    ).toBe(false);
  });
});

describe('publicDefinition', () => {
  it('exposes everything but the score function', () => {
    const shown = publicDefinition(SAMPLE);

    expect(publicDefinition({ ...SAMPLE, sexes: ['MALE'] }).sexes).toEqual([
      'MALE',
    ]);
    expect(shown.score).toEqual({
      label: 'Points',
      results: SAMPLE.score?.results,
    });
    expect(JSON.parse(JSON.stringify(shown))).toEqual(shown);
  });
});

describe('the registry', () => {
  it('holds each id and version once', () => {
    const keys = HEALTH_CONTROL_DEFINITIONS.map(
      (definition) => `${definition.id}@${definition.version}`,
    );

    expect(new Set(keys).size).toBe(keys.length);
  });

  it('finds a definition by id and version, and offers only the latest version of those not retired', () => {
    expect(findDefinition('practice-adult', 1)).toBe(PRACTICE_ADULT_CONTROL);
    expect(findDefinition('practice-adult', 99)).toBeUndefined();
    expect(latestDefinitions()).toEqual([GENERAL_CONTROL, SUPERVISION_CONTROL]);
  });

  it('keeps every definition well formed: unique keys, options and ascending result bands', () => {
    for (const definition of HEALTH_CONTROL_DEFINITIONS) {
      const keys = definition.fields.map((field) => field.key);
      expect(new Set(keys).size).toBe(keys.length);
      for (const field of definition.fields)
        if (field.type === 'select' || field.type === 'multiselect') {
          const values = field.options.map((option) => option.value);
          expect(values.length).toBeGreaterThan(1);
          expect(new Set(values).size).toBe(values.length);
        }
      if (definition.sexes) {
        expect(definition.sexes.length).toBeGreaterThan(0);
        expect(new Set(definition.sexes).size).toBe(definition.sexes.length);
      }
      const mins = definition.score?.results.map((band) => band.min) ?? [];
      expect(mins).toEqual([...mins].sort((a, b) => a - b));
      if (mins.length) expect(mins[0]).toBe(0);
    }
  });
});

describe('the general control', () => {
  const answers = { performedBy: 'MIDWIFE', observations: 'Sin novedades' };

  it('is offered at any age', () => {
    expect(
      appliesTo(
        GENERAL_CONTROL,
        new Date('2026-01-01'),
        new Date('2026-01-01'),
      ),
    ).toBe(true);
    expect(
      appliesTo(
        GENERAL_CONTROL,
        new Date('1920-01-01'),
        new Date('2026-01-01'),
      ),
    ).toBe(true);
  });

  it('asks who carried it out and what they observed, both required', () => {
    expect(validateAnswers(GENERAL_CONTROL, answers).violations).toEqual([]);
    expect(
      validateAnswers(GENERAL_CONTROL, {
        performedBy: '',
        observations: '   ',
      }).violations.map((violation) => violation.field),
    ).toEqual(['answers.performedBy', 'answers.observations']);
    expect(
      validateAnswers(GENERAL_CONTROL, { ...answers, performedBy: 'BOSS' })
        .violations,
    ).toHaveLength(1);
  });
});

describe('the practice control (an assumption, not a clinical instrument)', () => {
  const base = { smoker: false, physicalActivity: 'REGULAR' };

  it('uses every field type and asks for no vital sign', () => {
    expect(
      new Set(PRACTICE_ADULT_CONTROL.fields.map((field) => field.type)),
    ).toEqual(
      new Set(['date', 'boolean', 'number', 'select', 'multiselect', 'text']),
    );
    const vitalSigns =
      /weight|height|pressure|systolic|diastolic|heart|temperature|saturation|glucose/i;
    for (const field of PRACTICE_ADULT_CONTROL.fields)
      expect(field.key).not.toMatch(vitalSigns);
  });

  it('is offered from 18 years', () => {
    expect(PRACTICE_ADULT_CONTROL.minAgeYears).toBe(18);
    expect(PRACTICE_ADULT_CONTROL.maxAgeYears).toBeUndefined();
  });

  it('scores 2 for smoking, 2 for no activity, 1 for occasional, 1 per symptom', () => {
    const score = (answers: Record<string, unknown>) =>
      scoreOf(PRACTICE_ADULT_CONTROL, { ...base, ...answers });

    expect(score({})).toMatchObject({ value: 0, code: 'LOW' });
    expect(score({ physicalActivity: 'OCCASIONAL' })).toMatchObject({
      value: 1,
      code: 'LOW',
    });
    expect(score({ smoker: true })).toMatchObject({
      value: 2,
      code: 'MODERATE',
    });
    expect(
      score({ physicalActivity: 'NONE', symptoms: ['DYSPNEA'] }),
    ).toMatchObject({ value: 3, code: 'MODERATE' });
    expect(
      score({
        smoker: true,
        physicalActivity: 'NONE',
        symptoms: ['CHEST_PAIN', 'EDEMA'],
      }),
    ).toMatchObject({ value: 6, code: 'HIGH' });
  });

  it('validates a typical set of answers', () => {
    expect(
      validateAnswers(PRACTICE_ADULT_CONTROL, {
        ...base,
        symptoms: ['PALPITATIONS'],
        waistCm: 92.5,
        nextControlDate: '2027-06-16',
        notes: 'Sin novedades',
      }).violations,
    ).toEqual([]);
  });
});

describe('the single field for general information', () => {
  const offered = (id: string) =>
    latestDefinitions().find((definition) => definition.id === id)!;
  const textFields = (definition: HealthControlDefinition) =>
    definition.fields.filter(({ type }) => type === 'text');

  it.each([
    ['general-control', 'observations', { performedBy: 'NURSE' }],
    [
      'supervision-control',
      'notes',
      { control: CONTROL_CHOICES[0].code, performedOn: '2026-01-02' },
    ],
  ])('%s takes it at length, in one field', (id, key, others) => {
    const definition = offered(id);

    expect(definition.version).toBe(2);
    expect(textFields(definition)).toMatchObject([
      { key, label: 'Información general', maxLength: 10_000 },
    ]);
    const answer = (length: number) =>
      validateAnswers(definition, {
        ...others,
        [key]: 'x'.repeat(length),
      }).violations.map(({ field }) => field);
    expect(answer(10_000)).toEqual([]);
    expect(answer(10_001)).toEqual([`answers.${key}`]);
    expect(textFields(findDefinition(id, 1)!)).toMatchObject([
      { key, label: 'Observaciones' },
    ]);
  });
});
