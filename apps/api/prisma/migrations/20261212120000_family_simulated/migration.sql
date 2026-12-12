-- Existing families are not classified as simulated without an explicit decision.
ALTER TABLE "Family" ADD COLUMN "isSimulated" BOOLEAN NOT NULL DEFAULT false;
CREATE UNIQUE INDEX "Family_id_isSimulated_key" ON "Family"("id", "isSimulated");

-- A patient and its family must be the same kind. The composite key is not
-- enforced while "familyId" is NULL. This migration fails if a simulated patient
-- is already linked to an unclassified family: classify one side explicitly,
-- then rerun it.
ALTER TABLE "Patient" DROP CONSTRAINT "Patient_familyId_fkey";
ALTER TABLE "Patient" ADD CONSTRAINT "Patient_familyId_isSimulated_fkey"
    FOREIGN KEY ("familyId", "isSimulated") REFERENCES "Family"("id", "isSimulated")
    ON DELETE RESTRICT ON UPDATE RESTRICT;
