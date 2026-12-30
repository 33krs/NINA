-- Head circumference of small children (docs/vital-signs.md).
--
-- Only adds a column that may be null. No existing row changes: an old
-- reading has no head circumference recorded.
--
-- Rollback (loses what was recorded in it):
--   ALTER TABLE "VitalSignsReading" DROP COLUMN "headCircumferenceCm";

ALTER TABLE "VitalSignsReading" ADD COLUMN "headCircumferenceCm" DOUBLE PRECISION;
