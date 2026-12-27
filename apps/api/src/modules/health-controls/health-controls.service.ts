import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { EncounterStatus, type Prisma } from '@prisma/client';
import { ApiErrorCode, apiError } from '../../common/api-error';
import { chileDay } from '../../common/calendar-day';
import { lockActivePatient } from '../../patients/patient-write-lock';
import { paginated } from '../../common/paginated';
import type { ValidationDetail } from '../../common/validation-exception';
import { PrismaService } from '../../prisma/prisma.service';
import type { CreateHealthControlRecordDto } from './create-health-control-record.dto';
import { findDefinition, latestDefinitions } from './definitions';
import {
  appliesTo,
  publicDefinition,
  scoreOf,
  validateAnswers,
  type Answers,
} from './health-control-definitions';

export const HEALTH_CONTROLS_PAGE_SIZE = 20;

/** Every column but patientSimulated, which is always true. */
const RECORD_SELECT = {
  id: true,
  patientId: true,
  encounterId: true,
  recordedById: true,
  recordedAt: true,
  definitionId: true,
  definitionVersion: true,
  answers: true,
} as const;

function refuse(violations: ValidationDetail[]): never {
  throw new BadRequestException({
    message: violations.map((violation) => violation.message),
    details: violations,
  });
}

/** A stored record plus what is derived from its definition version, never stored. */
function view<
  T extends {
    definitionId: string;
    definitionVersion: number;
    answers: Prisma.JsonValue;
  },
>(record: T) {
  const definition = findDefinition(
    record.definitionId,
    record.definitionVersion,
  );
  return {
    ...record,
    title: definition?.title ?? null,
    // With the fields of its own version, a record is readable whatever the
    // patient is offered today.
    fields: definition?.fields ?? null,
    score: definition
      ? scoreOf(definition, record.answers as unknown as Answers)
      : null,
  };
}

/**
 * Health control records of simulated patients. Records are only added: there
 * is no edit and no delete, a correction is a new record.
 */
@Injectable()
export class HealthControlsService {
  constructor(private readonly prisma: PrismaService) {}

  /** The latest version of each control this patient is offered today. */
  async available(patientId: string, today = new Date()) {
    const patient = await this.requireSimulatedPatient(patientId);
    return latestDefinitions()
      .filter((definition) =>
        appliesTo(definition, patient.dateOfBirth, today, patient.sex),
      )
      .map(publicDefinition);
  }

  async record(
    patientId: string,
    dto: CreateHealthControlRecordDto,
    recordedById: string,
    today = new Date(),
  ) {
    // A new record always answers the latest version of the control.
    const definition = latestDefinitions().find(
      (candidate) => candidate.id === dto.definitionId,
    );
    if (!definition)
      refuse([
        {
          field: 'definitionId',
          message: `${dto.definitionId} is not a health control`,
        },
      ]);
    const { answers, violations } = validateAnswers(definition, dto.answers);
    if (violations.length) refuse(violations);
    // A real patient behaves as absent. No code path turns a simulated patient
    // back into a real one, and the database refuses a record of a real one.
    const patient = await this.requireSimulatedPatient(patientId);
    if (!appliesTo(definition, patient.dateOfBirth, today, patient.sex))
      refuse([
        {
          field: 'definitionId',
          message: `${definition.id} is not offered to this patient`,
        },
      ]);
    const rules = definition.check?.(answers, {
      dateOfBirth: patient.dateOfBirth,
      today: chileDay(today),
    });
    if (rules?.length) refuse(rules);

    const encounterId = dto.encounterId ?? null;
    const record = await this.prisma.$transaction(async (tx) => {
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
              'A completed encounter cannot receive new health controls',
            ),
          );
      }
      return tx.healthControlRecord.create({
        data: {
          patientId,
          encounterId,
          recordedById,
          definitionId: definition.id,
          definitionVersion: definition.version,
          answers,
        },
        select: RECORD_SELECT,
      });
    });
    return view(record);
  }

  async listForPatient(patientId: string, page = 1) {
    await this.requireSimulatedPatient(patientId);
    const where = { patientId };
    const [items, total] = await this.prisma.$transaction(
      [
        this.prisma.healthControlRecord.findMany({
          where,
          select: RECORD_SELECT,
          orderBy: [{ recordedAt: 'desc' }, { id: 'desc' }],
          skip: (page - 1) * HEALTH_CONTROLS_PAGE_SIZE,
          take: HEALTH_CONTROLS_PAGE_SIZE,
        }),
        this.prisma.healthControlRecord.count({ where }),
      ],
      { isolationLevel: 'RepeatableRead' },
    );
    return paginated(items.map(view), {
      total,
      page,
      pageSize: HEALTH_CONTROLS_PAGE_SIZE,
    });
  }

  private async requireSimulatedPatient(patientId: string) {
    const patient = await this.prisma.patient.findUnique({
      where: { id: patientId, isSimulated: true },
      select: { id: true, dateOfBirth: true, sex: true },
    });
    if (!patient)
      throw new NotFoundException(
        apiError(ApiErrorCode.PATIENT_NOT_FOUND, 'Patient not found'),
      );
    return patient;
  }
}
