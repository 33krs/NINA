-- Patient identification and sex (docs/patient-identification.md).
--
-- Changes an existing table without changing any existing row:
--   * the new columns are nullable, except identificationType, whose default
--     'RUN' is what every existing patient is (each one already has a RUT);
--   * "rut" stops being NOT NULL, and a CHECK requires it exactly for RUN;
--   * every CHECK holds for the existing rows, so adding them validates.
--
-- A newborn without RUN references the mother through (motherId, isSimulated),
-- the patient's own flag, as the family foreign key does: a simulated newborn
-- can only have a simulated mother.
--
-- Rollback, only while every patient is RUN (no newborn or foreigner without
-- RUN has been created; otherwise those rows must be removed or given a RUT
-- first, which loses data):
--   ALTER TABLE "Patient" DROP CONSTRAINT "Patient_motherId_isSimulated_fkey";
--   DROP INDEX "Patient_foreignDocumentCountry_foreignDocumentNumber_key";
--   DROP INDEX "Patient_motherId_idx";
--   ALTER TABLE "Patient" DROP CONSTRAINT "Patient_identification_check",
--     DROP CONSTRAINT "Patient_foreignDocumentCountry_check",
--     DROP CONSTRAINT "Patient_foreignDocumentNumber_check",
--     DROP CONSTRAINT "Patient_motherId_check";
--   ALTER TABLE "Patient" ALTER COLUMN "rut" SET NOT NULL,
--     DROP COLUMN "foreignDocumentCountry", DROP COLUMN "foreignDocumentNumber",
--     DROP COLUMN "identificationType", DROP COLUMN "motherId", DROP COLUMN "sex";
--   DROP TYPE "IdentificationType";
--   DROP TYPE "Sex";

-- CreateEnum
CREATE TYPE "IdentificationType" AS ENUM ('RUN', 'NEWBORN_NO_RUN', 'FOREIGN_NO_RUN');

-- CreateEnum
CREATE TYPE "Sex" AS ENUM ('FEMALE', 'MALE', 'INDETERMINATE');

-- AlterTable
ALTER TABLE "Patient" ADD COLUMN     "foreignDocumentCountry" TEXT,
ADD COLUMN     "foreignDocumentNumber" TEXT,
ADD COLUMN     "identificationType" "IdentificationType" NOT NULL DEFAULT 'RUN',
ADD COLUMN     "motherId" TEXT,
ADD COLUMN     "sex" "Sex",
ALTER COLUMN "rut" DROP NOT NULL;

-- CreateIndex
CREATE INDEX "Patient_motherId_idx" ON "Patient"("motherId");

-- CreateIndex
CREATE UNIQUE INDEX "Patient_foreignDocumentCountry_foreignDocumentNumber_key" ON "Patient"("foreignDocumentCountry", "foreignDocumentNumber");

-- AddForeignKey
ALTER TABLE "Patient" ADD CONSTRAINT "Patient_motherId_isSimulated_fkey" FOREIGN KEY ("motherId", "isSimulated") REFERENCES "Patient"("id", "isSimulated") ON DELETE RESTRICT ON UPDATE RESTRICT;


-- Each identification type carries its own identifier and nothing else.
ALTER TABLE "Patient" ADD CONSTRAINT "Patient_identification_check" CHECK (
  ("identificationType" = 'RUN' AND "rut" IS NOT NULL AND "motherId" IS NULL
    AND "foreignDocumentNumber" IS NULL AND "foreignDocumentCountry" IS NULL)
  OR ("identificationType" = 'NEWBORN_NO_RUN' AND "rut" IS NULL AND "motherId" IS NOT NULL
    AND "foreignDocumentNumber" IS NULL AND "foreignDocumentCountry" IS NULL)
  OR ("identificationType" = 'FOREIGN_NO_RUN' AND "rut" IS NULL AND "motherId" IS NULL
    AND "foreignDocumentNumber" IS NOT NULL AND "foreignDocumentCountry" IS NOT NULL)
);

ALTER TABLE "Patient" ADD CONSTRAINT "Patient_foreignDocumentCountry_check"
  CHECK ("foreignDocumentCountry" ~ '^[A-Z]{2}$');

ALTER TABLE "Patient" ADD CONSTRAINT "Patient_foreignDocumentNumber_check"
  CHECK ("foreignDocumentNumber" = btrim("foreignDocumentNumber")
    AND char_length("foreignDocumentNumber") BETWEEN 1 AND 30);

ALTER TABLE "Patient" ADD CONSTRAINT "Patient_motherId_check"
  CHECK ("motherId" <> "id");
