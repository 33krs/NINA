-- An external prescription is one the patient buys outside: it is written in an
-- encounter, holds no stock and is never dispatched (docs/prescriptions.md).
ALTER TABLE "Prescription" ADD COLUMN "isExternal" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "Prescription" ADD CONSTRAINT "Prescription_external_check" CHECK (
  NOT "isExternal"
  OR ("encounterId" IS NOT NULL
      AND "paperRegisteredAt" IS NULL
      AND "nextDispatchDate" IS NULL)
);
