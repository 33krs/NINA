import { AppointmentStatus, Prisma } from '@prisma/client';

/**
 * Locks an appointment's row for the rest of the transaction and returns its
 * status as of the lock. Recording an encounter takes SHARE and cancelling
 * takes UPDATE, so each waits for the other and neither can miss what it did.
 */
export async function lockAppointment(
  tx: Pick<Prisma.TransactionClient, '$queryRaw'>,
  appointmentId: string,
  lock: 'SHARE' | 'UPDATE',
): Promise<AppointmentStatus | undefined> {
  const rows = await tx.$queryRaw<{ status: AppointmentStatus }[]>`
    SELECT "status" FROM "Appointment" WHERE "id" = ${appointmentId}
    ${Prisma.raw(`FOR ${lock}`)}`;
  return rows[0]?.status;
}
