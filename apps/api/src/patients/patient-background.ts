import type { FamilyRelationship } from '@prisma/client';

/**
 * The background of a patient (docs/patient-background.md): what does not
 * depend on one encounter. Every field is optional, and a patient with nothing
 * recorded has no row, which reads as version 0.
 */
export const BACKGROUND_TEXTS = [
  'surgeries',
  'allergies',
  'regularMedications',
  'habits',
  'other',
] as const;
export type BackgroundText = (typeof BACKGROUND_TEXTS)[number];

export const FAMILY_RELATIONSHIPS = [
  'MOTHER',
  'FATHER',
  'SIBLING',
  'CHILD',
  'GRANDPARENT',
  'UNCLE_AUNT',
  'OTHER',
] as const satisfies readonly FamilyRelationship[];

export const BACKGROUND_TEXT_MAX_LENGTH = 2000;
export const FAMILY_CONDITION_MAX_LENGTH = 200;
export const FAMILY_HISTORY_MAX_ENTRIES = 30;

export interface FamilyHistoryInput {
  condition: string;
  relationship: FamilyRelationship;
}

export type BackgroundInput = Partial<Record<BackgroundText, string | null>> & {
  familyHistory?: FamilyHistoryInput[];
};

export type BackgroundContent = Record<BackgroundText, string | null> & {
  familyHistory: FamilyHistoryInput[];
};

/** What is stored: trimmed, and null for a text that is absent or blank. */
export function backgroundContent(input: BackgroundInput): BackgroundContent {
  const text = (name: BackgroundText) => input[name]?.trim() || null;
  return {
    surgeries: text('surgeries'),
    allergies: text('allergies'),
    regularMedications: text('regularMedications'),
    habits: text('habits'),
    other: text('other'),
    familyHistory: (input.familyHistory ?? []).map(
      ({ condition, relationship }) => ({
        condition: condition.trim(),
        relationship,
      }),
    ),
  };
}

/** Whether there is nothing to record. */
export function isEmptyBackground(content: BackgroundContent): boolean {
  return (
    content.familyHistory.length === 0 &&
    BACKGROUND_TEXTS.every((name) => content[name] === null)
  );
}

/** The rows of the family history, in the order they were written. */
export function familyHistoryRows(entries: FamilyHistoryInput[]) {
  return entries.map((entry, position) => ({ ...entry, position }));
}
