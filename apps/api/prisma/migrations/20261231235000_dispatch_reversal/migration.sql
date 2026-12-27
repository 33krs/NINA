-- The patient who takes the medications in person, and the undoing of a
-- dispatch (docs/pharmacy-inventory.md).
--
-- Rollback, only while no dispatch was undone and none says that the patient
-- took it ("pickedUpByPatient"):
--   DROP TABLE "PrescriptionDispensingReversal";
--   ALTER TABLE "PrescriptionDispensing" DROP COLUMN "pickedUpByPatient";
--   and remove its row of "_prisma_migrations", all in one transaction.

-- Empty on the dispatches made before: nobody said who took them.
ALTER TABLE "PrescriptionDispensing"
    ADD COLUMN "pickedUpByPatient" BOOLEAN,
    -- Prisma does not model checks.
    ADD CONSTRAINT "PrescriptionDispensing_picked_up_check" CHECK (
        "pickedUpByPatient" IS NULL
        OR ("pickedUpByPatient" AND num_nonnulls("recipientRut", "homeDeliveryBy") = 0)
    );

-- One undoing of a dispatch: its units go back. Append-only, like it.
CREATE TABLE "PrescriptionDispensingReversal" (
    "dispensingId" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "reversedById" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PrescriptionDispensingReversal_pkey" PRIMARY KEY ("dispensingId"),
    CONSTRAINT "PrescriptionDispensingReversal_reason_check" CHECK (btrim("reason") <> '')
);

ALTER TABLE "PrescriptionDispensingReversal" ADD CONSTRAINT "PrescriptionDispensingReversal_dispensingId_fkey"
    FOREIGN KEY ("dispensingId") REFERENCES "PrescriptionDispensing"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "PrescriptionDispensingReversal" ADD CONSTRAINT "PrescriptionDispensingReversal_reversedById_fkey"
    FOREIGN KEY ("reversedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

CREATE TRIGGER "PrescriptionDispensingReversal_append_only"
BEFORE UPDATE OR DELETE ON "PrescriptionDispensingReversal"
FOR EACH ROW EXECUTE FUNCTION "reject_prescription_dispensing_mutation"();
