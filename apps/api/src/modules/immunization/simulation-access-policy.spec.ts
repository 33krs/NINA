import { describe, expect, it, jest } from '@jest/globals';
import type { VerifiedAccessSession } from '../auth/access-credential.service';
import {
  SIMULATION_ACTION,
  SimulationAccessPolicy,
} from './simulation-access-policy';

function session(
  role: 'STUDENT' | 'INSTRUCTOR' | 'ADMIN',
): VerifiedAccessSession {
  return {
    sessionId: 'session',
    account: { id: 'account', username: 'user', role, authVersion: 0 },
  };
}

describe('SimulationAccessPolicy', () => {
  it.each(['STUDENT', 'INSTRUCTOR', 'ADMIN'] as const)(
    '%s can read and register',
    async (role) => {
      const verifySession = jest.fn(async (token: unknown) => {
        void token;
        return session(role);
      });
      const policy = new SimulationAccessPolicy({ verifySession });
      expect(await policy.authorize('token', SIMULATION_ACTION.READ)).toEqual(
        session(role),
      );
      expect(
        await policy.authorize('token', SIMULATION_ACTION.REGISTER),
      ).toEqual(session(role));
      expect(verifySession).toHaveBeenCalledTimes(2);
    },
  );
  it('lets only an administrator classify patients', async () => {
    const policy = new SimulationAccessPolicy({
      verifySession: async () => session('ADMIN'),
    });
    expect(await policy.authorize('token', SIMULATION_ACTION.CLASSIFY)).toEqual(
      session('ADMIN'),
    );
  });
  it.each(['STUDENT', 'INSTRUCTOR'] as const)(
    '%s cannot classify patients',
    async (role) => {
      const policy = new SimulationAccessPolicy({
        verifySession: async () => session(role),
      });
      expect(
        await policy.authorize('token', SIMULATION_ACTION.CLASSIFY),
      ).toBeNull();
    },
  );
  it('rechecks the current role instead of caching prior authorization', async () => {
    const verifySession = jest
      .fn<(_token: unknown) => Promise<VerifiedAccessSession | null>>()
      .mockResolvedValueOnce(session('ADMIN'))
      .mockResolvedValueOnce(session('STUDENT'));
    const policy = new SimulationAccessPolicy({ verifySession });
    expect(await policy.authorize('token', SIMULATION_ACTION.CLASSIFY)).toEqual(
      session('ADMIN'),
    );
    expect(
      await policy.authorize('token', SIMULATION_ACTION.CLASSIFY),
    ).toBeNull();
  });
  it.each([
    'admin',
    'ADMIN ',
    ' ADMIN',
    'Admin',
    '',
    null,
    undefined,
    ['ADMIN'],
  ])('denies every action for the invalid role %j', async (role) => {
    const policy = new SimulationAccessPolicy({
      verifySession: async () =>
        ({
          sessionId: 'session',
          account: { id: 'account', username: 'user', role, authVersion: 0 },
        }) as unknown as VerifiedAccessSession,
    });
    for (const action of Object.values(SIMULATION_ACTION))
      expect(await policy.authorize('token', action)).toBeNull();
  });
  it('rejects student classification, missing sessions, unknown actions and verification failures', async () => {
    const verifySession = jest
      .fn<(_token: unknown) => Promise<VerifiedAccessSession | null>>()
      .mockResolvedValueOnce(session('STUDENT'))
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(session('ADMIN'))
      .mockRejectedValueOnce(new Error('unavailable'));
    const policy = new SimulationAccessPolicy({ verifySession });
    expect(
      await policy.authorize('token', SIMULATION_ACTION.CLASSIFY),
    ).toBeNull();
    expect(await policy.authorize('token', SIMULATION_ACTION.READ)).toBeNull();
    expect(await policy.authorize('token', 'unknown')).toBeNull();
    expect(await policy.authorize('token', SIMULATION_ACTION.READ)).toBeNull();
    expect(verifySession).toHaveBeenCalledTimes(4);
  });
});
