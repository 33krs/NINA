import { NotFoundException } from '@nestjs/common';
import { AppointmentStatus } from '@prisma/client';
import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { PrismaService } from '../../prisma/prisma.service';
import { AppointmentsService } from './appointments.service';

describe('AppointmentsService', () => {
  const appointment = {
    id: 'appointment-1',
    patientId: 'patient-1',
    professionalId: 'professional-1',
    startTime: new Date('2030-01-01T10:00:00.000Z'),
    endTime: new Date('2030-01-01T10:30:00.000Z'),
    status: AppointmentStatus.CONFIRMED as AppointmentStatus,
  };
  const prisma = {
    appointment: {
      findUnique: jest.fn<() => Promise<typeof appointment | null>>(),
      update: jest.fn<() => Promise<typeof appointment>>(),
    },
    patient: {
      findUnique: jest.fn<() => Promise<{ id: string } | null>>(),
    },
  };
  let service: AppointmentsService;

  beforeEach(() => {
    jest.resetAllMocks();
    service = new AppointmentsService(
      prisma as unknown as PrismaService,
      {} as never,
    );
  });

  describe('cancel', () => {
    it.each([AppointmentStatus.PENDING, AppointmentStatus.CONFIRMED])(
      'cancels a %s appointment of a simulated patient',
      async (status) => {
        const cancelled = {
          ...appointment,
          status: AppointmentStatus.CANCELLED,
        };
        prisma.appointment.findUnique.mockResolvedValue({
          ...appointment,
          status,
        });
        prisma.patient.findUnique.mockResolvedValue({ id: 'patient-1' });
        prisma.appointment.update.mockResolvedValue(cancelled);

        await expect(service.cancel('appointment-1')).resolves.toEqual(
          cancelled,
        );
        expect(prisma.patient.findUnique).toHaveBeenCalledWith({
          where: { id: 'patient-1', isSimulated: true },
          select: { id: true },
        });
        expect(prisma.appointment.update).toHaveBeenCalledWith({
          where: { id: 'appointment-1' },
          data: { status: AppointmentStatus.CANCELLED },
        });
      },
    );

    it('answers an already cancelled appointment as it is, without writing', async () => {
      const cancelled = { ...appointment, status: AppointmentStatus.CANCELLED };
      prisma.appointment.findUnique.mockResolvedValue(cancelled);
      prisma.patient.findUnique.mockResolvedValue({ id: 'patient-1' });

      await expect(service.cancel('appointment-1')).resolves.toEqual(cancelled);
      expect(prisma.appointment.update).not.toHaveBeenCalled();
    });

    it('answers 404 for a missing appointment', async () => {
      prisma.appointment.findUnique.mockResolvedValue(null);

      const failure = service.cancel('missing');

      await expect(failure).rejects.toBeInstanceOf(NotFoundException);
      await expect(failure).rejects.toMatchObject({
        response: { code: 'APPOINTMENT_NOT_FOUND' },
      });
      expect(prisma.patient.findUnique).not.toHaveBeenCalled();
      expect(prisma.appointment.update).not.toHaveBeenCalled();
    });

    it('answers the same 404 when the patient is real', async () => {
      prisma.appointment.findUnique.mockResolvedValue(appointment);
      prisma.patient.findUnique.mockResolvedValue(null);

      const failure = service.cancel('appointment-1');

      await expect(failure).rejects.toBeInstanceOf(NotFoundException);
      await expect(failure).rejects.toMatchObject({
        response: { code: 'APPOINTMENT_NOT_FOUND' },
      });
      expect(prisma.appointment.update).not.toHaveBeenCalled();
    });
  });
});
