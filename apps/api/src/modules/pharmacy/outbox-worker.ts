export interface OutboxWorkerOptions {
  readonly dispatch: () => Promise<boolean>;
  readonly wait: () => Promise<void>;
  readonly report: () => void;
  readonly signal: { readonly aborted: boolean };
}

export async function runOutboxWorker(
  options: OutboxWorkerOptions,
): Promise<void> {
  while (!options.signal.aborted) {
    let delivered = false;
    try {
      delivered = await options.dispatch();
    } catch {
      options.report();
    }
    if (!delivered && !options.signal.aborted) await options.wait();
  }
}
