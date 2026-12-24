-- Stock levels of an article (docs/pharmacy-inventory.md). Each is optional.
ALTER TABLE "Medication"
  ADD COLUMN "minimumStock" INTEGER,
  ADD COLUMN "criticalStock" INTEGER,
  ADD CONSTRAINT "Medication_minimumStock_check" CHECK ("minimumStock" >= 0),
  ADD CONSTRAINT "Medication_criticalStock_check" CHECK ("criticalStock" >= 0),
  -- Holds while either of the two is empty.
  ADD CONSTRAINT "Medication_stockLevels_check" CHECK ("criticalStock" <= "minimumStock");
