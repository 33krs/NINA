-- A split prescription is delivered by periods.
ALTER TABLE "Prescription" ADD COLUMN "nextDispatchDate" DATE;
ALTER TABLE "PrescriptionItem" ADD COLUMN "releasedQuantity" INTEGER;

-- Only an item with a length of time is split, and never beyond what it asks.
ALTER TABLE "PrescriptionItem"
  ADD CONSTRAINT "PrescriptionItem_releasedQuantity_check" CHECK (
    "releasedQuantity" IS NULL
    OR (
      "releasedQuantity" > 0
      AND "releasedQuantity" <= "quantity"
      AND "durationUnit" IS NOT NULL
      AND "durationUnit" <> 'TIMES'
    )
  );
