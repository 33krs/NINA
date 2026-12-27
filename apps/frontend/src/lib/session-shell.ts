import {
  LoginBusyError,
  LoginRateLimitedError,
  LoginRejectedError,
} from './api-client.ts';

export type ShellView = 'loading' | 'unavailable' | 'login' | 'app';

/**
 * What the application shell renders. Only a confirmed signed-in account
 * reaches the app; anything unrecognized keeps waiting. This is not access
 * control (the API enforces that); it keeps a signed-out browser from showing
 * application pages.
 */
export function shellView(
  status: string | null | undefined,
  restoreFailed: boolean,
): ShellView {
  if (status === 'signed-in') return 'app';
  if (status === 'signed-out') return 'login';
  return status === 'unknown' && restoreFailed ? 'unavailable' : 'loading';
}

/** The message for a failed login; it never says which field was wrong. */
export function loginMessage(error: unknown): string {
  if (error instanceof LoginRejectedError)
    return 'Usuario o contraseña incorrectos.';
  if (error instanceof LoginRateLimitedError)
    return 'Demasiados intentos. Espera antes de volver a intentarlo.';
  if (error instanceof LoginBusyError)
    return 'El servidor está ocupado. Espera unos segundos y vuelve a intentarlo.';
  return 'No se pudo iniciar sesión. Revisa la conexión.';
}

interface SignInStore {
  getState: () => {
    status: string;
    login: (username: string, password: string) => Promise<void>;
  };
}

export interface SignInFailure {
  message: string;
  /**
   * The login may have created the session while the answer or the account
   * lookup was lost, so the session can be checked without the password.
   */
  canRecheck: boolean;
}

/**
 * Signs in and answers the failure to show, or null when the account is
 * signed in. A login the API accepts is not a sign-in until /auth/me
 * confirms the account, so that case answers the generic message too.
 */
export async function signIn(
  store: SignInStore,
  username: string,
  password: string,
): Promise<SignInFailure | null> {
  try {
    await store.getState().login(username, password);
  } catch (error) {
    return {
      message: loginMessage(error),
      canRecheck: !(
        error instanceof LoginRejectedError ||
        error instanceof LoginRateLimitedError ||
        error instanceof LoginBusyError
      ),
    };
  }
  return store.getState().status === 'signed-in'
    ? null
    : { message: loginMessage(undefined), canRecheck: false };
}

interface RestoreStore {
  getState: () => { status: string; restore: () => Promise<void> };
}

/**
 * Asks the API again who is signed in, after a login whose outcome is
 * unknown. Answers the failure to show, or null when the account is signed in.
 * An unreachable API can be checked again; a session that does not exist
 * cannot, since only a new login creates one.
 */
export async function recheckSession(
  store: RestoreStore,
): Promise<SignInFailure | null> {
  try {
    await store.getState().restore();
  } catch {
    return {
      message: 'No se pudo comprobar la sesión. Revisa la conexión.',
      canRecheck: true,
    };
  }
  return store.getState().status === 'signed-in'
    ? null
    : {
        message:
          'No hay una sesión iniciada. Ingresa con tu usuario y contraseña.',
        canRecheck: false,
      };
}

export const LOGOUT_UNCONFIRMED_MESSAGE =
  'No se pudo confirmar el cierre de sesión. Vuelve a intentarlo.';

interface StatusStore {
  subscribe: (
    listener: (state: { status: string }, previous: { status: string }) => void,
  ) => () => void;
}

/**
 * Clears the server data when the account signs out, whatever the cause: a
 * logout, or an expired session found while restoring. The data belongs to
 * the account that read it. An unconfirmed logout keeps the account, so it
 * keeps the data. Returns the function that unbinds it.
 */
export function bindQueryCleanup(
  store: StatusStore,
  queries: { clear: () => void },
): () => void {
  return store.subscribe((state, previous) => {
    if (state.status === 'signed-out' && previous.status !== 'signed-out')
      queries.clear();
  });
}
