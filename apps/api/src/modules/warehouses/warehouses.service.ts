import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ApiErrorCode, apiError } from '../../common/api-error';
import { PrismaService } from '../../prisma/prisma.service';
import {
  hasCalendarDate,
  prepareEligibleBatches,
  type PersistedBatch,
} from '../pharmacy/prepare-eligible-batches';
import { reservedByMedication } from '../pharmacy/reserved-stock';
import type { CreateWarehouseDto } from './create-warehouse.dto';
import type { UpdateWarehouseDto } from './update-warehouse.dto';

/** The warehouse the migration creates; batches that name none are kept there. */
export const DEFAULT_WAREHOUSE_ID = '00000000-0000-4000-8000-000000000001';

const SELECTION = {
  id: true,
  code: true,
  name: true,
  storageOnly: true,
  isActive: true,
  createdAt: true,
} as const;

interface WarehouseState {
  readonly id: string;
  readonly isActive: boolean;
  readonly storageOnly: boolean;
}

/** Only a warehouse that is active and not storage-only dispenses. */
export const dispenses = ({
  isActive,
  storageOnly,
}: Pick<WarehouseState, 'isActive' | 'storageOnly'>) =>
  isActive && !storageOnly;

/** A change looks at the warehouse again this many times before giving up. */
const MAX_ATTEMPTS = 3;

/** Batches showed up in the warehouse while a change waited for its row. */
class BatchesAppeared extends Error {}

const notFound = () =>
  new NotFoundException(
    apiError(ApiErrorCode.WAREHOUSE_NOT_FOUND, 'Warehouse not found'),
  );

/** Warehouses of the pharmacy (docs/pharmacy-inventory.md). */
@Injectable()
export class WarehousesService {
  constructor(private readonly prisma: PrismaService) {}

  async list() {
    const rows = await this.prisma.warehouse.findMany({ select: SELECTION });
    // Ordered here, not by the database: its collation is not ours to assume.
    return rows.sort(
      (a, b) =>
        a.name.localeCompare(b.name, 'es') || a.code.localeCompare(b.code),
    );
  }

