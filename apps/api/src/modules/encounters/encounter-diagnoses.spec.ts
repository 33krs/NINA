import { describe, expect, it } from '@jest/globals';
import { EncounterStatus } from '@prisma/client';
import {
  MAX_DIAGNOSES,
  completionViolations,
  diagnosesView,
  diagnosisViolations,
} from './encounter-diagnoses';
import { DIAGNOSIS_CATALOG } from './diagnosis-catalog';

const principal = (code: string) => ({ code, isPrincipal: true });
const secondary = (code: string) => ({ code, isPrincipal: false });
const messages = (list: Parameters<typeof diagnosisViolations>[0]) =>
  diagnosisViolations(list).map(({ field, message }) => [field, message]);

describe('the rules of an encounter diagnosis list', () => {
  it('accepts no list, an empty one, and a well formed one', () => {
    expect(diagnosisViolations(undefined)).toEqual([]);
    expect(diagnosisViolations([])).toEqual([]);
    expect(diagnosisViolations([principal('I10')])).toEqual([]);
    expect(
      diagnosisViolations([
        secondary('E11.9'),
        principal('I10'),
        secondary('K30'),
      ]),
    ).toEqual([]);
  });

  it('needs exactly one principal when it is not empty', () => {
    const none = [
      ['diagnoses', 'diagnoses must have exactly one principal diagnosis'],
    ];
    expect(messages([secondary('I10')])).toEqual(none);
    expect(messages([secondary('I10'), secondary('K30')])).toEqual(none);
    expect(messages([principal('I10'), principal('K30')])).toEqual(none);
  });

  it('refuses a code that is not in the catalog, with its position', () => {
    expect(messages([principal('I10'), secondary('X99.9')])).toEqual([
      [
        'diagnoses.1.code',
        'diagnoses.1.code must be a diagnosis of the catalog',
      ],
    ]);
    // The catalog is exact: the case and the shape are part of the code.
    expect(messages([principal('i10')])).toHaveLength(1);
    expect(messages([principal('E11')])).toHaveLength(1);
  });

  it('refuses a repeated code, at the second one, whatever its role', () => {
    expect(messages([principal('I10'), secondary('I10')])).toEqual([
      [
        'diagnoses.1.code',
        'diagnoses.1.code must not repeat another diagnosis',
      ],
    ]);
    expect(
      messages([principal('I10'), secondary('K30'), secondary('K30')]),
    ).toEqual([
      [
        'diagnoses.2.code',
        'diagnoses.2.code must not repeat another diagnosis',
      ],
    ]);
  });

  it('allows ten diagnoses and refuses eleven', () => {
    const codes = DIAGNOSIS_CATALOG.slice(0, MAX_DIAGNOSES + 1).map(
      (diagnosis) => diagnosis.code,
    );
    const list = codes.map((code, index) =>
      index === 0 ? principal(code) : secondary(code),
    );
    expect(MAX_DIAGNOSES).toBe(10);
    expect(diagnosisViolations(list.slice(0, 10))).toEqual([]);
    expect(messages(list)).toEqual([
      ['diagnoses', 'diagnoses must have at most 10 entries'],
    ]);
  });

  it('reports every failure at once', () => {
    expect(
      messages([secondary('X99.9'), secondary('I10'), secondary('I10')]).map(
        ([field]) => field,
      ),
    ).toEqual(['diagnoses.0.code', 'diagnoses.2.code', 'diagnoses']);
  });
});

describe('how an encounter answers its diagnoses', () => {
  it('names each code, the principal first and then by code', () => {
    expect(
      diagnosesView([
        { code: 'K30', isPrincipal: false },
        { code: 'I10', isPrincipal: false },
        { code: 'E11.9', isPrincipal: true },
      ]),
    ).toEqual([
      {
        code: 'E11.9',
        name: 'Diabetes mellitus tipo 2, sin complicaciones',
        isPrincipal: true,
      },
      {
        code: 'I10',
        name: 'Hipertensión esencial (primaria)',
        isPrincipal: false,
      },
      { code: 'K30', name: 'Dispepsia', isPrincipal: false },
    ]);
  });

  it('answers an empty list for an encounter without diagnoses', () => {
    expect(diagnosesView([])).toEqual([]);
  });

  it('keeps a stored code that left the catalog, with no name', () => {
    expect(diagnosesView([{ code: 'X99.9', isPrincipal: true }])).toEqual([
      { code: 'X99.9', name: '', isPrincipal: true },
    ]);
  });
});

