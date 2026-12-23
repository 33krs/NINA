# Prescriptions

A clinician prescribes medications from an open encounter of a simulated patient. It is the first step of the pharmacy rules by events (`RAYEN_AUTONOMOUS_PLAN.md`, phase F).

## Endpoints

All of them require a clinical role (`ADMIN`, `INSTRUCTOR`, `STUDENT`) and work on simulated patients only. A real or missing patient answers 404 `PATIENT_NOT_FOUND`.

| Route                                          | Result                                                                                                                             |
| ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `GET /medications`                             | The medications that can be prescribed (`id`, `code`, `name`, `activePrinciple`), by name. The catalog is data: the seed loads it. |
| `GET /patients/:patientId/prescriptions?page=` | The prescriptions of the patient, newest first, 20 a page, each with its items.                                                    |
| `POST /patients/:patientId/prescriptions`      | Creates an `ISSUED` prescription and records who wrote it.                                                                         |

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

The sheet lists the prescriptions ("Recetas"), newest first. Editing an open encounter of a patient who is not passive shows the "Receta" form: a medication and a quantity per line, "Agregar medicamento", "Quitar" and "Guardar receta".

## Stock

Prescribing does not reserve or move stock and emits no event. Stock moves when the prescription is dispensed.

## Stored data

`Prescription.encounterId` and `Prescription.recordedById` are empty for prescriptions written before this (the seed's, for instance).

## Not modeled yet

Dose, frequency and duration; cancelling a prescription; a dispensing screen; the reservation of stock.
