-- The strength and the form of an article apart from its name
-- (docs/pharmacy-inventory.md).
--
-- Only a medication whose whole name reads as "<name without digits> <number
-- unit> [form]" is split; any other is left as it is, to be edited in the
-- catalog. What is split still reads the same once put together, or nothing
-- changes.
--
-- Rollback:
--   UPDATE "Medication" SET "name" = concat_ws(' ', "name", "strength", "form");
--   ALTER TABLE "Medication" DROP COLUMN "strength", DROP COLUMN "form";
--   and remove its row of "_prisma_migrations", all in one transaction.

ALTER TABLE "Medication"
    ADD COLUMN "strength" TEXT,
    ADD COLUMN "form" TEXT,
    ADD CONSTRAINT "Medication_strength_check" CHECK (btrim("strength") <> ''),
    ADD CONSTRAINT "Medication_form_check" CHECK (btrim("form") <> '');

DO $$
DECLARE
    pattern CONSTANT TEXT := '^([^0-9]*[^0-9 ]) ([0-9]+(?:[.,][0-9]+)? ?(?:mg|mcg|g|ml|UI|%)(?:/(?:[0-9]+(?:[.,][0-9]+)? ?)?(?:ml|dosis|h))?)(?: (comprimidos?|cápsulas?|tabletas?|jarabe|suspensión|suspensión oral|solución|solución oral|gotas|inhalador|crema|ungüento|gel|óvulos?|supositorios?|ampollas?|parches?|sobres?|colirio))?$';
    broken INTEGER;
BEGIN
    CREATE TEMPORARY TABLE "medication_split" ON COMMIT DROP AS
    SELECT m."id", m."name" AS "whole", regexp_match(m."name", pattern, 'i') AS "part"
    FROM "Medication" m
    WHERE m."kind" = 'MEDICATION' AND m."name" ~* pattern;

    UPDATE "Medication" m
    SET "name" = s."part"[1], "strength" = s."part"[2], "form" = s."part"[3]
    FROM "medication_split" s
    WHERE s."id" = m."id";

    SELECT count(*) INTO broken
    FROM "Medication" m JOIN "medication_split" s ON s."id" = m."id"
    WHERE concat_ws(' ', m."name", m."strength", m."form") IS DISTINCT FROM s."whole";
    IF broken > 0 THEN
        RAISE EXCEPTION '% medication name(s) would not read the same once split', broken;
    END IF;
END $$;
