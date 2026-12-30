import type { PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import {
  PharmacyDispatchService,
  type DispatchRequest,
} from '../modules/pharmacy/pharmacy-dispatch.service';
import type { PharmacyLockService } from '../modules/pharmacy/pharmacy-lock.service';
import { LIVE_DISPENSING } from '../modules/pharmacy/dispensing-history';
import { prepareEligibleBatches } from '../modules/pharmacy/prepare-eligible-batches';
import { DEFAULT_WAREHOUSE_ID } from '../modules/warehouses/warehouses.service';

/** Only the database serializes: no Redis lock in front. */
const unlocked = {
  withPrescriptionLock: <T>(_id: string, work: () => Promise<T>) => work(),
} as Pick<PharmacyLockService, 'withPrescriptionLock'> as PharmacyLockService;

interface OneItem {
  readonly prescriptionId: string;
  readonly itemId: string;
  readonly quantity: number;
  readonly warehouseId?: string;
}

/**
 * For specs that need units delivered from a prescription of a single item:
 * `request` builds its dispatch, so that it can be sent again as it was, and
 * `deliver` builds one, sends it and answers it.
 */
export function oneItemDispatches(prisma: PrismaClient) {
  const service = new PharmacyDispatchService(prisma as never, unlocked);

  /**
   * Takes the lots that expire first. It asks for what it was told even when
   * the warehouse does not hold it: refusing is the service's job.
   */
  const request = async ({
    prescriptionId,
    itemId,
    quantity,
    warehouseId = DEFAULT_WAREHOUSE_ID,
  }: OneItem): Promise<DispatchRequest> => {
    const item = await prisma.prescriptionItem.findUniqueOrThrow({
      where: { id: itemId },
      include: {
        dispensingAllocations: { where: { dispensing: LIVE_DISPENSING } },
      },
    });
    const pending =
      item.quantity -
      item.dispensingAllocations.reduce(
        (total, row) => total + row.quantity,
        0,
      );
    const batches = await prisma.batch.findMany({
      where: { medicationId: item.medicationId, warehouseId },
      orderBy: [{ expirationDate: 'asc' }, { id: 'asc' }],
    });
    const eligible = prepareEligibleBatches(
      batches,
      item.medicationId,
      new Date(),
    );
    let left = quantity;
    const lots = eligible.flatMap((batch) => {
      const taken = Math.min(batch.stock, left);
      left -= taken;
      return taken > 0 ? [{ batchId: batch.id, quantity: taken }] : [];
    });
    const last = lots.at(-1);
    if (left > 0 && last) last.quantity += left;
    else if (left > 0) lots.push({ batchId: batches[0].id, quantity: left });
    return {
      prescriptionId,
      eventId: randomUUID(),
      warehouseId,
      items: [
        {
          itemId,
          lots,
          ...(quantity < pending ? { reason: 'PATIENT_REFUSES' as const } : {}),
        },
      ],
    };
  };

  return {
    request,
    send: (sent: DispatchRequest) => service.dispatch(sent),
    deliver: async (item: OneItem) => {
      const sent = await request(item);
      await service.dispatch(sent);
      return sent;
    },
  };
}
