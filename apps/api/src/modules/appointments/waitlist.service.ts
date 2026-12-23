import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ApiErrorCode, apiError } from '../../common/api-error';
import { lockActivePatient } from '../../patients/patient-write-lock';
import { PrismaService } from '../../prisma/prisma.service';
import { lockActiveProfessional } from './professional-lock';
import type { AddWaitlistEntryDto } from './waitlist.dto';

const ENTRY_SELECT = {
  id: true,
  professionalId: true,
  createdAt: true,
  patient: {
    select: { id: true, firstName: true, lastName: true, status: true },
  },
} satisfies Prisma.WaitlistEntrySelect;

/**
 * The patients waiting for a free slot of a professional. Nothing is booked or
 * notified on its own: the agenda shows the list and the user reserves.
 */
@Injectable()
export class WaitlistService {
  constructor(private readonly prisma: PrismaService) {}

  /** The whole list, whoever has waited longest first. */
  list(professionalId: string) {
    return this.prisma.waitlistEntry.findMany({
      where: { professionalId },
      select: ENTRY_SELECT,
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
  }

  async add(
    { patientId, professionalId }: AddWaitlistEntryDto,
    createdById: string,
  ) {
    try {
      return await this.prisma.$transaction(async (tx) => {
        await lockActivePatient(tx, patientId);
        await lockActiveProfessional(tx, professionalId);
        return tx.waitlistEntry.create({
          data: { patientId, professionalId, createdById },
          select: ENTRY_SELECT,
        });
      });
    } catch (error: unknown) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      )
        throw new ConflictException(
          apiError(
            ApiErrorCode.WAITLIST_ENTRY_EXISTS,
            'The patient is already waiting for this professional',
          ),
        );
      throw error;
    }
  }

  /** Allowed for a passive patient too: it takes nothing into its record. */
  async remove(id: string): Promise<void> {
    const { count } = await this.prisma.waitlistEntry.deleteMany({
      where: { id },
    });
    if (count === 0)
      throw new NotFoundException(
        apiError(
          ApiErrorCode.WAITLIST_ENTRY_NOT_FOUND,
          'Waitlist entry not found',
        ),
      );
  }
}
