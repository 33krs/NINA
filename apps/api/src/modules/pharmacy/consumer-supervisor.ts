import { fork } from 'node:child_process';
import { clearTimeout, setTimeout } from 'node:timers';

type ShutdownSignal = InstanceType<typeof globalThis.AbortController>['signal'];

export function runConsumerChild(
  childPath: string,
  env: Record<string, string>,
  signal: ShutdownSignal,
  startupTimeoutMs = 15000,
  report: () => void = () => undefined,
  onReady: () => void = () => undefined,
  reportRejected: () => void = () => undefined,
): Promise<void> {
  if (signal.aborted) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const child = fork(childPath, [], {
      env,
      stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
    });
    let timedOut = false;
    let failed = false;
    const terminate = () => {
      child.kill('SIGKILL');
    };
    const timer = setTimeout(() => {
      timedOut = true;
      terminate();
    }, startupTimeoutMs);
    signal.addEventListener('abort', terminate, { once: true });
    if (signal.aborted) terminate();
    child.on('message', (value: unknown) => {
      if (value === 'ready') {
        clearTimeout(timer);
        onReady();
      }
      const notify =
        value === 'processed'
          ? report
          : value === 'rejected'
            ? reportRejected
            : undefined;
      if (notify) {
        try {
          notify();
        } catch {
          /* Logging must not stop the supervisor. */
        }
      }
    });
    child.once('error', () => {
      failed = true;
    });
    child.once('close', (code) => {
      clearTimeout(timer);
      signal.removeEventListener('abort', terminate);
      if (signal.aborted) resolve();
      else if (timedOut) reject(new Error('Consumer startup timed out'));
      else if (failed || code !== 0) reject(new Error('Consumer stopped'));
      else resolve();
    });
  });
}
