import { Injectable, NotFoundException } from '@nestjs/common';
import { ApiErrorCode, apiError } from '../../common/api-error';
import { chileDay } from '../../common/calendar-day';
import { paginated } from '../../common/paginated';
import { PrismaService } from '../../prisma/prisma.service';
import type { CreateImmunizationDto } from './create-immunization.dto';
import { SimulatedImmunizationPostgresRepository } from './simulated-immunization-postgres';
import { vaccinationSchedule } from './vaccination-schedule';
import { vaccineName } from './vaccine-catalog';
import { refuse, refuseBeforeBirth } from './vaccine-refusals';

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
  async register(
    patientId: string,
    dto: CreateImmunizationDto,
    actorId: string,
    now = new Date(),
  ) {
    if (dto.dateAdministered > chileDay(now))
      refuse('dateAdministered', 'dateAdministered must not be in the future');
    const patient = await this.prisma.patient.findUnique({
      where: { id: patientId, isSimulated: true },
      select: { dateOfBirth: true },
    });
    // A missing or real patient is the repository's to answer.
    if (patient)
      refuseBeforeBirth(
        'dateAdministered',
        dto.dateAdministered,
        patient.dateOfBirth,
      );
    return this.repository.insert(
      {
        patientId,
        vaccineCode: dto.vaccineCode,
        dateAdministered: dto.dateAdministered,
      },
      actorId,
      undefined,
      dto.assignmentId,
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
    const named = items.map((item) => ({
      ...item,
      vaccineName: vaccineName(item.vaccineCode),
    }));
    return paginated(named, {
      total,
      page,
      pageSize: IMMUNIZATIONS_PAGE_SIZE,
    });
  }

  /**
   * The vaccination calendar of a patient (docs/vaccination-schedule.md),
   * computed now from its date of birth, its gestational age, its birth weight
   * and every registration, with today as the calendar day on a Chile clock. Nothing is
   * stored. A passive patient can be read, like its list of immunizations, and
   * the read takes no lock; the patient and the registrations come from one
   * snapshot.
   */
  async scheduleOf(patientId: string, now = new Date()) {
    const [patient, registrations] = await this.prisma.$transaction(
      [
        this.prisma.patient.findUnique({
          where: { id: patientId, isSimulated: true },
          select: {
            dateOfBirth: true,
            gestationalWeeksAtBirth: true,
            birthWeightGrams: true,
          },
        }),
        this.prisma.simulatedImmunization.findMany({
          where: { patientId },
          select: { vaccineCode: true, dateAdministered: true },
        }),
      ],
      { isolationLevel: 'RepeatableRead' },
    );
    if (!patient)
      throw new NotFoundException(
        apiError(ApiErrorCode.PATIENT_NOT_FOUND, 'Patient not found'),
      );
    return vaccinationSchedule(patient, registrations, chileDay(now));
  }
}
