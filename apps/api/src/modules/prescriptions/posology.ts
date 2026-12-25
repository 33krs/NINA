import { PosologyUnit } from '@prisma/client';

/** A unit of time: every unit but "vez". */
export type TimeUnit = Exclude<PosologyUnit, 'TIMES'>;

export const TIME_UNITS = Object.values(PosologyUnit).filter(
  (unit): unit is TimeUnit => unit !== PosologyUnit.TIMES,
);

/** A week is 7 days and a month 30: the manual gives no rule. */
const MINUTES: Record<TimeUnit, number> = {
  MINUTE: 1,
  HOUR: 60,
  DAY: 24 * 60,
  WEEK: 7 * 24 * 60,
  MONTH: 30 * 24 * 60,
};

/** A dose, "cada" so long, "por" so long; or "por" so many times. */
export interface Posology {
  dose: number;
  /** Absent with "vez". */
  every?: number;
  everyUnit?: PosologyUnit;
  duration: number;
  durationUnit: PosologyUnit;
}

/** A length of time needs its interval; "vez" takes none. */
export const hasItsInterval = ({
  every,
  everyUnit,
  durationUnit,
}: Posology): boolean =>
  durationUnit === PosologyUnit.TIMES
    ? every === undefined && everyUnit === undefined
    : every !== undefined && everyUnit !== undefined;

/** The units to hand over: each dose given, rounded up to a whole unit. */
export function posologyTotal({
  dose,
  every,
  everyUnit,
  duration,
  durationUnit,
}: Posology): number {
  const doses =
    durationUnit === PosologyUnit.TIMES
      ? duration
      : Math.ceil(
          (duration * MINUTES[durationUnit]) /
            (every! * MINUTES[everyUnit as TimeUnit]),
        );
  // In hundredths, so that 0.07 x 100 is 7 and not rounded up to 8.
  return Math.ceil((Math.round(dose * 100) * doses) / 100);
}
