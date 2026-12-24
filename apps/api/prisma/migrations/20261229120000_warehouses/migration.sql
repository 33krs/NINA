-- Stock is kept in warehouses. Every existing batch moves to the default one,
-- so nothing about what can be dispensed changes.
CREATE TABLE "Warehouse" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "storageOnly" BOOLEAN NOT NULL DEFAULT false,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Warehouse_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "Warehouse_code_key" ON "Warehouse"("code");

INSERT INTO "Warehouse" ("id", "code", "name")
VALUES ('00000000-0000-4000-8000-000000000001', 'FARMACIA', 'Bodega de farmacia');

ALTER TABLE "Batch" ADD COLUMN "warehouseId" TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';

CREATE INDEX "Batch_warehouseId_idx" ON "Batch"("warehouseId");

ALTER TABLE "Batch" ADD CONSTRAINT "Batch_warehouseId_fkey" FOREIGN KEY ("warehouseId") REFERENCES "Warehouse"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
