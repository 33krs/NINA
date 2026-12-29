import { describe, expect, it } from '@jest/globals';
import {
  PLAUSIBLE_RANGES,
  bodyMassIndex,
  crossFieldViolations,
  vitalSignAlerts,
} from './vital-signs-rules';

describe('crossFieldViolations', () => {
  it('requires at least one vital sign', () => {
    expect(crossFieldViolations({})).toEqual([
      { field: 'vitalSigns', message: 'at least one vital sign is required' },
    ]);
  });

  it('treats null signs as absent', () => {
    expect(
      crossFieldViolations({ weightKg: null, heartRateBpm: null }),
    ).toEqual([
      { field: 'vitalSigns', message: 'at least one vital sign is required' },
    ]);
  });

  it('accepts a single sign', () => {
    expect(crossFieldViolations({ heartRateBpm: 72 })).toEqual([]);
  });

  it.each([
    [
      { systolicMmHg: 120 },
      'diastolicMmHg',
      'diastolicMmHg is required with systolicMmHg',
    ],
    [
      { diastolicMmHg: 80 },
      'systolicMmHg',
      'systolicMmHg is required with diastolicMmHg',
    ],
  ])(
    'asks for both halves of the blood pressure (%j)',
    (input, field, message) => {
      expect(crossFieldViolations(input)).toEqual([{ field, message }]);
    },
  );

  it.each([
    [120, 120],
    [80, 120],
  ])(
    'refuses systolic %i not above diastolic %i',
    (systolicMmHg, diastolicMmHg) => {
      expect(crossFieldViolations({ systolicMmHg, diastolicMmHg })).toEqual([
        {
          field: 'systolicMmHg',
          message: 'systolicMmHg must be greater than diastolicMmHg',
        },
      ]);
    },
  );

  it('accepts a full blood pressure', () => {
    expect(
      crossFieldViolations({ systolicMmHg: 120, diastolicMmHg: 80 }),
    ).toEqual([]);
  });

  it('asks for the site of a temperature, and the temperature of a site', () => {
    expect(crossFieldViolations({ temperatureC: 36.5 })).toEqual([
      {
        field: 'temperatureSite',
        message: 'temperatureSite is required with temperatureC',
      },
    ]);
    expect(
      crossFieldViolations({ heartRateBpm: 70, temperatureSite: 'AXILLARY' }),
    ).toEqual([
      {
        field: 'temperatureC',
        message: 'temperatureC is required with temperatureSite',
      },
    ]);
  });

  it('a site alone is not a vital sign', () => {
    expect(crossFieldViolations({ temperatureSite: 'ORAL' })).toEqual([
      { field: 'vitalSigns', message: 'at least one vital sign is required' },
      {
        field: 'temperatureC',
        message: 'temperatureC is required with temperatureSite',
      },
    ]);
  });
});

describe('vitalSignAlerts', () => {
  it('flags nothing for normal adult values', () => {
    expect(
      vitalSignAlerts({
        systolicMmHg: 118,
        diastolicMmHg: 76,
        heartRateBpm: 72,
        respiratoryRatePerMin: 16,
        temperatureC: 36.6,
        oxygenSaturationPct: 98,
        capillaryGlucoseMgDl: 95,
      }),
    ).toEqual([]);
  });

  it.each([
    [{ systolicMmHg: 140, diastolicMmHg: 80 }, 'HIGH_BLOOD_PRESSURE'],
    [{ systolicMmHg: 130, diastolicMmHg: 90 }, 'HIGH_BLOOD_PRESSURE'],
    [{ systolicMmHg: 89, diastolicMmHg: 60 }, 'LOW_BLOOD_PRESSURE'],
    [{ heartRateBpm: 101 }, 'TACHYCARDIA'],
    [{ heartRateBpm: 49 }, 'BRADYCARDIA'],
    [{ respiratoryRatePerMin: 25 }, 'TACHYPNEA'],
    [{ respiratoryRatePerMin: 9 }, 'BRADYPNEA'],
    [{ temperatureC: 38 }, 'FEVER'],
    [{ temperatureC: 34.9 }, 'HYPOTHERMIA'],
    [{ oxygenSaturationPct: 89 }, 'LOW_OXYGEN_SATURATION'],
    [{ capillaryGlucoseMgDl: 69 }, 'HYPOGLYCEMIA'],
    [{ capillaryGlucoseMgDl: 200 }, 'HYPERGLYCEMIA'],
  ])('flags %j as %s', (reading, alert) => {
    expect(vitalSignAlerts(reading)).toEqual([alert]);
  });

  it('flags the boundary values just inside the normal range as nothing', () => {
    expect(
      vitalSignAlerts({
        systolicMmHg: 139,
        diastolicMmHg: 89,
        heartRateBpm: 100,
        respiratoryRatePerMin: 24,
        temperatureC: 37.9,
        oxygenSaturationPct: 90,
        capillaryGlucoseMgDl: 199,
      }),
    ).toEqual([]);
    expect(
      vitalSignAlerts({
        systolicMmHg: 90,
        diastolicMmHg: 60,
        heartRateBpm: 50,
        respiratoryRatePerMin: 10,
        temperatureC: 35,
        capillaryGlucoseMgDl: 70,
      }),
    ).toEqual([]);
  });

  it('ignores null signs', () => {
    expect(vitalSignAlerts({ heartRateBpm: null, temperatureC: null })).toEqual(
      [],
    );
  });
});

describe('bodyMassIndex', () => {
  it('derives the BMI rounded to one decimal', () => {
    expect(bodyMassIndex(70, 175)).toBe(22.9);
  });

  it.each([
    [null, 175],
    [70, null],
    [undefined, 175],
  ])('is null without weight and height (%p, %p)', (weightKg, heightCm) => {
    expect(bodyMassIndex(weightKg, heightCm)).toBeNull();
  });
});

describe('waist and pain', () => {
  it('takes a pain of 0 as a sign, unlike one not recorded', () => {
    expect(crossFieldViolations({ painScale: 0 })).toEqual([]);
    expect(crossFieldViolations({ painScale: null })).toHaveLength(1);
  });

  it('raises no alert', () => {
    expect(vitalSignAlerts({ painScale: 10, waistCm: 200 })).toEqual([]);
  });
});

describe('PLAUSIBLE_RANGES', () => {
  it('covers every numeric sign', () => {
    expect(Object.keys(PLAUSIBLE_RANGES).sort()).toEqual(
      [
        'capillaryGlucoseMgDl',
        'diastolicMmHg',
        'headCircumferenceCm',
        'heartRateBpm',
        'heightCm',
        'oxygenSaturationPct',
        'painScale',
        'respiratoryRatePerMin',
        'systolicMmHg',
        'temperatureC',
        'waistCm',
        'weightKg',
      ].sort(),
    );
  });
});
