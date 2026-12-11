import { describe, expect, it, jest } from '@jest/globals';
import { runOutboxWorker } from './outbox-worker';

describe('runOutboxWorker', () => {
  it('retries after a failed publication without exposing its error', async () => {
    const controller = new globalThis.AbortController();
    const dispatch = jest
      .fn<() => Promise<boolean>>()
      .mockRejectedValueOnce(new Error('secret'))
      .mockResolvedValueOnce(true);
    const wait = jest.fn<() => Promise<void>>().mockResolvedValue(undefined);
    const report = jest.fn<() => void>();
    dispatch.mockImplementationOnce(async () => {
      controller.abort();
      return true;
    });
    await runOutboxWorker({
      dispatch,
      wait,
      report,
      signal: controller.signal,
    });
    expect(dispatch).toHaveBeenCalledTimes(3);
    expect(wait).toHaveBeenCalledTimes(1);
    expect(report).toHaveBeenCalledWith();
  });
});
