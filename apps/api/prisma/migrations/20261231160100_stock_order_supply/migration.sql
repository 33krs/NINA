-- AlterTable
ALTER TABLE "StockOrder" ADD COLUMN     "dispatchedAt" TIMESTAMP(3),
ADD COLUMN     "dispatchedById" UUID,
ADD COLUMN     "receptionId" TEXT,
ADD COLUMN     "rejectedAt" TIMESTAMP(3),
ADD COLUMN     "rejectedById" UUID,
ADD COLUMN     "rejectionReason" TEXT;

-- CreateTable
CREATE TABLE "StockOrderDispatchLine" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "medicationId" TEXT NOT NULL,
    "lotNumber" TEXT NOT NULL,
    "expirationDate" TIMESTAMP(3) NOT NULL,
    "quantity" INTEGER NOT NULL,
    "unitPrice" INTEGER NOT NULL,

    CONSTRAINT "StockOrderDispatchLine_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "StockOrderDispatchLine_medicationId_idx" ON "StockOrderDispatchLine"("medicationId");

-- CreateIndex
CREATE UNIQUE INDEX "StockOrderDispatchLine_orderId_medicationId_lotNumber_expir_key" ON "StockOrderDispatchLine"("orderId", "medicationId", "lotNumber", "expirationDate");

-- CreateIndex
CREATE UNIQUE INDEX "StockOrder_receptionId_key" ON "StockOrder"("receptionId");

-- AddForeignKey
ALTER TABLE "StockOrder" ADD CONSTRAINT "StockOrder_dispatchedById_fkey" FOREIGN KEY ("dispatchedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "StockOrder" ADD CONSTRAINT "StockOrder_rejectedById_fkey" FOREIGN KEY ("rejectedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "StockOrder" ADD CONSTRAINT "StockOrder_receptionId_fkey" FOREIGN KEY ("receptionId") REFERENCES "StockReception"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "StockOrderDispatchLine" ADD CONSTRAINT "StockOrderDispatchLine_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "StockOrder"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "StockOrderDispatchLine" ADD CONSTRAINT "StockOrderDispatchLine_medicationId_fkey" FOREIGN KEY ("medicationId") REFERENCES "Medication"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;


ALTER TABLE "StockOrderDispatchLine" ADD CONSTRAINT "StockOrderDispatchLine_quantity_check" CHECK ("quantity" > 0);
ALTER TABLE "StockOrderDispatchLine" ADD CONSTRAINT "StockOrderDispatchLine_unitPrice_check" CHECK ("unitPrice" >= 0);
ALTER TABLE "StockOrderDispatchLine" ADD CONSTRAINT "StockOrderDispatchLine_lotNumber_check" CHECK (btrim("lotNumber") <> '');
-- What the central warehouse answers was sent to it.
ALTER TABLE "StockOrder" ADD CONSTRAINT "StockOrder_answered_check" CHECK (
    "status" NOT IN ('DISPATCHED', 'PARTIALLY_DISPATCHED', 'REJECTED', 'RECEIVED')
    OR "sentAt" IS NOT NULL
);
-- Dispatched: who and when, and they stay once it is received.
ALTER TABLE "StockOrder" ADD CONSTRAINT "StockOrder_dispatch_check" CHECK (
    num_nonnulls("dispatchedById", "dispatchedAt")
        = CASE WHEN "status" IN ('DISPATCHED', 'PARTIALLY_DISPATCHED', 'RECEIVED') THEN 2 ELSE 0 END
);
-- Rejected: who, when and why exactly then.
ALTER TABLE "StockOrder" ADD CONSTRAINT "StockOrder_rejection_check" CHECK (
    num_nonnulls("rejectedById", "rejectedAt", "rejectionReason")
        = CASE WHEN "status" = 'REJECTED' THEN 3 ELSE 0 END
    AND btrim("rejectionReason") <> ''
);
-- Received: it names its reception.
ALTER TABLE "StockOrder" ADD CONSTRAINT "StockOrder_reception_check" CHECK (
    ("receptionId" IS NOT NULL) = ("status" = 'RECEIVED')
);
