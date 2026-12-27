# Prescriptions

A clinician prescribes medications from an open encounter of a simulated patient, and pharmacy registers the ones written on paper. These are the first steps of the pharmacy rules (`RAYEN_AUTONOMOUS_PLAN.md`, phase F).

## Endpoints

All of them require a clinical role (`ADMIN`, `INSTRUCTOR`, `STUDENT`) and work on simulated patients only. A real or missing patient answers 404 `PATIENT_NOT_FOUND`.

| Route                                                                | Result                                                                                                                                                                                                                                                          |
| -------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /medications`                                                   | The medications that can be prescribed (`id`, `code`, `name`, `strength`, `form`, `activePrinciple`), by name and strength: the active ones, never a supply. The catalog is data: the seed loads it, and `/articles` manages it (`docs/pharmacy-inventory.md`). |
| `GET /medications/depleted`                                          | The depleted medications (see Stock), by name: the logistic alert.                                                                                                                                                                                              |
| `GET /patients/:patientId/prescriptions?page=`                       | The prescriptions of the patient, newest first, 20 a page, each with its items.                                                                                                                                                                                 |
| `POST /patients/:patientId/prescriptions`                            | Creates an `ISSUED` prescription, records who wrote it and reserves stock.                                                                                                                                                                                      |
| `POST /patients/:patientId/prescriptions/paper`                      | Registers one written on paper (see Paper prescriptions) and reserves stock like the one above.                                                                                                                                                                 |
| `POST /patients/:patientId/prescriptions/:prescriptionId/cancel`     | Cancels an `ISSUED` prescription and frees its reservation. Body `{}`.                                                                                                                                                                                          |
| `POST /patients/:patientId/prescriptions/:prescriptionId/dispatches` | Delivers what is due of the prescription (see Dispatching) and answers it with its deliveries.                                                                                                                                                                  |

```json
{
  "encounterId": "<open encounter of the patient>",
  "type": "CHRONIC",
  "validUntil": "2027-03-31",
  "items": [
    {
      "medicationId": "<from GET /medications>",
      "posology": {
        "dose": 0.5,
        "every": 12,
        "everyUnit": "HOUR",
        "duration": 30,
        "durationUnit": "DAY"
      },
      "instructions": "Con las comidas"
    }
  ]
}
```

`type` and `validUntil` are optional (see Type and validity). Each item takes a `posology` (see Posology) or a `quantity`; both only with `TIMES`.

| Refusal                                                                                                                                                                                                                                                  | Answer                        |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------- |
| No items, more than 10, an unknown medication, a supply or deactivated one, a medication twice, a quantity that is not a whole number from 1 to 1000                                                                                                     | 400 `VALIDATION_FAILED`       |
| The patient has no encounter with that id                                                                                                                                                                                                                | 404 `ENCOUNTER_NOT_FOUND`     |
| The encounter is completed                                                                                                                                                                                                                               | 409 `ENCOUNTER_COMPLETED`     |
| Cancelling a prescription the patient does not have                                                                                                                                                                                                      | 404 `PRESCRIPTION_NOT_FOUND`  |
| Cancelling one that is not issued                                                                                                                                                                                                                        | 409 `PRESCRIPTION_NOT_ISSUED` |
| A medication of the prescription is depleted (see Stock)                                                                                                                                                                                                 | 409 `MEDICATION_DEPLETED`     |
| An unknown type, a `validUntil` that is not a day from today to 365 days ahead, or a `null`                                                                                                                                                              | 400 `VALIDATION_FAILED`       |
| On a paper prescription: a `date` outside its limits, a diagnosis that is neither a code of the catalog nor a text of 1 to 200 characters (or both), both or neither of `encounterId` and `origin`, or a `validUntil` past or over 365 days after `date` | 400 `VALIDATION_FAILED`       |
| An item with neither `quantity` nor `posology`, or with both and not `TIMES`, a posology out of its limits or over 1000 units, or blank or too long `instructions`                                                                                       | 400 `VALIDATION_FAILED`       |
| Cancelling an expired prescription                                                                                                                                                                                                                       | 409 `PRESCRIPTION_EXPIRED`    |
| The patient is passive                                                                                                                                                                                                                                   | 409 `PATIENT_PASSIVE`         |

The limits of 10 items and 1000 units are assumptions of this simulation.

## Posology

As in RAYEN, what is prescribed is a dose, how often ("cada") and for how long ("por"), and the units to hand over are computed from it.

| Field          | Takes                                                  |
| -------------- | ------------------------------------------------------ |
| `dose`         | Units each time, 0.01 to 1000, with up to two decimals |
| `every`        | A whole number from 1 to 1000                          |
| `everyUnit`    | `MINUTE`, `HOUR`, `DAY`, `WEEK` or `MONTH`             |
| `duration`     | A whole number from 1 to 1000                          |
| `durationUnit` | A unit of the list above, or `TIMES` (RAYEN's "Vez")   |

With `TIMES`, for creams, ovules and the like, `duration` is how many applications and there is no `every` or `everyUnit`. Since one tube serves many applications, such an item may also send `quantity`, the units to hand over; without it they are the dose times the applications. On screen this is "Unidades a entregar", which starts at that product.

Otherwise the item's `quantity` is the dose times the number of doses, rounded up to a whole unit; the number of doses is `duration` divided by `every`, rounded up. A week is 7 days and a month 30. The manual gives no formula, so these rules are assumptions. For example, 1 every 8 hours for 7 days is 21 units.

`instructions` ("Indicaciones de uso") is optional free text of up to 500 characters, also on an item prescribed by `quantity`.

An item is answered with `posology` (null when it was prescribed by quantity) and `instructions` (null when there are none).

## Type and validity

A prescription has a `type`, one of RAYEN's, and a `validUntil`: the last day, on the Chile clock, it can be dispensed.

| `type`                   | In RAYEN               | Kind         | Valid for |
| ------------------------ | ---------------------- | ------------ | --------- |
| `MORBIDITY`              | Morbilidad             | Standard     | 30 days   |
| `MATERNAL`               | Maternal               | Standard     | 30 days   |
| `DENTAL`                 | Odontológica           | Standard     | 30 days   |
| `CHRONIC`                | Crónico                | Parcializada | 180 days  |
| `CONTROLLED`             | Controlada             | Parcializada | 180 days  |
| `RESPONSIBLE_PARENTHOOD` | Paternidad Responsable | Parcializada | 180 days  |

A request that names no type gets `MORBIDITY`. Whoever prescribes may choose another `validUntil`, from today to 365 days ahead. The manual gives no number of days: the defaults and the limit are assumptions. A prescription written before types (the seed's, for instance) has `type` and `validUntil` null and never expires.

The day after `validUntil` an issued prescription is expired ("Caducada"). That is worked out when it is read, so no job runs. It is not dispensed, cancelled, closed or rejected, what it held reserved is free again, and what was delivered stays delivered.

## Paper prescriptions

Pharmacy types a prescription written on paper (RAYEN's "Registro de Receta Emitida en Papel"). The body takes `type`, `validUntil` and `items` as above, and:

| Field           | Takes                                                                                 |
| --------------- | ------------------------------------------------------------------------------------- |
| `date`          | The day written on it (`YYYY-MM-DD`), from 365 days ago to today; today when left out |
| `diagnosisCode` | A CIE-10 code of `GET /diagnoses`, or `diagnosisText`: one of the two                 |
| `diagnosisText` | What is written of a diagnosis the catalog does not have, 1 to 200 characters         |
| `encounterId`   | An encounter of the patient, in any state                                             |
| `origin`        | When there is no encounter, where it comes from, up to 200 characters                 |

Exactly one of `encounterId` and `origin` is sent. The validity counts from `date`: by default that of the type, and at most 365 days after it. Its last day cannot be past, so a paper older than the validity of its type needs a later `validUntil` or is refused.

The prescription's `date` is the day on the paper, and `paperRegisteredAt` when it was typed (`null` on one written in an encounter). It is served with `diagnosis` (`code` and `name`) and `origin`, both `null` on one written in an encounter. Everything else follows the rules of any prescription: stock, deliveries, the queue and its endings.

`GET /prescriptions/:id` also answers `encounter`: its `id`, `date` and principal `diagnosis`, or `null`. It is what a copy starts from.

The manual asks a diagnosis for each article; one per prescription, the limits of the date and the 200 characters are assumptions.

## Periodic delivery

A split ("Parcializada") prescription (`CHRONIC`, `CONTROLLED`, `RESPONSIBLE_PARENTHOOD`) is delivered every 30 days. A delivery covers 30 days of the posology, the dose times the doses in them rounded up: 1 every 12 hours is 60 units. An item with no length of time (`TIMES`, or a `quantity` alone), one that fits in one delivery, and a prescription written before this are delivered whole.

- It reserves only the current delivery, so chronic patients do not hold months of stock. The next one is reserved, with what is free, when this one is dispatched, so it is not guaranteed.
- The first delivery is due at once. A dispatch that starts a delivery sets `nextDispatchDate` 30 days later. From that date the next dispatch may deliver one more, however late it comes: a missed month does not accumulate.
- What a dispatch leaves short stays owed. Before the next date only that can be delivered; with nothing owed the dispatch is refused.
- Pharmacy may choose another `nextDispatchDate`, from tomorrow to `validUntil`, with any dispatch that leaves a delivery to come. The last delivery sets none, and takes none.
- A visit with nothing to hand over records no dispatch, so it starts no delivery.
- A calculated date on a day the institutional calendar closes to pharmacy moves to the previous open day (`docs/institutional-calendar.md`).

The manual gives no rules for early or missed deliveries: these are assumptions. The limit of 1000 units stays on the whole item.

Prescriptions are served with `nextDispatchDate` while a delivery is still to come (else `null`), and each item with `deliveryQuantity` (units a delivery takes; `null` when delivered whole) and `dueQuantity` (what can be delivered today).

## Renal problems

"Con problemas renales" (RAYEN's Box manual, page 73) is stored on the prescription: `renalImpairment: true`, off when left out, also on a paper one. It is served with `renalImpairment`, and each item's `medication` with `renalPrecaution`, the mark the article has now (`docs/pharmacy-inventory.md`); `GET /medications` answers it too.

When the patient has renal problems, the screens warn of the marked medications while prescribing, on the sheet and where pharmacy dispatches. The warning never blocks. The manual lists no medications, so none starts marked.

## External prescriptions

"Receta externa" (RAYEN's Box manual, page 73) is one the patient buys outside. `POST /patients/:patientId/prescriptions` takes `external: true`, off when left out; a paper prescription cannot be external.

- It holds no stock, so it takes depleted medications, and no item is split into periodic deliveries.
- Pharmacy never acts on it: it is not in the queue, and `dispatch-options`, dispatching, closing and rejecting answer 409 `PRESCRIPTION_EXTERNAL`.
- It is cancelled and printed like any other, and expires with its validity.

Every prescription is served with `external`. An external one in force has the state `EXTERNAL`; cancelled or expired, `CANCELLED` or `EXPIRED`. The database keeps it written in an encounter, never typed from paper.

## The pharmacy queue

Every prescription has a `number`: correlative, given when it is written, and by date to those that already existed. It also has a `state`, which separates the issued ones by what was delivered and by validity:

| `state`       | In RAYEN      | Means                                     |
| ------------- | ------------- | ----------------------------------------- |
| `TO_DISPATCH` | Por despachar | Issued and valid, nothing delivered       |
| `PARTIAL`     | Pendiente     | Issued and valid, with deliveries         |
| `DISPENSED`   | Despachada    | Everything was delivered                  |
| `CANCELLED`   | Anulada       | Cancelled by a clinician                  |
| `REJECTED`    | Rechazada     | Ended by pharmacy with nothing delivered  |
| `CLOSED`      | Cerrada       | Ended by pharmacy, whatever was delivered |
| `EXPIRED`     | Caducada      | Issued, and its validity is over          |

`GET /prescriptions` lists those of every simulated patient, external ones left out, newest first, 20 a page, each with its `patient`. `GET /prescriptions/:id` opens one with its `dispatches`, or answers 404 `PRESCRIPTION_NOT_FOUND`. The list takes these filters, all optional and combined:

- `patientId`, `number` and `medicationId` (an article of the prescription).
- `state`, repeated for more than one: `?state=TO_DISPATCH&state=PARTIAL`.
- `from` and `to`: days on the Chile clock, both included, with a year from 1000 to 2999.

An unknown parameter or a malformed value answers 400.

## Dispatching

Pharmacy delivers all that is due of a prescription (all that is pending, unless it is delivered by periods), from one warehouse, choosing the lots. It is the only way units leave for a prescription:

```json
{
  "eventId": "<UUID chosen by the client>",
  "warehouseId": "<a warehouse that dispenses>",
  "items": [
    { "itemId": "<item>", "lots": [{ "batchId": "<batch>", "quantity": 10 }] },
    { "itemId": "<item>", "lots": [], "reason": "OUT_OF_STOCK" }
  ],
  "recipient": { "rut": "11.111.111-1", "name": "...", "relationship": "..." },
  "homeDelivery": { "responsible": "...", "at": "2026-12-26T10:00:00-03:00" },
  "nextDispatchDate": "2027-01-28"
}
```

`recipient` (a third party) and `homeDelivery` are optional; each is whole or absent. `pickedUpByPatient: true` says that the patient took it, and goes without the other two; with none of the three, who took it is not known. The screen asks for one of them. So is `nextDispatchDate` (see Periodic delivery). It is all or nothing:

- Every item with something due (all that is pending, unless it is delivered by periods) is delivered up to that, combining any lots of the warehouse, or says why it is delivered short: `OUT_OF_STOCK` ("Sin Stock"), `PATIENT_REFUSES` ("Paciente rechaza fármacos") or `PATIENT_HAS_TREATMENT` ("Paciente aún posee tratamiento"). The rest stays pending and owed, and what was reserved for it stays reserved.
- At least one unit must be delivered. With nothing to deliver the prescription is rejected or closed instead. The manual does not say: it is an assumption.
- Expired and empty lots are not offered, and what is reserved for other prescriptions is not taken.

`GET /prescriptions/:id/dispatch-options` answers what an issued, unexpired prescription can take: the `warehouses` that dispense and, per item, its `pendingQuantity`, its `dueQuantity`, how much of that each warehouse can deliver today (`deliverableByWarehouse`; a dispatch takes from one, so the amounts are not added up) and its `lots` in those warehouses, the first to expire first. On a prescription delivered by periods, while a dispatch made now would leave a delivery to come, `nextDispatch` holds the `date` a dispatch made now would set (`null` past the validity) and the days pharmacy may choose, `from` and `to`; otherwise it is `null`. The dispatch checks everything again.

Each of the `dispatches` of `GET /prescriptions/:id`, oldest first, has `dispensedAt`, `dispensedBy`, `warehouse`, `recipient`, `homeDelivery`, `pickedUpByPatient` (`true`, or `null` when it was not said), `nextDispatchDate` (the one pharmacy chose with it, or `null`), `reversal` (see Undoing a dispatch), its `lines` (item, batch, lot number, expiry, quantity) and its `shortages` (item, reason). A delivery of one item made before dispatches is listed too, without warehouse, receiver or reasons. The future appointments of the patient are those of `GET /patients/:patientId/appointments`.

When every item is complete the prescription becomes `DISPENSED` and the `PrescriptionDispensed` event is stored (`docs/prescription-dispensed-events.md`). `dispensedById` records who delivered; deliveries made before it was recorded, and the seed's, have none.

The client chooses `eventId`: sending the same dispatch again, in any letter case, answers without delivering twice. A lock in Redis keeps one delivery of a prescription at a time.

| Refusal                                                                                                                            | Answer                               |
| ---------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ |
| A malformed body, nothing delivered at all, or a repeated item or lot                                                              | 400 `VALIDATION_FAILED`              |
| The patient has no such prescription                                                                                               | 404 `PRESCRIPTION_NOT_FOUND`         |
| The prescription has no such item                                                                                                  | 404 `PRESCRIPTION_ITEM_NOT_FOUND`    |
| The warehouse does not exist                                                                                                       | 404 `WAREHOUSE_NOT_FOUND`            |
| The warehouse is inactive or only for storage                                                                                      | 409 `WAREHOUSE_NOT_DISPENSING`       |
| A lot the warehouse does not offer for that item                                                                                   | 409 `LOT_NOT_AVAILABLE`              |
| More than is due                                                                                                                   | 409 `DISPENSING_EXCEEDS_PENDING`     |
| An item short of what is due without a reason                                                                                      | 409 `DISPENSING_REASON_REQUIRED`     |
| A reason for an item delivered in full                                                                                             | 409 `DISPENSING_REASON_NOT_EXPECTED` |
| Nothing is due before the next date                                                                                                | 409 `DISPENSING_NOT_DUE`             |
| A `nextDispatchDate` that is not from tomorrow to `validUntil`, or of a prescription delivered at once or with no delivery to come | 400 `VALIDATION_FAILED`              |
| More than a lot holds                                                                                                              | 409 `INSUFFICIENT_STOCK`             |
| The units are reserved for other prescriptions                                                                                     | 409 `STOCK_RESERVED`                 |
| The prescription is not issued                                                                                                     | 409 `PRESCRIPTION_NOT_ISSUED`        |
| The prescription expired (a repeated dispatch made before is still answered)                                                       | 409 `PRESCRIPTION_EXPIRED`           |
| `eventId` was used for a different delivery                                                                                        | 409 `DISPENSING_EVENT_MISMATCH`      |
| Another delivery of the prescription is in progress                                                                                | 409 `DISPENSING_IN_PROGRESS`         |
| The stored history is inconsistent, or stock changed under the dispatch                                                            | 409 `DISPENSING_FAILED`              |
| The patient is passive (a repeated dispatch made before is still answered)                                                         | 409 `PATIENT_PASSIVE`                |
| The lock service is down, or the stock stayed locked too long                                                                      | 503 `DISPENSING_SERVICE_UNAVAILABLE` |

## Undoing a dispatch

`POST /patients/:patientId/prescriptions/:prescriptionId/dispatches/:dispatchId/reversal` with `{ "reason": "..." }` (1 to 500 characters) undoes the latest dispatch that stands, however old, and answers 201 with the prescription as `GET /prescriptions/:id` does. Once it is undone the one before can be undone too. In one transaction, with the locks of a dispatch:

- Its units go back to the same lots, expired or not.
- They are reserved again for the prescription, up to what it is owed and what is free. What was held for a delivery period given back is let go. An expired prescription reserves nothing.
- A `DISPENSED` prescription is `ISSUED` again: to dispatch, pending, or expired if its validity is over.
- The next date and what periodic deliveries released are again those the dispatch found, so a delivery that is undone and not made again does not add to the following one, as a missed month does not. A dispatch made before this was kept leaves both as they are.
- The pending `PrescriptionDispensed` event is deleted (`docs/prescription-dispensed-events.md`).

The dispatch is never deleted: it stays listed with `reversal` (`reason`, `createdAt`, `reversedBy`; `null` on one that stands), kept in `PrescriptionDispensingReversal`, which only takes new rows. What the prescription delivered, its state, the reports of what was delivered and the right to reject leave it out; the article history and the stock balance report show both the exit and the return. Sending the `eventId` of an undone dispatch again delivers nothing: a new delivery takes a new one.

"Modificar" on the screen undoes the dispatch and opens the form with its data. They are two steps: leaving in between keeps it undone. It is not offered once the validity is over. The form keeps the next date the dispatch had left, so correcting a record does not move the schedule. A date that passed meanwhile is not kept: the calculated one is offered, and pharmacy may choose from tomorrow on.

| Refusal                                                       | Answer                               |
| ------------------------------------------------------------- | ------------------------------------ |
| No reason, or a malformed body                                | 400 `VALIDATION_FAILED`              |
| The patient has no such prescription                          | 404 `PRESCRIPTION_NOT_FOUND`         |
| The prescription has no such dispatch                         | 404 `DISPENSING_NOT_FOUND`           |
| It was already undone, also by a request sent twice           | 409 `DISPENSING_ALREADY_REVERSED`    |
| There is a later dispatch that stands                         | 409 `DISPENSING_NOT_LATEST`          |
| The prescription was closed, cancelled or rejected            | 409 `PRESCRIPTION_NOT_ISSUED`        |
| A lot would hold more units than the limit                    | 409 `DISPENSING_STOCK_LIMIT`         |
| The patient is passive                                        | 409 `PATIENT_PASSIVE`                |
| Another delivery of the prescription is in progress           | 409 `DISPENSING_IN_PROGRESS`         |
| The lock service is down, or the stock stayed locked too long | 503 `DISPENSING_SERVICE_UNAVAILABLE` |

The manual describes no undoing of a dispatch: these rules are assumptions.

## Closing and rejecting

`POST /patients/:patientId/prescriptions/:prescriptionId/close` and `.../reject` end an issued, unexpired prescription. Both take `{ "reason": "..." }`, free its reservation, answer the prescription and cannot be undone. `closedAt`, `closedById` and `closureReason` record who, when and why.

- **Closing** works whatever was delivered. The reason has 20 to 500 characters, not counting the spaces around it; RAYEN asks for 20 letters.
- **Rejecting** is for one with nothing delivered, with a reason of 1 to 500 characters. With deliveries it answers 409 `PRESCRIPTION_HAS_DELIVERIES`. The manual does not say this: it is an assumption.

The other refusals are those of cancelling.

## In the app

The sheet lists the prescriptions ("Recetas"), newest first, each with its type and last day ("Crónico · vigente hasta 31-03-2027"); an expired one reads "Caducada" and offers nothing. One typed from paper shows the day on the paper, "Receta en papel, registrada el …", its "Diagnóstico" and, without an encounter, its "Origen". Editing an open encounter of a patient who is not passive shows the "Receta" form: "Receta externa" (off), "Con problemas renales" (off, with the warning under it), "Tipo de receta", "Vigente hasta" (filled with what the type gives), a medication and a quantity per line, "Agregar medicamento", "Quitar" and "Guardar receta". An item with a shortage reads "(sin stock reservado: 10)" and a line with deliveries "(entregadas: 5)". For a split type the form says under each line what a delivery takes ("Se entregan 60 unidades cada 30 días"); the sheet repeats it and shows "Próximo despacho". An issued prescription of a patient who is not passive has "Anular receta", which asks to confirm ("Confirmar anulación"), and, while units are pending, "Entregar": a link to its dispatch screen, the one place to deliver. A rejected or closed prescription shows its "Motivo". One of a patient with renal problems reads "Con problemas renales" and, with a marked medication, "Precaución renal: …", here and on its dispatch screen; the paper registration has the same checkbox, and a copy keeps it. An external one reads "Externa" (or "Anulada", "Caducada") and "Receta externa": it has "Anular receta" and its voucher, and offers no delivery and no labels.

"Farmacia" has the "Despacho" view (`/app/pharmacy?view=dispatch`, and `&prescription=<id>` to open one):

- **Queue**: the prescriptions of every simulated patient with their type and state, 20 a page. Filters: patient (searched by name or RUT), "N.º de receta", "Artículo", "Estado", "Desde" and "Hasta".
- **A prescription**: its items, the previous dispatches with their lots, receivers and shortage reasons, and the patient's next appointments, the nearest 20. One delivered by periods also shows "Próximo despacho" and what each delivery takes; with nothing due it offers no dispatch and reads "Nada que entregar hasta el 24-01-2027." (or "No quedan entregas dentro de la vigencia.").
- **Paper prescription**: "Registrar receta en papel", on the queue, searches an active patient and takes "Fecha de la receta" (today unless changed), type and "Vigente hasta" (counted again when the date or the type changes), the "Diagnóstico" from the catalog, its "Origen" ("Con atención en el sistema" to choose one, or "Sin atención" to write "Origen de la receta") and the medications, as on the sheet. "Registrar receta" saves it and opens it; while it is being sent, the screen's buttons that would leave the registration are disabled. When the answer is lost, the patient's prescriptions with that date are listed, to look at before sending it again. The warning and that list stay while the form is open, whatever is edited or refused afterwards. The catalog is read for each registration, never taken from an earlier one: when it cannot be read, that is said and the form waits for a retry.
- **Copy**: "Copiar receta", on a prescription of a patient who is not passive, opens the same registration filled with its type, diagnosis (of one written in an encounter, the principal one), origin or encounter and items, dated today. It says which lines it could not fill: a medication no longer prescribable, or one prescribed without posology.
- **Dispatch**: a warehouse (chosen already when only one can deliver), the lots with the ones that expire first filled in, a "Motivo" for each item delivered short, for a split prescription the "Próximo despacho" date (filled with the calculated one; only a date pharmacy writes is sent), and optionally "Retira un tercero" and "Entrega a domicilio". "Revisar despacho" shows what will be sent before "Confirmar despacho". A dispatch whose answer was lost stays on screen: confirming again repeats the same event, or "Descartar este envío" drops it. It survives going back to the queue, not changing view or reloading, so check the previous dispatches before sending it anew.
- **Ending**: "Cerrar receta", and "Rechazar receta" while nothing was delivered, each with its reason and a confirmation.

A passive patient's prescription can be read, not dispatched, ended or copied. The "Stock" view lists the depleted medications ("Medicamentos agotados").

## Stock

Prescribing reserves stock in the same transaction. Batch stock is not moved: that happens at dispensing.

Only batches in a warehouse that is active and not storage-only count as stock for reserving, dispensing and the depleted list (`docs/pharmacy-inventory.md`).

An external prescription reserves nothing. Each item of the others reserves the smaller of its quantity (of its current delivery, when delivered by periods) and the free stock of its medication. A medication is depleted when no batch that has not expired has a unit of it: a new prescription naming it is refused and nothing is stored. The list of depleted medications counts a batch whose date is not stored at UTC midnight as no stock; prescribing and dispensing reject it. Free stock is the units in batches that have not expired, minus what `ISSUED` prescriptions that have not expired already hold reserved. A partial shortage, or stock that is all reserved, never refuses the prescription: the item keeps what could be reserved, and stock that arrives later is not reserved for it.

Every item carries `deliveredQuantity`, `reservedQuantity` and `unreservedQuantity`: what is still to be delivered, or of an item delivered by periods what is owed and the delivery to come, and has no stock reserved (0 once the prescription is no longer `ISSUED` or has expired, and then `reservedQuantity` is 0 too).

Dispensing an item may take what it holds reserved plus the free stock. Taking more, into what is reserved for other items, is refused with a conflict and nothing changes. The reservation goes down by what is delivered; on an item delivered by periods it then takes, from free stock, what is left short and the next delivery. When an expiry leaves less stock than is reserved, a holder can still take up to its own reservation: first come, first served.

The batches of the medication are locked while its reservations are read or written, so two prescriptions cannot reserve the same unit.

The plan describes this rule as a `PrescriptionCreated` event. It runs in the prescription's transaction instead: both live in the same database, so no event is emitted and no broker is needed.

The plan's `StockDepleted` alert is that list, computed from the batches when it is read: stock also runs out by expiry, which happens with no operation that could emit an event. Nobody is notified.

## Cancelling

A clinician cancels an `ISSUED`, unexpired prescription whether or not its encounter is still open. Every item's reservation goes to 0, so the stock is free for new prescriptions; older ones with a shortage do not receive it. What was already delivered stays delivered. A cancellation cannot be undone, and dispensing a cancelled prescription is refused. A passive patient's record is frozen, so its prescriptions cannot be cancelled.

`cancelledById` and `cancelledAt` record who cancelled and when.

## Stored data

`Prescription.encounterId` and `Prescription.recordedById` are empty for prescriptions written before this (the seed's, for instance). `PrescriptionItem.reservedQuantity` is 0 for items written before reservations: they hold nothing. An expired prescription keeps its stored reservation, which nothing counts.

## Not modeled yet

A reason for cancelling; a validity that can be extended. A prescription without a type that is never dispensed or ended keeps its stock reserved. So does a typed one of a passive patient, who cannot receive deliveries, until it expires.
