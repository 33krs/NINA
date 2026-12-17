-- Health control records (docs/health-controls.md).
--
-- Only adds: a new table, its indexes and foreign keys. Nothing existing is
-- changed or read, so it is safe on any database.
--
-- A record belongs only to a simulated patient. The composite foreign key
-- (patientId, patientSimulated) -> Patient(id, isSimulated) plus the CHECK on
-- patientSimulated make the database itself refuse a record of a real patient,
-- as VitalSignsReading does. The answers are validated in the API against the
-- definition version; the database only requires a JSON object.
--
-- Rollback (loses every record):
--   DROP TABLE "HealthControlRecord";

-- CreateTable
CREATE TABLE "HealthControlRecord" (
    "id" TEXT NOT NULL,
    "patientId" TEXT NOT NULL,
    "patientSimulated" BOOLEAN NOT NULL DEFAULT true,
    "encounterId" TEXT,
    "recordedById" UUID NOT NULL,
    "recordedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "definitionId" TEXT NOT NULL,
    "definitionVersion" INTEGER NOT NULL,
    "answers" JSONB NOT NULL,

    CONSTRAINT "HealthControlRecord_patientSimulated_check" CHECK ("patientSimulated" = true),
    CONSTRAINT "HealthControlRecord_answers_check" CHECK (jsonb_typeof("answers") = 'object'),
    CONSTRAINT "HealthControlRecord_definitionVersion_check" CHECK ("definitionVersion" > 0),
    CONSTRAINT "HealthControlRecord_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "HealthControlRecord_patientId_recordedAt_idx" ON "HealthControlRecord"("patientId", "recordedAt");

-- CreateIndex
CREATE INDEX "HealthControlRecord_encounterId_idx" ON "HealthControlRecord"("encounterId");

-- CreateIndex
CREATE INDEX "HealthControlRecord_recordedById_idx" ON "HealthControlRecord"("recordedById");

-- AddForeignKey
ALTER TABLE "HealthControlRecord" ADD CONSTRAINT "HealthControlRecord_patientId_patientSimulated_fkey" FOREIGN KEY ("patientId", "patientSimulated") REFERENCES "Patient"("id", "isSimulated") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "HealthControlRecord" ADD CONSTRAINT "HealthControlRecord_encounterId_fkey" FOREIGN KEY ("encounterId") REFERENCES "Encounter"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "HealthControlRecord" ADD CONSTRAINT "HealthControlRecord_recordedById_fkey" FOREIGN KEY ("recordedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
