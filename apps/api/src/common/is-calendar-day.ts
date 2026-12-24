import { registerDecorator, type ValidationOptions } from 'class-validator';
import { isCalendarDay } from './calendar-day';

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
