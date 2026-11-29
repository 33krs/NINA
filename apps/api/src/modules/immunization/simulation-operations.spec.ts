import { describe, expect, it, jest } from '@jest/globals';
import { SimulationOperations } from './simulation-operations';
import {
  SIMULATION_ACTION,
  SimulationAccessPolicy,
} from './simulation-access-policy';

const actor = {
  sessionId: 'session',
  account: {
    id: 'verified-actor',
    username: 'practice',
    role: 'INSTRUCTOR' as const,
    authVersion: 0,
  },
};
const input = {
  patientId: 'patient',
  vaccineCode: 'training',
  dateAdministered: '2026-01-01',
};

describe('SimulationOperations', () => {
  it('requires authorization for each operation and records only the verified actor', async () => {
    const authorize = jest.fn(async (token: unknown, action: unknown) => {
      void token;
      void action;
      return actor;
    });
    const listSimulated = jest.fn(async () => []);
    const isSimulated = jest.fn(async () => true);
    const findByPatient = jest.fn(async () => []);
    const create = jest.fn(async () => undefined);
    const markPatientSimulated = jest.fn(async () => true);
    const operations = new SimulationOperations(
      { authorize },
      { listSimulated, isSimulated },
      { findByPatient, create },
      { markPatientSimulated },
    );
    await operations.listPatients('access');
    await operations.listImmunizations('access', 'patient');
    await operations.register('access', input);
    await operations.classify('access', 'patient');
    expect(authorize.mock.calls.map((call) => call[1])).toEqual([
      SIMULATION_ACTION.READ,
      SIMULATION_ACTION.READ,
      SIMULATION_ACTION.REGISTER,
      SIMULATION_ACTION.CLASSIFY,
    ]);
    expect(create).toHaveBeenCalledWith(input, actor.account.id);
    expect(markPatientSimulated).toHaveBeenCalledWith(
      'patient',
      actor.account.id,
    );
  });
  it('denies access before any patient or storage operation', async () => {
    const authorize = jest.fn(async () => null);
    const listSimulated = jest.fn(async () => []);
    const isSimulated = jest.fn(async () => true);
    const findByPatient = jest.fn(async () => []);
    const create = jest.fn(async () => undefined);
    const markPatientSimulated = jest.fn(async () => true);
    const operations = new SimulationOperations(
      { authorize },
      { listSimulated, isSimulated },
      { findByPatient, create },
      { markPatientSimulated },
    );
    await expect(operations.register('bad', input)).rejects.toThrow();
    await expect(operations.classify('bad', 'patient')).rejects.toThrow();
    await expect(operations.listPatients('bad')).rejects.toThrow();
    await expect(
      operations.listImmunizations('bad', 'patient'),
    ).rejects.toThrow();
    expect(listSimulated).not.toHaveBeenCalled();
    expect(isSimulated).not.toHaveBeenCalled();
    expect(findByPatient).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
    expect(markPatientSimulated).not.toHaveBeenCalled();
  });
  it('applies the current verified role before classification', async () => {
    const verifySession = jest.fn(async () => ({
      ...actor,
      account: { ...actor.account, role: 'STUDENT' as const },
    }));
    const policy = new SimulationAccessPolicy({ verifySession });
    const listSimulated = jest.fn(async () => []);
    const isSimulated = jest.fn(async () => true);
    const findByPatient = jest.fn(async () => []);
    const create = jest.fn(async () => undefined);
    const markPatientSimulated = jest.fn(async () => true);
    const operations = new SimulationOperations(
      policy,
      { listSimulated, isSimulated },
      { findByPatient, create },
      { markPatientSimulated },
    );
    await expect(operations.classify('access', 'patient')).rejects.toThrow();
    expect(markPatientSimulated).not.toHaveBeenCalled();
    await operations.register('access', input);
    expect(create).toHaveBeenCalledWith(input, actor.account.id);
    expect(verifySession).toHaveBeenCalledTimes(2);
  });
  it('does not read or create records for an unclassified patient', async () => {
    const authorize = jest.fn(async () => actor);
    const listSimulated = jest.fn(async () => []);
    const isSimulated = jest.fn(async () => false);
    const findByPatient = jest.fn(async () => []);
    const create = jest.fn(async () => undefined);
    const markPatientSimulated = jest.fn(async () => true);
    const operations = new SimulationOperations(
      { authorize },
      { listSimulated, isSimulated },
      { findByPatient, create },
      { markPatientSimulated },
    );
    await expect(operations.register('access', input)).rejects.toThrow();
    await expect(
      operations.listImmunizations('access', 'patient'),
    ).rejects.toThrow();
    expect(create).not.toHaveBeenCalled();
    expect(findByPatient).not.toHaveBeenCalled();
  });
});
