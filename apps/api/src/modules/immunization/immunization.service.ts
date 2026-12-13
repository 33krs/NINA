import { Injectable, NotFoundException } from '@nestjs/common';
import { ApiErrorCode, apiError } from '../../common/api-error';
import { paginated } from '../../common/paginated';
import { PrismaService } from '../../prisma/prisma.service';
import type { CreateImmunizationDto } from './create-immunization.dto';
import { SimulatedImmunizationPostgresRepository } from './simulated-immunization-postgres';

export const IMMUNIZATIONS_PAGE_SIZE = 20;

/**
 * Immunizations of simulated patients over the same store /simulation and
 * /practice use: a record registered here is listed there, and the other way
 * around. Every registration stores its simulated RNI payload.
 */
@Injectable()
export class ImmunizationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly repository: SimulatedImmunizationPostgresRepository,
  ) {}

  /** Answers 404 PATIENT_NOT_FOUND, from the repository, for a real patient. */
  register(patientId: string, dto: CreateImmunizationDto, actorId: string) {
    return this.repository.insert(
      {
        patientId,
        vaccineCode: dto.vaccineCode,
        dateAdministered: dto.dateAdministered,
      },
      actorId,
    );
  }

  async listForPatient(patientId: string, page = 1) {
    const patient = await this.prisma.patient.findUnique({
      where: { id: patientId, isSimulated: true },
      select: { id: true },
    });
    if (!patient)
      throw new NotFoundException(
        apiError(ApiErrorCode.PATIENT_NOT_FOUND, 'Patient not found'),
      );
    const where = { patientId };
    const [items, total] = await this.prisma.$transaction(
      [
        this.prisma.simulatedImmunization.findMany({
          where,
          select: {
            id: true,
            patientId: true,
            vaccineCode: true,
            dateAdministered: true,
            payloadRNI: true,
          },
          // YYYY-MM-DD text sorts chronologically.
          orderBy: [{ dateAdministered: 'desc' }, { id: 'desc' }],
          skip: (page - 1) * IMMUNIZATIONS_PAGE_SIZE,
          take: IMMUNIZATIONS_PAGE_SIZE,
        }),
        this.prisma.simulatedImmunization.count({ where }),
      ],
      { isolationLevel: 'RepeatableRead' },
    );
    return paginated(items, {
      total,
      page,
      pageSize: IMMUNIZATIONS_PAGE_SIZE,
    });
  }
}
