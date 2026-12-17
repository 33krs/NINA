-- Passive patients (docs/patient-status.md).
--
-- Changes an existing table without changing any existing row: "status" has the
-- default 'ACTIVE', which is what every existing patient is, and
-- "statusChangedAt" is nullable. The CHECK holds for every existing row (all
-- are ACTIVE), so adding it validates.
--
-- A passive patient always has the time it was made passive.
--
-- Rollback, once passive patients exist, loses who was passive; reactivate them
-- first if that matters:
--   ALTER TABLE "Patient" DROP CONSTRAINT "Patient_status_check";
--   ALTER TABLE "Patient" DROP COLUMN "statusChangedAt", DROP COLUMN "status";
--   DROP TYPE "PatientStatus";

-- CreateEnum
CREATE TYPE "PatientStatus" AS ENUM ('ACTIVE', 'PASSIVE');

-- AlterTable
ALTER TABLE "Patient" ADD COLUMN     "status" "PatientStatus" NOT NULL DEFAULT 'ACTIVE',
ADD COLUMN     "statusChangedAt" TIMESTAMP(3);

-- A passive patient records when it became passive.
ALTER TABLE "Patient" ADD CONSTRAINT "Patient_status_check"
  CHECK ("status" = 'ACTIVE' OR "statusChangedAt" IS NOT NULL);