  async create({ code, name, storageOnly }: CreateWarehouseDto) {
    try {
      return await this.prisma.warehouse.create({
        data: {
          code,
          name,
          ...(storageOnly === undefined ? {} : { storageOnly }),
        },
        select: SELECTION,
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      )
        throw new ConflictException(
          apiError(
            ApiErrorCode.WAREHOUSE_CODE_TAKEN,
            'A warehouse with that code already exists',
          ),
        );
      throw error;
    }
  }

  /**
   * Renames a warehouse or changes whether it dispenses. A change that stops it
   * from dispensing is refused when issued prescriptions hold more of a
   * medication reserved than the other warehouses could still deliver: the
   * stock is what was promised to them. Stock that is expired or empty promises
   * nothing, so it never blocks.
   */
  async update(
    id: string,
    { name, storageOnly, isActive }: UpdateWarehouseDto,
  ) {
    const changes = {
      ...(name === undefined ? {} : { name }),
      ...(storageOnly === undefined ? {} : { storageOnly }),
      ...(isActive === undefined ? {} : { isActive }),
    };
    if (!Object.keys(changes).length) {
      const message = 'Send at least one of name, storageOnly and isActive';
      throw new BadRequestException({
        message: [message],
        details: [{ field: 'body', message }],
      });
    }
    for (let attempt = 1; ; attempt += 1) {
      try {
        return await this.change(id, changes);
      } catch (error) {
        if (!(error instanceof BatchesAppeared)) throw error;
        if (attempt >= MAX_ATTEMPTS)
          throw new ConflictException(
            apiError(
              ApiErrorCode.WAREHOUSE_BUSY,
              'The warehouse is receiving stock; try again',
            ),
          );
      }
    }
  }

  private change(
    id: string,
    changes: { name?: string; storageOnly?: boolean; isActive?: boolean },
  ) {
    return this.prisma.$transaction(
      async (tx) => {
        // The batches of every medication stored here, by id, as dispensing
        // takes them; the warehouse row comes after them, as there.
        const batches = await tx.$queryRaw<
          (PersistedBatch & { warehouseId: string })[]
        >`
          SELECT b."id", b."medicationId", b."expirationDate", b."stock", b."warehouseId"
          FROM "Batch" b
          WHERE b."medicationId" IN (
            SELECT "medicationId" FROM "Batch" WHERE "warehouseId" = ${id}
          )
          ORDER BY b."id" FOR UPDATE OF b
        `;
        const [current] = await tx.$queryRaw<WarehouseState[]>`
          SELECT "id", "isActive", "storageOnly" FROM "Warehouse"
          WHERE "id" = ${id} FOR NO KEY UPDATE
        `;
        if (!current) throw notFound();
        const next = { ...current, ...changes };
        if (dispenses(current) && !dispenses(next)) {
          // A reception takes the row shared before it adds a batch, so none
          // can be added now. One that did while this waited was not in the
          // snapshot above, and a reservation could already count it: start
          // again, with it locked this time. No other change takes stock away,
          // so none of them has to look.
          const stray = await this.strayBatches(
            tx,
            id,
            batches.map((batch) => batch.id),
          );
          if (stray.length) throw new BatchesAppeared();
          if (batches.length) await this.refuseIfReserved(tx, id, batches);
        }
        return tx.warehouse.update({
          where: { id },
          data: changes,
          select: SELECTION,
        });
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
    );
  }

  /** Batches of the warehouse that `locked` does not have. */
  private async strayBatches(
    tx: Prisma.TransactionClient,
    id: string,
    locked: readonly string[],
  ): Promise<string[]> {
    const rows = await tx.$queryRaw<{ id: string }[]>`
      SELECT "id" FROM "Batch"
      WHERE "warehouseId" = ${id} AND "id" <> ALL(${[...locked]}::text[])
    `;
    return rows.map((row) => row.id);
  }

  private async refuseIfReserved(
    tx: Prisma.TransactionClient,
    id: string,
    batches: readonly (PersistedBatch & { warehouseId: string })[],
  ) {
    const states = new Map(
      (
        await tx.warehouse.findMany({
          where: {
            id: { in: [...new Set(batches.map((b) => b.warehouseId))] },
          },
          select: { id: true, isActive: true, storageOnly: true },
        })
      ).map((state) => [state.id, state]),
    );
    // Read after the locks: waiting for them may cross midnight.
    const now = new Date();
    const eligible = (
      medicationId: string,
      keep: (batch: { warehouseId: string }) => boolean,
    ) =>
      prepareEligibleBatches(
        batches.filter(
          (batch) =>
            hasCalendarDate(batch) &&
            keep(batch) &&
            dispenses(states.get(batch.warehouseId)!),
        ),
        medicationId,
        now,
      ).reduce((total, batch) => total + batch.stock, 0);

    const losing = [
      ...new Set(
        batches.filter((b) => b.warehouseId === id).map((b) => b.medicationId),
      ),
    ]
      .map((medicationId) => ({
        medicationId,
        after: eligible(medicationId, (batch) => batch.warehouseId !== id),
        before: eligible(medicationId, () => true),
      }))
      .filter(({ after, before }) => after < before);
    if (!losing.length) return;
    const reserved = await reservedByMedication(
      tx,
      losing.map(({ medicationId }) => medicationId),
    );
    if (
      losing.some(
        ({ medicationId, after }) => (reserved.get(medicationId) ?? 0) > after,
      )
    )
      throw new ConflictException(
        apiError(
          ApiErrorCode.WAREHOUSE_STOCK_RESERVED,
          'Issued prescriptions hold stock of this warehouse reserved',
        ),
      );
  }
}
