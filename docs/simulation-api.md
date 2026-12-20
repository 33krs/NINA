# Simulation API

The local HTTPS API exposes simulation-only POST operations. These are training records, not official immunization records; no RNI integration is performed. General clinical routes are protected by the access boundary documented in `apps/api/README.md` ("Clinical API access boundary"); like these operations, they work only with simulated patients.

All operations require a valid NINA browser access session, the configured same origin, JSON content type, and the existing public CSRF-protection marker. The backend rechecks session validity and current account role on each operation. Responses are not cached. These Express routes are mounted before Nest’s global guard, so their own admission and authorization checks are mandatory. They also keep their own response format (`{ "message": … }` on error, `{ "kind": "simulation", … }` for the two list operations, and an empty 204 for the writes) and do not use the `{ data }` / `{ error }` envelope of the Nest routes (see "API response contract" in `apps/api/README.md`).

| Operation | Path | JSON body | Roles |
| --- | --- | --- | --- |
| List simulated patients | `/simulation/patients/list` | `{}`, or `status` (`ACTIVE`, `PASSIVE` or `ALL`) | Student, instructor, administrator |
| Classify a patient as simulated | `/simulation/patients/classify` | `patientId` | Administrator |
| List simulated immunizations | `/simulation/immunizations/list` | `patientId` | Student, instructor, administrator |
| Register simulated immunization | `/simulation/immunizations/register` | `patientId`, `vaccineCode`, `dateAdministered` (`YYYY-MM-DD`) | Student, instructor, administrator |

The patient list holds the active patients by default; `{ "status": "PASSIVE" }` or `{ "status": "ALL" }` lists the others. Any other body answers 400.

Classification answers HTTP 409 when the patient is linked to a family of a different kind (decision D8); the patient stays unchanged and no audit event is written.

Patient identifiers must be UUIDs; vaccine codes must be nonblank, at most 120 characters, and contain no control characters.

Read responses identify their content as `kind: simulation`; successful writes return no content. Unclassified patients are excluded from reads and simulated immunization writes. Classification and registration record the verified actor in append-only history in the same database transaction. Registration also stores the simulated RNI payload described in `docs/rni-payload.md` in that transaction; the response does not change. The Nest routes `GET` and `POST /patients/:id/immunizations` read and write the same records (see "Immunizations" in `apps/api/README.md`). Earlier changes do not acquire an invented actor or historical event.

The student-facing practice interface is available at `/practice` on the local HTTPS server. It supports signing in, selecting simulated patients, viewing and registering simulated immunizations, and signing out. The HTTPS server remains bound to loopback.
