-- Encounter diagnoses, CIE-10 (docs/encounter-diagnosis.md).
--
-- A new table: no existing table and no existing row changes. An encounter has
-- no diagnosis until one is written.
--
-- Rollback loses every recorded diagnosis:
--   DROP TABLE "EncounterDiagnosis";

-- CreateTable
CREATE TABLE "EncounterDiagnosis" (
    "id" TEXT NOT NULL,
    "encounterId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "isPrincipal" BOOLEAN NOT NULL,

    CONSTRAINT "EncounterDiagnosis_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "EncounterDiagnosis_encounterId_code_key" ON "EncounterDiagnosis"("encounterId", "code");

-- AddForeignKey
ALTER TABLE "EncounterDiagnosis" ADD CONSTRAINT "EncounterDiagnosis_encounterId_fkey" FOREIGN KEY ("encounterId") REFERENCES "Encounter"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- The shape of a CIE-10 code: a letter, two digits and optionally a dot with
-- one or two digits (J00, E11.9). Which codes the application accepts is the
-- catalog of the API; the database only refuses what is not a code at all.
ALTER TABLE "EncounterDiagnosis" ADD CONSTRAINT "EncounterDiagnosis_code_check"
CHECK ("code" ~ '^[A-Z][0-9]{2}(\.[0-9]{1,2})?$');

-- At most one principal diagnosis per encounter. Prisma cannot express a
-- partial unique index in schema.prisma, so the model does not declare it.
CREATE UNIQUE INDEX "EncounterDiagnosis_one_principal_key"
ON "EncounterDiagnosis"("encounterId") WHERE "isPrincipal";
