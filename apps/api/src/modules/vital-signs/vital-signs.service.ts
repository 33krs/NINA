import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { EncounterStatus } from '@prisma/client';
import { ApiErrorCode, apiError } from '../../common/api-error';
import { lockActivePatient } from '../../patients/patient-write-lock';
import { paginated } from '../../common/paginated';
import { PrismaService } from '../../prisma/prisma.service';
import type { CreateVitalSignsDto } from './create-vital-signs.dto';
import {
  bodyMassIndex,
  crossFieldViolations,
  vitalSignAlerts,
  type VitalSignValues,
} from './vital-signs-rules';

export const VITAL_SIGNS_PAGE_SIZE = 20;

/** Every column but patientSimulated, which is always true. */
const READING_SELECT = {
  id: true,
  patientId: true,
  encounterId: true,
  recordedById: true,
  recordedAt: true,
  weightKg: true,
  heightCm: true,
  systolicMmHg: true,
  diastolicMmHg: true,
  heartRateBpm: true,
  respiratoryRatePerMin: true,
  temperatureC: true,
  temperatureSite: true,
  oxygenSaturationPct: true,
  capillaryGlucoseMgDl: true,
  waistCm: true,
  headCircumferenceCm: true,
  painScale: true,
} as const;

/** A stored reading plus what is derived from it, never stored. */
function view<
  T extends VitalSignValues & {
    weightKg: number | null;
    heightCm: number | null;
  },
>(reading: T) {
  return {
    ...reading,
    bmi: bodyMassIndex(reading.weightKg, reading.heightCm),
    alerts: vitalSignAlerts(reading),
  };
}

/**
 * Vital signs readings of simulated patients. Readings are only added: there
 * is no edit and no delete, a correction is a new reading.
 */
@Injectable()
export class VitalSignsService {
  constructor(private readonly prisma: PrismaService) {}

  async record(
    patientId: string,
    dto: CreateVitalSignsDto,
    recordedById: string,
  ) {
    const violations = crossFieldViolations(dto);
    if (violations.length)
      throw new BadRequestException({
        message: violations.map((violation) => violation.message),
        details: violations,
      });
    // A real patient behaves as absent. No code path turns a simulated patient
    // back into a real one, and the database refuses a reading of a real one.
    await this.requireSimulatedPatient(patientId);

    const { encounterId, ...signs } = dto;
    const reading = await this.prisma.$transaction(async (tx) => {
      // First, so a passivation waits for this write or is seen by it.
      await lockActivePatient(tx, patientId);
      if (encounterId) {
        // FOR SHARE holds the encounter row until this transaction ends, so
        // it cannot become COMPLETED between this check and the insert: a
        // concurrent completion waits, and one committed before is seen here.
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
              'A completed encounter cannot receive new vital signs',
            ),
          );
      }
      return tx.vitalSignsReading.create({
        data: {
          patientId,
          encounterId: encounterId ?? null,
          recordedById,
          ...signs,
        },
        select: READING_SELECT,
      });
    });
    return view(reading);
  }

  async listForPatient(patientId: string, page = 1) {
    await this.requireSimulatedPatient(patientId);
    const where = { patientId };
    const [items, total] = await this.prisma.$transaction(
      [
        this.prisma.vitalSignsReading.findMany({
          where,
          select: READING_SELECT,
          orderBy: [{ recordedAt: 'desc' }, { id: 'desc' }],
          skip: (page - 1) * VITAL_SIGNS_PAGE_SIZE,
          take: VITAL_SIGNS_PAGE_SIZE,
        }),
        this.prisma.vitalSignsReading.count({ where }),
      ],
      { isolationLevel: 'RepeatableRead' },
    );
    return paginated(items.map(view), {
      total,
      page,
      pageSize: VITAL_SIGNS_PAGE_SIZE,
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
