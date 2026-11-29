export const SESSION_PATH = {
  PATIENTS: '/simulation/patients/list',
  RECORDS: '/simulation/immunizations/list',
  REGISTER: '/simulation/immunizations/register',
} as const;

type SimulationPath = (typeof SESSION_PATH)[keyof typeof SESSION_PATH];
type SessionFetch = typeof globalThis.fetch;
type HttpResponse = Awaited<ReturnType<SessionFetch>>;

/** The browser's same-origin Web Locks manager serializes session changes across tabs. */
export interface SessionLocks {
  request<T>(name: string, callback: () => Promise<T>): Promise<T>;
}

export class SessionRequiredError extends Error {}
export class SessionUnavailableError extends Error {}
export class SubmissionUnconfirmedError extends Error {}
export class AccessDeniedError extends Error {}
export class LoginRejectedError extends Error {}
export class LoginRateLimitedError extends Error {}

const TRUSTED_ORIGIN = 'https://localhost:3001';
const LOCK_NAME = 'nina-session-lifecycle';
const REQUEST_TIMEOUT_MS = 15_000;

/** Browser-only session transport: no tokens or credentials are stored by this class. */
export class SimulationSessionClient {
  private readonly fetcher: SessionFetch;
  private readonly locks: SessionLocks | null;
  constructor(fetcher: SessionFetch, locks: SessionLocks | null) {
    this.fetcher = fetcher;
    this.locks = locks;
  }

  private async locked<T>(work: () => Promise<T>): Promise<T> {
    try {
      if (
        !this.locks ||
        globalThis.isSecureContext !== true ||
        globalThis.location.origin !== TRUSTED_ORIGIN
      )
        throw new Error();
    } catch {
      throw new SessionUnavailableError();
    }
    return this.locks.request(LOCK_NAME, work);
  }

  private async post(
    path: string,
    body: unknown,
    requestKey?: string,
  ): Promise<HttpResponse> {
    const controller = new globalThis.AbortController();
    const timeout = globalThis.setTimeout(
      () => controller.abort(),
      REQUEST_TIMEOUT_MS,
    );
    try {
      return await this.fetcher(path, {
        method: 'POST',
        credentials: 'same-origin',
        mode: 'same-origin',
        cache: 'no-store',
        redirect: 'error',
        headers: {
          'content-type': 'application/json',
          'x-nina-csrf-protection': '1',
          ...(requestKey ? { 'x-nina-idempotency-key': requestKey } : {}),
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
    } finally {
      globalThis.clearTimeout(timeout);
    }
  }

  async login(username: string, password: string): Promise<void> {
    return this.locked(async () => {
      let result: HttpResponse;
      try {
        result = await this.post('/auth/login', { username, password });
      } catch {
        throw new SessionUnavailableError();
      }
      if (result.status === 204) return;
      if (result.status === 401) throw new LoginRejectedError();
      if (result.status === 429) throw new LoginRateLimitedError();
      throw new SessionUnavailableError();
    });
  }

  async logout(): Promise<void> {
    return this.locked(async () => {
      let result: HttpResponse;
      try {
        result = await this.post('/auth/logout', {});
      } catch {
        throw new SessionUnavailableError();
      }
      if (result.status !== 204) throw new SessionUnavailableError();
    });
  }

  async request(path: SimulationPath, body: unknown): Promise<HttpResponse> {
    if (!Object.values(SESSION_PATH).includes(path))
      throw new TypeError('Unsupported simulation operation');
    return this.locked(async () => {
      const requestKey =
        path === SESSION_PATH.REGISTER
          ? globalThis.crypto.randomUUID()
          : undefined;
      let result: HttpResponse;
      try {
        result = await this.post(path, body, requestKey);
      } catch {
        if (path === SESSION_PATH.REGISTER)
          throw new SubmissionUnconfirmedError();
        throw new SessionUnavailableError();
      }
      if (result.status !== 401) return result;

      let refreshed: HttpResponse;
      try {
        refreshed = await this.post('/auth/refresh', {});
      } catch {
        throw new SessionUnavailableError();
      }
      if (refreshed.status === 401) throw new SessionRequiredError();
      if (refreshed.status !== 204) throw new SessionUnavailableError();

      try {
        result = await this.post(path, body, requestKey);
      } catch {
        if (path === SESSION_PATH.REGISTER)
          throw new SubmissionUnconfirmedError();
        throw new SessionUnavailableError();
      }
      if (result.status === 401) throw new AccessDeniedError();
      return result;
    });
  }
}
