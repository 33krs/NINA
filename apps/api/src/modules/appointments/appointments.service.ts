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
import { ReserveAppointmentDto } from './reserve-appointment.dto';
import { ApiErrorCode, apiError } from '../../common/api-error';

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
    const key = `appointment:slot:${JSON.stringify([input.professionalId, startTime.toISOString(), endTime.toISOString()])}`;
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
        const patient = await tx.patient.findUnique({
          where: { id: input.patientId, isSimulated: true },
          select: { id: true },
        });
        if (!patient)
          throw new NotFoundException(
            apiError(ApiErrorCode.PATIENT_NOT_FOUND, 'Patient not found'),
          );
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
      if (error instanceof NotFoundException) throw error;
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
    return this.prisma.appointment.update({
      where: { id },
      data: { status: AppointmentStatus.CANCELLED },
    });
  }
}
