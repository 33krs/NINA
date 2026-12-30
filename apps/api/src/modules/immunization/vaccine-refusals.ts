import { BadRequestException, NotFoundException } from '@nestjs/common';
import { ApiErrorCode, apiError } from '../../common/api-error';

export const assignmentNotFound = () =>
  new NotFoundException(
    apiError(
      ApiErrorCode.VACCINE_ASSIGNMENT_NOT_FOUND,
      'The patient has no such vaccine assigned',
    ),
  );

/** A day of a vaccine is never before the patient was born, both YYYY-MM-DD. */
export function refuseBeforeBirth(
  field: string,
  day: string,
  dateOfBirth: Date,
): void {
  if (day < dateOfBirth.toISOString().slice(0, 10))
    refuse(field, `${field} must not be before the patient was born`);
}

export function refuse(field: string, message: string): never {
  throw new BadRequestException({
    message: [message],
    details: [{ field, message }],
  });
}
