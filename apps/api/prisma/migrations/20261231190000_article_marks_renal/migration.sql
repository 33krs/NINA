-- The marks of an article, all off until someone checks them, and whether the
-- patient of a prescription has renal problems (docs/prescriptions.md).
ALTER TABLE "Medication"
  ADD COLUMN "renalPrecaution" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "sentinel" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "controlled" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "Prescription"
  ADD COLUMN "renalImpairment" BOOLEAN NOT NULL DEFAULT false;
