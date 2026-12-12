import { NotFoundException } from '@nestjs/common';
import { EncounterStatus } from '@prisma/client';
import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { PrismaService } from '../../prisma/prisma.service';
import { CreateEncounterDto } from './create-encounter.dto';
import { EncountersService } from './encounters.service';

describe('EncountersService', () => {
  const appointment = {
    id: 'appointment-1',
    patientId: 'patient-1',
    professionalId: 'professional-1',
    startTime: new Date('2026-10-10T10:00:00.000Z'),
  };
  const encounter = {
    id: 'encounter-1',
    appointmentId: appointment.id,
    patientId: appointment.patientId,
    professionalId: appointment.professionalId,
    date: appointment.startTime,
    status: EncounterStatus.IN_PROGRESS,
    soapSubjective: 'Headache',
    soapObjective: null,
    soapAssessment: null,
    soapPlan: null,
  };
  const prisma = {
    appointment: {
      findUnique: jest.fn<() => Promise<typeof appointment | null>>(),
    },
    patient: {
      findUnique: jest.fn<() => Promise<{ id: string } | null>>(),
    },
    encounter: {
      create: jest.fn<() => Promise<typeof encounter>>(),
      findMany: jest.fn<() => Promise<(typeof encounter)[]>>(),
    },
  };
  let service: EncountersService;

  beforeEach(() => {
    jest.resetAllMocks();
    service = new EncountersService(prisma as unknown as PrismaService);
  });

  it('creates an encounter using its appointment details', async () => {
    prisma.appointment.findUnique.mockResolvedValue(appointment);
    prisma.patient.findUnique.mockResolvedValue({ id: appointment.patientId });
    prisma.encounter.create.mockResolvedValue(encounter);
    const input: CreateEncounterDto = {
      appointmentId: appointment.id,
      status: EncounterStatus.IN_PROGRESS,
      soapSubjective: 'Headache',
    };

    await expect(service.create(input)).resolves.toEqual(encounter);
    expect(prisma.appointment.findUnique).toHaveBeenCalledWith({
      where: { id: appointment.id },
      select: {
        id: true,
        patientId: true,
        professionalId: true,
        startTime: true,
      },
    });
    expect(prisma.encounter.create).toHaveBeenCalledWith({
      data: {
        appointmentId: appointment.id,
        patientId: appointment.patientId,
        professionalId: appointment.professionalId,
        date: appointment.startTime,
        status: EncounterStatus.IN_PROGRESS,
        soapSubjective: 'Headache',
      },
    });
  });

  it('requires the appointment patient to be simulated', async () => {
    prisma.appointment.findUnique.mockResolvedValue(appointment);
    prisma.patient.findUnique.mockResolvedValue({ id: appointment.patientId });

    await service.create({
      appointmentId: appointment.id,
      status: EncounterStatus.IN_PROGRESS,
    });

    expect(prisma.patient.findUnique).toHaveBeenCalledWith({
      where: { id: appointment.patientId, isSimulated: true },
      select: { id: true },
    });
  });

  it('treats an appointment of a real patient as not found', async () => {
    prisma.appointment.findUnique.mockResolvedValue(appointment);
    prisma.patient.findUnique.mockResolvedValue(null);

    const failure = service.create({
      appointmentId: appointment.id,
      status: EncounterStatus.IN_PROGRESS,
    });

    await expect(failure).rejects.toBeInstanceOf(NotFoundException);
    await expect(failure).rejects.toThrow('Appointment not found');
    await expect(failure).rejects.toMatchObject({
      response: { code: 'APPOINTMENT_NOT_FOUND' },
    });
    expect(prisma.encounter.create).not.toHaveBeenCalled();
  });

  it('rejects an appointment that does not exist', async () => {
    prisma.appointment.findUnique.mockResolvedValue(null);
    const input: CreateEncounterDto = {
      appointmentId: 'missing-appointment',
      status: EncounterStatus.IN_PROGRESS,
    };

    await expect(service.create(input)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(service.create(input)).rejects.toMatchObject({
      response: { code: 'APPOINTMENT_NOT_FOUND' },
    });
    expect(prisma.encounter.create).not.toHaveBeenCalled();
  });

  describe('listForPatient', () => {
    it('lists the encounters of a simulated patient, newest first', async () => {
      prisma.patient.findUnique.mockResolvedValue({ id: 'patient-1' });
      prisma.encounter.findMany.mockResolvedValue([encounter]);

      await expect(service.listForPatient('patient-1')).resolves.toEqual([
        encounter,
      ]);
      expect(prisma.patient.findUnique).toHaveBeenCalledWith({
        where: { id: 'patient-1', isSimulated: true },
        select: { id: true },
      });
      expect(prisma.encounter.findMany).toHaveBeenCalledWith({
        where: { patientId: 'patient-1' },
        orderBy: [{ date: 'desc' }, { id: 'desc' }],
      });
    });

    it('answers an empty list for a simulated patient without encounters', async () => {
      prisma.patient.findUnique.mockResolvedValue({ id: 'patient-1' });
      prisma.encounter.findMany.mockResolvedValue([]);

      await expect(service.listForPatient('patient-1')).resolves.toEqual([]);
    });

    it('treats a real or missing patient as not found without reading encounters', async () => {
      prisma.patient.findUnique.mockResolvedValue(null);

      const failure = service.listForPatient('real-patient');

      await expect(failure).rejects.toBeInstanceOf(NotFoundException);
      await expect(failure).rejects.toMatchObject({
        response: { code: 'PATIENT_NOT_FOUND' },
      });
      expect(prisma.encounter.findMany).not.toHaveBeenCalled();
    });
  });
});
