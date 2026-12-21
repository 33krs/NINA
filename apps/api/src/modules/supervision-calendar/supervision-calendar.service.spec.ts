import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import type { PrismaService } from '../../prisma/prisma.service';
import { SupervisionCalendarService } from './supervision-calendar.service';

const PATIENT = '44444444-4444-4444-8444-444444444444';

describe('SupervisionCalendarService', () => {
  const findUnique = jest.fn<(query: unknown) => Promise<unknown>>();
  const prisma = { patient: { findUnique } } as unknown as PrismaService;
  const service = new SupervisionCalendarService(prisma);
  const status = (
    calendar: Awaited<ReturnType<typeof service.calendarOf>>,
    code: string,
  ) => calendar.controls.find((control) => control.code === code)?.status;

  beforeEach(() => {
    jest.clearAllMocks();
    findUnique.mockResolvedValue({
      dateOfBirth: new Date('2026-01-15T00:00:00.000Z'),
    });
  });

  it('reads only the date of birth of a simulated patient and computes the calendar from it', async () => {
    const calendar = await service.calendarOf(
      PATIENT,
      new Date('2026-03-10T15:00:00.000Z'),
    );

    expect(findUnique).toHaveBeenCalledTimes(1);
    expect(findUnique).toHaveBeenCalledWith({
      where: { id: PATIENT, isSimulated: true },
      select: { dateOfBirth: true },
    });
    expect(calendar.applies).toBe(true);
    expect(calendar.controls).toHaveLength(19);
    expect(status(calendar, 'CONTROL_2M')).toBe('IN_PERIOD');
    expect(status(calendar, 'CONTROL_DYAD')).toBe('CLOSED');
    expect(status(calendar, 'CONTROL_3M')).toBe('UPCOMING');
  });

  it('takes today as the calendar day on a Chile clock, not the UTC day', async () => {
    // The 2 month control is in period until 2026-03-25 and late from the 26th.
    // 02:30 UTC on March 26 is still March 25 in Chile (summer time, UTC-3).
    const lastNight = await service.calendarOf(
      PATIENT,
      new Date('2026-03-26T02:30:00.000Z'),
    );
    const nextMorning = await service.calendarOf(
      PATIENT,
      new Date('2026-03-26T03:30:00.000Z'),
    );

    expect(status(lastNight, 'CONTROL_2M')).toBe('IN_PERIOD');
    expect(status(nextMorning, 'CONTROL_2M')).toBe('LATE');
  });

  it('does not apply to a patient past the last period of the norm', async () => {
    findUnique.mockResolvedValue({
      dateOfBirth: new Date('1990-05-20T00:00:00.000Z'),
    });

    await expect(
      service.calendarOf(PATIENT, new Date('2026-03-10T15:00:00.000Z')),
    ).resolves.toEqual({ applies: false, controls: [] });
  });

  it('answers 404 PATIENT_NOT_FOUND for a real or missing patient', async () => {
    findUnique.mockResolvedValue(null);

    await expect(service.calendarOf(PATIENT)).rejects.toMatchObject({
      status: 404,
      response: { code: 'PATIENT_NOT_FOUND' },
    });
  });
});
