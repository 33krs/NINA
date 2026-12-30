import { createHash, randomUUID } from 'node:crypto';
import { ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ApiErrorCode, apiError } from '../../common/api-error';
import { patientPassive } from '../../patients/patient-write-lock';
import { buildRniPayload, type RniPatientSource } from './rni-payload';
import type { SimulatedImmunizationInput } from './simulated-immunization';
import type { SimulatedImmunizationRepository } from './simulated-immunization-store';
import { assignmentNotFound } from './vaccine-refusals';

export interface SimulationTransaction {
  execute(query: Prisma.Sql): Promise<number>;
  queryPatient(query: Prisma.Sql): Promise<Array<{ isSimulated: boolean }>>;
  queryPayloadPatient(query: Prisma.Sql): Promise<LockedPatient[]>;
  queryRecord(query: Prisma.Sql): Promise<StoredImmunizationRow[]>;
}

/** The patient row the registration reads under a share lock. */
export interface LockedPatient extends RniPatientSource {
  status: 'ACTIVE' | 'PASSIVE';
}

export interface StoredImmunizationRow extends SimulatedImmunizationInput {
  payloadRNI: unknown;
}

/** A registered record, with the RNI payload stored for it. */
export interface RegisteredImmunization extends StoredImmunizationRow {
  id: string;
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
    /** A pending assignment of this vaccine that the dose fulfils. */
    assignmentId?: string,
  ): Promise<RegisteredImmunization> {
    return this.database.transaction(async (tx) => {
      const [patient] = await tx.queryPayloadPatient(Prisma.sql`
        SELECT "id", "rut", "firstName", "lastName", "dateOfBirth",
          "identificationType"::text AS "identificationType", "motherId",
          "motherName", "motherRut",
          "foreignDocumentNumber", "foreignDocumentCountry",
          "status"::text AS "status"
        FROM "Patient" WHERE "id" = ${input.patientId} AND "isSimulated" = true
        FOR SHARE
      `);
      if (!patient)
        throw new NotFoundException(
          apiError(ApiErrorCode.PATIENT_NOT_FOUND, 'Patient not found'),
        );
      const recordId =
        requestKey === undefined
          ? randomUUID()
          : `retry:${createHash('sha256')
              .update(JSON.stringify([actorId, requestKey]))
              .digest('hex')}`;
      const replay = async () => {
        const [previous] = await tx.queryRecord(Prisma.sql`
          SELECT "patientId", "vaccineCode", "dateAdministered", "payloadRNI" FROM "SimulatedImmunization" WHERE "id" = ${recordId}
        `);
        const same =
          previous !== undefined &&
          previous.patientId === input.patientId &&
          previous.vaccineCode === input.vaccineCode &&
          previous.dateAdministered === input.dateAdministered;
        // A replay answers with what the first registration stored.
        return same ? { id: recordId, ...previous } : null;
      };
      // The share lock makes this check atomic with the insert below: a
      // passivation waits for this registration, or is seen by it. A retry of
      // a registration that landed before the passivation writes nothing, so
      // it is answered like any other replay.
      if (patient.status === 'PASSIVE') {
        const replayed = requestKey === undefined ? null : await replay();
        if (replayed) return replayed;
        throw patientPassive();
      }
      const payloadRNI = buildRniPayload(
        {
          id: recordId,
          vaccineCode: input.vaccineCode,
          dateAdministered: input.dateAdministered,
        },
        patient,
      );
      const inserted = await tx.execute(Prisma.sql`
        INSERT INTO "SimulatedImmunization" ("id", "patientId", "vaccineCode", "dateAdministered", "payloadRNI")
        VALUES (${recordId}, ${input.patientId}, ${input.vaccineCode}, ${input.dateAdministered}, ${JSON.stringify(payloadRNI)}::jsonb)
        ON CONFLICT ("id") DO NOTHING
      `);
      if (inserted === 0) {
        const replayed = await replay();
        if (!replayed) throw new ConflictException();
        return replayed;
      }
      await tx.execute(Prisma.sql`
        INSERT INTO "SimulationAuditEvent" ("id", "actorId", "patientId", "action", "immunizationId", "vaccineCode", "dateAdministered")
        VALUES (${randomUUID()}, ${actorId}::uuid, ${input.patientId}, 'IMMUNIZATION_CREATED', ${recordId}, ${input.vaccineCode}, ${input.dateAdministered})
      `);
      if (assignmentId !== undefined) {
        // In the same transaction: two registrations of one assignment cannot
        // both delete it, so the second one writes nothing.
        const removed = await tx.execute(Prisma.sql`
          DELETE FROM "VaccineAssignment"
          WHERE "id" = ${assignmentId} AND "patientId" = ${input.patientId}
            AND upper(btrim("vaccineCode")) = upper(btrim(${input.vaccineCode}))
        `);
        if (removed === 0) throw assignmentNotFound();
      }
      return { id: recordId, ...input, payloadRNI };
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
