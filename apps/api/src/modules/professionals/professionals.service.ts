import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ApiErrorCode, apiError } from '../../common/api-error';
import { PrismaService } from '../../prisma/prisma.service';
import type {
  CreateProfessionalDto,
  UpdateProfessionalDto,
} from './professionals.dto';

const SELECTION = {
  id: true,
  name: true,
  profession: true,
  specialty: true,
  isActive: true,
} as const;

/** The professionals of the center (docs/professionals.md). */
@Injectable()
export class ProfessionalsService {
  constructor(private readonly prisma: PrismaService) {}

  /** All of them: an inactive one still has a past to look at. */
  async list() {
    const rows = await this.prisma.professional.findMany({ select: SELECTION });
    // Ordered here, not by the database: its collation is not ours to assume.
    return rows.sort(
      (a, b) => a.name.localeCompare(b.name, 'es') || a.id.localeCompare(b.id),
    );
  }

  create({ name, profession, specialty }: CreateProfessionalDto) {
    return this.prisma.professional.create({
      data: { name, profession, specialty: specialty || null },
      select: SELECTION,
    });
  }

  /**
   * Deactivating takes the row lock that a reservation or an encounter shares,
   * so it waits for the ones in flight. What is already booked stays.
   */
  async update(id: string, { specialty, ...fields }: UpdateProfessionalDto) {
    try {
      return await this.prisma.professional.update({
        where: { id },
        data: {
          ...fields,
          ...(specialty === undefined ? {} : { specialty: specialty || null }),
        },
        select: SELECTION,
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2025'
      )
        throw new NotFoundException(
          apiError(
            ApiErrorCode.PROFESSIONAL_NOT_FOUND,
            'Professional not found',
          ),
        );
      throw error;
    }
  }
}
