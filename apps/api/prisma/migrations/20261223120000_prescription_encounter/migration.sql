-- Prescribing from an encounter (docs/prescriptions.md).
--
-- Only adds: two nullable columns, an index and two foreign keys. No existing
-- row changes, so it is safe on any database. A prescription written before
-- this has no encounter and no author.
--
-- Rollback loses which encounter and who wrote each prescription:
--   ALTER TABLE "Prescription" DROP COLUMN "encounterId", DROP COLUMN "recordedById";
--   DROP INDEX "Prescription_patientId_date_idx";

-- AlterTable
ALTER TABLE "Prescription" ADD COLUMN     "encounterId" TEXT,
ADD COLUMN     "recordedById" UUID;

-- CreateIndex
CREATE INDEX "Prescription_patientId_date_idx" ON "Prescription"("patientId", "date");

-- AddForeignKey
ALTER TABLE "Prescription" ADD CONSTRAINT "Prescription_encounterId_fkey" FOREIGN KEY ("encounterId") REFERENCES "Encounter"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "Prescription" ADD CONSTRAINT "Prescription_recordedById_fkey" FOREIGN KEY ("recordedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

