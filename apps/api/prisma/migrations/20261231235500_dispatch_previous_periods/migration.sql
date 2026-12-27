-- What a dispatch found of the delivery periods, for its undoing to give back
-- (docs/prescriptions.md).
--
-- Rollback, with the code that reads them, after which an undoing leaves the
-- periods as they are:
--   ALTER TABLE "PrescriptionDispensing" DROP COLUMN "previousReleased",
--     DROP COLUMN "previousNextDispatchDate";
--   and remove its row of "_prisma_migrations", all in one transaction.

-- Empty on the dispatches made before: what they found was not kept.
ALTER TABLE "PrescriptionDispensing"
    ADD COLUMN "previousNextDispatchDate" DATE,
    ADD COLUMN "previousReleased" JSONB,
    -- Prisma does not model checks.
    ADD CONSTRAINT "PrescriptionDispensing_previous_periods_check" CHECK (
        CASE WHEN "previousReleased" IS NULL
             THEN "previousNextDispatchDate" IS NULL
             ELSE jsonb_typeof("previousReleased") = 'object'
        END
    );
