# Patient problems (CIE-10)

A patient has a list of **health problems**: CIE-10 conditions that are **active** or **resolved**. The professional loads each problem by hand, as an explicit clinical act. The diagnoses of a completed encounter do **not** become problems by themselves (see [Encounter diagnoses](encounter-diagnosis.md)).

A problem uses the same practice catalog as the encounter diagnoses (`apps/api/src/modules/encounters/diagnosis-catalog.ts`), which is a subset of frequent primary-care codes, not the whole classification.

Out of scope: the G0-G3 risk derived from the problems, GES, REM, automatic problems from encounter diagnoses, editing the code or the start day of a problem, reactivating a resolved problem and deleting a problem.

## What the database guarantees

The table `HealthProblem` holds `patientId`, `code`, `status` (`ACTIVE` or `RESOLVED`), `startedOn` and `resolvedOn` (calendar days), who recorded it (`recordedById`, `recordedAt`) and who resolved it (`resolvedById`). It is a new table: no existing table or row changes.

- only a simulated patient can own a problem: the composite key `(patientId, patientSimulated)` points at `Patient(id, isSimulated)` and `HealthProblem_patientSimulated_check` requires `patientSimulated = true`, as `HealthControlRecord` does;
- the code has the CIE-10 shape (a letter, two digits, optionally a dot and one or two digits: `I10`, `E11.9`), checked by `HealthProblem_code_check`;
- a problem is `ACTIVE` exactly when it has no resolution: `resolvedOn` and `resolvedById` are both null, and both are set when it is `RESOLVED` (`HealthProblem_resolution_check`);
- a problem is not resolved before it started (`HealthProblem_resolvedOn_check`; the same day is allowed);
- at most one `ACTIVE` problem per patient and code (`HealthProblem_one_active_key`, a partial unique index that Prisma cannot declare in `schema.prisma`). Resolved problems of the same code may repeat: they are the history;
- a patient, or a user, with a problem cannot be deleted (`Restrict`).

The checks are pinned against a real PostgreSQL 15 by `health-problem.db.spec.ts` (opt-in like the other real-database specs): removing any one of the constraints above makes it fail.

## Rolling back

The migration `20261220180000_patient_problem` only adds a type and a table. Once a service that does not use them is live, undo it with a new forward migration (`DROP TABLE "HealthProblem"; DROP TYPE "HealthProblemStatus";`), which loses every recorded problem. Dropping the table by hand leaves the migration recorded as applied, so a later `prisma migrate deploy` does not recreate it, and `prisma migrate resolve --rolled-back` refuses a migration that did not fail. Do not edit the applied `migration.sql`: its checksum is recorded.
