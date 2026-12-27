type SessionFetch = typeof globalThis.fetch;
type HttpResponse = Awaited<ReturnType<SessionFetch>>;

/** The browser's same-origin Web Locks manager serializes session changes across tabs. */
export interface SessionLocks {
  request<T>(name: string, callback: () => Promise<T>): Promise<T>;
}

/** The session expired and could not be renewed: sign in again. */
export class SessionRequiredError extends Error {}
/** The API could not be reached, or answered outside its contract. */
export class SessionUnavailableError extends Error {}
/** A write was sent but its outcome is unknown; it is never retried automatically. */
export class SubmissionUnconfirmedError extends Error {}
/** The session was renewed and the request is still unauthorized. */
export class AccessDeniedError extends Error {}
export class LoginRejectedError extends Error {}
export class LoginRateLimitedError extends Error {}
export class LoginBusyError extends Error {}

export interface ApiErrorBody {
  statusCode: number;
  code: string;
  message: string;
  details?: unknown;
}

/** An error answered by a Nest route as { error: { statusCode, code, message } }. */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details: unknown;
  constructor(body: ApiErrorBody) {
    super(body.message);
    this.name = 'ApiError';
    this.status = body.statusCode;
    this.code = body.code;
    this.details = body.details;
  }
}

export interface PageMeta {
  total: number;
  page: number;
  pageSize: number;
}
export interface Page<T> {
  items: T[];
  meta: PageMeta;
}

export type ApiMethod = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
export interface SendOptions {
  body?: unknown;
  /** Attach one fresh x-nina-idempotency-key, reused if the request is retried. */
  withRequestKey?: boolean;
  /** Whether a lost request may have taken effect. Defaults to every method but GET. */
  unconfirmedOnFailure?: boolean;
  /** Read the whole body before the request deadline ends; the response is returned buffered. */
  bufferBody?: boolean;
}
export interface ApiClientOptions {
  /** Deadline for each request, response body included when it is buffered. */
  timeoutMs?: number;
}

export const TRUSTED_ORIGIN = 'https://localhost:3001';
const LOCK_NAME = 'nina-session-lifecycle';
const REQUEST_TIMEOUT_MS = 15_000;

