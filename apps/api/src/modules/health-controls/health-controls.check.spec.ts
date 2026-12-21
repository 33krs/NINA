import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { BadRequestException } from '@nestjs/common';
import type { HealthControlDefinition } from './health-control-definitions';

// Two controls standing in for the registry: one with a check across the
// answers and the patient, one without, as the practice control.
const check = jest.fn<NonNullable<HealthControlDefinition['check']>>();
const CHECKED: HealthControlDefinition = {
  id: 'checked',
  version: 1,
  title: 'Checked',
  description: 'A control with a check',
  minAgeYears: 18,
  fields: [{ key: 'seenOn', label: 'Seen on', type: 'date', required: true }],
  check,
};
const PLAIN: HealthControlDefinition = {
  id: 'plain',
  version: 1,
  title: 'Plain',
  description: 'A control without a check',
  fields: [{ key: 'seen', label: 'Seen', type: 'boolean', required: true }],
};
jest.mock('./definitions', () => ({
  latestDefinitions: () => [CHECKED, PLAIN],
  findDefinition: (id: string) => [CHECKED, PLAIN].find((d) => d.id === id),
}));

// jest.mock is hoisted above the imports, so the service reads the stand-ins.
import { HealthControlsService } from './health-controls.service';

describe('HealthControlsService and the check of a definition', () => {
  // 01:00 UTC on December 16 is still December 15 in Chile (summer time).
  const today = new Date('2026-12-16T01:00:00.000Z');
  const patient = {
    id: 'p1',
    dateOfBirth: new Date('1990-01-15T00:00:00.000Z'),
    sex: null,
  };
  const stored = (definitionId: string, answers: unknown) => ({
    id: 'r1',
    patientId: 'p1',
    encounterId: null,
    recordedById: 'actor',
    recordedAt: today,
    definitionId,
    definitionVersion: 1,
    answers,
  });
  const prisma = {
    patient: { findUnique: jest.fn<() => Promise<unknown>>() },
    $transaction: jest.fn<() => Promise<unknown>>(),
  };
  const service = new HealthControlsService(prisma as never);

  beforeEach(() => {
    jest.clearAllMocks();
    check.mockReturnValue([]);
    prisma.patient.findUnique.mockResolvedValue(patient);
  });

  it('runs the check on the validated answers with the date of birth and today on a Chile clock', async () => {
    prisma.$transaction.mockResolvedValue(
      stored('checked', { seenOn: '2026-03-01' }),
    );

    await service.record(
      'p1',
      { definitionId: 'checked', answers: { seenOn: '2026-03-01' } },
      'actor',
      today,
    );

    expect(check).toHaveBeenCalledTimes(1);
    expect(check).toHaveBeenCalledWith(
      { seenOn: '2026-03-01' },
      { dateOfBirth: patient.dateOfBirth, today: '2026-12-15' },
    );
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
  });

  it('refuses with what the check says, naming its fields, and writes nothing', async () => {
    check.mockReturnValue([
      { field: 'answers.seenOn', message: 'seenOn is out of range' },
    ]);

    const refused = service.record(
      'p1',
      { definitionId: 'checked', answers: { seenOn: '2026-03-01' } },
      'actor',
      today,
    );

    await expect(refused).rejects.toBeInstanceOf(BadRequestException);
    await expect(refused).rejects.toMatchObject({
      response: {
        message: ['seenOn is out of range'],
        details: [
          { field: 'answers.seenOn', message: 'seenOn is out of range' },
        ],
      },
    });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('does not run the check for a patient the control is not offered to', async () => {
    // CHECKED is offered from 18 years: a child is refused before the check.
    prisma.patient.findUnique.mockResolvedValue({
      ...patient,
      dateOfBirth: new Date('2026-01-15T00:00:00.000Z'),
    });

    await expect(
      service.record(
        'p1',
        { definitionId: 'checked', answers: { seenOn: '2026-03-01' } },
        'actor',
        today,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(check).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('records a control that has no check as before', async () => {
    prisma.$transaction.mockResolvedValue(stored('plain', { seen: true }));

    await service.record(
      'p1',
      { definitionId: 'plain', answers: { seen: true } },
      'actor',
      today,
    );

    expect(check).not.toHaveBeenCalled();
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
  });

  it('does not run the check when an answer is invalid', async () => {
    await expect(
      service.record(
        'p1',
        { definitionId: 'checked', answers: { seenOn: 'not a day' } },
        'actor',
        today,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(check).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});
