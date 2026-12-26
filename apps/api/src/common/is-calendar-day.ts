import { registerDecorator, type ValidationOptions } from 'class-validator';
import { isCalendarDay } from './calendar-day';

/** The day after 9999-12-31 is not one the database driver takes. */
export const PLAUSIBLE_YEAR = /^[12]\d{3}-/;
export const YEAR_MESSAGE = {
  message: '$property must be between 1000 and 2999',
};

/** A string that is a real Gregorian day written YYYY-MM-DD, nothing more. */
export function IsCalendarDay(options?: ValidationOptions): PropertyDecorator {
  return (target, propertyKey) =>
    registerDecorator({
      name: 'isCalendarDay',
      target: target.constructor,
      propertyName: propertyKey as string,
      options: {
        message: `${String(propertyKey)} must be a real day written YYYY-MM-DD`,
        ...options,
      },
      validator: { validate: (value: unknown) => isCalendarDay(value) },
    });
}
