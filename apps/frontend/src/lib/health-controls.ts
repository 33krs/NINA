import { ApiError, SubmissionUnconfirmedError } from './api-client.ts';
import { isPassiveRefusal, PASSIVE_REFUSAL_MESSAGE } from './patient-status.ts';
import { patientDetailPath } from './patient-record.ts';
import type { PageParams } from './query-keys.ts';

/**
 * Health controls (docs/health-controls.md): the API defines each control and
 * this module renders any of them from its definition, so a new control needs
 * no frontend change. The API stays the authority on what is valid; these
 * checks only spare a request that would be refused.
 */

export interface ChoiceOption {
  value: string;
  label: string;
}

interface BaseField {
  key: string;
  label: string;
  required?: boolean;
}

export type HealthControlField = BaseField &
  (
    | { type: 'date' }
    | { type: 'boolean' }
    | {
        type: 'number';
        min: number;
        max: number;
        decimals: number;
        unit?: string;
      }
    | { type: 'select'; options: ChoiceOption[] }
    | { type: 'multiselect'; options: ChoiceOption[] }
    | { type: 'text'; maxLength: number }
  );

/** One control as GET /patients/:id/health-controls/available returns it. */
export interface HealthControlDefinition {
  id: string;
  version: number;
  title: string;
  description: string;
  minAgeYears?: number;
  maxAgeYears?: number;
  fields: HealthControlField[];
  score: {
    label: string;
    results: { min: number; code: string; label: string }[];
  } | null;
}

export type AnswerValue = string | number | boolean | string[];
export type Answers = Record<string, AnswerValue>;

export interface HealthControlScore {
  label: string;
  value: number;
  code: string | null;
  result: string | null;
}

export interface HealthControlRecord {
  id: string;
  patientId: string;
  encounterId: string | null;
  recordedById: string;
  recordedAt: string;
  definitionId: string;
  definitionVersion: number;
  title: string | null;
  /** The fields of the version it was answered with; null when the API no longer knows it. */
  fields: HealthControlField[] | null;
  answers: Answers;
  score: HealthControlScore | null;
}

export interface HealthControlInput {
  definitionId: string;
  encounterId?: string;
  answers: Answers;
}

/** What the form holds: text, 'yes'/'no'/'' for a yes/no, a list for a multiple choice. */
export type AnswersForm = Record<string, string | string[]>;
export type AnswersFormErrors = Record<string, string>;

const NUMBER_TEXT = /^-?\d+(\.\d+)?$/;
const DATE_TEXT = /^\d{4}-\d{2}-\d{2}$/;
const REQUIRED = 'Este campo es obligatorio.';

/** The control the supervision calendar records, and only it. */
export const SUPERVISION_CONTROL_ID = 'supervision-control';

/** The controls chosen by hand: one of the calendar is recorded from it. */
export const freeControls = (definitions: HealthControlDefinition[]) =>
  definitions.filter(({ id }) => id !== SUPERVISION_CONTROL_ID);

export function emptyAnswersForm(
  definition: HealthControlDefinition,
): AnswersForm {
  return Object.fromEntries(
    definition.fields.map((field) => [
      field.key,
      field.type === 'multiselect' ? [] : '',
    ]),
  );
}

const decimalComma = (value: number) => String(value).replace('.', ',');

/** One answer as the API expects it, undefined when left empty, or why it is refused. */
function readAnswer(
  field: HealthControlField,
  raw: string | string[] | undefined,
): { value?: AnswerValue } | { error: string } {
  if (field.type === 'multiselect') {
    const chosen = Array.isArray(raw) ? raw : [];
    return chosen.length ? { value: chosen } : {};
  }
  const text = typeof raw === 'string' ? raw.trim() : '';
  if (text === '') return {};
  switch (field.type) {
    case 'boolean':
      return { value: text === 'yes' };
    case 'select':
      return { value: text };
    case 'date': {
      const day = new Date(`${text}T00:00:00.000Z`);
      return DATE_TEXT.test(text) &&
        !Number.isNaN(day.getTime()) &&
        day.toISOString().slice(0, 10) === text
        ? { value: text }
        : { error: 'Ingresa una fecha válida.' };
    }
    case 'text':
      return text.length <= field.maxLength
        ? { value: text }
        : { error: `Usa como máximo ${field.maxLength} caracteres.` };
    case 'number': {
      const normalized = text.replace(',', '.');
      if (!NUMBER_TEXT.test(normalized)) return { error: 'Ingresa un número.' };
      const decimals = normalized.split('.')[1]?.length ?? 0;
      if (decimals > field.decimals)
        return {
          error:
            field.decimals === 0
              ? 'Ingresa un número entero.'
              : `Usa como máximo ${field.decimals} decimal${field.decimals === 1 ? '' : 'es'}.`,
        };
      const value = Number(normalized);
      if (value < field.min || value > field.max)
        return {
          error: `Debe estar entre ${decimalComma(field.min)} y ${decimalComma(field.max)}${field.unit ? ` ${field.unit}` : ''}.`,
        };
      return { value };
    }
  }
}

