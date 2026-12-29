import { applyDecorators } from '@nestjs/common';
import {
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsUUID,
  Max,
  Min,
} from 'class-validator';
import {
  PLAUSIBLE_RANGES,
  TEMPERATURE_SITES,
  type TemperatureSiteValue,
  type VitalSignField,
} from './vital-signs-rules';

/** Optional, numeric, inside its plausible range, with at most its decimals. */
function Sign(field: VitalSignField) {
  const { min, max, decimals } = PLAUSIBLE_RANGES[field];
  return applyDecorators(
    IsOptional(),
    decimals === 0
      ? IsInt()
      : IsNumber({
          maxDecimalPlaces: decimals,
          allowNaN: false,
          allowInfinity: false,
        }),
    Min(min),
    Max(max),
  );
}

// The global pipe checks each field alone; the rules across fields (at least
// one sign, the blood pressure pair, temperature with its site) live in
// crossFieldViolations, which the service applies.
export class CreateVitalSignsDto {
  @IsOptional()
  @IsUUID()
  encounterId?: string | null;

  @Sign('weightKg')
  weightKg?: number | null;

  @Sign('heightCm')
  heightCm?: number | null;

  @Sign('headCircumferenceCm')
  headCircumferenceCm?: number | null;

  @Sign('systolicMmHg')
  systolicMmHg?: number | null;

  @Sign('diastolicMmHg')
  diastolicMmHg?: number | null;

  @Sign('heartRateBpm')
  heartRateBpm?: number | null;

  @Sign('respiratoryRatePerMin')
  respiratoryRatePerMin?: number | null;

  @Sign('temperatureC')
  temperatureC?: number | null;

  @IsOptional()
  @IsIn(TEMPERATURE_SITES)
  temperatureSite?: TemperatureSiteValue | null;

  @Sign('oxygenSaturationPct')
  oxygenSaturationPct?: number | null;

  @Sign('capillaryGlucoseMgDl')
  capillaryGlucoseMgDl?: number | null;

  @Sign('waistCm')
  waistCm?: number | null;

  @Sign('painScale')
  painScale?: number | null;
}
