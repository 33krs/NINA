-- The background of a patient and the mother written by hand
-- (docs/patient-background.md, docs/patient-identification.md).
--
-- Only adds: an enum, two tables and two nullable columns. No existing row
-- changes, and the wider identification CHECK holds for all of them: a newborn
-- without RUN registered before has its mother linked.
--
-- As in HealthProblem, the composite foreign key plus the CHECK on
-- patientSimulated make the database refuse the background of a real patient.
--
-- Rollback loses every background, and only works while no newborn has its
-- mother written by hand:
--   ALTER TABLE "Patient" DROP CONSTRAINT "Patient_identification_check",
--     DROP CONSTRAINT "Patient_mother_check";
--   (add the CHECK of 20261217120000_patient_identification_and_sex again)
--   ALTER TABLE "Patient" DROP COLUMN "motherName", DROP COLUMN "motherRut";
--   DROP TABLE "FamilyHistoryEntry";
--   DROP TABLE "PatientBackground";
--   DROP TYPE "FamilyRelationship";

-- CreateEnum
CREATE TYPE "FamilyRelationship" AS ENUM ('MOTHER', 'FATHER', 'SIBLING', 'CHILD', 'GRANDPARENT', 'UNCLE_AUNT', 'OTHER');

-- AlterTable
ALTER TABLE "Patient" ADD COLUMN     "motherName" TEXT,
ADD COLUMN     "motherRut" TEXT;

-- CreateTable
CREATE TABLE "PatientBackground" (
    "patientId" TEXT NOT NULL,
    "patientSimulated" BOOLEAN NOT NULL DEFAULT true,
    "surgeries" TEXT,
    "allergies" TEXT,
    "regularMedications" TEXT,
    "habits" TEXT,
    "other" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updatedById" UUID NOT NULL,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PatientBackground_patientSimulated_check" CHECK ("patientSimulated" = true),
    CONSTRAINT "PatientBackground_version_check" CHECK ("version" >= 1),
    CONSTRAINT "PatientBackground_pkey" PRIMARY KEY ("patientId")
);

-- CreateTable
CREATE TABLE "FamilyHistoryEntry" (
    "patientId" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "condition" TEXT NOT NULL,
    "relationship" "FamilyRelationship" NOT NULL,

    CONSTRAINT "FamilyHistoryEntry_condition_check" CHECK (btrim("condition") <> ''),
    CONSTRAINT "FamilyHistoryEntry_pkey" PRIMARY KEY ("patientId","position")
);

-- CreateIndex
CREATE UNIQUE INDEX "PatientBackground_patientId_patientSimulated_key" ON "PatientBackground"("patientId", "patientSimulated");

-- CreateIndex
CREATE INDEX "PatientBackground_updatedById_idx" ON "PatientBackground"("updatedById");

-- AddForeignKey
ALTER TABLE "PatientBackground" ADD CONSTRAINT "PatientBackground_patientId_patientSimulated_fkey" FOREIGN KEY ("patientId", "patientSimulated") REFERENCES "Patient"("id", "isSimulated") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "PatientBackground" ADD CONSTRAINT "PatientBackground_updatedById_fkey" FOREIGN KEY ("updatedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "FamilyHistoryEntry" ADD CONSTRAINT "FamilyHistoryEntry_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "PatientBackground"("patientId") ON DELETE CASCADE ON UPDATE CASCADE;

-- A newborn without RUN has its mother linked or written by hand, never both.
ALTER TABLE "Patient" DROP CONSTRAINT "Patient_identification_check";
ALTER TABLE "Patient" ADD CONSTRAINT "Patient_identification_check" CHECK (
  ("identificationType" = 'RUN' AND "rut" IS NOT NULL AND "motherId" IS NULL AND "motherName" IS NULL
    AND "foreignDocumentNumber" IS NULL AND "foreignDocumentCountry" IS NULL)
  OR ("identificationType" = 'NEWBORN_NO_RUN' AND "rut" IS NULL AND ("motherId" IS NULL) <> ("motherName" IS NULL)
    AND "foreignDocumentNumber" IS NULL AND "foreignDocumentCountry" IS NULL)
  OR ("identificationType" = 'FOREIGN_NO_RUN' AND "rut" IS NULL AND "motherId" IS NULL AND "motherName" IS NULL
    AND "foreignDocumentNumber" IS NOT NULL AND "foreignDocumentCountry" IS NOT NULL)
);

-- The name and the RUT of a mother written by hand travel together.
ALTER TABLE "Patient" ADD CONSTRAINT "Patient_mother_check" CHECK (
  ("motherName" IS NULL) = ("motherRut" IS NULL)
  AND btrim("motherName") <> '' AND btrim("motherRut") <> ''
);
