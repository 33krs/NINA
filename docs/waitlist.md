# Appointment waitlist

Patients waiting for a free slot of a professional (`RAYEN_AUTONOMOUS_PLAN.md`, rule `AppointmentCancelled`). The list has no date: it is for any slot of that professional.

## Endpoints

All of them require a clinical role (`ADMIN`, `INSTRUCTOR`, `STUDENT`).

`professionalId` names a [professional](professionals.md), not an account.

| Route                           | Result                                                                                                    |
| ------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `GET /waitlist?professionalId=` | The whole list of the professional, longest waiting first, each entry with the patient's name and status. |
| `POST /waitlist`                | Adds `{ "patientId", "professionalId" }` and records who added it.                                        |
| `DELETE /waitlist/:id`          | Removes an entry. 204.                                                                                    |

| Refusal                                         | Answer                         |
| ----------------------------------------------- | ------------------------------ |
| A missing or real patient                       | 404 `PATIENT_NOT_FOUND`        |
| A passive patient                               | 409 `PATIENT_PASSIVE`          |
| A missing or inactive professional              | 404 `PROFESSIONAL_NOT_FOUND`   |
| The patient already waits for that professional | 409 `WAITLIST_ENTRY_EXISTS`    |
| Removing an entry that does not exist           | 404 `WAITLIST_ENTRY_NOT_FOUND` |

A patient who becomes passive stays on the list and can be removed from it.

## In the app

With one professional chosen, the agenda shows "Lista de espera" with who waits for them, "Agregar paciente" and "Quitar". After a cancellation it says which slot was freed and who is waiting for it, leaving out passive patients, until another slot is chosen or the week changes. In the agenda of everyone a cancellation says which slot was freed and offers "Ver su lista de espera". The list is read again on each cancellation, and a failed "Quitar" can be dismissed ("Entendido").

## What happens on a cancellation

Nothing is booked, emitted or sent. The slot is free as soon as the appointment is cancelled, and the agenda shows who is waiting; the user reserves the slot by hand. Reserving does not remove the patient from the list.

The plan also asks to release the Redis lock of the slot. A reservation releases its lock when it ends and a cancellation takes none, so there is nothing to release.
