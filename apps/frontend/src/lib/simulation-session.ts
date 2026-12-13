import { ApiClient, type SessionLocks } from './api-client.ts';

export {
  AccessDeniedError,
  LoginRateLimitedError,
  LoginRejectedError,
  SessionRequiredError,
  SessionUnavailableError,
  SubmissionUnconfirmedError,
  type SessionLocks,
} from './api-client.ts';

export const SESSION_PATH = {
  PATIENTS: '/simulation/patients/list',
  RECORDS: '/simulation/immunizations/list',
  REGISTER: '/simulation/immunizations/register',
} as const;

type SimulationPath = (typeof SESSION_PATH)[keyof typeof SESSION_PATH];
type SessionFetch = typeof globalThis.fetch;
type HttpResponse = Awaited<ReturnType<SessionFetch>>;

/**
 * The /simulation operations over the shared ApiClient transport. These Express
 * routes keep their own response format, so the raw response is returned.
 */
export class SimulationSessionClient {
  private readonly api: ApiClient;
  constructor(fetcher: SessionFetch, locks: SessionLocks | null) {
    this.api = new ApiClient(fetcher, locks);
  }

  login(username: string, password: string): Promise<void> {
    return this.api.login(username, password);
  }

  logout(): Promise<void> {
    return this.api.logout();
  }

  async request(path: SimulationPath, body: unknown): Promise<HttpResponse> {
    if (!Object.values(SESSION_PATH).includes(path))
      throw new TypeError('Unsupported simulation operation');
    // Only a registration writes; the list operations are reads sent as POST.
    const register = path === SESSION_PATH.REGISTER;
    return this.api.send('POST', path, {
      body,
      withRequestKey: register,
      unconfirmedOnFailure: register,
    });
  }
}
