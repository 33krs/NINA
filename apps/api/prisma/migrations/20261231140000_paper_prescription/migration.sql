-- AlterTable
ALTER TABLE "Prescription"
  ADD COLUMN "paperRegisteredAt" TIMESTAMP(3),
  ADD COLUMN "diagnosisCode" TEXT,
  ADD COLUMN "origin" TEXT;

-- One registered from paper says its diagnosis and where it comes from: an
-- encounter or a text, never both. No other says a diagnosis or a text.
ALTER TABLE "Prescription" ADD CONSTRAINT "Prescription_paper_check" CHECK (
  CASE WHEN "paperRegisteredAt" IS NULL
    THEN "diagnosisCode" IS NULL AND "origin" IS NULL
    ELSE "diagnosisCode" IS NOT NULL
      AND "diagnosisCode" ~ '^[A-Z][0-9]{2}(\.[0-9]{1,2})?$'
      AND ("encounterId" IS NULL) <> ("origin" IS NULL)
  END
);
