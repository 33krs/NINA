import { ApiError, SubmissionUnconfirmedError } from './api-client.ts';
import { isPassiveRefusal, PASSIVE_REFUSAL_MESSAGE } from './patient-status.ts';
import type { OdontogramHistoryParams } from './query-keys.ts';

/**
 * The API stores `teethStates` as opaque JSON, so this screen defines its shape:
 * a map from the FDI code of a tooth to its state. A tooth with no
 * entry is healthy. Nothing else is accepted as a chart.
 */
export type ToothState = 'caries' | 'restoration' | 'crown' | 'missing';
export type TeethStates = Readonly<Record<string, ToothState>>;

export const TOOTH_STATES: readonly ToothState[] = [
  'caries',
  'restoration',
  'crown',
  'missing',
];

const STATE_LABELS: Record<ToothState, string> = {
  caries: 'Caries',
  restoration: 'Obturación',
  crown: 'Corona',
  missing: 'Ausente',
};

/** The Spanish name of a state; no state is a healthy tooth. */
export function stateLabel(state: ToothState | null | undefined): string {
  return state ? STATE_LABELS[state] : 'Sano';
}

const arch = (codes: string): readonly string[] => codes.split(' ');

/** The permanent teeth as a dentist reads the chart: from the patient's right to the patient's left. */
export const UPPER_ARCH = arch(
  '18 17 16 15 14 13 12 11 21 22 23 24 25 26 27 28',
);
export const LOWER_ARCH = arch(
  '48 47 46 45 44 43 42 41 31 32 33 34 35 36 37 38',
);
/** The primary teeth, read the same way. */
export const UPPER_PRIMARY_ARCH = arch('55 54 53 52 51 61 62 63 64 65');
export const LOWER_PRIMARY_ARCH = arch('85 84 83 82 81 71 72 73 74 75');

/** The rows of the chart, top to bottom. Both dentitions show at any age. */
const ROWS = [UPPER_ARCH, UPPER_PRIMARY_ARCH, LOWER_PRIMARY_ARCH, LOWER_ARCH];
export const TEETH: readonly string[] = ROWS.flat();

const ARCH_WIDTH = UPPER_ARCH.length;

function requireTooth(code: string): void {
  if (!TEETH.includes(code)) throw new TypeError('Not a tooth');
}

/**
 * The cell of a tooth in the chart: 16 columns with the midline in the middle.
 * A primary tooth is in line with the permanent one that replaces it.
 */
export function toothPosition(code: string): { column: number; row: number } {
  requireTooth(code);
  const row = ROWS.findIndex((teeth) => teeth.includes(code));
  const teeth = ROWS[row];
  return {
    column: teeth.indexOf(code) + (ARCH_WIDTH - teeth.length) / 2,
    row,
  };
}

const QUADRANTS: Record<string, string> = {
  '1': 'superior derecho',
  '2': 'superior izquierdo',
  '3': 'inferior izquierdo',
  '4': 'inferior derecho',
  '5': 'superior derecho',
  '6': 'superior izquierdo',
  '7': 'inferior izquierdo',
  '8': 'inferior derecho',
};

const POSITIONS: Record<string, string> = {
  '1': 'incisivo central',
  '2': 'incisivo lateral',
  '3': 'canino',
  '4': 'primer premolar',
  '5': 'segundo premolar',
  '6': 'primer molar',
  '7': 'segundo molar',
  '8': 'tercer molar',
};

const PRIMARY_POSITIONS: Record<string, string> = {
  '1': 'incisivo central temporal',
  '2': 'incisivo lateral temporal',
  '3': 'canino temporal',
  '4': 'primer molar temporal',
  '5': 'segundo molar temporal',
};

/** A tooth by its number and its place, for a heading. */
export function toothName(code: string): string {
  requireTooth(code);
  const positions = code[0] > '4' ? PRIMARY_POSITIONS : POSITIONS;
  return `Pieza ${code}, ${positions[code[1]]} ${QUADRANTS[code[0]]}`;
}

/** What a screen reader says of a tooth: its number, its place and its state. */
export function toothLabel(
  code: string,
  state: ToothState | null | undefined,
): string {
  return `${toothName(code)}, ${stateLabel(state).toLowerCase()}`;
}

export interface ReadChart {
  /** False when what is stored is not a chart this screen wrote. */
  recognized: boolean;
  states: TeethStates;
}

const isToothState = (value: unknown): value is ToothState =>
  typeof value === 'string' &&
  (TOOTH_STATES as readonly string[]).includes(value);

