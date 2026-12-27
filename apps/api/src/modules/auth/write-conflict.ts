import { setTimeout as pause } from 'node:timers/promises';
import { Prisma } from '@prisma/client';

// Sixty at once on a new database, the worst case measured, needed up to ten.
const ATTEMPTS = 20;
const PAUSE_MS = 50;
const LONGEST_PAUSE_MS = 250;

/**
 * Runs a serializable transaction again after a write conflict. PostgreSQL
 * aborts one of two that overlap, even on different accounts, as happens when a
 * class signs in, renews or signs out together. The aborted one saved nothing, so this
 * failure, and no other, is safe to repeat. The pause is random so that those
 * which collided do not collide again.
 */
export async function againOnWriteConflict<T>(
  run: () => Promise<T>,
): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await run();
    } catch (error) {
      const conflict =
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2034';
      if (!conflict || attempt === ATTEMPTS) throw error;
      await pause(
        Math.random() * Math.min(PAUSE_MS * attempt, LONGEST_PAUSE_MS),
      );
    }
  }
}
