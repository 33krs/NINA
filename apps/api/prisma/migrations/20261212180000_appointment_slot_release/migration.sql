-- Decision D9: a cancelled appointment must not hold its exact slot.
--
-- The full unique index also counted CANCELLED rows, so cancelling an
-- appointment left its slot taken. Replace it with a partial unique index that
-- skips CANCELLED rows: two appointments that are not cancelled still cannot
-- share an exact slot, and any number of cancelled ones can.
--
-- Safe on existing data: the new rule is weaker than the old one, so every
-- current row satisfies it and none is touched. The unique violation Prisma
-- reports (P2002 on professionalId, startTime, endTime) keeps its shape.
--
-- Prisma cannot express a partial index in schema.prisma, so the model no
-- longer declares @@unique; declaring it again would make Prisma recreate the
-- full index. appointment-slot-index.spec.ts guards that.
--
-- Rollback caveat: restoring the full index fails as soon as ANY two rows share
-- an exact slot, whatever their status (two cancelled ones are enough). Decide
-- what to do with each duplicate group first (move or delete rows: that is a
-- data decision, and deleting loses cancellation history), then swap inside one
-- transaction, creating the full index before dropping the partial one so a
-- failure leaves the partial index in place:
--   BEGIN;
--   CREATE UNIQUE INDEX "Appointment_professionalId_startTime_endTime_key"
--     ON "Appointment"("professionalId", "startTime", "endTime");
--   DROP INDEX "Appointment_professionalId_startTime_endTime_active_key";
--   COMMIT;
-- Applying this migration is atomic: Prisma runs the file as one unit, so if
-- creating the partial index fails, the full index is still there.

DROP INDEX "Appointment_professionalId_startTime_endTime_key";

CREATE UNIQUE INDEX "Appointment_professionalId_startTime_endTime_active_key"
  ON "Appointment"("professionalId", "startTime", "endTime")
  WHERE "status" <> 'CANCELLED';
