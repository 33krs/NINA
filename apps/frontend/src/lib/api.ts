import { ApiClient } from './api-client.ts';

let client: ApiClient | null = null;

/** The page's shared ApiClient, created on first use so it is never built during the static build. */
export function getApiClient(): ApiClient {
  client ??= new ApiClient(
    globalThis.fetch.bind(globalThis),
    globalThis.navigator?.locks ?? null,
  );
  return client;
}