describe('the diagnosis a completed encounter needs', () => {
  const needed = [
    [
      'diagnoses',
      'diagnoses must have at least one entry to complete the encounter',
    ],
  ];
  const violations = (
    status: EncounterStatus | undefined,
    list: Parameters<typeof completionViolations>[1],
  ) =>
    completionViolations(status, list).map(({ field, message }) => [
      field,
      message,
    ]);

  it('refuses a completed encounter with no list or an empty one', () => {
    expect(violations(EncounterStatus.COMPLETED, undefined)).toEqual(needed);
    expect(violations(EncounterStatus.COMPLETED, [])).toEqual(needed);
  });

  it('accepts a completed encounter with a diagnosis', () => {
    expect(violations(EncounterStatus.COMPLETED, [principal('I10')])).toEqual(
      [],
    );
    expect(
      violations(EncounterStatus.COMPLETED, [
        secondary('K30'),
        principal('I10'),
      ]),
    ).toEqual([]);
  });

  it('asks nothing of any other status, nor of an edit that sends no status', () => {
    for (const status of [
      EncounterStatus.SCHEDULED,
      EncounterStatus.IN_PROGRESS,
      EncounterStatus.CANCELLED,
      undefined,
    ]) {
      expect(violations(status, undefined)).toEqual([]);
      expect(violations(status, [])).toEqual([]);
    }
  });

  it('only counts entries: whether the list is well formed is the other rule', () => {
    expect(violations(EncounterStatus.COMPLETED, [secondary('I10')])).toEqual(
      [],
    );
  });
});

describe('a diagnosis written by hand', () => {
  const written = (text: string, isPrincipal = true) => ({ text, isPrincipal });

  it('is accepted beside the ones of the catalog', () => {
    expect(
      diagnosisViolations([written('Dolor de mochila'), secondary('I10')]),
    ).toEqual([]);
  });

  it.each<[string, { code?: string; text?: string }, string]>([
    ['both a code and a text', { code: 'I10', text: 'x' }, 'diagnoses.0.code'],
    ['neither', {}, 'diagnoses.0.code'],
    ['a blank text', { text: '   ' }, 'diagnoses.0.text'],
    ['a text too long', { text: 'x'.repeat(201) }, 'diagnoses.0.text'],
  ])('refuses %s', (_case, ref, field) => {
    expect(
      diagnosisViolations([{ ...ref, isPrincipal: true }]).map((v) => v.field),
    ).toEqual([field]);
  });

  it.each(['i10', ' HIPERTENSION  esencial (primaria) '])(
    'refuses what the catalog has, written as %s',
    (text) => {
      expect(diagnosisViolations([written(text)])).toEqual([
        {
          field: 'diagnoses.0.text',
          message:
            'diagnoses.0.text must not be a diagnosis of the catalog; send its code',
        },
      ]);
    },
  );

  it('counts characters as the database does, not UTF-16 units', () => {
    expect(diagnosisViolations([written(`${'x'.repeat(199)}𝔸`)])).toEqual([]);
    expect(diagnosisViolations([written(`${'x'.repeat(200)}𝔸`)])).toHaveLength(
      1,
    );
  });

  it('is refused twice in a list, whatever its case and spaces', () => {
    expect(
      diagnosisViolations([
        written('Dolor de mochila'),
        written(' DOLOR  de mochila', false),
      ]).map((v) => v.field),
    ).toEqual(['diagnoses.1.text']);
  });

  it('is answered without a code, named as written, after those with one', () => {
    expect(
      diagnosesView([
        { code: null, text: 'Vértigo', isPrincipal: false },
        { code: null, text: 'Acné', isPrincipal: false },
        { code: 'K30', text: null, isPrincipal: false },
        { code: null, text: 'Mareo', isPrincipal: true },
      ]),
    ).toEqual([
      { code: null, name: 'Mareo', isPrincipal: true },
      { code: 'K30', name: 'Dispepsia', isPrincipal: false },
      { code: null, name: 'Acné', isPrincipal: false },
      { code: null, name: 'Vértigo', isPrincipal: false },
    ]);
  });
});
