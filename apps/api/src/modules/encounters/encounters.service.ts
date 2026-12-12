import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { ApiErrorCode, apiError } from '../../common/api-error';
import { CreateEncounterDto } from './create-encounter.dto';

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

    return this.prisma.encounter.create({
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
  }

  // A real patient behaves as absent. The two reads need no transaction: the
  // database rejects flipping a patient from simulated to real.
  async listForPatient(patientId: string) {
    const patient = await this.prisma.patient.findUnique({
      where: { id: patientId, isSimulated: true },
      select: { id: true },
    });
    if (!patient)
      throw new NotFoundException(
        apiError(ApiErrorCode.PATIENT_NOT_FOUND, 'Patient not found'),
      );
    return this.prisma.encounter.findMany({
      where: { patientId },
      orderBy: [{ date: 'desc' }, { id: 'desc' }],
    });
  }
}
