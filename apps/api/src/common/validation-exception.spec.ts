import { describe, expect, it } from '@jest/globals';
import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { IsString, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';
import { validationException } from './validation-exception';

class Tooth {
  @IsString()
  state!: string;
}

class Chart {
  @IsString()
  name!: string;

  @ValidateNested()
  @Type(() => Tooth)
  tooth!: Tooth;
}

async function rejectionOf(pipe: ValidationPipe, value: unknown) {
  try {
    await pipe.transform(value, { type: 'body', metatype: Chart });
  } catch (error: unknown) {
    return error as BadRequestException;
  }
  throw new Error('expected a validation failure');
}

describe('validationException', () => {
  const options = { whitelist: true, forbidNonWhitelisted: true };
  const value = { name: 7, tooth: { state: 3 }, extra: true };

  it('keeps the default messages and adds one detail per violated field', async () => {
    const before = await rejectionOf(new ValidationPipe(options), value);
    const after = await rejectionOf(
      new ValidationPipe({ ...options, exceptionFactory: validationException }),
      value,
    );
    const { message } = before.getResponse() as { message: string[] };
    expect(after).toBeInstanceOf(BadRequestException);
    expect(after.getResponse()).toEqual({
      message,
      details: [
        { field: 'extra', message: 'property extra should not exist' },
        { field: 'name', message: 'name must be a string' },
        { field: 'tooth.state', message: 'tooth.state must be a string' },
      ],
    });
    expect(message).toEqual([
      'property extra should not exist',
      'name must be a string',
      'tooth.state must be a string',
    ]);
  });
});
