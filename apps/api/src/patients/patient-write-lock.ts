import { ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ApiErrorCode, apiError } from '../common/api-error';

/** What a write needs of a transaction: it only runs the lock query. */
type Queryable = Pick<Prisma.TransactionClient, '$queryRaw'>;

/** The refusal of every write to a passive patient: its record is frozen. */
export function patientPassive(): ConflictException {
  return new ConflictException(
    apiError(
      ApiErrorCode.PATIENT_PASSIVE,
      'The patient is passive: reactivate it to record anything new',
    ),
  );
}

function patientNotFound(): NotFoundException {
  return new NotFoundException(
    apiError(ApiErrorCode.PATIENT_NOT_FOUND, 'Patient not found'),
  );
}

/**
 * Locks the patient row for the rest of the transaction and refuses the write
 * when the patient is not simulated (404) or is passive (409). Taking the lock
 * is what makes the check atomic with the write: a passivation waits for the
 * writes in flight, and a write that starts after it sees it.
 *
 * Call it first in every transaction that writes something of a patient.
 */
export async function lockActivePatient(
  tx: Queryable,
  patientId: string,
  options: {
    lock?: 'SHARE' | 'UPDATE';
    /** The answer for a missing or real patient, when it is not the patient's own. */
    notFound?: () => Error;
  } = {},
): Promise<void> {
  const { lock = 'SHARE', notFound = patientNotFound } = options;
  // FOR SHARE lets writes of the same patient run together, and conflicts with
  // the row update of a passivation; FOR UPDATE (the odontogram, which
  // serializes its own writers on the row) conflicts with both. Two literal
  // queries: a lock mode is a word, never a parameter.
  type Row = { status: 'ACTIVE' | 'PASSIVE' };
  const [patient] =
    lock === 'UPDATE'
      ? await tx.$queryRaw<Row[]>`
          SELECT "status"::text AS "status" FROM "Patient"
          WHERE "id" = ${patientId} AND "isSimulated" = true
          FOR UPDATE`
      : await tx.$queryRaw<Row[]>`
          SELECT "status"::text AS "status" FROM "Patient"
          WHERE "id" = ${patientId} AND "isSimulated" = true
          FOR SHARE`;
  if (!patient) throw notFound();
  if (patient.status === 'PASSIVE') throw patientPassive();
}
