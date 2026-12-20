import { NotFoundException, UnauthorizedException } from '@nestjs/common';
import type { PatientListStatus } from '../../patients/patient-status';
import type { VerifiedAccessSession } from '../auth/access-credential.service';
import { SIMULATION_ACTION } from './simulation-access-policy';
import type {
  SimulatedImmunizationInput,
  SimulatedImmunization,
} from './simulated-immunization';

export interface SimulatedPatient {
  id: string;
  firstName: string;
  lastName: string;
}
export interface SimulationAuthorizer {
  authorize(
    token: unknown,
    action: unknown,
  ): Promise<VerifiedAccessSession | null>;
}
export interface SimulatedPatientReader {
  listSimulated(status: PatientListStatus): Promise<SimulatedPatient[]>;
  isSimulated(patientId: string): Promise<boolean>;
}
export interface SimulationRecordStore {
  findByPatient(patientId: string): Promise<SimulatedImmunization[]>;
  create(
    input: SimulatedImmunizationInput,
    actorId: string,
    requestKey?: string,
  ): Promise<void>;
}
export interface SimulationPatientClassifier {
  markPatientSimulated(patientId: string, actorId: string): Promise<boolean>;
}

/** Internal authorization boundary; it exposes no HTTP routes. */
export class SimulationOperations {
  constructor(
    private readonly authorizer: SimulationAuthorizer,
    private readonly patients: SimulatedPatientReader,
    private readonly records: SimulationRecordStore,
    private readonly classifier: SimulationPatientClassifier,
  ) {}

  private async authorize(
    token: unknown,
    action: unknown,
  ): Promise<VerifiedAccessSession> {
    const session = await this.authorizer.authorize(token, action);
    if (!session) throw new UnauthorizedException();
    return session;
  }

  /** The active simulated patients unless another status is asked for. */
  async listPatients(
    token: unknown,
    status: PatientListStatus = 'ACTIVE',
  ): Promise<SimulatedPatient[]> {
    await this.authorize(token, SIMULATION_ACTION.READ);
    return this.patients.listSimulated(status);
  }

  async listImmunizations(
    token: unknown,
    patientId: string,
  ): Promise<SimulatedImmunization[]> {
    await this.authorize(token, SIMULATION_ACTION.READ);
    if (!(await this.patients.isSimulated(patientId)))
      throw new NotFoundException();
    return this.records.findByPatient(patientId);
  }

  async register(
    token: unknown,
    input: SimulatedImmunizationInput,
    requestKey?: string,
  ): Promise<void> {
    const session = await this.authorize(token, SIMULATION_ACTION.REGISTER);
    if (!(await this.patients.isSimulated(input.patientId)))
      throw new NotFoundException();
    const record = {
      patientId: input.patientId,
      vaccineCode: input.vaccineCode,
      dateAdministered: input.dateAdministered,
    };
    if (requestKey === undefined)
      await this.records.create(record, session.account.id);
    else await this.records.create(record, session.account.id, requestKey);
  }

  async classify(token: unknown, patientId: string): Promise<void> {
    const session = await this.authorize(token, SIMULATION_ACTION.CLASSIFY);
    if (
      !(await this.classifier.markPatientSimulated(
        patientId,
        session.account.id,
      ))
    )
      throw new NotFoundException();
  }
}
