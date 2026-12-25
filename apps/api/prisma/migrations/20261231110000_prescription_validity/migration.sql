CREATE TYPE "PrescriptionType" AS ENUM ('MORBIDITY', 'MATERNAL', 'DENTAL', 'CHRONIC', 'CONTROLLED', 'RESPONSIBLE_PARENTHOOD');

-- The type of a prescription and the last day it can be dispensed. One written
-- before types has neither, and never expires.
ALTER TABLE "Prescription"
    ADD COLUMN "type" "PrescriptionType",
    ADD COLUMN "validUntil" DATE;

-- Prisma does not model checks.
ALTER TABLE "Prescription" ADD CONSTRAINT "Prescription_validity_check"
    CHECK (num_nulls("type", "validUntil") IN (0, 2));
