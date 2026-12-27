import { ApiError, SubmissionUnconfirmedError } from './api-client.ts';
import { diagnosisKey, diagnosisRef, type Diagnosis } from './diagnoses.ts';
import {
  healthProblemFormErrors,
  type HealthProblemFormErrors,
} from './health-problems.ts';
import { patientDetailPath } from './patient-record.ts';
import { isPassiveRefusal, PASSIVE_REFUSAL_MESSAGE } from './patient-status.ts';

/** The background of a patient (docs/patient-background.md), in the order it is shown. */
export const BACKGROUND_FIELDS = [
  { name: 'allergies', label: 'Alergias' },
  { name: 'regularMedications', label: 'Medicamentos habituales' },
  { name: 'surgeries', label: 'Cirugías y hospitalizaciones' },
  { name: 'habits', label: 'Hábitos (tabaco, alcohol, actividad física)' },
  { name: 'other', label: 'Otros antecedentes personales' },
] as const;
export type BackgroundField = (typeof BACKGROUND_FIELDS)[number]['name'];

export type FamilyRelationship =
  | 'MOTHER'
  | 'FATHER'
  | 'SIBLING'
  | 'CHILD'
  | 'GRANDPARENT'
  | 'UNCLE_AUNT'
  | 'OTHER';

export const FAMILY_RELATIONSHIP_OPTIONS: ReadonlyArray<{
  value: FamilyRelationship;
  label: string;
}> = [
  { value: 'MOTHER', label: 'Madre' },
  { value: 'FATHER', label: 'Padre' },
  { value: 'SIBLING', label: 'Hermano o hermana' },
  { value: 'CHILD', label: 'Hijo o hija' },
  { value: 'GRANDPARENT', label: 'Abuelo o abuela' },
  { value: 'UNCLE_AUNT', label: 'Tío o tía' },
  { value: 'OTHER', label: 'Otro familiar' },
];

/** The limits of the API. */
export const BACKGROUND_TEXT_MAX_LENGTH = 2000;
export const FAMILY_CONDITION_MAX_LENGTH = 200;
export const FAMILY_HISTORY_MAX_ENTRIES = 30;
export const PROBLEMS_AT_CREATION_MAX = 20;

export interface FamilyHistoryEntry {
  condition: string;
  relationship: FamilyRelationship;
}

/** As GET /patients/:id/background answers it; version 0 is nothing recorded. */
export type PatientBackground = Record<BackgroundField, string | null> & {
  familyHistory: FamilyHistoryEntry[];
  version: number;
  updatedAt: string | null;
  updatedBy: { id: string; username: string } | null;
};

export const patientBackgroundPath = (patientId: string) =>
  `${patientDetailPath(patientId)}/background`;

export const familyHistoryLabel = ({
  condition,
  relationship,
}: FamilyHistoryEntry): string =>
  `${condition} (${FAMILY_RELATIONSHIP_OPTIONS.find(({ value }) => value === relationship)?.label.toLowerCase() ?? relationship})`;

export interface FamilyHistoryRow {
  condition: string;
  relationship: FamilyRelationship | '';
}
export type BackgroundFormValues = Record<BackgroundField, string> & {
  familyHistory: FamilyHistoryRow[];
};

export const EMPTY_BACKGROUND_FORM: BackgroundFormValues = {
  allergies: '',
  regularMedications: '',
  surgeries: '',
  habits: '',
  other: '',
  familyHistory: [],
};

export const backgroundForm = (
  background: PatientBackground,
): BackgroundFormValues => ({
  allergies: background.allergies ?? '',
  regularMedications: background.regularMedications ?? '',
  surgeries: background.surgeries ?? '',
  habits: background.habits ?? '',
  other: background.other ?? '',
  familyHistory: background.familyHistory,
});

export type BackgroundInput = Partial<Record<BackgroundField, string>> & {
  familyHistory: FamilyHistoryEntry[];
};

/** What is wrong with each row of the family history, by its place. */
export type FamilyHistoryErrors = Record<number, string>;

/**
 * The body of the background: what was written, trimmed. A family row left
 * blank is ignored, and one half filled in is refused.
 */
export function validateBackground(
  values: BackgroundFormValues,
):
  | { ok: true; input: BackgroundInput }
  | { ok: false; errors: FamilyHistoryErrors } {
  const errors: FamilyHistoryErrors = {};
  const familyHistory: FamilyHistoryEntry[] = [];
  values.familyHistory.forEach((row, index) => {
    const condition = row.condition.trim();
    if (!condition && !row.relationship) return;
    if (!condition) errors[index] = 'Escribe la patología del familiar.';
    else if (!row.relationship) errors[index] = 'Elige el parentesco.';
    else familyHistory.push({ condition, relationship: row.relationship });
  });
  if (Object.keys(errors).length > 0) return { ok: false, errors };
  const input: BackgroundInput = { familyHistory };
  for (const { name } of BACKGROUND_FIELDS) {
    const text = values[name].trim();
    if (text) input[name] = text;
  }
  return { ok: true, input };
}

/** A pathology added while the patient is being created. */
export interface FirstProblem {
  diagnosis: Diagnosis;
  /** Blank for today. */
  startedOn: string;
}

/** What is wrong with the start day of each pathology, by its diagnosis. */
export function firstProblemErrors(
  problems: readonly FirstProblem[],
  limits: { today: string; born?: string },
): Record<string, string> {
  return Object.fromEntries(
    problems.flatMap((problem) => {
      const { startedOn }: HealthProblemFormErrors = healthProblemFormErrors(
        problem,
        limits,
      );
      return startedOn ? [[diagnosisKey(problem.diagnosis), startedOn]] : [];
    }),
  );
}

/** What POST /patients carries of the primary record; nothing when it is blank. */
export function primaryRecordInput(
  background: BackgroundInput,
  problems: readonly FirstProblem[],
) {
  const { familyHistory, ...texts } = background;
  return {
    ...(familyHistory.length > 0 || Object.keys(texts).length > 0
      ? { background }
      : {}),
    ...(problems.length > 0
      ? {
          problems: problems.map(({ diagnosis, startedOn }) => ({
            ...diagnosisRef(diagnosis),
            ...(startedOn ? { startedOn } : {}),
          })),
        }
      : {}),
  };
}

export const isBackgroundConflict = (error: unknown): boolean =>
  error instanceof ApiError && error.code === 'BACKGROUND_VERSION_CONFLICT';

/** What to tell the user when saving the background fails. */
export function saveBackgroundFailureMessage(error: unknown): string {
  if (isPassiveRefusal(error)) return PASSIVE_REFUSAL_MESSAGE;
  if (isBackgroundConflict(error))
    return 'Otra persona cambió los antecedentes mientras los editabas. Copia lo que escribiste, cancela y vuelve a editar.';
  if (error instanceof SubmissionUnconfirmedError)
    return 'No se pudo confirmar si los antecedentes quedaron guardados. Cancela y revísalos antes de intentarlo de nuevo.';
  return 'No se pudieron guardar los antecedentes. Inténtalo de nuevo.';
}
