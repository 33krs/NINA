import { patientDetailPath } from './patient-record.ts';

/**
 * A guarantee of a patient, as GET /patients/:id/ges answers it
 * (docs/health-problems.md, "GES"): the active problem and the GES problem it
 * matches. A practice subset of the official list, not the whole of it.
 */
export interface GesGuarantee {
  code: string;
  name: string;
  gesProblem: string;
}

export interface GesAnswer {
  guarantees: GesGuarantee[];
}

export const patientGesPath = (id: string) => `${patientDetailPath(id)}/ges`;

/** The GES problem an active problem of this code matches, or null when it has no guarantee. */
export function gesProblemOf(
  guarantees: readonly GesGuarantee[] | undefined,
  /** Null for a problem written by hand, which has no guarantee. */
  code: string | null,
): string | null {
  return (
    guarantees?.find((guarantee) => guarantee.code === code)?.gesProblem ?? null
  );
}

/** The line shown under a problem that has a guarantee. */
export function gesNote(gesProblem: string): string {
  return `Garantía GES: ${gesProblem}`;
}

/** What to tell the user when the guarantees cannot be read. */
export function gesFailureMessage(): string {
  return 'No se pudieron cargar las garantías GES.';
}
