import { createHash, randomUUID } from 'node:crypto';
import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { SimulatedImmunizationInput } from './simulated-immunization';
import type { SimulatedImmunizationRepository } from './simulated-immunization-store';

export interface SimulationTransaction {
  execute(query: Prisma.Sql): Promise<number>;
  queryPatient(query: Prisma.Sql): Promise<Array<{ isSimulated: boolean }>>;
  queryRecord(query: Prisma.Sql): Promise<SimulatedImmunizationInput[]>;
}
export interface SimulatedImmunizationDatabase {
  query(query: Prisma.Sql): Promise<SimulatedImmunizationInput[]>;
  transaction<T>(work: (tx: SimulationTransaction) => Promise<T>): Promise<T>;
}

const FAMILY_LINK_CONSTRAINT = 'Patient_familyId_isSimulated_fkey';

/**
 * A patient linked to a family can only change its simulated marker together
 * with that family. Classification never touches the link, so it is refused.
 */
function blockedByFamilyLink(error: unknown): boolean {
  return (
    error instanceof Error && error.message.includes(FAMILY_LINK_CONSTRAINT)
  );
}

/** Internal adapter; callers must supply an authenticated actor. */
export class SimulatedImmunizationPostgresRepository implements SimulatedImmunizationRepository {
  constructor(private readonly database: SimulatedImmunizationDatabase) {}

  async markPatientSimulated(
    patientId: string,
    actorId: string,
  ): Promise<boolean> {
    return this.database.transaction(async (tx) => {
      const updated = await tx
        .execute(
          Prisma.sql`
        UPDATE "Patient" SET "isSimulated" = true
        WHERE "id" = ${patientId} AND "isSimulated" = false
      `,
        )
        .catch((error: unknown) => {
          throw blockedByFamilyLink(error) ? new ConflictException() : error;
        });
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
    requestKey?: string,
  ): Promise<void> {
    await this.database.transaction(async (tx) => {
      const recordId =
        requestKey === undefined
          ? randomUUID()
          : `retry:${createHash('sha256')
              .update(JSON.stringify([actorId, requestKey]))
              .digest('hex')}`;
      const inserted = await tx.execute(Prisma.sql`
        INSERT INTO "SimulatedImmunization" ("id", "patientId", "vaccineCode", "dateAdministered")
        VALUES (${recordId}, ${input.patientId}, ${input.vaccineCode}, ${input.dateAdministered})
        ON CONFLICT ("id") DO NOTHING
      `);
      if (inserted === 0) {
        const existing = await tx.queryRecord(Prisma.sql`
          SELECT "patientId", "vaccineCode", "dateAdministered" FROM "SimulatedImmunization" WHERE "id" = ${recordId}
        `);
        const previous = existing[0];
        if (
          !previous ||
          previous.patientId !== input.patientId ||
          previous.vaccineCode !== input.vaccineCode ||
          previous.dateAdministered !== input.dateAdministered
        )
          throw new ConflictException();
        return;
      }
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
