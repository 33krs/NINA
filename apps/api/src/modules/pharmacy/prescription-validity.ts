import { ConflictException } from '@nestjs/common';
import { PrescriptionType, type Prisma } from '@prisma/client';
import { ApiErrorCode, apiError } from '../../common/api-error';
import { addDays, chileDay } from '../../common/calendar-day';

/** A split ("Parcializada") type is delivered over months, the others at once. */
export const VALIDITY_DAYS: Record<PrescriptionType, number> = {
  MORBIDITY: 30,
  MATERNAL: 30,
  DENTAL: 30,
  CHRONIC: 180,
  CONTROLLED: 180,
  RESPONSIBLE_PARENTHOOD: 180,
};

const SPLIT: Record<PrescriptionType, boolean> = {
  MORBIDITY: false,
  MATERNAL: false,
  DENTAL: false,
  CHRONIC: true,
  CONTROLLED: true,
  RESPONSIBLE_PARENTHOOD: true,
};

/** Whether a type is delivered by periods: a split one. */
export const isSplit = (type: PrescriptionType) => SPLIT[type];

/** The furthest day a prescriber may choose. */
export const MAX_VALIDITY_DAYS = 365;

/** A day (YYYY-MM-DD) as a date column stores it. */
export const storedDay = (day: string) => new Date(`${day}T00:00:00.000Z`);

const daysAhead = (now: Date, days: number) =>
  addDays(storedDay(chileDay(now)), days);

/** The last day a prescription written now can be dispensed, unless chosen. */
export const defaultValidUntil = (type: PrescriptionType, now: Date) =>
  daysAhead(now, VALIDITY_DAYS[type]);

export const latestValidUntil = (now: Date) =>
  daysAhead(now, MAX_VALIDITY_DAYS);

/** `validUntil` (YYYY-MM-DD) is the last day, on a Chile clock. */
export const isExpired = (
  validUntil: string | null | undefined,
  now: Date,
): boolean => !!validUntil && validUntil < chileDay(now);

/** The prescriptions whose validity has not ended. */
export const notExpired = (now: Date) =>
  ({
    OR: [
      { validUntil: null },
      { validUntil: { gte: storedDay(chileDay(now)) } },
    ],
  }) satisfies Prisma.PrescriptionWhereInput;

export const prescriptionExpired = () =>
  new ConflictException(
    apiError(ApiErrorCode.PRESCRIPTION_EXPIRED, 'The prescription expired'),
  );

/** A date column as the day it holds (YYYY-MM-DD). */
export const dayOf = (date: Date | null | undefined) =>
  date ? date.toISOString().slice(0, 10) : null;
