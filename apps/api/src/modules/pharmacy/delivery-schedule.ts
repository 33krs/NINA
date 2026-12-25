import type { PosologyUnit } from '@prisma/client';
import { addDays } from '../../common/calendar-day';
import { posologyTotal } from '../prescriptions/posology';
import { storedDay } from './prescription-validity';

/** What one delivery of a split prescription covers. */
export const DELIVERY_DAYS = 30;

/** A posology as written or as stored. */
interface WrittenPosology {
  readonly dose: number | { toString(): string } | null;
  readonly every?: number | null;
  readonly everyUnit?: PosologyUnit | null;
  readonly duration: number | null;
  readonly durationUnit: PosologyUnit | null;
}

/**
 * The units one delivery takes, or null when the item is delivered whole: it
 * has no length of time ("vez", or a quantity alone), or it fits in one.
 */
export function deliveryUnits(
  posology: WrittenPosology | undefined,
  total: number,
): number | null {
  const { dose, every, everyUnit, durationUnit } = posology ?? {};
  if (!dose || !durationUnit || durationUnit === 'TIMES') return null;
  const units = posologyTotal({
    dose: Number(dose),
    every: every!,
    everyUnit: everyUnit!,
    duration: DELIVERY_DAYS,
    durationUnit: 'DAY',
  });
  return units < total ? units : null;
}

/** An item delivered by periods; whole when `released` is null. */
export interface ScheduledItem {
  readonly quantity: number;
  /** Units whose delivery has come due. */
  readonly released: number | null;
  readonly perDelivery: number | null;
}

/**
 * The units released by `today`: a delivery whose date came adds one, however
 * late it is, so a missed one does not accumulate. Days are YYYY-MM-DD.
 */
export const releasedOn = (
  { quantity, released, perDelivery }: ScheduledItem,
  nextDay: string | null,
  today: string,
) =>
  released !== null && nextDay !== null && nextDay <= today
    ? Math.min(quantity, released + perDelivery!)
    : released;

/** The units of the delivery still to come; none past the validity. */
export const upcomingUnits = (
  { quantity, released, perDelivery }: ScheduledItem,
  nextDay: string | null,
  validUntil: string | null,
) =>
  released === null ||
  nextDay === null ||
  (validUntil !== null && nextDay > validUntil)
    ? 0
    : Math.min(perDelivery!, quantity - released);

/** The next date a delivery starting on `today` gives. */
export const dateAfter = (today: string) =>
  addDays(storedDay(today), DELIVERY_DAYS);
