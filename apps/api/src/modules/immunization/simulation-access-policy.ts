import type { VerifiedAccessSession } from '../auth/access-credential.service';

export const SIMULATION_ACTION = {
  READ: 'read',
  REGISTER: 'register',
  CLASSIFY: 'classify',
} as const;

export interface SimulationSessionVerifier {
  verifySession(token: unknown): Promise<VerifiedAccessSession | null>;
}

/** Internal policy: callers must supply the actual online credential verifier. */
export class SimulationAccessPolicy {
  constructor(private readonly verifier: SimulationSessionVerifier) {}

  async authorize(
    token: unknown,
    action: unknown,
  ): Promise<VerifiedAccessSession | null> {
    try {
      const session = await this.verifier.verifySession(token);
      if (!session) return null;
      const role = session.account.role;
      if (role !== 'STUDENT' && role !== 'INSTRUCTOR' && role !== 'ADMIN')
        return null;
      if (
        action === SIMULATION_ACTION.READ ||
        action === SIMULATION_ACTION.REGISTER
      )
        return session;
      // Classification irreversibly opens a real patient row to every role
      // (decision D6), so only an administrator may do it.
      if (action === SIMULATION_ACTION.CLASSIFY && role === 'ADMIN')
        return session;
      return null;
    } catch {
      return null;
    }
  }
}
