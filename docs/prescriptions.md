# Prescriptions

A clinician prescribes medications from an open encounter of a simulated patient. These are the first steps of the pharmacy rules (`RAYEN_AUTONOMOUS_PLAN.md`, phase F).

## Endpoints

All of them require a clinical role (`ADMIN`, `INSTRUCTOR`, `STUDENT`) and work on simulated patients only. A real or missing patient answers 404 `PATIENT_NOT_FOUND`.

| Route                                          | Result                                                                                                                             |
| ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `GET /medications`                             | The medications that can be prescribed (`id`, `code`, `name`, `activePrinciple`), by name. The catalog is data: the seed loads it. |
| `GET /patients/:patientId/prescriptions?page=` | The prescriptions of the patient, newest first, 20 a page, each with its items.                                                    |
| `POST /patients/:patientId/prescriptions`      | Creates an `ISSUED` prescription, records who wrote it and reserves stock.                                                         |

```json
{
  "encounterId": "<open encounter of the patient>",
  "items": [{ "medicationId": "<from GET /medications>", "quantity": 30 }]
}
```

| Refusal                                                                                                                 | Answer                    |
| ----------------------------------------------------------------------------------------------------------------------- | ------------------------- |
| No items, more than 10, an unknown medication, a medication twice, a quantity that is not a whole number from 1 to 1000 | 400 `VALIDATION_FAILED`   |
| The patient has no encounter with that id                                                                               | 404 `ENCOUNTER_NOT_FOUND` |
| The encounter is completed                                                                                              | 409 `ENCOUNTER_COMPLETED` |
| The patient is passive                                                                                                  | 409 `PATIENT_PASSIVE`     |

The limits of 10 items and 1000 units are assumptions of this simulation.

## In the app

The sheet lists the prescriptions ("Recetas"), newest first. Editing an open encounter of a patient who is not passive shows the "Receta" form: a medication and a quantity per line, "Agregar medicamento", "Quitar" and "Guardar receta". An item with a shortage reads "(sin stock reservado: 10)".

## Stock

Prescribing reserves stock in the same transaction. Batch stock is not moved: that happens at dispensing.

Each item reserves the smaller of its quantity and the free stock of its medication. Free stock is the units in batches that have not expired, minus what `ISSUED` prescriptions already hold reserved. A shortage never refuses the prescription: the item keeps what could be reserved, and stock that arrives later is not reserved for it.

Every item carries `reservedQuantity` and `unreservedQuantity`: what is still to be delivered and has no stock reserved (0 once the prescription is no longer `ISSUED`).

Dispensing an item may take what it holds reserved plus the free stock. Taking more, into what is reserved for other items, is refused with a conflict and nothing changes. The reservation goes down by what is delivered. When an expiry leaves less stock than is reserved, a holder can still take up to its own reservation: first come, first served.

The batches of the medication are locked while its reservations are read or written, so two prescriptions cannot reserve the same unit.

The plan describes this rule as a `PrescriptionCreated` event. It runs in the prescription's transaction instead: both live in the same database, so no event is emitted and no broker is needed.

## Stored data

`Prescription.encounterId` and `Prescription.recordedById` are empty for prescriptions written before this (the seed's, for instance). `PrescriptionItem.reservedQuantity` is 0 for items written before reservations: they hold nothing.

## Not modeled yet

Dose, frequency and duration; cancelling a prescription; a dispensing screen; releasing or expiring a reservation. A prescription that is never dispensed keeps its stock reserved, and so does the one of a passive patient, who cannot receive deliveries.
