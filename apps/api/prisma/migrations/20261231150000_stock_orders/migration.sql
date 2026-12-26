-- Articles pharmacy asks of the central warehouse (pharmacy stage 5).
-- CreateEnum
CREATE TYPE "StockOrderStatus" AS ENUM ('NEW', 'AWAITING_DISPATCH', 'ANNULLED');

-- CreateEnum
CREATE TYPE "StockOrderReason" AS ENUM ('MONTHLY', 'OVER_CONSUMPTION', 'OTHER');

-- CreateEnum
CREATE TYPE "StockOrderPriority" AS ENUM ('NORMAL', 'URGENT');

-- CreateEnum
CREATE TYPE "StockOrderAnnulmentReason" AS ENUM ('STAFF_DECISION', 'WITHDRAWN_BY_MINISTRY', 'ARTICLE_REPLACED', 'CONVERSION_FACTOR_CHANGED', 'TYPING_ERROR', 'ORDER_CLOSED', 'OTHER');

-- CreateTable
CREATE TABLE "StockOrder" (
    "id" TEXT NOT NULL,
    "number" SERIAL NOT NULL,
    "eventId" UUID NOT NULL,
    "status" "StockOrderStatus" NOT NULL DEFAULT 'NEW',
    "version" INTEGER NOT NULL DEFAULT 1,
    "reason" "StockOrderReason" NOT NULL,
    "warehouseId" TEXT NOT NULL,
    "articleKind" "MedicationKind" NOT NULL,
    "priority" "StockOrderPriority" NOT NULL,
    "note" TEXT,
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sentById" UUID,
    "sentAt" TIMESTAMP(3),
    "annulledById" UUID,
    "annulledAt" TIMESTAMP(3),
    "annulmentReason" "StockOrderAnnulmentReason",
    "annulmentNote" TEXT,

    CONSTRAINT "StockOrder_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StockOrderLine" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "medicationId" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,

    CONSTRAINT "StockOrderLine_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "StockOrder_number_key" ON "StockOrder"("number");

-- CreateIndex
CREATE UNIQUE INDEX "StockOrder_eventId_key" ON "StockOrder"("eventId");

-- CreateIndex
CREATE INDEX "StockOrder_warehouseId_idx" ON "StockOrder"("warehouseId");

-- CreateIndex
CREATE INDEX "StockOrderLine_medicationId_idx" ON "StockOrderLine"("medicationId");

-- CreateIndex
CREATE UNIQUE INDEX "StockOrderLine_orderId_medicationId_key" ON "StockOrderLine"("orderId", "medicationId");

-- AddForeignKey
ALTER TABLE "StockOrder" ADD CONSTRAINT "StockOrder_warehouseId_fkey" FOREIGN KEY ("warehouseId") REFERENCES "Warehouse"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "StockOrder" ADD CONSTRAINT "StockOrder_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "StockOrder" ADD CONSTRAINT "StockOrder_sentById_fkey" FOREIGN KEY ("sentById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "StockOrder" ADD CONSTRAINT "StockOrder_annulledById_fkey" FOREIGN KEY ("annulledById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "StockOrderLine" ADD CONSTRAINT "StockOrderLine_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "StockOrder"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "StockOrderLine" ADD CONSTRAINT "StockOrderLine_medicationId_fkey" FOREIGN KEY ("medicationId") REFERENCES "Medication"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Prisma does not model checks.
ALTER TABLE "StockOrderLine" ADD CONSTRAINT "StockOrderLine_quantity_check" CHECK ("quantity" > 0);
ALTER TABLE "StockOrder" ADD CONSTRAINT "StockOrder_note_check" CHECK (btrim("note") <> '');
-- Sent: who and when together; a new order was not, a waiting one was.
ALTER TABLE "StockOrder" ADD CONSTRAINT "StockOrder_sent_check" CHECK (
    ("sentAt" IS NULL) = ("sentById" IS NULL)
    AND ("status" <> 'NEW' OR "sentAt" IS NULL)
    AND ("status" <> 'AWAITING_DISPATCH' OR "sentAt" IS NOT NULL)
);
-- Annulled: who, when and why exactly then, and a note only with them.
ALTER TABLE "StockOrder" ADD CONSTRAINT "StockOrder_annulment_check" CHECK (
    num_nonnulls("annulledById", "annulledAt", "annulmentReason")
        = CASE WHEN "status" = 'ANNULLED' THEN 3 ELSE 0 END
    AND ("annulmentNote" IS NULL OR ("status" = 'ANNULLED' AND btrim("annulmentNote") <> ''))
);
