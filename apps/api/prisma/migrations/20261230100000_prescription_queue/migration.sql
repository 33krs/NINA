-- A prescription can end without being delivered whole: closed or rejected.
ALTER TYPE "PrescriptionStatus" ADD VALUE 'REJECTED';
ALTER TYPE "PrescriptionStatus" ADD VALUE 'CLOSED';

ALTER TABLE "Prescription"
    ADD COLUMN "number" INTEGER,
    ADD COLUMN "closedAt" TIMESTAMP(3),
    ADD COLUMN "closedById" UUID,
    ADD COLUMN "closureReason" TEXT;

-- Those already written are numbered in the order they were.
UPDATE "Prescription" AS "p" SET "number" = "n"."position"
FROM (
    SELECT "id", row_number() OVER (ORDER BY "date", "id") AS "position"
    FROM "Prescription"
) AS "n"
WHERE "n"."id" = "p"."id";

CREATE SEQUENCE "Prescription_number_seq" AS INTEGER OWNED BY "Prescription"."number";
SELECT setval('"Prescription_number_seq"', (SELECT count(*) + 1 FROM "Prescription"), false);

ALTER TABLE "Prescription"
    ALTER COLUMN "number" SET DEFAULT nextval('"Prescription_number_seq"'),
    ALTER COLUMN "number" SET NOT NULL;

CREATE UNIQUE INDEX "Prescription_number_key" ON "Prescription"("number");

ALTER TABLE "Prescription" ADD CONSTRAINT "Prescription_closedById_fkey"
    FOREIGN KEY ("closedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Prisma does not model checks. The status is compared as text because a value
-- added to an enum cannot be used in the transaction that adds it.
ALTER TABLE "Prescription" ADD CONSTRAINT "Prescription_closure_check" CHECK (
    CASE WHEN "status"::text IN ('REJECTED', 'CLOSED')
        THEN "closedAt" IS NOT NULL AND "closedById" IS NOT NULL
            AND "closureReason" IS NOT NULL AND btrim("closureReason") <> ''
        ELSE "closedAt" IS NULL AND "closedById" IS NULL AND "closureReason" IS NULL
    END
);
