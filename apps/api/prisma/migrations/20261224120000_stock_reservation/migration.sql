-- Stock a prescription holds reserved, per item (docs/prescriptions.md).
-- Additive: existing items get 0, so they hold nothing.
ALTER TABLE "PrescriptionItem"
  ADD COLUMN "reservedQuantity" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "PrescriptionItem"
  ADD CONSTRAINT "PrescriptionItem_reservedQuantity_check"
  CHECK ("reservedQuantity" >= 0 AND "reservedQuantity" <= "quantity");
