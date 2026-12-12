import { BadRequestException } from '@nestjs/common';
import type { ValidationError } from 'class-validator';

export interface ValidationDetail {
  field: string;
  message: string;
}

/**
 * Mirrors how Nest's ValidationPipe flattens errors, so every message stays
 * exactly as before, and records the field each message belongs to. Nested
 * fields use dotted paths (`tooth.state`).
 */
function collect(
  error: ValidationError,
  parentPath?: string,
): ValidationDetail[] {
  const field = parentPath ? `${parentPath}.${error.property}` : error.property;
  const own = Object.values(error.constraints ?? {}).map((message) => ({
    field,
    message: parentPath ? `${parentPath}.${message}` : message,
  }));
  if (!error.children?.length) return own;
  const nested = error.children.flatMap((child) => collect(child, field));
  // Like Nest: a top-level property with children reports only its children.
  return parentPath === undefined ? nested : [...nested, ...own];
}

/** `exceptionFactory` for the global ValidationPipe. */
export function validationException(
  errors: ValidationError[],
): BadRequestException {
  const details = errors.flatMap((error) => collect(error));
  return new BadRequestException({
    message: details.map((detail) => detail.message),
    details,
  });
}
