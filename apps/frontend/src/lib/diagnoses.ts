/** One entry of the catalog, as GET /diagnoses answers it (docs/encounter-diagnosis.md). */
export interface Diagnosis {
  code: string;
  name: string;
}

/** A diagnosis of an encounter, as the API answers it: the principal first, then by code. */
export interface EncounterDiagnosis extends Diagnosis {
  isPrincipal: boolean;
}

/** An encounter takes ten diagnoses at most, like the API (an assumption of the practice). */
export const MAX_ENCOUNTER_DIAGNOSES = 10;

/** The API refuses a longer search with a 400. */
export const DIAGNOSIS_SEARCH_MAX_LENGTH = 100;

/** The path of GET /diagnoses for this search: a blank one asks for the first entries. */
export function diagnosesPath(search: string): string {
  const text = search.trim().slice(0, DIAGNOSIS_SEARCH_MAX_LENGTH).trim();
  if (text === '') return '/diagnoses';
  const query = new globalThis.URLSearchParams();
  query.set('search', text);
  return `/diagnoses?${query.toString()}`;
}

/** How a diagnosis is offered and listed: its code and its name; only the code when it has no name. */
export function diagnosisLabel({ code, name }: Diagnosis): string {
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
    list.some(({ code }) => code === diagnosis.code)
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
  code: string,
): EncounterDiagnosis[] {
  return list.filter((diagnosis) => diagnosis.code !== code);
}

/** The list with this diagnosis as the only principal. */
export function makePrincipal(
  list: readonly EncounterDiagnosis[],
  code: string,
): EncounterDiagnosis[] {
  if (!list.some((diagnosis) => diagnosis.code === code)) return [...list];
  return list.map((diagnosis) => ({
    ...diagnosis,
    isPrincipal: diagnosis.code === code,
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
  if (new Set(list.map(({ code }) => code)).size !== list.length)
    return 'Un diagnóstico no puede repetirse.';
  const principals = list.filter(({ isPrincipal }) => isPrincipal).length;
  if (principals === 0) return 'Marca cuál es el diagnóstico principal.';
  if (principals > 1) return 'Solo un diagnóstico puede ser el principal.';
  return null;
}

/** What a write sends: the code and whether it is the principal. The name is the catalog's. */
export function diagnosisInputs(
  list: readonly EncounterDiagnosis[],
): { code: string; isPrincipal: boolean }[] {
  return list.map(({ code, isPrincipal }) => ({ code, isPrincipal }));
}

const keyed = (list: readonly EncounterDiagnosis[]) =>
  list
    .map(({ code, isPrincipal }) => `${code}:${isPrincipal}`)
    .sort((a, b) => a.localeCompare(b));

/** Whether two lists hold the same codes with the same principal, in any order. */
export function sameDiagnoses(
  a: readonly EncounterDiagnosis[],
  b: readonly EncounterDiagnosis[],
): boolean {
  const left = keyed(a);
  const right = keyed(b);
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
