import { describe, expect, it } from '@jest/globals';
import type { CallHandler, ExecutionContext } from '@nestjs/common';
import { lastValueFrom, of } from 'rxjs';
import { paginated } from './paginated';
import { ResponseEnvelopeInterceptor } from './response-envelope.interceptor';

function context(type: string): ExecutionContext {
  return { getType: () => type } as unknown as ExecutionContext;
}

function run(value: unknown, type = 'http') {
  const handler: CallHandler = { handle: () => of(value) };
  return lastValueFrom(
    new ResponseEnvelopeInterceptor().intercept(context(type), handler),
  );
}

describe('ResponseEnvelopeInterceptor', () => {
  it('wraps a successful result in data', async () => {
    expect(await run({ id: 'a' })).toEqual({ data: { id: 'a' } });
    expect(await run([1, 2])).toEqual({ data: [1, 2] });
  });

  it('keeps falsy but meaningful results', async () => {
    expect(await run(0)).toEqual({ data: 0 });
    expect(await run(false)).toEqual({ data: false });
    expect(await run('')).toEqual({ data: '' });
  });

  it('answers data null when the handler returns nothing', async () => {
    expect(await run(undefined)).toEqual({ data: null });
    expect(await run(null)).toEqual({ data: null });
  });

  it('adds meta for a paginated result', async () => {
    const meta = { total: 41, page: 2, pageSize: 20 };
    expect(await run(paginated([{ id: 'a' }], meta))).toEqual({
      data: [{ id: 'a' }],
      meta,
    });
  });

  it('does not touch non-HTTP executions', async () => {
    expect(await run({ id: 'a' }, 'rpc')).toEqual({ id: 'a' });
  });
});
