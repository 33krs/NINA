import { describe, expect, it, jest } from '@jest/globals';
import { PrescriptionType } from '@prisma/client';
import {
  defaultValidUntil,
  isExpired,
  latestValidUntil,
  notExpired,
} from './prescription-validity';
import { reservedByMedication } from './reserved-stock';

// 23:00 of 2027-01-09 on a Chile clock, already the 10th in UTC.
const NIGHT = new Date('2027-01-10T02:00:00Z');

describe('prescription validity', () => {
  it.each([
    [PrescriptionType.MORBIDITY, '2027-02-08'],
    [PrescriptionType.MATERNAL, '2027-02-08'],
    [PrescriptionType.DENTAL, '2027-02-08'],
    [PrescriptionType.CHRONIC, '2027-07-08'],
    [PrescriptionType.CONTROLLED, '2027-07-08'],
    [PrescriptionType.RESPONSIBLE_PARENTHOOD, '2027-07-08'],
  ])('gives %s until %s from the Chile day', (type, until) => {
    expect(defaultValidUntil(type, NIGHT)).toBe(until);
  });

  it('lets a validity be chosen up to a year ahead', () => {
    expect(latestValidUntil(NIGHT)).toBe('2028-01-09');
  });

  it.each([
    ['2027-01-08', true],
    ['2027-01-09', false],
    [null, false],
    [undefined, false],
  ])('expires after its last day: %s is %s', (validUntil, expired) => {
    expect(isExpired(validUntil, NIGHT)).toBe(expired);
  });

  it('keeps those without a validity or still within it', () => {
    expect(notExpired(NIGHT)).toEqual({
      OR: [
        { validUntil: null },
        { validUntil: { gte: new Date('2027-01-09T00:00:00.000Z') } },
      ],
    });
  });

  it('counts no reservation of an expired prescription', async () => {
    const groupBy = jest.fn(async () => [
      { medicationId: 'medication', _sum: { reservedQuantity: 3 } },
    ]);

    await expect(
      reservedByMedication(
        { prescriptionItem: { groupBy } } as never,
        ['medication'],
        NIGHT,
      ),
    ).resolves.toEqual(new Map([['medication', 3]]));
    expect(groupBy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          medicationId: { in: ['medication'] },
          prescription: { status: 'ISSUED', ...notExpired(NIGHT) },
        },
      }),
    );
  });
});
