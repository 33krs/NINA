-- Patient problems, CIE-10 (docs/health-problems.md).
--
-- Only adds: a new enum, a new table, its indexes and foreign keys. No
-- existing table and no existing row changes, so it is safe on any database.
-- A patient has no problem until one is written.
--
-- A problem belongs only to a simulated patient. The composite foreign key
-- (patientId, patientSimulated) -> Patient(id, isSimulated) plus the CHECK on
-- patientSimulated make the database itself refuse a problem of a real
-- patient, as HealthControlRecord does.
--
-- Rollback loses every recorded problem:
--   DROP TABLE "HealthProblem";
--   DROP TYPE "HealthProblemStatus";

-- CreateEnum
CREATE TYPE "HealthProblemStatus" AS ENUM ('ACTIVE', 'RESOLVED');

-- CreateTable
CREATE TABLE "HealthProblem" (
    "id" TEXT NOT NULL,
    "patientId" TEXT NOT NULL,
    "patientSimulated" BOOLEAN NOT NULL DEFAULT true,
    "code" TEXT NOT NULL,
    "status" "HealthProblemStatus" NOT NULL DEFAULT 'ACTIVE',
    "startedOn" DATE NOT NULL,
    "resolvedOn" DATE,
    "recordedById" UUID NOT NULL,
    "resolvedById" UUID,
    "recordedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "HealthProblem_patientSimulated_check" CHECK ("patientSimulated" = true),
    -- The shape of a CIE-10 code: a letter, two digits and optionally a dot
    -- with one or two digits (I10, E11.9). Which codes the application
    -- accepts is the catalog of the API; the database only refuses what is not
    -- a code at all.
    CONSTRAINT "HealthProblem_code_check" CHECK ("code" ~ '^[A-Z][0-9]{2}(\.[0-9]{1,2})?$'),
    -- A problem is ACTIVE exactly when it has no resolution.
    CONSTRAINT "HealthProblem_resolution_check" CHECK (
        ("status" = 'ACTIVE' AND "resolvedOn" IS NULL AND "resolvedById" IS NULL)
        OR ("status" = 'RESOLVED' AND "resolvedOn" IS NOT NULL AND "resolvedById" IS NOT NULL)
    ),
    CONSTRAINT "HealthProblem_resolvedOn_check" CHECK ("resolvedOn" IS NULL OR "resolvedOn" >= "startedOn"),
    CONSTRAINT "HealthProblem_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "HealthProblem_patientId_status_idx" ON "HealthProblem"("patientId", "status");

-- CreateIndex
CREATE INDEX "HealthProblem_recordedById_idx" ON "HealthProblem"("recordedById");

-- CreateIndex
CREATE INDEX "HealthProblem_resolvedById_idx" ON "HealthProblem"("resolvedById");

-- AddForeignKey
ALTER TABLE "HealthProblem" ADD CONSTRAINT "HealthProblem_patientId_patientSimulated_fkey" FOREIGN KEY ("patientId", "patientSimulated") REFERENCES "Patient"("id", "isSimulated") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "HealthProblem" ADD CONSTRAINT "HealthProblem_recordedById_fkey" FOREIGN KEY ("recordedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "HealthProblem" ADD CONSTRAINT "HealthProblem_resolvedById_fkey" FOREIGN KEY ("resolvedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- At most one ACTIVE problem per patient and code. Prisma cannot express a
-- partial unique index in schema.prisma, so the model does not declare it.
CREATE UNIQUE INDEX "HealthProblem_one_active_key"
ON "HealthProblem"("patientId", "code") WHERE "status" = 'ACTIVE';
