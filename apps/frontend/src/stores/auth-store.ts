import { create } from 'zustand';
import {
  AccessDeniedError,
  SessionRequiredError,
  SessionUnavailableError,
  type ApiClient,
} from '../lib/api-client.ts';
import { getApiClient } from '../lib/api.ts';
import { usePatientStore } from './patient-store.ts';

export const ACCOUNT_ROLES = ['ADMIN', 'INSTRUCTOR', 'STUDENT'] as const;
export type AccountRole = (typeof ACCOUNT_ROLES)[number];

/** The signed-in account, as GET /auth/me answers it. */
export interface CurrentAccount {
  id: string;
  username: string;
  role: AccountRole;
}

/** unknown: not asked yet, or the last answer could not be read. */
export type AuthStatus = 'unknown' | 'signed-in' | 'signed-out';

export interface AuthState {
  status: AuthStatus;
  account: CurrentAccount | null;
  /** Asks the API who is signed in. An unreachable API keeps the state and throws. */
  restore: () => Promise<void>;
  /** Signs in and loads the account. A rejected login throws and changes nothing. */
  login: (username: string, password: string) => Promise<void>;
  /**
   * Signs out. The active patient is dropped first; an unconfirmed logout
   * throws and keeps the account, since the session may still be valid.
   */
  logout: () => Promise<void>;
}

export type AuthClient = Pick<ApiClient, 'get' | 'login' | 'logout'>;

function readAccount(value: unknown): CurrentAccount {
  if (typeof value !== 'object' || value === null)
    throw new SessionUnavailableError();
  const { id, username, role } = value as Record<string, unknown>;
  if (
    typeof id !== 'string' ||
    typeof username !== 'string' ||
    !ACCOUNT_ROLES.includes(role as AccountRole)
  )
    throw new SessionUnavailableError();
  return { id, username, role: role as AccountRole };
}

/** Builds the auth store over a client; useAuthStore uses the page's shared one. */
export function createAuthStore(client: () => AuthClient) {
  return create<AuthState>()((set, get) => {
    const signedOut = () => {
      usePatientStore.getState().clearPatient();
      set({ status: 'signed-out', account: null });
    };
    return {
      status: 'unknown',
      account: null,
      restore: async () => {
        let answer: unknown;
        try {
          answer = await client().get<unknown>('/auth/me');
        } catch (error) {
          if (
            error instanceof SessionRequiredError ||
            error instanceof AccessDeniedError
          )
            return signedOut();
          throw error;
        }
        set({ status: 'signed-in', account: readAccount(answer) });
      },
      login: async (username, password) => {
        usePatientStore.getState().clearPatient();
        await client().login(username, password);
        await get().restore();
      },
      logout: async () => {
        usePatientStore.getState().clearPatient();
        await client().logout();
        signedOut();
      },
    };
  });
}

export const useAuthStore = createAuthStore(getApiClient);
