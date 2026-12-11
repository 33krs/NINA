CREATE TABLE "PrescriptionDispensedOutbox" (
    "id" TEXT NOT NULL,
    "prescriptionId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "publishedAt" TIMESTAMP(3),
    CONSTRAINT "PrescriptionDispensedOutbox_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "PrescriptionDispensedOutbox_publishedAt_createdAt_idx"
    ON "PrescriptionDispensedOutbox"("publishedAt", "createdAt");
