-- Who cancelled a prescription and when (docs/prescriptions.md).
-- Additive: existing rows keep both empty.
ALTER TABLE "Prescription"
  ADD COLUMN "cancelledAt" TIMESTAMP(3),
  ADD COLUMN "cancelledById" UUID;

ALTER TABLE "Prescription"
  ADD CONSTRAINT "Prescription_cancelledById_fkey"
  FOREIGN KEY ("cancelledById") REFERENCES "User"("id")
  ON DELETE RESTRICT ON UPDATE RESTRICT;
