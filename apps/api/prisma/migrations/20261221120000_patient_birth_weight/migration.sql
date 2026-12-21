-- Patient birth weight (docs/patient-birth-weight.md).
--
-- Changes an existing table without changing any existing row: the column is
-- nullable, and existing patients keep null ("not recorded"). The CHECK holds
-- for every existing row (null), so adding it validates.
--
-- Rollback loses every recorded birth weight:
--   ALTER TABLE "Patient" DROP CONSTRAINT "Patient_birthWeight_check";
--   ALTER TABLE "Patient" DROP COLUMN "birthWeightGrams";

-- AlterTable
ALTER TABLE "Patient" ADD COLUMN     "birthWeightGrams" INTEGER;

-- Whole grams, 200-7000, or not recorded. A CHECK that evaluates to NULL
-- passes, so the unrecorded case is spelled out with IS NULL.
ALTER TABLE "Patient" ADD CONSTRAINT "Patient_birthWeight_check" CHECK (
  "birthWeightGrams" IS NULL
  OR "birthWeightGrams" BETWEEN 200 AND 7000
);
