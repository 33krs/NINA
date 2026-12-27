import type { ValidationDetail } from '../../common/validation-exception';
import type { SexValue } from '../../patients/patient-identification';

/**
 * The health control engine (docs/health-controls.md). A control is defined in
 * code and versioned; a record stores the answers given to one version of it.
 * The field types follow the clinical forms of RAYEN: date, yes/no, number,
 * single choice, multiple choice, free text, plus an optional score with its
 * result, which is derived from the answers and never stored.
 */

export interface ChoiceOption {
  value: string;
  /** Shown to the user, in Spanish like the rest of the interface. */
  label: string;
}

interface BaseField {
  /** The key of the answer in the stored record; never reused for another meaning. */
  key: string;
  label: string;
  required?: boolean;
}

export type FieldDefinition = BaseField &
  (
    | { type: 'date' }
    | { type: 'boolean' }
    | {
        type: 'number';
        min: number;
        max: number;
        /** 0 for an integer. */
        decimals: number;
        unit?: string;
      }
    | { type: 'select'; options: readonly ChoiceOption[] }
    | { type: 'multiselect'; options: readonly ChoiceOption[] }
    | { type: 'text'; maxLength: number }
  );

export type AnswerValue = string | number | boolean | string[];
export type Answers = Record<string, AnswerValue>;

export interface ScoreBand {
  /** The lowest score of this band; bands go in ascending order from 0. */
  min: number;
  code: string;
  label: string;
}

export interface HealthControlDefinition {
  id: string;
  /** A new version for any change to the fields or the score; old ones stay. */
  version: number;
  /** No longer offered nor accepted for new records; the old ones are still read. */
  retired?: true;
  title: string;
  description: string;
  /** Offered from this age, in full years (inclusive). */
  minAgeYears?: number;
  /** Offered up to this age, in full years (inclusive). */
  maxAgeYears?: number;
  /**
   * Offered only to patients of these sexes; to every sex when absent. A
   * patient without a registered sex is offered only controls without it.
   */
  sexes?: readonly SexValue[];
  fields: readonly FieldDefinition[];
  /**
   * Rules across the answers or against the patient, which no single field can
   * state. It runs once every answer passed its own rules and the control is
   * offered to the patient; each violation names the field to fix as
   * `answers.<key>`. It never reaches a client (`publicDefinition`).
   */
  check?: (
    answers: Answers,
    patient: { dateOfBirth: Date; today: string },
  ) => ValidationDetail[];
  score?: {
    label: string;
    compute: (answers: Answers) => number;
    results: readonly ScoreBand[];
  };
}

const DATE_FORMAT = /^\d{4}-\d{2}-\d{2}$/;

