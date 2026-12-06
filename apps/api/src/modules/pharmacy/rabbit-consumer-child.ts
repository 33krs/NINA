import process from 'node:process';
import { URL } from 'node:url';
import { connect } from 'amqplib';
import { PrismaClient } from '@prisma/client';
import { configureRabbitConsumer } from './rabbit-consumer';
import { validateRabbitUrl } from './rabbit-publisher';

async function main(): Promise<void> {
  if (!process.env.DATABASE_URL) throw new Error('Database URL required');
  const url = new URL(validateRabbitUrl(process.env.RABBITMQ_URL));
  url.searchParams.set('heartbeat', '10');
  const db = new PrismaClient();
  await db.$connect();
  const connection = await connect(url.toString(), { timeout: 5000 });
  connection.on('error', () => undefined);
  connection.once('close', () => process.exit(1));
  const channel = await connection.createChannel();
  channel.on('error', () => undefined);
  channel.once('close', () => process.exit(1));
  await configureRabbitConsumer(channel, db, () => {
    process.send?.('processed');
  });
  process.send?.('ready');
}

process.once('disconnect', () => process.exit(1));
void main().catch(() => {
  process.exit(1);
});