/** The typed answers of a filled form, or one message per field to fix. */
export function answersInput(
  definition: HealthControlDefinition,
  values: AnswersForm,
): { ok: true; answers: Answers } | { ok: false; errors: AnswersFormErrors } {
  const answers: Answers = {};
  const errors: AnswersFormErrors = {};
  for (const field of definition.fields) {
    const read = readAnswer(field, values[field.key]);
    if ('error' in read) errors[field.key] = read.error;
    else if (read.value === undefined) {
      if (field.required) errors[field.key] = REQUIRED;
    } else answers[field.key] = read.value;
  }
  return Object.keys(errors).length
    ? { ok: false, errors }
    : { ok: true, answers };
}

export function healthControlInput(
  definition: HealthControlDefinition,
  answers: Answers,
  encounterId?: string,
): HealthControlInput {
  return encounterId
    ? { definitionId: definition.id, encounterId, answers }
    : { definitionId: definition.id, answers };
}

const optionLabel = (options: ChoiceOption[], value: string) =>
  options.find((option) => option.value === value)?.label ?? value;

/** An answer as text, in Spanish; a dash when it was left empty. */
export function answerText(
  field: HealthControlField,
  value: AnswerValue | undefined,
): string {
  if (value === undefined || value === null) return '—';
  switch (field.type) {
    case 'boolean':
      return value === true ? 'Sí' : 'No';
    case 'select':
      return optionLabel(field.options, String(value));
    case 'multiselect':
      return (Array.isArray(value) ? value : [String(value)])
        .map((item) => optionLabel(field.options, item))
        .join(', ');
    case 'number':
      return `${decimalComma(Number(value))}${field.unit ? ` ${field.unit}` : ''}`;
    case 'date': {
      const [year, month, day] = String(value).split('-');
      return `${day}-${month}-${year}`;
    }
    case 'text':
      return String(value);
  }
}

/** The label and answer of each field a record answered. */
export function recordRows(
  record: Pick<HealthControlRecord, 'fields' | 'answers'>,
): [string, string][] {
  return record.fields
    ? record.fields
        .filter((field) => record.answers[field.key] !== undefined)
        .map((field) => [
          field.label,
          answerText(field, record.answers[field.key]),
        ])
    : Object.entries(record.answers).map(([key, value]) => [
        key,
        Array.isArray(value) ? value.join(', ') : String(value),
      ]);
}

export function scoreText(score: HealthControlScore | null): string | null {
  if (!score) return null;
  return `${score.label}: ${score.value}${score.result ? ` · ${score.result}` : ''}`;
}

/**
 * The records that share a control and a version, which is what a table of the
 * history can compare. A record whose fields are unknown is in no group.
 */
export function controlGroups(records: HealthControlRecord[]) {
  const groups = new Map<
    string,
    {
      title: string;
      fields: HealthControlField[];
      records: HealthControlRecord[];
    }
  >();
  for (const record of records) {
    if (!record.fields) continue;
    const key = `${record.definitionId}@${record.definitionVersion}`;
    const group = groups.get(key);
    if (group) group.records.push(record);
    else
      groups.set(key, {
        title: record.title ?? record.definitionId,
        fields: record.fields,
        records: [record],
      });
  }
  return [...groups].map(([key, group]) => ({ key, ...group }));
}

/**
 * "Ver historia": the records of one control, newest first, one column each,
 * with one row per field and a last row for the score, when it has one.
 */
export function controlHistory(
  fields: HealthControlField[],
  records: HealthControlRecord[],
) {
  const columns = [...records].sort((a, b) =>
    b.recordedAt.localeCompare(a.recordedAt),
  );
  const rows = fields.map((field) => ({
    label: field.label,
    cells: columns.map((record) =>
      answerText(field, record.answers[field.key]),
    ),
  }));
  const scoreLabel = columns.find((record) => record.score)?.score?.label;
  if (scoreLabel)
    rows.push({
      label: scoreLabel,
      cells: columns.map((record) =>
        record.score
          ? `${record.score.value}${record.score.result ? ` · ${record.score.result}` : ''}`
          : '—',
      ),
    });
  return { columns, rows };
}

export const patientHealthControlsPath = (id: string, { page }: PageParams) => {
  const path = `${patientDetailPath(id)}/health-controls`;
  return page === undefined ? path : `${path}?page=${page}`;
};

export const availableHealthControlsPath = (id: string) =>
  `${patientDetailPath(id)}/health-controls/available`;

/** What to tell the user when recording a control fails. */
export function saveHealthControlFailureMessage(error: unknown): string {
  if (isPassiveRefusal(error)) return PASSIVE_REFUSAL_MESSAGE;
  if (error instanceof ApiError) {
    if (error.code === 'ENCOUNTER_COMPLETED')
      return 'El encuentro está completado: ya no admite controles.';
    if (error.code === 'ENCOUNTER_NOT_FOUND')
      return 'No se encontró el encuentro.';
    if (error.code === 'PATIENT_NOT_FOUND')
      return 'No se encontró el paciente.';
    if (error.status === 400)
      return 'Revisa las respuestas e inténtalo de nuevo.';
  }
  if (error instanceof SubmissionUnconfirmedError)
    return 'No se pudo confirmar si el control quedó guardado. Revisa la lista antes de intentarlo de nuevo.';
  return 'No se pudo guardar el control. Inténtalo de nuevo.';
}
