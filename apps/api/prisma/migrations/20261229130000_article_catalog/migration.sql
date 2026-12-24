-- The medication table becomes the article catalog: it also holds supplies, and
-- an article can be deactivated. Every existing row stays an active medication.
CREATE TYPE "MedicationKind" AS ENUM ('MEDICATION', 'SUPPLY');

ALTER TABLE "Medication"
    ADD COLUMN "kind" "MedicationKind" NOT NULL DEFAULT 'MEDICATION',
    ADD COLUMN "isActive" BOOLEAN NOT NULL DEFAULT true,
    ALTER COLUMN "activePrinciple" DROP NOT NULL;

-- Only a supply may have no active principle. Prisma does not model checks.
ALTER TABLE "Medication" ADD CONSTRAINT "Medication_medication_has_principle"
    CHECK ("kind" <> 'MEDICATION' OR "activePrinciple" IS NOT NULL);
