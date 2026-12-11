import type { PrismaClient } from '@prisma/client';
import type { Channel, ConsumeMessage } from 'amqplib';
import { isValidDispensedEvent } from './dispensed-event';

export type ConsumerStore = Pick<PrismaClient, '$transaction'>;
export type ConsumerChannel = Pick<Channel, 'ack' | 'nack' | 'reject'>;

class InvalidEventError extends Error {}

interface IncomingEvent {
  readonly eventId: string;
  readonly prescriptionId: string;
}

function parseMessage(message: ConsumeMessage): IncomingEvent {
  if (message.content.length > 65536) throw new InvalidEventError();
  let value: unknown;
  try {
    value = JSON.parse(message.content.toString('utf8'));
  } catch {
    throw new InvalidEventError();
  }
  if (
    !value ||
    typeof value !== 'object' ||
    !('type' in value) ||
    !('version' in value) ||
    !('eventId' in value) ||
    !('prescriptionId' in value) ||
    value.type !== 'PrescriptionDispensed' ||
    value.version !== 1 ||
    !isValidDispensedEvent(value.eventId, value.prescriptionId) ||
    message.properties.messageId !== value.eventId
  )
    throw new InvalidEventError();
  return {
    eventId: value.eventId as string,
    prescriptionId: value.prescriptionId as string,
  };
}

export async function consumeDispensedMessage(
  message: ConsumeMessage,
  store: ConsumerStore,
  channel: ConsumerChannel,
  report: () => void,
  reportRejected: () => void = () => undefined,
): Promise<boolean> {
  let created: boolean;
  try {
    const event = parseMessage(message);
    created = await store.$transaction(async (tx) => {
      const result = await tx.prescriptionDispensedInbox.createMany({
        data: [event],
        skipDuplicates: true,
      });
      if (result.count === 1) return true;
      const previous = await tx.prescriptionDispensedInbox.findUniqueOrThrow({
        where: { eventId: event.eventId },
      });
      if (previous.prescriptionId !== event.prescriptionId)
        throw new InvalidEventError();
      return false;
    });
  } catch (error) {
    if (error instanceof InvalidEventError) {
      channel.reject(message, false);
      try {
        reportRejected();
      } catch {
        /* A logging failure must not undo the rejection. */
      }
      return false;
    }
    channel.nack(message, false, true);
    return true;
  }
  if (created) {
    try {
      report();
    } catch {
      /* A logging failure must not undo the durable receipt. */
    }
  }
  channel.ack(message);
  return false;
}
