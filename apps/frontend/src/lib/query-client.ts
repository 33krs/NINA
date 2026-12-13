import { QueryClient } from '@tanstack/react-query';
import { SessionUnavailableError } from './api-client.ts';

const MAX_READ_RETRIES = 2;

/**
 * The app's QueryClient. A read is retried only while the API is unreachable.
 * An answered error, an expired session, or a write is never retried: a lost
 * write may already have taken effect.
 */
export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        retry: (failureCount, error) =>
          failureCount < MAX_READ_RETRIES &&
          error instanceof SessionUnavailableError,
      },
      mutations: { retry: false },
    },
  });
}
