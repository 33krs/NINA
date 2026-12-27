-- Professionals of their own, apart from the accounts (docs/professionals.md).
--
-- Every account that an appointment, an encounter or a waitlist names becomes a
-- professional WITH THE SAME ID, so no existing row is rewritten: only the
-- foreign keys change their target. Its name is the username, to be edited in
-- the agenda, and its profession is OTHER, since an account never had one.
--
-- Encounter.recordedById stays null for the encounters that exist: their
-- professionalId says who attends, not which account wrote them.
--
-- Rollback, only while every professional has an account of the same id. It
-- loses which account recorded each encounter and every edit of a
-- professional: back the database up first.
--   BEGIN;
--   ALTER TABLE "Appointment" DROP CONSTRAINT "Appointment_professionalId_fkey", ADD CONSTRAINT "Appointment_professionalId_fkey" FOREIGN KEY ("professionalId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
--   (the same for "Encounter" and "WaitlistEntry")
--   ALTER TABLE "Encounter" DROP COLUMN "recordedById";
--   DROP TABLE "Professional"; DROP TYPE "Profession";
--   DELETE FROM "_prisma_migrations" WHERE "migration_name" = '20261231220000_professionals';
--   COMMIT;

CREATE TYPE "Profession" AS ENUM ('PHYSICIAN', 'NURSE', 'MIDWIFE', 'DENTIST', 'PSYCHOLOGIST', 'NUTRITIONIST', 'PHYSIOTHERAPIST', 'SOCIAL_WORKER', 'TECHNICIAN', 'OTHER');

CREATE TABLE "Professional" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "profession" "Profession" NOT NULL,
    "specialty" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Professional_name_check" CHECK (btrim("name") <> ''),
    CONSTRAINT "Professional_pkey" PRIMARY KEY ("id")
);

-- Nothing may name an account between the copy and the new foreign keys.
LOCK TABLE "Appointment", "Encounter", "WaitlistEntry" IN SHARE ROW EXCLUSIVE MODE;

INSERT INTO "Professional" ("id", "name", "profession", "isActive")
SELECT u."id", u."username", 'OTHER', u."isActive"
FROM "User" u
WHERE u."id" IN (
    SELECT "professionalId" FROM "Appointment"
    UNION SELECT "professionalId" FROM "Encounter"
    UNION SELECT "professionalId" FROM "WaitlistEntry"
);

ALTER TABLE "Appointment" DROP CONSTRAINT "Appointment_professionalId_fkey";
ALTER TABLE "Encounter" DROP CONSTRAINT "Encounter_professionalId_fkey";
ALTER TABLE "WaitlistEntry" DROP CONSTRAINT "WaitlistEntry_professionalId_fkey";
ALTER TABLE "Appointment" ADD CONSTRAINT "Appointment_professionalId_fkey" FOREIGN KEY ("professionalId") REFERENCES "Professional"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "Encounter" ADD CONSTRAINT "Encounter_professionalId_fkey" FOREIGN KEY ("professionalId") REFERENCES "Professional"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "WaitlistEntry" ADD CONSTRAINT "WaitlistEntry_professionalId_fkey" FOREIGN KEY ("professionalId") REFERENCES "Professional"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "Encounter" ADD COLUMN "recordedById" UUID;
CREATE INDEX "Encounter_recordedById_idx" ON "Encounter"("recordedById");
ALTER TABLE "Encounter" ADD CONSTRAINT "Encounter_recordedById_fkey" FOREIGN KEY ("recordedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
