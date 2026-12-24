import { NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ApiErrorCode, apiError } from '../../common/api-error';

/**
 * Share-locks the professional's account for the rest of the transaction and
 * refuses the write when it is missing or inactive: a deactivation waits for
 * the writes in flight. Any role is a professional.
 */
export async function lockActiveProfessional(
  tx: Pick<Prisma.TransactionClient, '$queryRaw'>,
  professionalId: string,
): Promise<void> {
  const accounts = await tx.$queryRaw<{ isActive: boolean }[]>`
    SELECT "isActive" FROM "User" WHERE "id" = ${professionalId}::uuid FOR SHARE`;
  if (!accounts[0]?.isActive)
    throw new NotFoundException(
      apiError(
        ApiErrorCode.PROFESSIONAL_NOT_FOUND,
        'Professional not found or inactive',
      ),
    );
}
