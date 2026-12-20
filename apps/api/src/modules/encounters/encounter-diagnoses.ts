import { EncounterStatus } from '@prisma/client';
import type { ValidationDetail } from '../../common/validation-exception';
import { diagnosisByCode } from './diagnosis-catalog';

/** ASSUMPTION (docs/encounter-diagnosis.md): an encounter carries ten diagnoses at most. */
export const MAX_DIAGNOSES = 10;

/** One diagnosis as a client writes it. */
export interface DiagnosisInput {
  code: string;
  isPrincipal: boolean;
}

/** One diagnosis as an encounter answers it. */
export interface DiagnosisView extends DiagnosisInput {
  name: string;
}

/**
 * What is wrong with a list a client wants to write, all at once: a code that
 * is not in the catalog or repeats another, more than ten entries, and a
 * non-empty list that does not have exactly one principal. Undefined (not
 * sent) and the empty list (clears it) are fine. The database refuses the
 * same lists (a repeated code, a second principal); this answers with a 400
 * that names the field.
 */
export function diagnosisViolations(
  diagnoses: readonly DiagnosisInput[] | undefined,
): ValidationDetail[] {
  if (!diagnoses || diagnoses.length === 0) return [];
  const violations: ValidationDetail[] = [];
  const seen = new Set<string>();
  diagnoses.forEach(({ code }, index) => {
    const field = `diagnoses.${index}.code`;
    if (!diagnosisByCode(code))
      violations.push({
        field,
        message: `${field} must be a diagnosis of the catalog`,
      });
    else if (seen.has(code))
      violations.push({
        field,
        message: `${field} must not repeat another diagnosis`,
      });
    seen.add(code);
  });
  if (diagnoses.length > MAX_DIAGNOSES)
    violations.push({
      field: 'diagnoses',
      message: `diagnoses must have at most ${MAX_DIAGNOSES} entries`,
    });
  if (diagnoses.filter(({ isPrincipal }) => isPrincipal).length !== 1)
    violations.push({
      field: 'diagnoses',
      message: 'diagnoses must have exactly one principal diagnosis',
    });
  return violations;
}

/**
 * What a write that leaves an encounter COMPLETED must carry: at least one
 * diagnosis (docs/encounter-diagnosis.md). A list not sent counts as none, so
 * the caller asks only when the diagnoses the encounter will have are known:
 * the list of a create or of an edit that sends one, and the stored ones for
 * an edit that does not. Whether the entries are well formed is
 * `diagnosisViolations`. Any other status, or no status, asks nothing.
 */
export function completionViolations(
  status: EncounterStatus | undefined,
  diagnoses: readonly DiagnosisInput[] | undefined,
): ValidationDetail[] {
  if (status !== EncounterStatus.COMPLETED || (diagnoses?.length ?? 0) > 0)
    return [];
  return [
    {
      field: 'diagnoses',
      message:
        'diagnoses must have at least one entry to complete the encounter',
    },
  ];
}

/**
 * The diagnoses of an encounter as it answers them: the principal first, then
 * by code, each with its name from the catalog. A stored code that is no longer
 * in the catalog keeps its place, without a name.
 */
export function diagnosesView(
  rows: readonly DiagnosisInput[],
): DiagnosisView[] {
  return [...rows]
    .sort(
      (a, b) =>
        Number(b.isPrincipal) - Number(a.isPrincipal) ||
        (a.code < b.code ? -1 : a.code > b.code ? 1 : 0),
    )
    .map(({ code, isPrincipal }) => ({
      code,
      name: diagnosisByCode(code)?.name ?? '',
      isPrincipal,
    }));
}
