CREATE TABLE "PrescriptionDispensedInbox" (
    "eventId" TEXT NOT NULL,
    "prescriptionId" TEXT NOT NULL,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PrescriptionDispensedInbox_pkey" PRIMARY KEY ("eventId")
);
