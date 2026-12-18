import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AppointmentStatus, EncounterStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { ApiErrorCode, apiError } from '../../common/api-error';
import { lockActivePatient } from '../../patients/patient-write-lock';
import { paginated } from '../../common/paginated';
import { CreateEncounterDto } from './create-encounter.dto';
import { UpdateEncounterDto } from './update-encounter.dto';

export const ENCOUNTERS_PAGE_SIZE = 20;

/**
 * The partial unique index on Encounter.appointmentId rejected the write: the
 * appointment already has an encounter. Any other unique violation is not that.
 */
function isRecordedAppointment(error: unknown): boolean {
  if (
    !(error instanceof Prisma.PrismaClientKnownRequestError) ||
    error.code !== 'P2002'
  )
    return false;
  const { modelName, target } = error.meta ?? {};
  return (
    (modelName === undefined || modelName === 'Encounter') &&
    Array.isArray(target) &&
    target.length === 1 &&
    target[0] === 'appointmentId'
  );
}

function appointmentAlreadyRecorded() {
  return new ConflictException(
    apiError(
      ApiErrorCode.ENCOUNTER_ALREADY_RECORDED,
      'That appointment already has an encounter',
    ),
  );
}

@Injectable()
export class EncountersService {
  constructor(private readonly prisma: PrismaService) {}

  async create(input: CreateEncounterDto) {
    const appointment = await this.prisma.appointment.findUnique({
      where: { id: input.appointmentId },
      select: {
        id: true,
        patientId: true,
        professionalId: true,
        startTime: true,
        status: true,
      },
    });
    if (!appointment)
      throw new NotFoundException(
        apiError(ApiErrorCode.APPOINTMENT_NOT_FOUND, 'Appointment not found'),
      );
    // Appointment.patientId has no relation, so the simulated-only rule needs its own lookup.
    const patient = await this.prisma.patient.findUnique({
      where: { id: appointment.patientId, isSimulated: true },
      select: { id: true },
    });
    if (!patient)
      throw new NotFoundException(
        apiError(ApiErrorCode.APPOINTMENT_NOT_FOUND, 'Appointment not found'),
      );

    // One appointment, one encounter, and none on a cancelled one. This is read
    // after the patient lookup so a real patient's appointment stays not found.
    // The check gives the clear answer. It is not atomic with the write, so two
    // simultaneous requests can both pass it: the partial unique index on
    // Encounter.appointmentId lets only one write, and the other gets the same 409.
    if (appointment.status === AppointmentStatus.CANCELLED)
      throw new ConflictException(
        apiError(
          ApiErrorCode.APPOINTMENT_CANCELLED,
          'A cancelled appointment cannot have an encounter',
        ),
      );
    const recorded = await this.prisma.encounter.findFirst({
      where: { appointmentId: appointment.id },
      select: { id: true },
    });
    if (recorded) throw appointmentAlreadyRecorded();

    try {
      return await this.prisma.$transaction(async (tx) => {
        // Share-locks the patient: a passivation waits for this encounter, and
        // a passive patient gets none.
        await lockActivePatient(tx, appointment.patientId, {
          notFound: () =>
            new NotFoundException(
              apiError(
                ApiErrorCode.APPOINTMENT_NOT_FOUND,
                'Appointment not found',
              ),
            ),
        });
        return tx.encounter.create({
          data: {
            appointmentId: appointment.id,
            patientId: appointment.patientId,
            professionalId: appointment.professionalId,
            date: appointment.startTime,
            status: input.status,
            soapSubjective: input.soapSubjective,
            soapObjective: input.soapObjective,
            soapAssessment: input.soapAssessment,
            soapPlan: input.soapPlan,
          },
        });
      });
    } catch (error) {
      if (isRecordedAppointment(error)) throw appointmentAlreadyRecorded();
      throw error;
    }
  }

  // A real patient behaves as absent. The patient lookup needs no transaction:
  // no code path turns a simulated patient back into a real one. The page and
  // its total do share one, so a concurrent write cannot make them disagree.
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
        this.prisma.encounter.findMany({
          where,
          orderBy: [{ date: 'desc' }, { id: 'desc' }],
          skip: (page - 1) * ENCOUNTERS_PAGE_SIZE,
          take: ENCOUNTERS_PAGE_SIZE,
        }),
        this.prisma.encounter.count({ where }),
      ],
      { isolationLevel: 'RepeatableRead' },
    );
    return paginated(items, { total, page, pageSize: ENCOUNTERS_PAGE_SIZE });
  }

  // One guarded write in a transaction that share-locks the patient first: a
  // passivation waits for it, and a passive patient's encounter is frozen. The
  // filter admits only a non-completed encounter, so a concurrent completion
  // cannot slip an edit in between a check and the write. Only when no row
  // matches does the encounter's status tell a completed one (409) from a
  // missing one (404).
  async update(id: string, input: UpdateEncounterDto) {
    const notFound = () =>
      new NotFoundException(
        apiError(ApiErrorCode.ENCOUNTER_NOT_FOUND, 'Encounter not found'),
      );
    return this.prisma.$transaction(async (tx) => {
      // A real patient's encounter behaves as absent.
      const encounter = await tx.encounter.findUnique({
        where: { id, patient: { isSimulated: true } },
        select: { patientId: true },
      });
      if (!encounter) throw notFound();
      await lockActivePatient(tx, encounter.patientId, { notFound });
      try {
        return await tx.encounter.update({
          where: {
            id,
            patient: { isSimulated: true },
            status: { not: EncounterStatus.COMPLETED },
          },
          data: input,
        });
      } catch (error) {
        if (
          !(error instanceof Prisma.PrismaClientKnownRequestError) ||
          error.code !== 'P2025'
        )
          throw error;
      }
      // No row matched. The patient row is locked and active, so only the
      // encounter's own status tells a completed encounter from an absent one.
      const found = await tx.encounter.findUnique({
        where: { id, patient: { isSimulated: true } },
        select: { status: true },
      });
      if (found?.status === EncounterStatus.COMPLETED)
        throw new ConflictException(
          apiError(
            ApiErrorCode.ENCOUNTER_COMPLETED,
            'A completed encounter cannot be edited',
          ),
        );
      throw notFound();
    });
  }
}
