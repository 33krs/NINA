# Passive patients

RAYEN does not delete patients: it makes them passive and reactivates them. NINA does the same. A patient is `ACTIVE` or `PASSIVE`.

**Assumptions:** that the three clinical roles may passivate and reactivate (admission is practised by students), and the exact set of writes a passive patient refuses (below). The RAYEN manuals name the operation but not these rules.

## Endpoints

| Route                                       | Effect                                                                                                                                   |
| ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /patients/:id/passivate`              | Makes the patient `PASSIVE` and stamps `statusChangedAt`. Answers 200 with the patient.                                                  |
| `POST /patients/:id/reactivate`             | Makes it `ACTIVE` again. Answers 200 with the patient.                                                                                   |
| `GET /patients?status=ACTIVE\|PASSIVE\|ALL` | Lists by status. The default is `ACTIVE`: a passive patient does not show up in the list nor in the search. Any other value answers 400. |

- Both operations are **idempotent**: repeating one answers 200 with the patient and changes nothing, not even `statusChangedAt`.
- A real patient, like an unknown id, answers 404 `PATIENT_NOT_FOUND`.
- `POST /simulation/patients/list` also lists only active patients.
- A passive patient is still **read** by id, and so is everything under it (encounters, vital signs, health controls, immunizations, odontogram, appointments).

## Storage

Migration `20261218120000_patient_status` adds `status` (default `ACTIVE`) and a nullable `statusChangedAt`. It changes no existing row: every patient is `ACTIVE`, with no change time. A `CHECK` requires `statusChangedAt` for a passive patient. The rollback is in the migration header.

## Deleting

`DELETE /patients/:id` stays denied to every role (decision D7): passivating is the supported way. A patient with clinical records could not be deleted anyway, because every table that points to it restricts the deletion.
