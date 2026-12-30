/**
 * One entry of the catalog, as GET /diagnoses answers it, or one written by
 * hand, with no code and its text as name (docs/encounter-diagnosis.md).
 */
export interface Diagnosis {
  code: string | null;
  name: string;
}

/** A diagnosis of an encounter, as the API answers it: the principal first, then by code. */
export interface EncounterDiagnosis extends Diagnosis {
  isPrincipal: boolean;
}

/** An encounter takes ten diagnoses at most, like the API (an assumption of the practice). */
export const MAX_ENCOUNTER_DIAGNOSES = 10;

/** GET /diagnoses answers this many at most. */
export const DIAGNOSIS_SEARCH_LIMIT = 20;

/** The API refuses a longer search with a 400. */
export const DIAGNOSIS_SEARCH_MAX_LENGTH = 100;

/** The API refuses a longer written diagnosis. */
export const MAX_WRITTEN_DIAGNOSIS = 200;

/** As the API keeps a written one: no spaces around it nor doubled. */
const writtenText = (text: string) => text.trim().replace(/\s+/g, ' ');

/** Lowercase and without accents, as the search compares. */
const plain = (text: string) =>
  text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** What tells two diagnoses apart: the code, or the text whatever its case. */
export const diagnosisKey = ({ code, name }: Diagnosis): string =>
  code ?? `~${writtenText(name).toLowerCase()}`;

/**
 * The diagnosis to offer as written for what was typed, or null: it takes two
 * letters, and one the matches have by code or name is chosen from them.
 */
export function writtenDiagnosis(
  text: string,
  matches: readonly Diagnosis[],
): Diagnosis | null {
  const name = writtenText(text);
  if (name.length < 2 || name.length > MAX_WRITTEN_DIAGNOSIS) return null;
  const sought = plain(name);
  return matches.some(
    (match) =>
      plain(match.code ?? '') === sought || plain(match.name) === sought,
  )
    ? null
    : { code: null, name };
}

/** How a write names a diagnosis: its code, or what was written. */
export const diagnosisRef = ({
  code,
  name,
}: Diagnosis): { code: string } | { text: string } =>
  code === null ? { text: name } : { code };

/** The path of GET /diagnoses for this search: a blank one asks for the first entries. */
export function diagnosesPath(search: string): string {
  const text = search.trim().slice(0, DIAGNOSIS_SEARCH_MAX_LENGTH).trim();
  if (text === '') return '/diagnoses';
  const query = new globalThis.URLSearchParams();
  query.set('search', text);
  return `/diagnoses?${query.toString()}`;
}

/**
 * How a diagnosis is offered and listed: its code and its name; only one of
 * them when it lacks the other.
 */
export function diagnosisLabel({ code, name }: Diagnosis): string {
  if (code === null) return name;
  return name === '' ? code : `${code} · ${name}`;
}

/**
 * The list with one more diagnosis. The first one of a list is the principal,
 * the next ones are secondary. A diagnosis already in the list, or one past the
 * limit, leaves the list as it was.
 */
export function addDiagnosis(
  list: readonly EncounterDiagnosis[],
  diagnosis: Diagnosis,
): EncounterDiagnosis[] {
  if (
    list.length >= MAX_ENCOUNTER_DIAGNOSES ||
    list.some((other) => diagnosisKey(other) === diagnosisKey(diagnosis))
  )
    return [...list];
  return [
    ...list,
    {
      code: diagnosis.code,
      name: diagnosis.name,
      isPrincipal: list.length === 0,
    },
  ];
}

/**
 * The list without a diagnosis. When it was the principal, none is chosen
 * afterwards: which one is the principal is a clinical decision, so the user
 * makes it (diagnosesProblem asks for it before saving).
 */
export function removeDiagnosis(
  list: readonly EncounterDiagnosis[],
  key: string,
): EncounterDiagnosis[] {
  return list.filter((diagnosis) => diagnosisKey(diagnosis) !== key);
}

/** The list with this diagnosis as the only principal. */
export function makePrincipal(
  list: readonly EncounterDiagnosis[],
  key: string,
): EncounterDiagnosis[] {
  if (!list.some((diagnosis) => diagnosisKey(diagnosis) === key))
    return [...list];
  return list.map((diagnosis) => ({
    ...diagnosis,
    isPrincipal: diagnosisKey(diagnosis) === key,
  }));
}

/**
 * Why a list cannot be saved, or null when it can: the rules the API checks
 * (empty, or exactly one principal, no repeated code, at most ten).
 */
export function diagnosesProblem(
  list: readonly EncounterDiagnosis[],
): string | null {
  if (list.length === 0) return null;
  if (list.length > MAX_ENCOUNTER_DIAGNOSES)
    return `Un encuentro admite hasta ${MAX_ENCOUNTER_DIAGNOSES} diagnósticos.`;
  if (new Set(list.map(diagnosisKey)).size !== list.length)
    return 'Un diagnóstico no puede repetirse.';
  const principals = list.filter(({ isPrincipal }) => isPrincipal).length;
  if (principals === 0) return 'Marca cuál es el diagnóstico principal.';
  if (principals > 1) return 'Solo un diagnóstico puede ser el principal.';
  return null;
}

/**
 * What a write sends: the code, or the written text, and whether it is the
 * principal. The name of a code is the catalog's.
 */
export function diagnosisInputs(list: readonly EncounterDiagnosis[]) {
  return list.map((diagnosis) => ({
    ...diagnosisRef(diagnosis),
    isPrincipal: diagnosis.isPrincipal,
  }));
}

const sent = (list: readonly EncounterDiagnosis[]) =>
  diagnosisInputs(list)
    .map((input) => JSON.stringify(input))
    .sort((a, b) => a.localeCompare(b));

/**
 * Whether two lists would be written the same, in any order: the same codes and
 * texts, their case included, with the same principal.
 */
export function sameDiagnoses(
  a: readonly EncounterDiagnosis[],
  b: readonly EncounterDiagnosis[],
): boolean {
  const left = sent(a);
  const right = sent(b);
  return (
    left.length === right.length &&
    left.every((entry, index) => entry === right[index])
  );
}

/** The diagnoses of an encounter as the sheet shows them: one line each, the principal marked. */
export function diagnosisSummary(list: readonly EncounterDiagnosis[]): string {
  return list
    .map(
      (diagnosis) =>
        `${diagnosisLabel(diagnosis)}${diagnosis.isPrincipal ? ' (principal)' : ''}`,
    )
    .join('\n');
}
