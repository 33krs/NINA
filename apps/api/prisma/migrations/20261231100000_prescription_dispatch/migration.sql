-- A dispatch of a whole prescription: the warehouse it left from, who received
-- it and, for a home delivery, who takes it and when. Deliveries made one item
-- at a time have none of these.
ALTER TABLE "PrescriptionDispensing"
    ADD COLUMN "warehouseId" TEXT,
    ADD COLUMN "recipientRut" TEXT,
    ADD COLUMN "recipientName" TEXT,
    ADD COLUMN "recipientRelationship" TEXT,
    ADD COLUMN "homeDeliveryBy" TEXT,
    ADD COLUMN "homeDeliveryAt" TIMESTAMP(3);

ALTER TABLE "PrescriptionDispensing" ADD CONSTRAINT "PrescriptionDispensing_warehouseId_fkey"
    FOREIGN KEY ("warehouseId") REFERENCES "Warehouse"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Prisma does not model checks.
ALTER TABLE "PrescriptionDispensing" ADD CONSTRAINT "PrescriptionDispensing_recipient_check" CHECK (
    num_nulls("recipientRut", "recipientName", "recipientRelationship") = 3
    OR (num_nulls("recipientRut", "recipientName", "recipientRelationship") = 0
        AND btrim("recipientRut") <> '' AND btrim("recipientName") <> ''
        AND btrim("recipientRelationship") <> '')
);
ALTER TABLE "PrescriptionDispensing" ADD CONSTRAINT "PrescriptionDispensing_home_delivery_check" CHECK (
    num_nulls("homeDeliveryBy", "homeDeliveryAt") = 2
    OR (num_nulls("homeDeliveryBy", "homeDeliveryAt") = 0 AND btrim("homeDeliveryBy") <> '')
);

CREATE TYPE "DispensingShortageReason" AS ENUM ('OUT_OF_STOCK', 'PATIENT_REFUSES', 'PATIENT_HAS_TREATMENT');

-- Why an item was delivered below what was pending. Append-only, like the dispensing.
CREATE TABLE "PrescriptionDispensingShortage" (
    "dispensingId" TEXT NOT NULL,
    "prescriptionItemId" TEXT NOT NULL,
    "reason" "DispensingShortageReason" NOT NULL,

    CONSTRAINT "PrescriptionDispensingShortage_pkey" PRIMARY KEY ("dispensingId", "prescriptionItemId")
);

CREATE INDEX "PrescriptionDispensingShortage_prescriptionItemId_idx"
    ON "PrescriptionDispensingShortage"("prescriptionItemId");

ALTER TABLE "PrescriptionDispensingShortage" ADD CONSTRAINT "PrescriptionDispensingShortage_dispensingId_fkey"
    FOREIGN KEY ("dispensingId") REFERENCES "PrescriptionDispensing"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "PrescriptionDispensingShortage" ADD CONSTRAINT "PrescriptionDispensingShortage_prescriptionItemId_fkey"
    FOREIGN KEY ("prescriptionItemId") REFERENCES "PrescriptionItem"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

CREATE TRIGGER "PrescriptionDispensingShortage_append_only"
BEFORE UPDATE OR DELETE ON "PrescriptionDispensingShortage"
FOR EACH ROW EXECUTE FUNCTION "reject_prescription_dispensing_mutation"();
