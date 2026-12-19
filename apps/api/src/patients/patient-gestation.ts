import type { ValidationDetail } from '../common/validation-exception';

/**
 * A patient's gestational age at birth (docs/patient-gestational-age.md):
 * completed weeks plus days. Optional; patients created before it was recorded
 * keep null in both fields.
 */
export const GESTATIONAL_WEEKS_MIN = 22;
export const GESTATIONAL_WEEKS_MAX = 44;
export const GESTATIONAL_DAYS_MAX = 6;

export interface GestationInput {
  gestationalWeeksAtBirth?: number;
  gestationalDaysAtBirth?: number;
}

const missing = (field: string, other: string): ValidationDetail => ({
  field,
  message: `${field} must be sent together with ${other}`,
});

/**
 * The two fields travel together. The database enforces the same pairing with
 * Patient_gestationalAge_check; this answers with a clear 400.
 */
export function gestationViolations({
  gestationalWeeksAtBirth: weeks,
  gestationalDaysAtBirth: days,
}: GestationInput): ValidationDetail[] {
  if (weeks !== undefined && days === undefined)
    return [missing('gestationalDaysAtBirth', 'gestationalWeeksAtBirth')];
  if (days !== undefined && weeks === undefined)
    return [missing('gestationalWeeksAtBirth', 'gestationalDaysAtBirth')];
  return [];
}

/**
 * The gestational fields an edit writes. They are never cleared, so the edit
 * either carries both values or none.
 */
export function gestationEdit(
  input: GestationInput,
):
  | { violations: ValidationDetail[] }
  | { violations: []; data: GestationInput } {
  const violations = gestationViolations(input);
  if (violations.length) return { violations };
  const { gestationalWeeksAtBirth, gestationalDaysAtBirth } = input;
  return {
    violations: [],
    data:
      gestationalWeeksAtBirth === undefined ||
      gestationalDaysAtBirth === undefined
        ? {}
        : { gestationalWeeksAtBirth, gestationalDaysAtBirth },
  };
}
