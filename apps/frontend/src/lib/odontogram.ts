import { ApiError, SubmissionUnconfirmedError } from './api-client.ts';
import { isPassiveRefusal, PASSIVE_REFUSAL_MESSAGE } from './patient-status.ts';
import type { OdontogramHistoryParams } from './query-keys.ts';

/**
 * The API stores `teethStates` as opaque JSON, so this screen defines its shape:
 * a map from the FDI code of a permanent tooth to its state. A tooth with no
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
export const TEETH: readonly string[] = [...UPPER_ARCH, ...LOWER_ARCH];

const ARCH_WIDTH = UPPER_ARCH.length;

function requireTooth(code: string): number {
  const index = TEETH.indexOf(code);
  if (index === -1) throw new TypeError('Not a permanent tooth');
  return index;
}

/** The cell of a tooth in the chart: 16 columns, the midline between 11 and 21, upper row first. */
export function toothPosition(code: string): { column: number; row: 0 | 1 } {
  const index = requireTooth(code);
  return { column: index % ARCH_WIDTH, row: index < ARCH_WIDTH ? 0 : 1 };
}

const QUADRANTS: Record<string, string> = {
  '1': 'superior derecho',
  '2': 'superior izquierdo',
  '3': 'inferior izquierdo',
  '4': 'inferior derecho',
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

/** A tooth by its number and its place, for a heading. */
export function toothName(code: string): string {
  requireTooth(code);
  return `Pieza ${code}, ${POSITIONS[code[1]]} ${QUADRANTS[code[0]]}`;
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
 * Reads the stored `teethStates`. Anything that is not a plain map of permanent
 * teeth to known states is not recognized and reads as an empty chart, so the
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
