import { afterEach, describe, expect, it, jest } from '@jest/globals';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
  type ArgumentsHost,
} from '@nestjs/common';
import { HttpExceptionFilter } from './http-exception.filter';

function reply(headersSent = false) {
  const response = {
    headersSent,
    status: jest.fn<(code: number) => unknown>(),
    json: jest.fn<(body: unknown) => unknown>(),
  };
  response.status.mockReturnValue(response);
  return response;
}

function host(response: unknown, type = 'http'): ArgumentsHost {
  return {
    getType: () => type,
    switchToHttp: () => ({ getResponse: () => response }),
  } as unknown as ArgumentsHost;
}

function catchWith(exception: unknown) {
  const response = reply();
  new HttpExceptionFilter().catch(exception, host(response));
  return response;
}

function sent(response: ReturnType<typeof reply>) {
  return {
    status: response.status.mock.calls[0]?.[0],
    body: response.json.mock.calls[0]?.[0],
  };
}

describe('HttpExceptionFilter', () => {
  afterEach(() => jest.restoreAllMocks());

  it('derives the code from the status when none is given', () => {
    expect(sent(catchWith(new NotFoundException('Patient missing')))).toEqual({
      status: 404,
      body: {
        error: {
          statusCode: 404,
          code: 'NOT_FOUND',
          message: 'Patient missing',
        },
      },
    });
    expect(sent(catchWith(new UnauthorizedException())).body).toEqual({
      error: { statusCode: 401, code: 'UNAUTHORIZED', message: 'Unauthorized' },
    });
    expect(sent(catchWith(new ForbiddenException())).body).toEqual({
      error: { statusCode: 403, code: 'FORBIDDEN', message: 'Forbidden' },
    });
    expect(
      sent(catchWith(new ServiceUnavailableException('Busy'))).body,
    ).toEqual({
      error: {
        statusCode: 503,
        code: 'SERVICE_UNAVAILABLE',
        message: 'Busy',
      },
    });
  });

  it('uses the explicit code and message of a domain error', () => {
    const exception = new ConflictException({
      code: 'APPOINTMENT_SLOT_TAKEN',
      message: 'Exact slot is already reserved',
    });
    expect(sent(catchWith(exception))).toEqual({
      status: 409,
      body: {
        error: {
          statusCode: 409,
          code: 'APPOINTMENT_SLOT_TAKEN',
          message: 'Exact slot is already reserved',
        },
      },
    });
  });

  it.each(['slot taken', 'Slot_Taken', '', 7, null, { code: 'X' }])(
    'ignores the malformed explicit code %j',
    (code) => {
      const exception = new ConflictException({ code, message: 'Clash' });
      expect(sent(catchWith(exception)).body).toEqual({
        error: { statusCode: 409, code: 'CONFLICT', message: 'Clash' },
      });
    },
  );

  it('ignores an explicit code longer than 64 characters', () => {
    const exception = new ConflictException({
      code: 'A'.repeat(65),
      message: 'Clash',
    });
    expect(sent(catchWith(exception)).body).toEqual({
      error: { statusCode: 409, code: 'CONFLICT', message: 'Clash' },
    });
    const longest = new ConflictException({
      code: 'A'.repeat(64),
      message: 'Clash',
    });
    expect(sent(catchWith(longest)).body).toEqual({
      error: { statusCode: 409, code: 'A'.repeat(64), message: 'Clash' },
    });
  });

  it('reports every validation violation under VALIDATION_FAILED', () => {
    const exception = new BadRequestException([
      'rut must be a string',
      'property isSimulated should not exist',
    ]);
    expect(sent(catchWith(exception))).toEqual({
      status: 400,
      body: {
        error: {
          statusCode: 400,
          code: 'VALIDATION_FAILED',
          message:
            'rut must be a string; property isSimulated should not exist',
        },
      },
    });
  });

  it('adds per-field details to a validation failure', () => {
    const details = [
      { field: 'rut', message: 'rut must be a string' },
      {
        field: 'isSimulated',
        message: 'property isSimulated should not exist',
      },
    ];
    const exception = new BadRequestException({
      message: details.map((detail) => detail.message),
      details,
    });
    expect(sent(catchWith(exception)).body).toEqual({
      error: {
        statusCode: 400,
        code: 'VALIDATION_FAILED',
        message: 'rut must be a string; property isSimulated should not exist',
        details,
      },
    });
  });

  it.each([
    'rut',
    [{ field: 'rut' }],
    [{ field: 1, message: 'x' }],
    [{ field: 'rut', message: 'x' }, null],
    [],
  ])('drops malformed or empty details %j', (details) => {
    const exception = new BadRequestException({ message: ['x'], details });
    expect(sent(catchWith(exception)).body).toEqual({
      error: { statusCode: 400, code: 'VALIDATION_FAILED', message: 'x' },
    });
  });

  it('never adds details outside a validation failure', () => {
    const exception = new ConflictException({
      message: 'Clash',
      details: [{ field: 'rut', message: 'x' }],
    });
    expect(sent(catchWith(exception)).body).toEqual({
      error: { statusCode: 409, code: 'CONFLICT', message: 'Clash' },
    });
  });

  it('keeps a plain 400 as BAD_REQUEST', () => {
    expect(
      sent(
        catchWith(new BadRequestException('endTime must be after startTime')),
      ).body,
    ).toEqual({
      error: {
        statusCode: 400,
        code: 'BAD_REQUEST',
        message: 'endTime must be after startTime',
      },
    });
  });

  it('falls back to the status text for an exception without a message', () => {
    expect(sent(catchWith(new HttpException({}, 418))).body).toEqual({
      error: {
        statusCode: 418,
        code: 'I_M_A_TEAPOT',
        message: "I'm a Teapot",
      },
    });
  });

  it('hides the text of an unexpected error and logs it', () => {
    const log = jest
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    const failure = new Error('secret database detail');
    const response = catchWith(failure);
    expect(sent(response)).toEqual({
      status: 500,
      body: {
        error: {
          statusCode: 500,
          code: 'INTERNAL_SERVER_ERROR',
          message: 'Internal server error',
        },
      },
    });
    expect(JSON.stringify(response.json.mock.calls)).not.toContain('secret');
    expect(log).toHaveBeenCalledTimes(1);
  });

  it.each([
    [400, 'BAD_REQUEST', 'Bad Request', 'entity.parse.failed'],
    [413, 'PAYLOAD_TOO_LARGE', 'Payload Too Large', 'entity.too.large'],
  ])(
    'keeps status %i of a body-parser error with a generic message',
    (status, code, message, type) => {
      const failure = Object.assign(new SyntaxError('Unexpected token } in'), {
        status,
        statusCode: status,
        type,
        expose: true,
      });
      const log = jest
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => undefined);
      expect(sent(catchWith(failure))).toEqual({
        status,
        body: { error: { statusCode: status, code, message } },
      });
      expect(log).not.toHaveBeenCalled();
    },
  );

  it.each([200, 302, 399, 500, 502, 400.5, 'x', undefined])(
    'treats a non-client status %j on an exposed error as unexpected',
    (status) => {
      jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
      const failure = Object.assign(new Error('boom'), {
        status,
        statusCode: status,
        expose: true,
      });
      expect(sent(catchWith(failure)).status).toBe(500);
    },
  );

  it.each([false, undefined, 'true'])(
    'does not trust a 4xx status on an error with expose %j',
    (expose) => {
      const log = jest
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => undefined);
      const failure = Object.assign(new Error('driver detail'), {
        status: 400,
        statusCode: 400,
        expose,
      });
      const response = catchWith(failure);
      expect(sent(response).status).toBe(500);
      expect(JSON.stringify(response.json.mock.calls)).not.toContain('driver');
      expect(log).toHaveBeenCalledTimes(1);
    },
  );

  it('survives an exception that is not an object', () => {
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    expect(sent(catchWith('plain string')).status).toBe(500);
    expect(sent(catchWith(undefined)).status).toBe(500);
  });

  it('writes nothing when the response was already sent', () => {
    const response = reply(true);
    new HttpExceptionFilter().catch(new NotFoundException(), host(response));
    expect(response.status).not.toHaveBeenCalled();
    expect(response.json).not.toHaveBeenCalled();
  });

  it('rethrows outside HTTP executions', () => {
    const failure = new NotFoundException();
    expect(() =>
      new HttpExceptionFilter().catch(failure, host(reply(), 'rpc')),
    ).toThrow(failure);
  });
});
