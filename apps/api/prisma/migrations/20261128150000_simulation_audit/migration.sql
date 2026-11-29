CREATE TABLE "SimulationAuditEvent" (
  "id" TEXT NOT NULL,
  "actorId" UUID NOT NULL,
  "patientId" TEXT NOT NULL,
  "action" TEXT NOT NULL,
  "immunizationId" TEXT,
  "vaccineCode" TEXT,
  "dateAdministered" TEXT,
  "occurredAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SimulationAuditEvent_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "SimulationAuditEvent_action_check" CHECK (
    ("action" = 'PATIENT_CLASSIFIED' AND "immunizationId" IS NULL AND "vaccineCode" IS NULL AND "dateAdministered" IS NULL) OR
    ("action" = 'IMMUNIZATION_CREATED' AND "immunizationId" IS NOT NULL AND "vaccineCode" IS NOT NULL AND "dateAdministered" IS NOT NULL)
  ),
  CONSTRAINT "SimulationAuditEvent_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "SimulationAuditEvent_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "Patient"("id") ON DELETE RESTRICT ON UPDATE RESTRICT
);
CREATE INDEX "SimulationAuditEvent_patientId_occurredAt_idx" ON "SimulationAuditEvent"("patientId", "occurredAt");
CREATE INDEX "SimulationAuditEvent_actorId_idx" ON "SimulationAuditEvent"("actorId");

CREATE FUNCTION "prevent_simulation_audit_mutation"() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'Simulation audit events are append-only';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "SimulationAuditEvent_append_only" BEFORE UPDATE OR DELETE ON "SimulationAuditEvent"
FOR EACH ROW EXECUTE FUNCTION "prevent_simulation_audit_mutation"();
