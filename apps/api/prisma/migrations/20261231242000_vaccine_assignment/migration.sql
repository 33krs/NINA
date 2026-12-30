-- Vaccines assigned to a patient and not yet given (docs/vaccination-schedule.md).
--
-- Only adds a table: no existing row changes.
--
-- Rollback (loses the pending assignments):
--   DROP TABLE "VaccineAssignment";

CREATE TABLE "VaccineAssignment" (
    "id" TEXT NOT NULL,
    "patientId" TEXT NOT NULL,
    "patientSimulated" BOOLEAN NOT NULL DEFAULT true,
    "vaccineCode" TEXT NOT NULL,
    "plannedOn" TEXT,
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "VaccineAssignment_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "VaccineAssignment_patientSimulated_check" CHECK ("patientSimulated" = true)
);

CREATE INDEX "VaccineAssignment_patientId_idx" ON "VaccineAssignment"("patientId");
CREATE INDEX "VaccineAssignment_createdById_idx" ON "VaccineAssignment"("createdById");

ALTER TABLE "VaccineAssignment" ADD CONSTRAINT "VaccineAssignment_patientId_patientSimulated_fkey" FOREIGN KEY ("patientId", "patientSimulated") REFERENCES "Patient"("id", "isSimulated") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "VaccineAssignment" ADD CONSTRAINT "VaccineAssignment_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
