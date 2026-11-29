import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import type { SimulatedImmunizationInput } from './simulated-immunization';
import type { SimulatedImmunizationRepository } from './simulated-immunization-store';

export interface SimulationTransaction {
  execute(query: Prisma.Sql): Promise<number>;
  queryPatient(query: Prisma.Sql): Promise<Array<{ isSimulated: boolean }>>;
}
export interface SimulatedImmunizationDatabase {
  query(query: Prisma.Sql): Promise<SimulatedImmunizationInput[]>;
  transaction<T>(work: (tx: SimulationTransaction) => Promise<T>): Promise<T>;
}

/** Internal adapter; callers must supply an authenticated actor. */
export class SimulatedImmunizationPostgresRepository implements SimulatedImmunizationRepository {
  constructor(private readonly database: SimulatedImmunizationDatabase) {}

  async markPatientSimulated(
    patientId: string,
    actorId: string,
  ): Promise<boolean> {
    return this.database.transaction(async (tx) => {
      const updated = await tx.execute(Prisma.sql`
        UPDATE "Patient" SET "isSimulated" = true
        WHERE "id" = ${patientId} AND "isSimulated" = false
      `);
      if (updated === 0) {
        const patients = await tx.queryPatient(Prisma.sql`
          SELECT "isSimulated" FROM "Patient" WHERE "id" = ${patientId}
        `);
        return patients[0]?.isSimulated === true;
      }
      await tx.execute(Prisma.sql`
        INSERT INTO "SimulationAuditEvent" ("id", "actorId", "patientId", "action")
        VALUES (${randomUUID()}, ${actorId}::uuid, ${patientId}, 'PATIENT_CLASSIFIED')
      `);
      return true;
    });
  }

  async insert(
    input: SimulatedImmunizationInput,
    actorId: string,
  ): Promise<void> {
    await this.database.transaction(async (tx) => {
      const recordId = randomUUID();
      await tx.execute(Prisma.sql`
        INSERT INTO "SimulatedImmunization" ("id", "patientId", "vaccineCode", "dateAdministered")
        VALUES (${recordId}, ${input.patientId}, ${input.vaccineCode}, ${input.dateAdministered})
      `);
      await tx.execute(Prisma.sql`
        INSERT INTO "SimulationAuditEvent" ("id", "actorId", "patientId", "action", "immunizationId", "vaccineCode", "dateAdministered")
        VALUES (${randomUUID()}, ${actorId}::uuid, ${input.patientId}, 'IMMUNIZATION_CREATED', ${recordId}, ${input.vaccineCode}, ${input.dateAdministered})
      `);
    });
  }

  async list(patientId: string): Promise<SimulatedImmunizationInput[]> {
    return this.database.query(Prisma.sql`
      SELECT "patientId", "vaccineCode", "dateAdministered"
      FROM "SimulatedImmunization" WHERE "patientId" = ${patientId}
      ORDER BY "id"
    `);
  }
}