function isSameOriginPath(path: unknown): path is string {
  return (
    typeof path === 'string' &&
    path.startsWith('/') &&
    !path.startsWith('//') &&
    !path.includes('\\')
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isCount(value: unknown, minimum: number): value is number {
  return Number.isInteger(value) && (value as number) >= minimum;
}

function isPageMeta(value: unknown): value is PageMeta {
  return (
    isRecord(value) &&
    isCount(value.total, 0) &&
    isCount(value.page, 1) &&
    isCount(value.pageSize, 1)
  );
}

function isErrorBody(value: unknown): value is ApiErrorBody {
  return (
    isRecord(value) &&
    typeof value.statusCode === 'number' &&
    typeof value.code === 'string' &&
    typeof value.message === 'string'
  );
}

/**
 * The single browser transport of the API: same-origin cookies, the public
 * CSRF marker, a request timeout, and one session renewal per expired request,
 * serialized across tabs. No tokens or credentials are stored by this class.
 */
export class ApiClient {
  private readonly fetcher: SessionFetch;
  private readonly locks: SessionLocks | null;
  private readonly timeoutMs: number;
  constructor(
    fetcher: SessionFetch,
    locks: SessionLocks | null,
    options: ApiClientOptions = {},
  ) {
    this.fetcher = fetcher;
    this.locks = locks;
    this.timeoutMs = options.timeoutMs ?? REQUEST_TIMEOUT_MS;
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

  private async transmit(
    method: ApiMethod,
    path: string,
    body: unknown,
    requestKey?: string,
    bufferBody = false,
  ): Promise<HttpResponse> {
    const controller = new globalThis.AbortController();
    const timeout = globalThis.setTimeout(
      () => controller.abort(),
      this.timeoutMs,
    );
    const hasBody = body !== undefined;
    try {
      const response = await this.fetcher(path, {
        method,
        credentials: 'same-origin',
        mode: 'same-origin',
        cache: 'no-store',
        redirect: 'error',
        headers: {
          ...(hasBody ? { 'content-type': 'application/json' } : {}),
          'x-nina-csrf-protection': '1',
          ...(requestKey ? { 'x-nina-idempotency-key': requestKey } : {}),
        },
        ...(hasBody ? { body: JSON.stringify(body) } : {}),
        signal: controller.signal,
      });
      if (!bufferBody) return response;
      if (response.status === 401) {
        // The answer to a 401 is a session renewal, which never needs its
        // body, so a cut or stalled body must not block the renewal.
        void response.body?.cancel().catch(() => undefined);
        return response;
      }
      // Read the body before the deadline ends, so a stalled or cut body
      // fails like a lost request instead of waiting forever.
      const text = await response.text();
      return new globalThis.Response(text === '' ? null : text, {
        status: response.status,
        statusText: response.statusText,
        headers: response.headers,
      });
    } finally {
      globalThis.clearTimeout(timeout);
    }
  }

  async login(username: string, password: string): Promise<void> {
    return this.locked(async () => {
      let result: HttpResponse;
      try {
        result = await this.transmit('POST', '/auth/login', {
          username,
          password,
        });
      } catch {
        throw new SessionUnavailableError();
      }
      if (result.status === 204) return;
      if (result.status === 401) throw new LoginRejectedError();
      if (result.status === 429) throw new LoginRateLimitedError();
      if (result.status === 503) throw new LoginBusyError();
      throw new SessionUnavailableError();
    });
  }

  async logout(): Promise<void> {
    return this.locked(async () => {
      let result: HttpResponse;
      try {
        result = await this.transmit('POST', '/auth/logout', {});
      } catch {
        throw new SessionUnavailableError();
      }
      if (result.status !== 204) throw new SessionUnavailableError();
    });
  }

  /**
   * Sends one request and returns the raw response. A 401 renews the session
   * once and retries; a lost request is never retried.
   */
  async send(
    method: ApiMethod,
    path: string,
    options: SendOptions = {},
  ): Promise<HttpResponse> {
    if (!isSameOriginPath(path)) throw new TypeError('Unsupported API path');
    const unconfirmed = options.unconfirmedOnFailure ?? method !== 'GET';
    const lost = () =>
      unconfirmed
        ? new SubmissionUnconfirmedError()
        : new SessionUnavailableError();
    return this.locked(async () => {
      const requestKey = options.withRequestKey
        ? globalThis.crypto.randomUUID()
        : undefined;
      let result: HttpResponse;
      try {
        result = await this.transmit(
          method,
          path,
          options.body,
          requestKey,
          options.bufferBody,
        );
      } catch {
        throw lost();
      }
      if (result.status !== 401) return result;

      let refreshed: HttpResponse;
      try {
        refreshed = await this.transmit('POST', '/auth/refresh', {});
      } catch {
        throw new SessionUnavailableError();
      }
      if (refreshed.status === 401) throw new SessionRequiredError();
      if (refreshed.status !== 204) throw new SessionUnavailableError();

      try {
        result = await this.transmit(
          method,
          path,
          options.body,
          requestKey,
          options.bufferBody,
        );
      } catch {
        throw lost();
      }
      if (result.status === 401) throw new AccessDeniedError();
      return result;
    });
  }

  /**
   * Sends a request to a Nest route and opens its { data } / { error } envelope.
   * An error envelope is a definite answer. Any other answer outside the
   * contract leaves a write's outcome unknown, so it is reported unconfirmed.
   * A DELETE may also answer 204 with no body, which is a success.
   */
  private async envelope(
    method: ApiMethod,
    path: string,
    body?: unknown,
  ): Promise<Record<string, unknown>> {
    const outsideContract = () =>
      method === 'GET'
        ? new SessionUnavailableError()
        : new SubmissionUnconfirmedError();
    const response = await this.send(method, path, { body, bufferBody: true });
    if (method === 'DELETE' && response.status === 204)
      return { data: undefined };
    let payload: unknown;
    try {
      payload = JSON.parse(await response.text());
    } catch {
      throw outsideContract();
    }
    if (response.ok && isRecord(payload) && 'data' in payload) return payload;
    if (!response.ok && isRecord(payload) && isErrorBody(payload.error))
      throw new ApiError(payload.error);
    throw outsideContract();
  }

  async get<T>(path: string): Promise<T> {
    return (await this.envelope('GET', path)).data as T;
  }

  async getPage<T>(path: string): Promise<Page<T>> {
    const payload = await this.envelope('GET', path);
    if (!Array.isArray(payload.data) || !isPageMeta(payload.meta))
      throw new SessionUnavailableError();
    const { total, page, pageSize } = payload.meta;
    return { items: payload.data as T[], meta: { total, page, pageSize } };
  }

  async post<T>(path: string, body: unknown): Promise<T> {
    return (await this.envelope('POST', path, body)).data as T;
  }

  async patch<T>(path: string, body: unknown): Promise<T> {
    return (await this.envelope('PATCH', path, body)).data as T;
  }

  async put<T>(path: string, body: unknown): Promise<T> {
    return (await this.envelope('PUT', path, body)).data as T;
  }

  async delete<T>(path: string): Promise<T> {
    return (await this.envelope('DELETE', path)).data as T;
  }
}
