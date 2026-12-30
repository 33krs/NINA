import { NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ApiErrorCode, apiError } from '../../common/api-error';

/**
 * Share-locks the professional for the rest of the transaction and
 * refuses the write when it is missing or inactive: a deactivation waits for
 * the writes in flight.
 */
export async function lockActiveProfessional(
  tx: Pick<Prisma.TransactionClient, '$queryRaw'>,
  professionalId: string,
): Promise<void> {
  const professionals = await tx.$queryRaw<{ isActive: boolean }[]>`
    SELECT "isActive" FROM "Professional" WHERE "id" = ${professionalId}::uuid FOR SHARE`;
  if (!professionals[0]?.isActive)
    throw new NotFoundException(
      apiError(
        ApiErrorCode.PROFESSIONAL_NOT_FOUND,
        'Professional not found or inactive',
      ),
    );
}
