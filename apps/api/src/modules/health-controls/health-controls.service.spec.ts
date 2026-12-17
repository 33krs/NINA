import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { BadRequestException } from '@nestjs/common';
import type { HealthControlDefinition } from './health-control-definitions';

// One control for women only, standing in for the registry: the practice
// control has no sex filter, so it cannot show the service passing the sex on.
const WOMEN_ONLY: HealthControlDefinition = {
  id: 'women-only',
  version: 1,
  title: 'Women only',
  description: 'A control limited by sex',
  minAgeYears: 18,
  sexes: ['FEMALE'],
  fields: [{ key: 'seen', label: 'Seen', type: 'boolean', required: true }],
};
jest.mock('./definitions', () => ({
  latestDefinitions: () => [WOMEN_ONLY],
  findDefinition: () => WOMEN_ONLY,
}));

// jest.mock is hoisted above the imports, so the service reads the stand-in.
import { HealthControlsService } from './health-controls.service';

describe('HealthControlsService and the patient sex', () => {
  const today = new Date('2026-12-16T12:00:00.000Z');
  const patient = { id: 'p1', dateOfBirth: new Date('1990-01-01') };
  const prisma = {
    patient: {
      findUnique: jest.fn<() => Promise<unknown>>(),
    },
    healthControlRecord: { create: jest.fn() },
    $transaction: jest.fn(),
  };
  const service = new HealthControlsService(prisma as never);

  beforeEach(() => jest.clearAllMocks());

  it('offers the control to a woman, not to a man nor to a patient without a registered sex', async () => {
    for (const [sex, offered] of [
      ['FEMALE', ['women-only']],
      ['MALE', []],
      [null, []],
    ] as const) {
      prisma.patient.findUnique.mockResolvedValueOnce({ ...patient, sex });
      const available = await service.available('p1', today);
      expect(available.map((definition) => definition.id)).toEqual(offered);
    }
    expect(prisma.patient.findUnique).toHaveBeenCalledWith({
      where: { id: 'p1', isSimulated: true },
      select: { id: true, dateOfBirth: true, sex: true },
    });
  });

  it('refuses to record it for a man and writes nothing', async () => {
    prisma.patient.findUnique.mockResolvedValueOnce({
      ...patient,
      sex: 'MALE',
    });

    await expect(
      service.record(
        'p1',
        { definitionId: 'women-only', answers: { seen: true } },
        'actor',
        today,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});
