-- Vital signs readings (docs/vital-signs.md).
--
-- Only adds: a new enum, a new table, its indexes and foreign keys. Nothing
-- existing is changed or read, so it is safe on any database.
--
-- A reading belongs only to a simulated patient. The composite foreign key
-- (patientId, patientSimulated) -> Patient(id, isSimulated) plus the CHECK on
-- patientSimulated make the database itself refuse a reading of a real
-- patient, as SimulatedImmunization does.
--
-- Rollback (loses every reading):
--   DROP TABLE "VitalSignsReading";
--   DROP TYPE "TemperatureSite";

-- CreateEnum
CREATE TYPE "TemperatureSite" AS ENUM ('AXILLARY', 'RECTAL', 'ORAL', 'TYMPANIC');

-- CreateTable
CREATE TABLE "VitalSignsReading" (
    "id" TEXT NOT NULL,
    "patientId" TEXT NOT NULL,
    "patientSimulated" BOOLEAN NOT NULL DEFAULT true,
    "encounterId" TEXT,
    "recordedById" UUID NOT NULL,
    "recordedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "weightKg" DOUBLE PRECISION,
    "heightCm" DOUBLE PRECISION,
    "systolicMmHg" INTEGER,
    "diastolicMmHg" INTEGER,
    "heartRateBpm" INTEGER,
    "respiratoryRatePerMin" INTEGER,
    "temperatureC" DOUBLE PRECISION,
    "temperatureSite" "TemperatureSite",
    "oxygenSaturationPct" INTEGER,
    "capillaryGlucoseMgDl" INTEGER,

    CONSTRAINT "VitalSignsReading_patientSimulated_check" CHECK ("patientSimulated" = true),
    CONSTRAINT "VitalSignsReading_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "VitalSignsReading_patientId_recordedAt_idx" ON "VitalSignsReading"("patientId", "recordedAt");

-- CreateIndex
CREATE INDEX "VitalSignsReading_encounterId_idx" ON "VitalSignsReading"("encounterId");

-- CreateIndex
CREATE INDEX "VitalSignsReading_recordedById_idx" ON "VitalSignsReading"("recordedById");

-- AddForeignKey
ALTER TABLE "VitalSignsReading" ADD CONSTRAINT "VitalSignsReading_patientId_patientSimulated_fkey" FOREIGN KEY ("patientId", "patientSimulated") REFERENCES "Patient"("id", "isSimulated") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "VitalSignsReading" ADD CONSTRAINT "VitalSignsReading_encounterId_fkey" FOREIGN KEY ("encounterId") REFERENCES "Encounter"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "VitalSignsReading" ADD CONSTRAINT "VitalSignsReading_recordedById_fkey" FOREIGN KEY ("recordedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

