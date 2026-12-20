import { describe, expect, it, jest } from '@jest/globals';
import { NotFoundException } from '@nestjs/common';
import type { PrismaService } from '../../prisma/prisma.service';
import { HealthProblemsService } from './health-problems.service';

const PATIENT = '44444444-4444-4444-8444-444444444444';

/** The service over a database double: whether the patient exists, and its ACTIVE codes. */
function setup(options: { found?: boolean; active?: string[] } = {}) {
  const { found = true, active = [] } = options;
  const prisma = {
    patient: {
      findUnique: jest.fn(async () => (found ? { id: PATIENT } : null)),
    },
    healthProblem: {
      findMany: jest.fn(async () => active.map((code) => ({ code }))),
    },
  };
  const service = new HealthProblemsService(prisma as unknown as PrismaService);
  return { service, prisma };
}

describe('HealthProblemsService.riskOf', () => {
  it('answers G0 with no conditions for a patient with no active problems', async () => {
    const { service } = setup();

    await expect(service.riskOf(PATIENT)).resolves.toEqual({
      level: 'G0',
      conditions: [],
    });
  });

  it('answers the level and the counted conditions from the active chronic problems', async () => {
    const { service } = setup({ active: ['R51', 'I10', 'E11.9'] });

    await expect(service.riskOf(PATIENT)).resolves.toEqual({
      level: 'G2',
      conditions: [
        { code: 'E11.9', name: 'Diabetes mellitus tipo 2, sin complicaciones' },
        { code: 'I10', name: 'Hipertensión esencial (primaria)' },
      ],
    });
  });

  it('reads only the active problems of that patient, and only their code', async () => {
    const { service, prisma } = setup();

    await service.riskOf(PATIENT);

    expect(prisma.healthProblem.findMany).toHaveBeenCalledWith({
      where: { patientId: PATIENT, status: 'ACTIVE' },
      select: { code: true },
    });
  });

  it('asks for a simulated patient, so a real one answers like a missing one', async () => {
    const { service, prisma } = setup();

    await service.riskOf(PATIENT);

    expect(prisma.patient.findUnique).toHaveBeenCalledWith({
      where: { id: PATIENT, isSimulated: true },
      select: { id: true },
    });
  });

  it('answers 404 PATIENT_NOT_FOUND and reads no problems for a missing patient', async () => {
    const { service, prisma } = setup({ found: false });

    const refused = service.riskOf(PATIENT);

    await expect(refused).rejects.toBeInstanceOf(NotFoundException);
    await expect(refused).rejects.toMatchObject({
      status: 404,
      response: { code: 'PATIENT_NOT_FOUND' },
    });
    expect(prisma.healthProblem.findMany).not.toHaveBeenCalled();
  });
});
