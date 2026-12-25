import {
  ConflictException,
  Inject,
  Injectable,
  Logger,
  ServiceUnavailableException,
  type OnModuleDestroy,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { createClient } from 'redis';
import { ApiErrorCode, apiError } from '../../common/api-error';

export const PHARMACY_REDIS = 'PHARMACY_REDIS';
export const PHARMACY_LOCK_TTL_MS = 10000;
export const PHARMACY_RELEASE_LOCK = `
if redis.call('get', KEYS[1]) == ARGV[1] then
  return redis.call('del', KEYS[1])
end
return 0`;

export function createPharmacyRedis(url: string) {
  if (typeof url !== 'string' || !url.trim())
    throw new TypeError('An explicit Redis URL is required');
  const client = createClient({
    url,
    disableOfflineQueue: true,
    socket: {
      connectTimeout: 1500,
      socketTimeout: 1500,
      reconnectStrategy: false,
    },
  });
  client.on('error', () =>
    new Logger('PharmacyRedis').warn('Redis connection unavailable'),
  );
  return client;
}

@Injectable()
export class PharmacyLockService implements OnModuleDestroy {
  private readonly logger = new Logger(PharmacyLockService.name);
  private connecting?: Promise<unknown>;
  constructor(
    @Inject(PHARMACY_REDIS)
    private readonly redis: ReturnType<typeof createClient>,
  ) {}

  /** One delivery of a prescription at a time. */
  async withPrescriptionLock<T>(
    prescriptionId: string,
    work: () => Promise<T>,
  ): Promise<T> {
    const key = `pharmacy:prescription:${JSON.stringify([prescriptionId])}`;
    const owner = randomUUID();
    let acquired: boolean;
    try {
      acquired = await this.acquire(key, owner);
    } catch {
      throw new ServiceUnavailableException(
        apiError(
          ApiErrorCode.DISPENSING_SERVICE_UNAVAILABLE,
          'Dispensing service unavailable',
        ),
      );
    }
    if (!acquired)
      throw new ConflictException(
        apiError(
          ApiErrorCode.DISPENSING_IN_PROGRESS,
          'Prescription is already being dispensed',
        ),
      );
    try {
      return await work();
    } finally {
      // The owner-checked release preserves committed success and the original failure.
      await this.release(key, owner);
    }
  }

  async acquire(key: string, owner: string): Promise<boolean> {
    await this.connected();
    const reply = await this.redis
      .withCommandOptions({ timeout: 1500 })
      .set(key, owner, { NX: true, PX: PHARMACY_LOCK_TTL_MS });
    if (reply === null) return false;
    if (reply !== 'OK') throw new Error('Unexpected Redis acquisition result');
    return true;
  }

  async release(key: string, owner: string): Promise<void> {
    try {
      // The idle connection may have closed while the delivery ran.
      await this.connected();
      await this.redis
        .withCommandOptions({ timeout: 1500 })
        .eval(PHARMACY_RELEASE_LOCK, { keys: [key], arguments: [owner] });
    } catch {
      this.logger.warn('Dispensing lock release failed; lease will expire');
    }
  }

  private async connected(): Promise<void> {
    if (this.redis.isReady) return;
    this.connecting ??= this.redis.connect().finally(() => {
      this.connecting = undefined;
    });
    await this.connecting;
  }

  onModuleDestroy(): void {
    if (this.redis.isOpen) this.redis.destroy();
  }
}
