-- Movements of stock out of a warehouse, or from one to another.
CREATE TYPE "StockMovementType" AS ENUM ('INTERNAL_UNIT', 'LOAN_RETURN', 'LOAN', 'WASTE', 'TRANSFER', 'DONATION');
CREATE TYPE "StockMovementReason" AS ENUM ('EXCHANGE', 'DEMONSTRATION', 'REGULAR', 'SWAP', 'EXPIRED', 'DAMAGED', 'LOST', 'STOCK_ADJUSTMENT', 'OTHER');

CREATE TABLE "StockMovement" (
    "id" TEXT NOT NULL,
    "number" SERIAL NOT NULL,
    "eventId" UUID NOT NULL,
    "type" "StockMovementType" NOT NULL,
    "reason" "StockMovementReason",
    "originWarehouseId" TEXT NOT NULL,
    "destinationWarehouseId" TEXT,
    "destinationName" TEXT,
    "note" TEXT,
    "recordedById" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StockMovement_pkey" PRIMARY KEY ("id"),
    -- Prisma does not model checks. A check passes when it is NULL, so an absent
    -- reason or destination is always asked for with IS NOT NULL.
    CONSTRAINT "StockMovement_reason_check" CHECK (
        CASE "type"
            WHEN 'INTERNAL_UNIT' THEN "reason" IS NOT NULL
                AND "reason" IN ('EXCHANGE', 'DEMONSTRATION', 'REGULAR', 'SWAP', 'OTHER')
            WHEN 'WASTE' THEN "reason" IS NOT NULL
                AND "reason" IN ('EXPIRED', 'DAMAGED', 'LOST', 'STOCK_ADJUSTMENT', 'OTHER')
            ELSE "reason" IS NULL
        END
    ),
    CONSTRAINT "StockMovement_destination_check" CHECK (
        CASE "type"
            WHEN 'TRANSFER' THEN "destinationWarehouseId" IS NOT NULL
                AND "destinationWarehouseId" <> "originWarehouseId"
                AND "destinationName" IS NULL
            WHEN 'WASTE' THEN "destinationWarehouseId" IS NULL AND "destinationName" IS NULL
            ELSE "destinationWarehouseId" IS NULL AND "destinationName" IS NOT NULL
        END
    )
);

CREATE TABLE "StockMovementLine" (
    "id" TEXT NOT NULL,
    "movementId" TEXT NOT NULL,
    "batchId" TEXT NOT NULL,
    "destinationBatchId" TEXT,
    "quantity" INTEGER NOT NULL,

    CONSTRAINT "StockMovementLine_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "StockMovementLine_quantity_check" CHECK ("quantity" > 0),
    CONSTRAINT "StockMovementLine_destinationBatchId_check"
        CHECK ("destinationBatchId" IS NULL OR "destinationBatchId" <> "batchId")
);

CREATE UNIQUE INDEX "StockMovement_number_key" ON "StockMovement"("number");
CREATE UNIQUE INDEX "StockMovement_eventId_key" ON "StockMovement"("eventId");
CREATE INDEX "StockMovement_originWarehouseId_idx" ON "StockMovement"("originWarehouseId");
CREATE INDEX "StockMovement_destinationWarehouseId_idx" ON "StockMovement"("destinationWarehouseId");
CREATE INDEX "StockMovementLine_movementId_idx" ON "StockMovementLine"("movementId");
CREATE INDEX "StockMovementLine_batchId_idx" ON "StockMovementLine"("batchId");
CREATE INDEX "StockMovementLine_destinationBatchId_idx" ON "StockMovementLine"("destinationBatchId");

ALTER TABLE "StockMovement" ADD CONSTRAINT "StockMovement_originWarehouseId_fkey"
    FOREIGN KEY ("originWarehouseId") REFERENCES "Warehouse"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "StockMovement" ADD CONSTRAINT "StockMovement_destinationWarehouseId_fkey"
    FOREIGN KEY ("destinationWarehouseId") REFERENCES "Warehouse"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "StockMovement" ADD CONSTRAINT "StockMovement_recordedById_fkey"
    FOREIGN KEY ("recordedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "StockMovementLine" ADD CONSTRAINT "StockMovementLine_movementId_fkey"
    FOREIGN KEY ("movementId") REFERENCES "StockMovement"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "StockMovementLine" ADD CONSTRAINT "StockMovementLine_batchId_fkey"
    FOREIGN KEY ("batchId") REFERENCES "Batch"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "StockMovementLine" ADD CONSTRAINT "StockMovementLine_destinationBatchId_fkey"
    FOREIGN KEY ("destinationBatchId") REFERENCES "Batch"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Reject ordinary row mutations; this is not a privileged-user/TRUNCATE barrier.
CREATE FUNCTION "reject_stock_movement_mutation"()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    RAISE EXCEPTION '% is append-only: % is not allowed', TG_TABLE_NAME, TG_OP
        USING ERRCODE = '55000';
END;
$$;

CREATE TRIGGER "StockMovement_append_only"
BEFORE UPDATE OR DELETE ON "StockMovement"
FOR EACH ROW EXECUTE FUNCTION "reject_stock_movement_mutation"();

CREATE TRIGGER "StockMovementLine_append_only"
BEFORE UPDATE OR DELETE ON "StockMovementLine"
FOR EACH ROW EXECUTE FUNCTION "reject_stock_movement_mutation"();