function isCalendarDay(value: string): boolean {
  if (!DATE_FORMAT.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return (
    !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
  );
}

function decimalsOf(value: number): number {
  const text = String(value);
  if (text.includes('e')) return Number.POSITIVE_INFINITY;
  return text.split('.')[1]?.length ?? 0;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** An answer left empty: it is dropped, and a required field then fails. */
function isAbsent(value: unknown): boolean {
  return (
    value === undefined ||
    value === null ||
    (typeof value === 'string' && value.trim() === '') ||
    (Array.isArray(value) && value.length === 0)
  );
}

/** The stored value of a present answer, or why it is refused. */
function checkAnswer(
  field: FieldDefinition,
  value: unknown,
): { value: AnswerValue } | { problem: string } {
  switch (field.type) {
    case 'date':
      return typeof value === 'string' && isCalendarDay(value)
        ? { value }
        : { problem: 'must be a date in YYYY-MM-DD' };
    case 'boolean':
      return typeof value === 'boolean'
        ? { value }
        : { problem: 'must be true or false' };
    case 'number':
      if (typeof value !== 'number' || !Number.isFinite(value))
        return { problem: 'must be a number' };
      if (value < field.min || value > field.max)
        return { problem: `must be between ${field.min} and ${field.max}` };
      if (decimalsOf(value) > field.decimals)
        return { problem: `must have at most ${field.decimals} decimals` };
      return { value };
    case 'select':
      return typeof value === 'string' &&
        field.options.some((option) => option.value === value)
        ? { value }
        : { problem: 'must be one of the options' };
    case 'multiselect': {
      if (
        !Array.isArray(value) ||
        !value.every(
          (item) =>
            typeof item === 'string' &&
            field.options.some((option) => option.value === item),
        )
      )
        return { problem: 'must be a list of the options' };
      if (new Set(value).size !== value.length)
        return { problem: 'must not repeat an option' };
      return { value: value as string[] };
    }
    case 'text': {
      if (typeof value !== 'string') return { problem: 'must be text' };
      const text = value.trim();
      return text.length <= field.maxLength
        ? { value: text }
        : { problem: `must be at most ${field.maxLength} characters` };
    }
  }
}

/**
 * Checks the answers against one definition. Absent optional answers are
 * dropped and free text is trimmed, so what is stored is what is returned.
 * Each violation names the field to fix as `answers.<key>`.
 */
export function validateAnswers(
  definition: HealthControlDefinition,
  input: unknown,
): { answers: Answers; violations: ValidationDetail[] } {
  if (!isRecord(input))
    return {
      answers: {},
      violations: [{ field: 'answers', message: 'answers must be an object' }],
    };
  const answers: Answers = {};
  const violations: ValidationDetail[] = [];
  const known = new Set(definition.fields.map((field) => field.key));
  for (const key of Object.keys(input))
    if (!known.has(key))
      violations.push({
        field: `answers.${key}`,
        message: `${key} is not a field of this control`,
      });
  for (const field of definition.fields) {
    const value = input[field.key];
    if (isAbsent(value)) {
      if (field.required)
        violations.push({
          field: `answers.${field.key}`,
          message: `${field.key} is required`,
        });
      continue;
    }
    const checked = checkAnswer(field, value);
    if ('problem' in checked)
      violations.push({
        field: `answers.${field.key}`,
        message: `${field.key} ${checked.problem}`,
      });
    else answers[field.key] = checked.value;
  }
  return { answers: violations.length ? {} : answers, violations };
}

/** The score of stored answers and the band it falls in, or null without a score. */
export function scoreOf(definition: HealthControlDefinition, answers: Answers) {
  const { score } = definition;
  if (!score) return null;
  const value = score.compute(answers);
  const band = [...score.results].reverse().find((item) => value >= item.min);
  return {
    label: score.label,
    value,
    code: band?.code ?? null,
    result: band?.label ?? null,
  };
}

/** Full years between a date of birth and today, counted in UTC days. */
export function ageInYears(dateOfBirth: Date, today: Date): number {
  let age = today.getUTCFullYear() - dateOfBirth.getUTCFullYear();
  const beforeBirthday =
    today.getUTCMonth() < dateOfBirth.getUTCMonth() ||
    (today.getUTCMonth() === dateOfBirth.getUTCMonth() &&
      today.getUTCDate() < dateOfBirth.getUTCDate());
  if (beforeBirthday) age -= 1;
  return age;
}

/** Whether a patient of this date of birth and sex is offered the control today. */
export function appliesTo(
  definition: HealthControlDefinition,
  dateOfBirth: Date,
  today: Date,
  sex: SexValue | null = null,
): boolean {
  const age = ageInYears(dateOfBirth, today);
  return (
    (definition.minAgeYears === undefined || age >= definition.minAgeYears) &&
    (definition.maxAgeYears === undefined || age <= definition.maxAgeYears) &&
    (definition.sexes === undefined ||
      (sex !== null && definition.sexes.includes(sex)))
  );
}

/** What a client needs to render the control: everything but the score function and the check. */
export function publicDefinition(definition: HealthControlDefinition) {
  const { score, check, ...rest } = definition;
  void check;
  return {
    ...rest,
    score: score ? { label: score.label, results: score.results } : null,
  };
}
