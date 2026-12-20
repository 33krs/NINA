import { Prisma } from '@prisma/client';
import type { PatientListStatus } from '../../patients/patient-status';
import type {
  SimulatedPatient,
  SimulatedPatientReader,
} from './simulation-operations';

export interface SimulatedPatientQueries {
  list(query: Prisma.Sql): Promise<SimulatedPatient[]>;
  find(query: Prisma.Sql): Promise<Array<{ id: string }>>;
}

/** Internal, simulated-only projection; never reuse the unfiltered patient service. */
export class SimulatedPatientPostgresReader implements SimulatedPatientReader {
  constructor(private readonly database: SimulatedPatientQueries) {}

  async listSimulated(status: PatientListStatus): Promise<SimulatedPatient[]> {
    const byStatus =
      status === 'ALL'
        ? Prisma.empty
        : status === 'PASSIVE'
          ? Prisma.sql`AND "status" = 'PASSIVE'`
          : Prisma.sql`AND "status" = 'ACTIVE'`;
    return this.database.list(Prisma.sql`
      SELECT "id", "firstName", "lastName" FROM "Patient"
      WHERE "isSimulated" = true ${byStatus} ORDER BY "id"
    `);
  }

  async isSimulated(patientId: string): Promise<boolean> {
    const rows = await this.database.find(Prisma.sql`
      SELECT "id" FROM "Patient"
      WHERE "id" = ${patientId} AND "isSimulated" = true
    `);
    return rows.length === 1;
  }
}
