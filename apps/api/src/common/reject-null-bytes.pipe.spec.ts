import { describe, expect, it } from '@jest/globals';
import { BadRequestException, type ArgumentMetadata } from '@nestjs/common';
import { RejectNullBytesPipe } from './reject-null-bytes.pipe';

const NUL = String.fromCharCode(0);
const meta = (
  type: ArgumentMetadata['type'],
  data?: string,
): ArgumentMetadata => ({ type, data });

const refusal = (value: unknown, metadata: ArgumentMetadata) => {
  try {
    new RejectNullBytesPipe().transform(value, metadata);
  } catch (error: unknown) {
    return error;
  }
  throw new Error('The pipe accepted a NUL character');
};

describe('RejectNullBytesPipe', () => {
  const pipe = new RejectNullBytesPipe();

  it('hands back, untouched, every value without a NUL character', () => {
    const body = {
      text: 'Muñoz 50%_\\ \u0001ÿ',
      nested: { list: ['a', { deep: 'b' }], n: 1, ok: true, none: null },
    };
    expect(pipe.transform(body, meta('body'))).toBe(body);
    for (const value of ['ada', '', 7, true, null, undefined]) {
      expect(pipe.transform(value, meta('query', 'search'))).toBe(value);
    }
  });

  it('names the field of a NUL character in a query value', () => {
    const error = refusal(`a${NUL}b`, meta('query', 'search'));

    expect(error).toBeInstanceOf(BadRequestException);
    expect((error as BadRequestException).getResponse()).toEqual({
      message: ['search must not contain a NUL character'],
      details: [
        { field: 'search', message: 'search must not contain a NUL character' },
      ],
    });
  });

  it.each([
    ['a top-level body field', { soapPlan: `x${NUL}` }, ['soapPlan']],
    ['a nested field', { tooth: { state: `${NUL}` } }, ['tooth.state']],
    ['an array item', { notes: ['ok', `b${NUL}`] }, ['notes.1']],
    ['an object key', { [`k${NUL}`]: 1 }, [`k${NUL}`]],
    ['several fields, all reported', { a: NUL, b: { c: NUL } }, ['a', 'b.c']],
  ])('reports %s by path', (_, body, fields) => {
    const error = refusal(body, meta('body')) as BadRequestException;
    const { details } = error.getResponse() as { details: { field: string }[] };

    expect(details.map((detail) => detail.field)).toEqual(fields);
  });

  it('uses the parameter kind when it has no name', () => {
    const error = refusal(NUL, meta('param')) as BadRequestException;

    expect(error.getResponse()).toMatchObject({
      details: [{ field: 'param' }],
    });
  });

  it('leaves custom parameters alone', () => {
    const value = { raw: NUL };
    expect(pipe.transform(value, meta('custom'))).toBe(value);
  });

  it('scans very deep input without overflowing the stack', () => {
    let deep: unknown = 'leaf';
    for (let level = 0; level < 100_000; level++) deep = { next: deep };

    expect(pipe.transform(deep, meta('body'))).toBe(deep);
  });
});
