import { setTimeout as pause } from 'node:timers/promises';
import { Prisma } from '@prisma/client';

const ATTEMPTS = 10;
const PAUSE_MS = 20;

/**
 * Runs a serializable transaction again after a write conflict. PostgreSQL
 * aborts one of two that overlap, even on different accounts, as happens when a
 * class signs in or renews together. The aborted one saved nothing, so this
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
      await pause(Math.random() * PAUSE_MS * attempt);
    }
  }
}
