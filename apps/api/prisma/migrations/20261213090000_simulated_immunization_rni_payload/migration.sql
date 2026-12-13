-- Simulated RNI payload (docs/rni-payload.md), written in the registration
-- transaction. Additive and nullable: existing records keep NULL and nothing is
-- backfilled. Rollback: a new forward migration that drops the column, after
-- the service that writes it is reverted.
ALTER TABLE "SimulatedImmunization" ADD COLUMN "payloadRNI" JSONB;
