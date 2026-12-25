-- The next date a dispatch chose, to tell a repeat of it from another one.
ALTER TABLE "PrescriptionDispensing" ADD COLUMN "nextDispatchDate" DATE;
