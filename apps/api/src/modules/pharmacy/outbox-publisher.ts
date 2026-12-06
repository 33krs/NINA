import type { PrismaClient } from '@prisma/client';

export interface DispensedEvent {
  readonly id: string;
  readonly prescriptionId: string;
}

export interface EventPublisher {
  publish(event: DispensedEvent): Promise<void>;
}

export type OutboxStore = Pick<PrismaClient, '$transaction'>;

/** Hold the row lock through confirmation; failures roll back the sent marker. */
export async function dispatchPendingOutbox(
  store: OutboxStore,
  publisher: EventPublisher,
): Promise<boolean> {
  return store.$transaction(
    async (tx) => {
      const events = await tx.$queryRaw<DispensedEvent[]>`
        SELECT "id", "prescriptionId" FROM "PrescriptionDispensedOutbox"
        WHERE "publishedAt" IS NULL
        ORDER BY "createdAt", "id" FOR UPDATE SKIP LOCKED LIMIT 1
      `;
      const event = events[0];
      if (!event) return false;
      await publisher.publish(event);
      await tx.prescriptionDispensedOutbox.update({
        where: { id: event.id },
        data: { publishedAt: new Date() },
      });
      return true;
    },
    { timeout: 15000, maxWait: 5000 },
  );
}
