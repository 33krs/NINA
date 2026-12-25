CREATE TYPE "PosologyUnit" AS ENUM ('MINUTE', 'HOUR', 'DAY', 'WEEK', 'MONTH', 'TIMES');

-- What each item was prescribed as: the dose, "cada" and "por". The quantity is
-- computed from them; an item prescribed by quantity alone has none.
ALTER TABLE "PrescriptionItem"
    ADD COLUMN "dose" DECIMAL(6,2),
    ADD COLUMN "every" INTEGER,
    ADD COLUMN "everyUnit" "PosologyUnit",
    ADD COLUMN "duration" INTEGER,
    ADD COLUMN "durationUnit" "PosologyUnit",
    ADD COLUMN "instructions" TEXT;

-- Prisma does not model checks. "Vez" counts applications, so it has no
-- interval; a length of time needs one, which is itself never "vez".
ALTER TABLE "PrescriptionItem" ADD CONSTRAINT "PrescriptionItem_posology_check"
    CHECK (
        num_nulls("dose", "duration", "durationUnit") IN (0, 3)
        AND num_nulls("every", "everyUnit") IN (0, 2)
        AND ("every" IS NOT NULL) = COALESCE("durationUnit" <> 'TIMES', false)
        AND "everyUnit" IS DISTINCT FROM 'TIMES'
    );
