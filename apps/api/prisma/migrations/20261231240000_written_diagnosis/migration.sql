-- A diagnosis that is not in the list of the application is kept as written,
-- without a code (docs/encounter-diagnosis.md): one or the other, never both.
--
-- Rollback, only while none was written by hand, all in one transaction: drop
-- the "text" columns of "EncounterDiagnosis" and "HealthProblem" (their checks
-- and indexes go with them) and set "code" NOT NULL again; drop
-- "Prescription_paper_check" and "diagnosisText" and add the check of
-- 20261231140000 again; and remove its row of "_prisma_migrations".

ALTER TABLE "EncounterDiagnosis"
    ALTER COLUMN "code" DROP NOT NULL,
    ADD COLUMN "text" TEXT,
    -- Prisma does not model checks.
    ADD CONSTRAINT "EncounterDiagnosis_written_check" CHECK (
        num_nonnulls("code", "text") = 1
        AND ("text" IS NULL OR (btrim("text") <> '' AND char_length("text") <= 200))
    );
-- Nor indexes on an expression.
CREATE UNIQUE INDEX "EncounterDiagnosis_encounterId_text_key"
ON "EncounterDiagnosis"("encounterId", lower("text"));

ALTER TABLE "HealthProblem"
    ALTER COLUMN "code" DROP NOT NULL,
    ADD COLUMN "text" TEXT,
    ADD CONSTRAINT "HealthProblem_written_check" CHECK (
        num_nonnulls("code", "text") = 1
        AND ("text" IS NULL OR (btrim("text") <> '' AND char_length("text") <= 200))
    );
CREATE UNIQUE INDEX "HealthProblem_one_active_written_key"
ON "HealthProblem"("patientId", lower("text")) WHERE "status" = 'ACTIVE';

ALTER TABLE "Prescription"
    ADD COLUMN "diagnosisText" TEXT,
    DROP CONSTRAINT "Prescription_paper_check",
    ADD CONSTRAINT "Prescription_paper_check" CHECK (
        CASE WHEN "paperRegisteredAt" IS NULL
            THEN num_nonnulls("diagnosisCode", "diagnosisText", "origin") = 0
            ELSE num_nonnulls("diagnosisCode", "diagnosisText") = 1
                AND ("diagnosisCode" IS NULL
                    OR "diagnosisCode" ~ '^[A-Z][0-9]{2}(\.[0-9]{1,2})?$')
                AND ("diagnosisText" IS NULL
                    OR (btrim("diagnosisText") <> '' AND char_length("diagnosisText") <= 200))
                AND ("encounterId" IS NULL) <> ("origin" IS NULL)
        END
    );
