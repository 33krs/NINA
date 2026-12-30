import {
  BadRequestException,
  ConflictException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { AppointmentStatus, Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../../prisma/prisma.service';
import { AppointmentLockService } from './appointment-lock.service';
import { ListAppointmentsQueryDto } from './list-appointments-query.dto';
import { lockAppointment } from './appointment-row-lock';
import { lockActiveProfessional } from './professional-lock';
import { ReserveAppointmentDto } from './reserve-appointment.dto';
import { ApiErrorCode, apiError } from '../../common/api-error';
import { lockActivePatient } from '../../patients/patient-write-lock';
import { paginated } from '../../common/paginated';
import { chileDay } from '../../common/calendar-day';
import { assertAgendaOpen } from '../institutional-calendar/day-lock';

/** The widest window a calendar read may span. */
const MAX_RANGE_MS = 31 * 24 * 60 * 60 * 1000;
// A calendar window is not paginated, so its size is bounded instead.
const MAX_CALENDAR_APPOINTMENTS = 1000;

/** The fixed page size of the appointments of one patient. */
export const APPOINTMENTS_PAGE_SIZE = 20;

function isExactSlotCollision(error: unknown): boolean {
  if (
    !(error instanceof Prisma.PrismaClientKnownRequestError) ||
    error.code !== 'P2002'
  )
    return false;
  const target = error.meta?.target;
  return (
    (error.meta?.modelName === undefined ||
      error.meta.modelName === 'Appointment') &&
    Array.isArray(target) &&
    target.length === 3 &&
    ['professionalId', 'startTime', 'endTime'].every((field) =>
      target.includes(field),
    )
  );
}

@Injectable()
export class AppointmentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly locks: AppointmentLockService,
  ) {}

  async reserve(input: ReserveAppointmentDto) {
    const startTime = new Date(input.startTime);
    const endTime = new Date(input.endTime);
    if (
      !Number.isFinite(startTime.getTime()) ||
      !Number.isFinite(endTime.getTime()) ||
      endTime <= startTime
    ) {
      throw new BadRequestException(
        apiError(
          ApiErrorCode.INVALID_TIME_RANGE,
          'endTime must be after startTime',
        ),
      );
    }
    const key = `appointment:slot:${JSON.stringify([input.professionalId.toLowerCase(), startTime.toISOString(), endTime.toISOString()])}`;
    const owner = randomUUID();
    let acquired: boolean;
    try {
      acquired = await this.locks.acquire(key, owner);
    } catch {
      throw new ServiceUnavailableException(
        apiError(
          ApiErrorCode.RESERVATION_SERVICE_UNAVAILABLE,
          'Reservation service unavailable',
        ),
      );
    }
    if (!acquired)
      throw new ConflictException(
        apiError(
          ApiErrorCode.APPOINTMENT_SLOT_BEING_RESERVED,
          'Exact slot is already being reserved',
        ),
      );
    try {
      return await this.prisma.$transaction(async (tx) => {
        // Share-locks the patient: a passivation waits for this reservation,
        // and a passive patient (or a real one) is refused.
        await lockActivePatient(tx, input.patientId);
        await lockActiveProfessional(tx, input.professionalId);
        await assertAgendaOpen(tx, chileDay(startTime));
        return tx.appointment.create({
          data: { ...input, startTime, endTime },
        });
      });
    } catch (error: unknown) {
      if (isExactSlotCollision(error))
        throw new ConflictException(
          apiError(
            ApiErrorCode.APPOINTMENT_SLOT_TAKEN,
            'Exact slot is already reserved',
          ),
        );
      // The patient's, the professional's and the calendar's own answers.
      if (
        error instanceof NotFoundException ||
        error instanceof ConflictException
      )
        throw error;
      throw new InternalServerErrorException(
        apiError(
          ApiErrorCode.APPOINTMENT_RESERVATION_FAILED,
          'Unable to reserve appointment',
        ),
      );
    } finally {
      await this.locks.release(key, owner);
    }
  }

  // Cancelling is idempotent: a cancelled appointment is returned unchanged.
  // Appointment.patientId has no relation, so the simulated-only rule needs its
  // own lookup, and a real patient's appointment answers like a missing one.
  async cancel(id: string) {
    const appointment = await this.prisma.appointment.findUnique({
      where: { id },
    });
    const patient = appointment
      ? await this.prisma.patient.findUnique({
          where: { id: appointment.patientId, isSimulated: true },
          select: { id: true },
        })
      : null;
    if (!appointment || !patient)
      throw new NotFoundException(
        apiError(ApiErrorCode.APPOINTMENT_NOT_FOUND, 'Appointment not found'),
      );
    if (appointment.status === AppointmentStatus.CANCELLED) return appointment;
    return this.prisma.$transaction(async (tx) => {
      // Waits for an encounter being written on it, and then sees it.
      await lockAppointment(tx, id, 'UPDATE');
      const attended = await tx.encounter.findFirst({
        where: { appointmentId: id },
        select: { id: true },
      });
      if (attended)
        throw new ConflictException(
          apiError(
            ApiErrorCode.ENCOUNTER_ALREADY_RECORDED,
            'An appointment with an encounter cannot be cancelled',
          ),
        );
      return tx.appointment.update({
        where: { id },
        data: { status: AppointmentStatus.CANCELLED },
      });
    });
  }

  // A real patient behaves as absent. Appointment.patientId has no relation, so
  // the simulated-only rule needs its own lookup, which needs no transaction: no
  // code path turns a simulated patient back into a real one. The page and its
  // total do share one, so a concurrent write cannot make them disagree.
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
        this.prisma.appointment.findMany({
          where,
          orderBy: [{ startTime: 'desc' }, { id: 'desc' }],
          skip: (page - 1) * APPOINTMENTS_PAGE_SIZE,
          take: APPOINTMENTS_PAGE_SIZE,
          include: { _count: { select: { encounters: true } } },
        }),
        this.prisma.appointment.count({ where }),
      ],
      { isolationLevel: 'RepeatableRead' },
    );
    // `hasEncounter` lets a client stop offering an encounter on an appointment
    // that already has one; the count itself is not part of the answer.
    return paginated(
      items.map(({ _count, ...appointment }) => ({
        ...appointment,
        hasEncounter: _count.encounters > 0,
      })),
      {
        total,
        page,
        pageSize: APPOINTMENTS_PAGE_SIZE,
      },
    );
  }

  // Appointments that overlap [from, to), earliest first, of one
  // professional or of all. Appointment.patientId
  // has no relation, so appointments of real patients are filtered out with a
  // second lookup: they behave as absent and must not surface their patient id.
  async list({ professionalId, from, to }: ListAppointmentsQueryDto) {
    const start = new Date(from);
    const end = new Date(to);
    if (
      !Number.isFinite(start.getTime()) ||
      !Number.isFinite(end.getTime()) ||
      end <= start
    ) {
      throw new BadRequestException(
        apiError(
          ApiErrorCode.INVALID_APPOINTMENT_RANGE,
          'to must be after from',
        ),
      );
    }
    if (end.getTime() - start.getTime() > MAX_RANGE_MS) {
      throw new BadRequestException(
        apiError(
          ApiErrorCode.INVALID_APPOINTMENT_RANGE,
          'The range must not exceed 31 days',
        ),
      );
    }
    const appointments = await this.prisma.appointment.findMany({
      where: {
        professionalId,
        startTime: { lt: end },
        endTime: { gt: start },
      },
      orderBy: [{ startTime: 'asc' }, { id: 'asc' }],
      include: {
        professional: { select: { id: true, name: true, profession: true } },
      },
      // One more than the cap tells a full calendar from an overfull one.
      take: MAX_CALENDAR_APPOINTMENTS + 1,
    });
    // Nothing is cut silently: an overfull window must be shortened.
    if (appointments.length > MAX_CALENDAR_APPOINTMENTS) {
      throw new BadRequestException(
        apiError(
          ApiErrorCode.INVALID_APPOINTMENT_RANGE,
          `The range holds more than ${MAX_CALENDAR_APPOINTMENTS} appointments; shorten it`,
        ),
      );
    }
    if (appointments.length === 0) return [];
    const simulated = await this.prisma.patient.findMany({
      where: {
        id: { in: [...new Set(appointments.map((a) => a.patientId))] },
        isSimulated: true,
      },
      select: { id: true, firstName: true, lastName: true },
    });
    const visible = new Map(simulated.map((patient) => [patient.id, patient]));
    return appointments.flatMap((appointment) => {
      const patient = visible.get(appointment.patientId);
      return patient ? [{ ...appointment, patient }] : [];
    });
  }
}
