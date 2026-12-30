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
- `POST /simulation/patients/list` also lists only active patients by default; a body `{ "status": "PASSIVE" }` or `{ "status": "ALL" }` lists the others.
- A passive patient is still **read** by id, and so is everything under it (encounters, vital signs, health controls, immunizations, odontogram, appointments). Its existing appointments still show in the agenda.

## What a passive patient refuses

The record of a passive patient is frozen: every write below answers **409 `PATIENT_PASSIVE`** and writes nothing. Reactivate the patient to record again.

| Write                                                         | Note                                                                                                               |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `POST /appointments`                                          | No new appointment.                                                                                                |
| `POST /encounters`, `PATCH /encounters/:id`                   | An appointment that is cancelled or already has an encounter answers its own 409 first.                            |
| `POST /patients/:id/vital-signs`                              |                                                                                                                    |
| `POST /patients/:id/health-controls`                          |                                                                                                                    |
| `POST /patients/:id/immunizations`                            |                                                                                                                    |
| `POST` and `DELETE /patients/:id/vaccine-assignments`         | Assigned vaccines ([vaccination schedule](vaccination-schedule.md)).                                               |
| `POST /simulation/immunizations/register`                     | The raw simulation route answers a bare 409 (`Request could not be completed`), as it does for any other conflict. |
| `POST /patients/:id/prescriptions`                            |                                                                                                                    |
| `POST /patients/:id/prescriptions/:prescriptionId/cancel`     | Its reserved stock stays reserved.                                                                                 |
| `POST /patients/:id/prescriptions/:prescriptionId/close`      | Its reserved stock stays reserved.                                                                                 |
| `POST /patients/:id/prescriptions/:prescriptionId/reject`     | Its reserved stock stays reserved.                                                                                 |
| `POST /patients/:id/prescriptions/:prescriptionId/dispatches` | A dispatch made before is still answered.                                                                          |
| `PUT /patients/:id/odontogram`                                |                                                                                                                    |
| `POST /waitlist`                                              | Removing from the waitlist stays allowed.                                                                          |
| `PATCH /patients/:id`                                         | Edit the data after reactivating.                                                                                  |

Still allowed on a passive patient: `PATCH /appointments/:id/cancel` (it only frees the slot), `POST /patients/:id/reactivate`, and every read. A passive mother does not stop her newborn from being registered: the newborn is a different patient. So the create form searches the mother among active and passive patients, and marks a passive one "Pasivo".

A retry of `POST /simulation/immunizations/register` with the same idempotency key, of a registration that landed before the passivation, is answered like any other replay (204) and writes nothing. A new key is a new registration and is refused.

Dispatching a prescription (`PharmacyDispatchService`, behind `POST …/dispatches` and the seed) follows the same rule: a new delivery for a passive patient is refused with `PATIENT_PASSIVE`, and the repeat of one made before the passivation is answered without writing. It locks the patient row with `FOR SHARE` in the same statement that locks the prescription.

**Assumption:** this exact set. RAYEN names the operation, not the rules.

### Why a write cannot slip past a passivation

Checking the status and then writing leaves a gap: a passivation could commit in between, and the write would land on a patient that is already passive. So every write above runs in a transaction that **locks the patient row first** (`SELECT ... FOR SHARE`; the odontogram uses `FOR UPDATE`, which it already took to serialize its own writers) and reads the status under that lock:

- Passivating updates the same row, so it **waits for the writes in flight**, and a write that starts after it sees `PASSIVE` and is refused.
- Writes of the same patient share the lock, so they do not wait for each other.
- `PATCH /patients/:id` writes the row it locks, so it takes `FOR UPDATE` instead: with `FOR SHARE`, two simultaneous edits would each hold a share lock and wait for the other to release it. The edit therefore waits for a passivation in flight, and is refused if the patient ends up passive.

## In the application

- The patient list shows active patients. A **Mostrar** filter switches it to _Pasivos_ or _Todos_, and a passive row carries a _Pasivo_ badge.
- The patient sheet shows the badge, a notice that the record is read-only, and the date the status changed. **Pasivar paciente** and **Reactivar paciente** call the two routes above and refresh every patient query.
- For a passive patient the sheet offers no form to add anything: vital signs, health controls and encounters (new or edited) are read-only. Reading and cancelling an appointment keep working. The odontogram keeps its API, but no screen shows it.
- A form that was already open when the patient became passive is refused by the API (`409 PATIENT_PASSIVE`) and says so: _El paciente está pasivo. Reactívalo para registrar datos nuevos._
- The agenda offers only active patients, because it searches with the default list.

## Storage

Migration `20261218120000_patient_status` adds `status` (default `ACTIVE`) and a nullable `statusChangedAt`. It changes no existing row: every patient is `ACTIVE`, with no change time. A `CHECK` requires `statusChangedAt` for a passive patient. The rollback is in the migration header.

## Deleting

`DELETE /patients/:id` stays denied to every role (decision D7): passivating is the supported way. A patient with clinical records could not be deleted anyway, because every table that points to it restricts the deletion.
