import { EncounterStatus } from '@prisma/client';
import type { ValidationDetail } from '../../common/validation-exception';
import {
  diagnosisKey,
  diagnosisRefViolation,
  namedDiagnosis,
  type DiagnosisRef,
} from './diagnosis-catalog';

/** ASSUMPTION (docs/encounter-diagnosis.md): an encounter carries ten diagnoses at most. */
export const MAX_DIAGNOSES = 10;

/** One diagnosis as a client writes it, or as it is stored. */
export interface DiagnosisInput extends DiagnosisRef {
  isPrincipal: boolean;
}

/** One diagnosis as an encounter answers it; a written one has no code. */
export interface DiagnosisView {
  code: string | null;
  name: string;
  isPrincipal: boolean;
}

/**
 * What is wrong with a list a client wants to write, all at once: an entry
 * that is neither a code of the catalog nor a written text, one that repeats
 * another, more than ten entries, and a
 * non-empty list that does not have exactly one principal. Undefined (not
 * sent) and the empty list (clears it) are fine. The database refuses the
 * same lists (a repeated code, a second principal); this answers with a 400
 * that names the field. `held` are the texts the encounter already has.
 */
export function diagnosisViolations(
  diagnoses: readonly DiagnosisInput[] | undefined,
  held: readonly string[] = [],
): ValidationDetail[] {
  if (!diagnoses || diagnoses.length === 0) return [];
  const violations: ValidationDetail[] = [];
  const seen = new Set<string>();
  diagnoses.forEach((diagnosis, index) => {
    const field = `diagnoses.${index}`;
    const wrong = diagnosisRefViolation(
      diagnosis,
      `${field}.code`,
      `${field}.text`,
      held,
    );
    if (wrong) violations.push(wrong);
    else if (seen.has(diagnosisKey(diagnosis))) {
      const repeated = `${field}.${diagnosis.code ? 'code' : 'text'}`;
      violations.push({
        field: repeated,
        message: `${repeated} must not repeat another diagnosis`,
      });
    } else seen.add(diagnosisKey(diagnosis));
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
 * by code, then the written ones by what they say. A stored code that is no
 * longer in the catalog keeps its place, without a name.
 */
export function diagnosesView(
  rows: readonly DiagnosisInput[],
): DiagnosisView[] {
  return rows
    .map((row) => ({
      ...namedDiagnosis(row)!,
      isPrincipal: row.isPrincipal,
    }))
    .sort(
      (a, b) =>
        Number(b.isPrincipal) - Number(a.isPrincipal) ||
        Number(a.code === null) - Number(b.code === null) ||
        (a.code ?? a.name).localeCompare(b.code ?? b.name, 'es'),
    );
}
