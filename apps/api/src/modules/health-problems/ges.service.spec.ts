import { describe, expect, it, jest } from '@jest/globals';
import { NotFoundException } from '@nestjs/common';
import type { PrismaService } from '../../prisma/prisma.service';
import { HealthProblemsService } from './health-problems.service';

const PATIENT = '44444444-4444-4444-8444-444444444444';

/** The service over a database double: the patient's birth day and its ACTIVE codes. */
function setup(options: { born?: string | null; active?: string[] } = {}) {
  const { born = '1980-05-10', active = [] } = options;
  const prisma = {
    patient: {
      findUnique: jest.fn(async () =>
        born === null
          ? null
          : { dateOfBirth: new Date(`${born}T00:00:00.000Z`) },
      ),
    },
    healthProblem: {
      findMany: jest.fn(async () => active.map((code) => ({ code }))),
    },
  };
  const service = new HealthProblemsService(prisma as unknown as PrismaService);
  return { service, prisma };
}

describe('HealthProblemsService.guaranteesOf', () => {
  it('answers no guarantees for a patient with no active problems', async () => {
    const { service } = setup();

    await expect(service.guaranteesOf(PATIENT)).resolves.toEqual({
      guarantees: [],
    });
  });

  it('answers the guarantees of the active problems of an adult, ordered by code', async () => {
    const { service } = setup({ active: ['R51', 'I10', 'E11.9'] });

    const { guarantees } = await service.guaranteesOf(PATIENT);

    expect(guarantees.map(({ code }) => code)).toEqual(['E11.9', 'I10']);
    expect(guarantees[1]).toEqual({
      code: 'I10',
      name: 'Hipertensión esencial (primaria)',
      gesProblem:
        'Hipertensión arterial primaria o esencial en personas de 15 años y más',
    });
  });

  it('reads only the active problems of that patient, and only their code', async () => {
    const { service, prisma } = setup();

    await service.guaranteesOf(PATIENT);

    expect(prisma.healthProblem.findMany).toHaveBeenCalledWith({
      where: { patientId: PATIENT, status: 'ACTIVE' },
      select: { code: true },
    });
  });

  it('asks for a simulated patient and only its birth day', async () => {
    const { service, prisma } = setup();

    await service.guaranteesOf(PATIENT);

    expect(prisma.patient.findUnique).toHaveBeenCalledWith({
      where: { id: PATIENT, isSimulated: true },
      select: { dateOfBirth: true },
    });
  });

  it('counts the age on a Chile clock: the 15th birthday is not reached at 23:00 of the day before', async () => {
    const { service } = setup({ born: '2011-03-02', active: ['I10'] });
    // 2026-03-02 02:00 UTC is still 2026-03-01 on a Chile clock (UTC-3).
    const eve = new Date('2026-03-02T02:00:00.000Z');
    const birthday = new Date('2026-03-02T12:00:00.000Z');

    await expect(service.guaranteesOf(PATIENT, eve)).resolves.toEqual({
      guarantees: [],
    });
    const { guarantees } = await service.guaranteesOf(PATIENT, birthday);
    expect(guarantees.map(({ code }) => code)).toEqual(['I10']);
  });

  it('answers 404 PATIENT_NOT_FOUND and reads no problems for a missing patient', async () => {
    const { service, prisma } = setup({ born: null });

    const refused = service.guaranteesOf(PATIENT);

    await expect(refused).rejects.toBeInstanceOf(NotFoundException);
    await expect(refused).rejects.toMatchObject({
      status: 404,
      response: { code: 'PATIENT_NOT_FOUND' },
    });
    expect(prisma.healthProblem.findMany).not.toHaveBeenCalled();
  });
});
