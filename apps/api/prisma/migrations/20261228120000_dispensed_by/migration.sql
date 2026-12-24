-- Who delivered. Additive: earlier deliveries keep no author.
ALTER TABLE "PrescriptionDispensing" ADD COLUMN "dispensedById" UUID;
ALTER TABLE "PrescriptionDispensing" ADD CONSTRAINT "PrescriptionDispensing_dispensedById_fkey" FOREIGN KEY ("dispensedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
