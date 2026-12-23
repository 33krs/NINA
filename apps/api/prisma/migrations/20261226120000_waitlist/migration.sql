-- Patients waiting for a free slot of a professional. Additive.
CREATE TABLE "WaitlistEntry" (
    "id" TEXT NOT NULL,
    "patientId" TEXT NOT NULL,
    "patientSimulated" BOOLEAN NOT NULL DEFAULT true,
    "professionalId" TEXT NOT NULL,
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WaitlistEntry_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "WaitlistEntry_patientSimulated_check" CHECK ("patientSimulated" = true)
);

-- A patient waits once for a professional.
CREATE UNIQUE INDEX "WaitlistEntry_professionalId_patientId_key" ON "WaitlistEntry"("professionalId", "patientId");
CREATE INDEX "WaitlistEntry_patientId_idx" ON "WaitlistEntry"("patientId");
CREATE INDEX "WaitlistEntry_createdById_idx" ON "WaitlistEntry"("createdById");

ALTER TABLE "WaitlistEntry" ADD CONSTRAINT "WaitlistEntry_patientId_patientSimulated_fkey" FOREIGN KEY ("patientId", "patientSimulated") REFERENCES "Patient"("id", "isSimulated") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "WaitlistEntry" ADD CONSTRAINT "WaitlistEntry_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
