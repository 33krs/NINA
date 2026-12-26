-- Days the institution does not work (pharmacy stage 6).
-- CreateEnum
CREATE TYPE "CalendarBlockType" AS ENUM ('GENERAL', 'PHARMACY', 'AGENDA');

-- CreateTable
CREATE TABLE "CalendarBlock" (
    "id" TEXT NOT NULL,
    "day" DATE NOT NULL,
    "type" "CalendarBlockType" NOT NULL,
    "reason" TEXT NOT NULL,
    "blockedById" UUID NOT NULL,
    "blockedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "removedById" UUID,
    "removedAt" TIMESTAMP(3),

    CONSTRAINT "CalendarBlock_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CalendarBlock_day_idx" ON "CalendarBlock"("day");

-- AddForeignKey
ALTER TABLE "CalendarBlock" ADD CONSTRAINT "CalendarBlock_blockedById_fkey" FOREIGN KEY ("blockedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "CalendarBlock" ADD CONSTRAINT "CalendarBlock_removedById_fkey" FOREIGN KEY ("removedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;



-- One block in force per day; a removed one stays as a record.
CREATE UNIQUE INDEX "CalendarBlock_day_in_force_key" ON "CalendarBlock"("day") WHERE "removedAt" IS NULL;
ALTER TABLE "CalendarBlock" ADD CONSTRAINT "CalendarBlock_reason_check" CHECK (btrim("reason") <> '');
ALTER TABLE "CalendarBlock" ADD CONSTRAINT "CalendarBlock_removal_check" CHECK (num_nonnulls("removedById", "removedAt") IN (0, 2));
