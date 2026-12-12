import { STATUS_CODES } from 'node:http';
import {
  Catch,
  HttpException,
  Logger,
  type ArgumentsHost,
  type ExceptionFilter,
} from '@nestjs/common';
import type { Response } from 'express';
import { API_ERROR_CODE_FORMAT } from './api-error';
import type { ValidationDetail } from './validation-exception';

export interface ApiErrorBody {
  statusCode: number;
  code: string;
  message: string;
  /** Only on `VALIDATION_FAILED`: one entry per violated field. */
  details?: ValidationDetail[];
}

const VALIDATION_FAILED = 'VALIDATION_FAILED';

const UNEXPECTED_STATUS = 500;

function statusText(statusCode: number): string {
  return STATUS_CODES[statusCode] ?? 'Error';
}

/** `Not Found` becomes `NOT_FOUND`: the default code when none is declared. */
function codeFromStatus(statusCode: number): string {
  return statusText(statusCode)
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function validationDetails(value: unknown): ValidationDetail[] | undefined {
  if (!Array.isArray(value) || value.length === 0) return undefined;
  const wellFormed = value.every(
    (entry) =>
      isRecord(entry) &&
      typeof entry.field === 'string' &&
      typeof entry.message === 'string',
  );
  if (!wellFormed) return undefined;
  return (value as ValidationDetail[]).map(({ field, message }) => ({
    field,
    message,
  }));
}

function describeHttpException(exception: HttpException): ApiErrorBody {
  const statusCode = exception.getStatus();
  const response = exception.getResponse();
  const fallback = {
    statusCode,
    code: codeFromStatus(statusCode),
    message: statusText(statusCode),
  };
  if (typeof response === 'string')
    return { ...fallback, message: response || fallback.message };
  if (!isRecord(response)) return fallback;
  const { code, message } = response;
  const violations = Array.isArray(message);
  const text = violations
    ? message.map(String).join('; ')
    : typeof message === 'string'
      ? message
      : '';
  const described: ApiErrorBody = {
    statusCode,
    code:
      typeof code === 'string' && API_ERROR_CODE_FORMAT.test(code)
        ? code
        : violations && statusCode === 400
          ? VALIDATION_FAILED
          : fallback.code,
    message: text || fallback.message,
  };
  const details =
    described.code === VALIDATION_FAILED
      ? validationDetails(response.details)
      : undefined;
  return details ? { ...described, details } : described;
}

/**
 * Body-parser failures (malformed JSON, oversized payload) are plain errors
 * that expose a 4xx status. Anything else is an unexpected failure.
 */
function clientErrorStatus(exception: unknown): number | undefined {
  if (!isRecord(exception) || exception.expose !== true) return undefined;
  const status = exception.statusCode ?? exception.status;
  return typeof status === 'number' &&
    Number.isInteger(status) &&
    status >= 400 &&
    status < 500
    ? status
    : undefined;
}

@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(HttpExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    if (host.getType() !== 'http') throw exception;
    const error = this.describe(exception);
    const response = host.switchToHttp().getResponse<Response>();
    if (response.headersSent) return;
    response.status(error.statusCode).json({ error });
  }

  private describe(exception: unknown): ApiErrorBody {
    if (exception instanceof HttpException)
      return describeHttpException(exception);
    const clientStatus = clientErrorStatus(exception);
    if (clientStatus !== undefined)
      return {
        statusCode: clientStatus,
        code: codeFromStatus(clientStatus),
        message: statusText(clientStatus),
      };
    this.logger.error(
      exception instanceof Error
        ? (exception.stack ?? exception.message)
        : String(exception),
    );
    return {
      statusCode: UNEXPECTED_STATUS,
      code: codeFromStatus(UNEXPECTED_STATUS),
      message: 'Internal server error',
    };
  }
}
