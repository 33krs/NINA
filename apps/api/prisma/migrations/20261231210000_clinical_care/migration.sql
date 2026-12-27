-- Waist, pain and symptoms (docs/vital-signs.md, docs/encounter-diagnosis.md).
--
-- Only adds three columns that may be null. No existing row changes: an old
-- reading has no waist and no pain recorded, which is not a pain of 0.
--
-- Rollback (loses what was recorded in them):
--   ALTER TABLE "VitalSignsReading" DROP COLUMN "painScale", DROP COLUMN "waistCm";
--   ALTER TABLE "Encounter" DROP COLUMN "symptoms";

ALTER TABLE "VitalSignsReading"
  ADD COLUMN "waistCm" DOUBLE PRECISION,
  ADD COLUMN "painScale" INTEGER,
  ADD CONSTRAINT "VitalSignsReading_painScale_check" CHECK ("painScale" BETWEEN 0 AND 10);

ALTER TABLE "Encounter" ADD COLUMN "symptoms" TEXT;
