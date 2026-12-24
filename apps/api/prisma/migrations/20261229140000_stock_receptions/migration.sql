-- Receptions of stock into a warehouse and what each added to which batch.
CREATE TYPE "ReceptionOriginType" AS ENUM ('INSTITUTION', 'PATIENT_RETURN', 'OTHER');
CREATE TYPE "ReceptionDocumentType" AS ENUM ('INVOICE', 'DISPATCH_GUIDE', 'RECEIPT', 'NONE');
CREATE TYPE "ReceptionReason" AS ENUM ('PURCHASE', 'DONATION', 'RETURN', 'LOAN', 'OTHER');

CREATE TABLE "StockReception" (
    "id" TEXT NOT NULL,
    "number" SERIAL NOT NULL,
    "eventId" UUID NOT NULL,
    "warehouseId" TEXT NOT NULL,
    "originType" "ReceptionOriginType" NOT NULL,
    "originName" TEXT NOT NULL,
    "originRut" TEXT,
    "documentType" "ReceptionDocumentType" NOT NULL,
    "documentNumber" TEXT,
    "reason" "ReceptionReason" NOT NULL,
    "receivedById" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StockReception_pkey" PRIMARY KEY ("id"),
    -- Prisma does not model checks. A document is identified unless there is none.
    CONSTRAINT "StockReception_document_number_check"
        CHECK ("documentType" = 'NONE' OR "documentNumber" IS NOT NULL)
);

CREATE TABLE "StockReceptionLine" (
    "id" TEXT NOT NULL,
    "receptionId" TEXT NOT NULL,
    "batchId" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "unitPrice" INTEGER NOT NULL,

    CONSTRAINT "StockReceptionLine_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "StockReceptionLine_quantity_check" CHECK ("quantity" > 0),
    CONSTRAINT "StockReceptionLine_unitPrice_check" CHECK ("unitPrice" >= 0)
);

CREATE UNIQUE INDEX "StockReception_number_key" ON "StockReception"("number");
CREATE UNIQUE INDEX "StockReception_eventId_key" ON "StockReception"("eventId");
CREATE INDEX "StockReception_warehouseId_idx" ON "StockReception"("warehouseId");
CREATE INDEX "StockReceptionLine_receptionId_idx" ON "StockReceptionLine"("receptionId");
CREATE INDEX "StockReceptionLine_batchId_idx" ON "StockReceptionLine"("batchId");

ALTER TABLE "StockReception" ADD CONSTRAINT "StockReception_warehouseId_fkey"
    FOREIGN KEY ("warehouseId") REFERENCES "Warehouse"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "StockReception" ADD CONSTRAINT "StockReception_receivedById_fkey"
    FOREIGN KEY ("receivedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "StockReceptionLine" ADD CONSTRAINT "StockReceptionLine_receptionId_fkey"
    FOREIGN KEY ("receptionId") REFERENCES "StockReception"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "StockReceptionLine" ADD CONSTRAINT "StockReceptionLine_batchId_fkey"
    FOREIGN KEY ("batchId") REFERENCES "Batch"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Reject ordinary row mutations; this is not a privileged-user/TRUNCATE barrier.
CREATE FUNCTION "reject_stock_reception_mutation"()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    RAISE EXCEPTION '% is append-only: % is not allowed', TG_TABLE_NAME, TG_OP
        USING ERRCODE = '55000';
END;
$$;

CREATE TRIGGER "StockReception_append_only"
BEFORE UPDATE OR DELETE ON "StockReception"
FOR EACH ROW EXECUTE FUNCTION "reject_stock_reception_mutation"();

CREATE TRIGGER "StockReceptionLine_append_only"
BEFORE UPDATE OR DELETE ON "StockReceptionLine"
FOR EACH ROW EXECUTE FUNCTION "reject_stock_reception_mutation"();
