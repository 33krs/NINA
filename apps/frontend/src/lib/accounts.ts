import type { AccountRole } from '../stores/auth-store.ts';
import { ApiError, SubmissionUnconfirmedError } from './api-client.ts';

/** One account as GET /accounts lists it. */
export interface Account {
  id: string;
  username: string;
  role: AccountRole;
  createdAt: string;
}

export const ROLE_LABELS: Record<AccountRole, string> = {
  ADMIN: 'Administrador',
  INSTRUCTOR: 'Instructor',
  STUDENT: 'Estudiante',
};

/** As the API, which is the one that decides. */
export const managesAccounts = (role: string | undefined): boolean =>
  role === 'ADMIN' || role === 'INSTRUCTOR';

export const accountsPath = (page: number): string =>
  page > 1 ? `/accounts?page=${page}` : '/accounts';

export interface AccountFormValues {
  username: string;
  password: string;
}

export type AccountFormErrors = Partial<AccountFormValues>;

const USERNAME = /^[a-z0-9][a-z0-9._-]{2,31}$/;
export const USERNAME_RULE =
  'Usa de 3 a 32 letras sin tilde, números, puntos o guiones, empezando con una letra o un número.';
export const PASSWORD_RULE = 'La contraseña necesita entre 6 y 128 caracteres.';

export const canonicalUsername = (value: string): string =>
  value.trim().toLowerCase();

export const isUsername = (value: string): boolean => USERNAME.test(value);

export function passwordError(password: string): string | undefined {
  const characters = Array.from(password).length;
  return characters < 6 || characters > 128 ? PASSWORD_RULE : undefined;
}

export function validateAccountForm(
  values: AccountFormValues,
):
  | { ok: true; input: AccountFormValues }
  | { ok: false; errors: AccountFormErrors } {
  const username = canonicalUsername(values.username);
  const errors: AccountFormErrors = {};
  if (!isUsername(username)) errors.username = USERNAME_RULE;
  const password = passwordError(values.password);
  if (password) errors.password = password;
  return Object.keys(errors).length > 0
    ? { ok: false, errors }
    : { ok: true, input: { username, password: values.password } };
}

export const usernameTaken = (error: unknown): boolean =>
  error instanceof ApiError && error.code === 'ACCOUNT_USERNAME_TAKEN';

export function createAccountFailureMessage(error: unknown): string {
  if (usernameTaken(error)) return 'Ese usuario ya existe.';
  if (error instanceof ApiError && error.status === 400)
    return 'Revisa los datos e inténtalo de nuevo.';
  if (error instanceof SubmissionUnconfirmedError)
    return 'No se pudo confirmar si la cuenta quedó creada. Revisa la lista antes de intentarlo de nuevo.';
  return 'No se pudo crear la cuenta. Inténtalo de nuevo.';
}

/** Only an administrator, and only for the accounts the list shows them. */
export const setsPasswords = (role: string | undefined): boolean =>
  role === 'ADMIN';

export const accountPasswordPath = (id: string): string =>
  `/accounts/${encodeURIComponent(id)}/password`;

export function setPasswordFailureMessage(error: unknown): string {
  if (error instanceof ApiError && error.code === 'ACCOUNT_NOT_FOUND')
    return 'Esta cuenta ya no se puede cambiar. Actualiza la página.';
  if (error instanceof ApiError && error.status === 400)
    return 'Revisa los datos e inténtalo de nuevo.';
  if (error instanceof SubmissionUnconfirmedError)
    return 'No se pudo confirmar el cambio de contraseña. Inténtalo de nuevo.';
  return 'No se pudo cambiar la contraseña. Inténtalo de nuevo.';
}
