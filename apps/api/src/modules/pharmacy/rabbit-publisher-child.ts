import process from 'node:process';
import { Buffer } from 'node:buffer';
import { clearTimeout, setTimeout } from 'node:timers';
import { isValidDispensedEvent } from './dispensed-event';
import { RabbitEventPublisher, validateRabbitUrl } from './rabbit-publisher';

async function main(): Promise<void> {
  const url = validateRabbitUrl(process.env.RABBITMQ_URL);
  let payload = '';
  process.stdin.setEncoding('utf8');
  for await (const chunk of process.stdin) {
    payload += String(chunk);
    if (Buffer.byteLength(payload, 'utf8') > 65536)
      throw new Error('Invalid event');
  }
  const value: unknown = JSON.parse(payload);
  if (
    !value ||
    typeof value !== 'object' ||
    !('id' in value) ||
    !('prescriptionId' in value) ||
    typeof value.id !== 'string' ||
    typeof value.prescriptionId !== 'string' ||
    !isValidDispensedEvent(value.id, value.prescriptionId)
  )
    throw new Error('Invalid event');
  await new RabbitEventPublisher(url).publish(
    { id: value.id, prescriptionId: value.prescriptionId },
    () => {
      process.send?.('confirmed');
    },
  );
}

const deadline = setTimeout(() => process.exit(1), 12000);
void main().then(
  () => clearTimeout(deadline),
  () => {
    clearTimeout(deadline);
    process.exitCode = 1;
  },
);
