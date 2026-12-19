-- Patient health insurance, the previsión (docs/patient-insurance.md).
--
-- Changes an existing table without changing any existing row: both columns
-- are nullable, and existing patients keep null ("not recorded"). The CHECK
-- holds for every existing row (no tier anywhere), so adding it validates.
--
-- Only a FONASA patient has a tier, and a FONASA patient always has one.
--
-- Rollback loses every recorded previsión:
--   ALTER TABLE "Patient" DROP CONSTRAINT "Patient_fonasaTier_check";
--   ALTER TABLE "Patient" DROP COLUMN "fonasaTier", DROP COLUMN "healthInsurance";
--   DROP TYPE "FonasaTier";
--   DROP TYPE "HealthInsurance";

-- CreateEnum
CREATE TYPE "HealthInsurance" AS ENUM ('FONASA', 'ISAPRE', 'CAPREDENA', 'DIPRECA', 'NONE');

-- CreateEnum
CREATE TYPE "FonasaTier" AS ENUM ('A', 'B', 'C', 'D');

-- AlterTable
ALTER TABLE "Patient" ADD COLUMN     "fonasaTier" "FonasaTier",
ADD COLUMN     "healthInsurance" "HealthInsurance";

-- A tier exactly for FONASA. IS NOT DISTINCT FROM, because a CHECK that
-- evaluates to NULL passes: with "=" a null previsión and a tier would be let in.
ALTER TABLE "Patient" ADD CONSTRAINT "Patient_fonasaTier_check" CHECK (
  ("healthInsurance" IS NOT DISTINCT FROM 'FONASA') = ("fonasaTier" IS NOT NULL)
);
