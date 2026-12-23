import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  EncounterStatus,
  PrescriptionStatus,
  type Prisma,
} from '@prisma/client';
import { ApiErrorCode, apiError } from '../../common/api-error';
import { paginated } from '../../common/paginated';
import { lockActivePatient } from '../../patients/patient-write-lock';
import { PrismaService } from '../../prisma/prisma.service';
import type { CreatePrescriptionDto } from './create-prescription.dto';

export const PRESCRIPTIONS_PAGE_SIZE = 20;

const PRESCRIPTION_SELECT = {
  id: true,
  patientId: true,
  encounterId: true,
  recordedById: true,
  date: true,
  status: true,
  items: {
    select: {
      id: true,
      medicationId: true,
      quantity: true,
      medication: { select: { code: true, name: true } },
    },
    orderBy: [{ medication: { name: 'asc' } }, { id: 'asc' }],
  },
} satisfies Prisma.PrescriptionSelect;

/**
 * The prescriptions of simulated patients, written from an open encounter.
 * Writing one reserves and moves no stock: dispensing does that
 * (docs/prescriptions.md).
 */
@Injectable()
export class PrescriptionsService {
  constructor(private readonly prisma: PrismaService) {}

  /** The medications that can be prescribed. */
  catalog() {
    return this.prisma.medication.findMany({
      select: { id: true, code: true, name: true, activePrinciple: true },
      orderBy: [{ name: 'asc' }, { code: 'asc' }],
    });
  }

  async prescribe(
    patientId: string,
    { encounterId, items }: CreatePrescriptionDto,
    recordedById: string,
  ) {
    await this.requireSimulatedPatient(patientId);
    // Medications are never deleted, and the foreign key would refuse one that
    // was; this answers an unknown id with a clear 400.
    const known = await this.prisma.medication.findMany({
      where: { id: { in: items.map((item) => item.medicationId) } },
      select: { id: true },
    });
    if (known.length !== items.length) {
      const message = 'items has a medication that does not exist';
      throw new BadRequestException({
        message: [message],
        details: [{ field: 'items', message }],
      });
    }

    return this.prisma.$transaction(async (tx) => {
      // First, so a passivation waits for this write or is seen by it.
      await lockActivePatient(tx, patientId);
      // FOR SHARE holds the encounter row until this transaction ends, so it
      // cannot become COMPLETED between this check and the insert.
      const [encounter] = await tx.$queryRaw<{ status: EncounterStatus }[]>`
        SELECT "status"::text AS "status" FROM "Encounter"
        WHERE "id" = ${encounterId} AND "patientId" = ${patientId}
        FOR SHARE`;
      if (!encounter)
        throw new NotFoundException(
          apiError(ApiErrorCode.ENCOUNTER_NOT_FOUND, 'Encounter not found'),
        );
      if (encounter.status === EncounterStatus.COMPLETED)
        throw new ConflictException(
          apiError(
            ApiErrorCode.ENCOUNTER_COMPLETED,
            'A completed encounter cannot receive new prescriptions',
          ),
        );
      return tx.prescription.create({
        data: {
          patientId,
          encounterId,
          recordedById,
          status: PrescriptionStatus.ISSUED,
          items: {
            create: items.map(({ medicationId, quantity }) => ({
              medicationId,
              quantity,
            })),
          },
        },
        select: PRESCRIPTION_SELECT,
      });
    });
  }

  async listForPatient(patientId: string, page = 1) {
    await this.requireSimulatedPatient(patientId);
    const where = { patientId };
    const [items, total] = await this.prisma.$transaction(
      [
        this.prisma.prescription.findMany({
          where,
          select: PRESCRIPTION_SELECT,
          orderBy: [{ date: 'desc' }, { id: 'desc' }],
          skip: (page - 1) * PRESCRIPTIONS_PAGE_SIZE,
          take: PRESCRIPTIONS_PAGE_SIZE,
        }),
        this.prisma.prescription.count({ where }),
      ],
      { isolationLevel: 'RepeatableRead' },
    );
    return paginated(items, {
      total,
      page,
      pageSize: PRESCRIPTIONS_PAGE_SIZE,
    });
  }

  private async requireSimulatedPatient(patientId: string) {
    const patient = await this.prisma.patient.findUnique({
      where: { id: patientId, isSimulated: true },
      select: { id: true },
    });
    if (!patient)
      throw new NotFoundException(
        apiError(ApiErrorCode.PATIENT_NOT_FOUND, 'Patient not found'),
      );
  }
}
