-- Patient gestational age at birth (docs/patient-gestational-age.md).
--
-- Changes an existing table without changing any existing row: both columns
-- are nullable, and existing patients keep null ("not recorded"). The CHECK
-- holds for every existing row (both columns null), so adding it validates.
--
-- Rollback loses every recorded gestational age:
--   ALTER TABLE "Patient" DROP CONSTRAINT "Patient_gestationalAge_check";
--   ALTER TABLE "Patient" DROP COLUMN "gestationalDaysAtBirth", DROP COLUMN "gestationalWeeksAtBirth";

-- AlterTable
ALTER TABLE "Patient" ADD COLUMN     "gestationalDaysAtBirth" INTEGER,
ADD COLUMN     "gestationalWeeksAtBirth" INTEGER;

-- Both or neither, weeks 22-44 and days 0-6. A CHECK that evaluates to NULL
-- passes, so the pairing is spelled out with IS NULL / IS NOT NULL.
ALTER TABLE "Patient" ADD CONSTRAINT "Patient_gestationalAge_check" CHECK (
  ("gestationalWeeksAtBirth" IS NULL AND "gestationalDaysAtBirth" IS NULL)
  OR (
    "gestationalWeeksAtBirth" IS NOT NULL
    AND "gestationalDaysAtBirth" IS NOT NULL
    AND "gestationalWeeksAtBirth" BETWEEN 22 AND 44
    AND "gestationalDaysAtBirth" BETWEEN 0 AND 6
  )
);