/**
 * Reads the stored `teethStates`. Anything that is not a plain map of teeth
 * to known states is not recognized and reads as an empty chart, so the
 * screen can say so before a save replaces it.
 */
export function readTeethStates(raw: unknown): ReadChart {
  const unrecognized: ReadChart = { recognized: false, states: {} };
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw))
    return unrecognized;
  const prototype = Object.getPrototypeOf(raw);
  if (prototype !== Object.prototype && prototype !== null) return unrecognized;
  const entries = Object.entries(raw);
  if (
    entries.some(
      ([code, state]) => !TEETH.includes(code) || !isToothState(state),
    )
  )
    return unrecognized;
  return {
    recognized: true,
    states: Object.fromEntries(
      TEETH.flatMap((code) => {
        const state = (raw as Record<string, unknown>)[code];
        return isToothState(state) ? [[code, state] as const] : [];
      }),
    ),
  };
}

/**
 * The chart with one tooth changed, as a new chart in chart order. A null state
 * is a healthy tooth, which has no entry.
 */
export function setToothState(
  states: TeethStates,
  code: string,
  state: ToothState | null,
): TeethStates {
  requireTooth(code);
  return Object.fromEntries(
    TEETH.flatMap((tooth) => {
      const next = tooth === code ? state : states[tooth];
      return next ? [[tooth, next] as const] : [];
    }),
  );
}

/** Whether two charts hold the same states, whatever the order of their keys. */
export function sameStates(a: TeethStates, b: TeethStates): boolean {
  return TEETH.every((code) => a[code] === b[code]);
}

/** The body of a save: the chart and the version it was read at (0 when nothing was saved). */
export function saveInput(states: TeethStates, version: number) {
  return { teethStates: states, expectedVersion: version };
}

/** GET and PUT /patients/:id/odontogram: the current chart and its version. */
export interface Odontogram {
  id: string;
  patientId: string;
  version: number;
  teethStates: unknown;
  updatedAt: string;
}

/** One entry of GET /patients/:id/odontogram/history: the chart as it was at a version. */
export interface OdontogramRevision {
  id: string;
  odontogramId: string;
  version: number;
  teethStates: unknown;
  createdAt: string;
}

export const odontogramPath = (patientId: string) =>
  `/patients/${encodeURIComponent(patientId)}/odontogram`;

/** The versions each page of the history holds. */
export const HISTORY_PAGE_SIZE = 10;

export function historyPath(
  patientId: string,
  { limit, beforeVersion }: OdontogramHistoryParams,
): string {
  const query = new globalThis.URLSearchParams();
  if (limit !== undefined) query.set('limit', String(limit));
  if (beforeVersion !== undefined)
    query.set('beforeVersion', String(beforeVersion));
  const text = query.toString();
  return `${odontogramPath(patientId)}/history${text ? `?${text}` : ''}`;
}

/**
 * The `beforeVersion` that asks for the page after this one, newest first. A
 * short page, or one that reached the baseline (version 0), has none after it.
 */
export function nextHistoryCursor(
  page: ReadonlyArray<{ version: number }>,
): number | undefined {
  if (page.length < HISTORY_PAGE_SIZE) return undefined;
  const oldest = page[page.length - 1].version;
  return oldest > 0 ? oldest : undefined;
}

/** Whether the API answered that the patient has no odontogram saved yet. */
export function isOdontogramMissing(error: unknown): boolean {
  return (
    error instanceof ApiError &&
    error.status === 404 &&
    error.code === 'ODONTOGRAM_NOT_FOUND'
  );
}

/** Whether the API refused a save because someone saved a newer version first. */
export function isVersionConflict(error: unknown): boolean {
  return (
    error instanceof ApiError &&
    error.status === 409 &&
    error.code === 'ODONTOGRAM_VERSION_CONFLICT'
  );
}

/** What to tell the user when saving the odontogram fails. */
export function saveFailureMessage(error: unknown): string {
  if (isPassiveRefusal(error)) return PASSIVE_REFUSAL_MESSAGE;
  if (isVersionConflict(error))
    return 'El odontograma cambió mientras lo editabas: se cargó la versión más reciente. Revisa los cambios y vuelve a guardar.';
  if (error instanceof ApiError && error.code === 'PATIENT_NOT_FOUND')
    return 'No se encontró el paciente.';
  if (error instanceof SubmissionUnconfirmedError)
    return 'No se pudo confirmar si el odontograma quedó guardado. Revisa la versión actual antes de volver a guardar.';
  return 'No se pudo guardar el odontograma. Inténtalo de nuevo.';
}
