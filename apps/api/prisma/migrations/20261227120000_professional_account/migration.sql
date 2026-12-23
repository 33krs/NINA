-- professionalId becomes the account it names (plan decision D2). A row that
-- names no account stops the migration: nothing is rewritten or deleted.
DO $$
DECLARE
  unmatched BIGINT;
BEGIN
  SELECT count(*) INTO unmatched
  FROM (
    SELECT "professionalId" FROM "Appointment"
    UNION ALL SELECT "professionalId" FROM "Encounter"
    UNION ALL SELECT "professionalId" FROM "WaitlistEntry"
  ) AS rows
  WHERE NOT EXISTS (
    SELECT 1 FROM "User" WHERE "User"."id"::text = lower(rows."professionalId")
  );
  IF unmatched > 0 THEN
    RAISE EXCEPTION 'professionalId of % row(s) in Appointment, Encounter or WaitlistEntry is not an account id. Point them to an account before migrating.', unmatched;
  END IF;
END $$;

ALTER TABLE "Appointment" ALTER COLUMN "professionalId" TYPE UUID USING "professionalId"::uuid;
ALTER TABLE "Encounter" ALTER COLUMN "professionalId" TYPE UUID USING "professionalId"::uuid;
ALTER TABLE "WaitlistEntry" ALTER COLUMN "professionalId" TYPE UUID USING "professionalId"::uuid;

ALTER TABLE "Appointment" ADD CONSTRAINT "Appointment_professionalId_fkey" FOREIGN KEY ("professionalId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "Encounter" ADD CONSTRAINT "Encounter_professionalId_fkey" FOREIGN KEY ("professionalId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "WaitlistEntry" ADD CONSTRAINT "WaitlistEntry_professionalId_fkey" FOREIGN KEY ("professionalId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
