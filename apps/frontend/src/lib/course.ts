/** A class of students: their accounts, made from a list of names. */

import { USERNAME_RULE, canonicalUsername, isUsername } from './accounts.ts';
import { ApiError, SubmissionUnconfirmedError } from './api-client.ts';
import type { PrintDocument } from './printing.ts';

/** As the API, which refuses a longer list. */
export const COURSE_SIZE = 60;
const NAME_LENGTH = 100;

export interface CourseRow {
  name: string;
  username: string;
}

/**
 * The number or bullet in front of a listed name. A number counts only when a
 * name, or nothing, follows it, so an identifier such as a RUT stays.
 */
const LIST_MARKER =
  /^(?:[-*•·] ?|\d{1,3}(?: ?(?:\.?[º°]|\.-|[.)\-:]) ?(?=\p{L}|$)| (?=\p{L})|$))/u;

/** One name per line, as pasted from a list or a column of a spreadsheet. */
export const courseNames = (text: string): string[] =>
  text
    .split('\n')
    .map((line) =>
      line.replace(/\s+/g, ' ').trim().replace(LIST_MARKER, '').trim(),
    )
    .filter(Boolean);

export function courseNamesError(names: readonly string[]): string | undefined {
  if (names.length === 0) return 'Pega al menos un nombre, uno por línea.';
  if (names.length > COURSE_SIZE)
    return `Un curso admite hasta ${COURSE_SIZE} nombres por vez; pegaste ${names.length}.`;
  if (names.some((name) => name.length > NAME_LENGTH))
    return `Cada nombre admite hasta ${NAME_LENGTH} caracteres.`;
  return undefined;
}

/** What stops each row from being created, in the order of the rows. */
export function courseRowErrors(
  rows: readonly Pick<CourseRow, 'username'>[],
): (string | undefined)[] {
  const seen = new Set<string>();
  return rows.map((row) => {
    const username = canonicalUsername(row.username);
    if (!isUsername(username)) return USERNAME_RULE;
    if (seen.has(username)) return 'Este usuario está repetido en la lista.';
    seen.add(username);
    return undefined;
  });
}

/** The places in the list of the rows the API refused. */
export function takenRows(error: unknown): number[] {
  if (!(error instanceof ApiError) || !Array.isArray(error.details)) return [];
  return error.details.flatMap((detail: { field?: unknown }) => {
    const match = /^usernames\.(\d+)$/.exec(String(detail?.field));
    return match ? [Number(match[1])] : [];
  });
}

/** Tells the list of one attempt from that of another. */
export const courseKey = (rows: readonly Pick<CourseRow, 'username'>[]) =>
  rows.map((row) => canonicalUsername(row.username)).join(' ');

/**
 * All of a list taken, after an attempt at that same list whose answer was
 * lost: that attempt saved it, since a course is created whole or not at all.
 */
export const createdByLostAttempt = (
  error: unknown,
  rows: readonly Pick<CourseRow, 'username'>[],
  lostKey: string | undefined,
): boolean =>
  lostKey === courseKey(rows) && takenRows(error).length === rows.length;

export function createCourseFailureMessage(error: unknown): string {
  if (takenRows(error).length > 0)
    return 'No se creó ninguna cuenta: hay usuarios que ya existen. Corrígelos o quítalos.';
  if (error instanceof ApiError && error.status === 400)
    return 'Revisa los datos e inténtalo de nuevo.';
  if (error instanceof SubmissionUnconfirmedError)
    return 'No se pudo confirmar si el curso quedó creado. Pulsa el botón de crear otra vez sin cambiar la lista: si ya existe, se mostrará sin duplicar cuentas.';
  return 'No se pudo crear el curso. Inténtalo de nuevo.';
}

/** Two columns when pasted into a spreadsheet. */
export const courseText = (rows: readonly CourseRow[]): string =>
  rows.map(({ name, username }) => `${name}\t${username}`).join('\n');

export const courseDocument = (rows: readonly CourseRow[]): PrintDocument => ({
  title: 'Cuentas del curso',
  fields: [['Cuentas', String(rows.length)]],
  columns: ['Nombre', 'Usuario'],
  rows: rows.map(({ name, username }) => [name, username]),
});
