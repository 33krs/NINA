# Pharmacy inventory

Stock is kept in warehouses. This follows the warehouse model of RAYEN's pharmacy module (manual v15.0.0.2), simplified for the simulation.

## Warehouses

A warehouse has a unique `code` (2 to 20 characters: capital letters, digits and hyphens; it never changes), a `name` (1 to 80 characters), `storageOnly` and `isActive`. The migration creates one, `FARMACIA` "Bodega de farmacia" (id `00000000-0000-4000-8000-000000000001`), and moves every existing batch to it. A batch written without a warehouse lands there too.

Only batches in a warehouse that is **active and not storage-only** count as stock: they are what prescribing can reserve, dispensing can deliver, and the depleted list counts. A storage-only warehouse keeps stock without dispensing it.

| Method and path         | Roles                 | Does                                                      |
| ----------------------- | --------------------- | --------------------------------------------------------- |
| `GET /warehouses`       | every clinical role   | Lists all warehouses by name                              |
| `POST /warehouses`      | `ADMIN`, `INSTRUCTOR` | Creates one: `{code, name, storageOnly?}`                 |
| `PATCH /warehouses/:id` | `ADMIN`, `INSTRUCTOR` | Changes `name`, `storageOnly` or `isActive`; at least one |

Errors: `400` for a body that does not validate (`VALIDATION_FAILED`; `null` is never accepted for a field) or an id that is not a UUID (a plain `BAD_REQUEST`); `404 WAREHOUSE_NOT_FOUND`; `409 WAREHOUSE_CODE_TAKEN`; `409 WAREHOUSE_STOCK_RESERVED`; `409 WAREHOUSE_BUSY`.

### A warehouse that stops dispensing

Deactivating a warehouse or turning it storage-only removes its stock from what can be delivered. The change is refused (`409 WAREHOUSE_STOCK_RESERVED`) when, for a medication it holds, the unexpired stock left in the other dispensing warehouses is smaller than what issued, unexpired prescriptions hold reserved: the stock was promised to them. Expired or empty stock promises nothing, so it never blocks. Turning a warehouse back on is never refused.

The check and the update run in one transaction that locks the batches of the medications stored in the warehouse, by id, then the warehouse row. Reserving and dispensing lock batches by id and share-lock the warehouse row after them, so a delivery in flight finishes before the change, and one that starts later no longer sees the stock.

A reception can add a batch to the warehouse while the change waits for the row, and that batch was not in the set the change locked. Once a change that stops the warehouse from dispensing holds the row, it looks for batches it did not lock; if there are any it starts over with them locked. It tries 3 times in total and then answers `409 WAREHOUSE_BUSY`. Renaming a warehouse, or turning it back on, never answers that.

## Articles

The article catalog is the `Medication` table. An article has a unique `code` (2 to 30 characters: capital letters, digits and hyphens; it never changes), a `name` and an `activePrinciple` (1 to 120 characters each), a `kind` and `isActive`. It may also have a [`strength` and a `form`](#strength-and-form), two [stock levels](#stock-levels) and three [marks](#marks).

- `kind` is `MEDICATION` or `SUPPLY`. A medication needs an active principle; a supply may have none. The database checks it, so SQL cannot store a medication whose principle is `NULL` (a blank one is not checked).
- Rows written before this existed, and SQL that names neither column, are active medications.

| Method and path       | Roles                 | Does                                                                                                                                                                                                                                                                                       |
| --------------------- | --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `GET /articles`       | every clinical role   | Lists every article, inactive ones included, by name and strength, with `strength`, `form`, `kind`, `isActive`, `minimumStock`, `criticalStock` and the marks                                                                                                                              |
| `POST /articles`      | `ADMIN`, `INSTRUCTOR` | Creates one: `{code, name, strength?, form?, kind, activePrinciple?, minimumStock?, criticalStock?, renalPrecaution?, sentinel?, controlled?}` (`activePrinciple` is required for a medication)                                                                                            |
| `PATCH /articles/:id` | `ADMIN`, `INSTRUCTOR` | Changes `name`, `strength`, `form`, `activePrinciple`, `kind`, `isActive`, `minimumStock`, `criticalStock` or a mark; at least one. A level, a strength or a form sent as `null` is removed. Turning a supply into a medication needs an active principle in the request or already stored |

Errors: `400` for a body that does not validate, that changes nothing or that would leave the critical stock above the minimum (`VALIDATION_FAILED`; only a stock level, a strength or a form accepts `null`, and only in a `PATCH`), or an id that is not a UUID (a plain `BAD_REQUEST`); `404 ARTICLE_NOT_FOUND`; `409 ARTICLE_CODE_TAKEN`. A `PATCH` that waits more than 5 seconds for the article, held by another change, answers `500` and changes nothing: send it again.

### Strength and form

`Paracetamol 500 mg comprimidos` is stored as the name `Paracetamol`, the strength `500 mg` and the form `comprimidos`, each 1 to 120 characters; the last two are optional and `null` when missing.

Two strengths of one medication share the name, so **a name is never shown alone**. Every answer that names an article carries `name`, `strength` and `form`, and every screen, print and report writes the three together with `articleLabel` (`apps/api/src/common/article-name.ts`, `apps/frontend/src/lib/pharmacy.ts`). Only the catalog table shows them in a column each. Lists go by name and then from the lowest strength, comparing the numbers and not the units (`1 g` goes before `500 mg`). A comma or a point starts the decimals (`0,25 mg` goes before `0,5 mg`), except that points between groups of three digits separate thousands (`600.000 UI`).

Migration `20261231230000_medication_strength` splits a medication only when its whole name is a name without digits, one number with its unit and, at most, a known form. Any other name, such as a combination of two strengths, is left whole for an administrator or instructor to edit.

### Stock levels

An article may have a `minimumStock` and a `criticalStock` (RAYEN's "stock mínimo" and "stock crítico"): whole numbers from 0 to 1,000,000,000, each optional. With both, the critical one is not above the minimum (`400` otherwise; the database checks it too). The [stock view](#screens) compares them with the `available` units of an active article:

| Mark             | When                                           |
| ---------------- | ---------------------------------------------- |
| `Crítico`        | `available` is at or below `criticalStock`     |
| `Bajo el mínimo` | Otherwise, `available` is below `minimumStock` |

A level only warns: it never stops a prescription, a delivery or a movement.

### Marks

Every article has three marks, set by `ADMIN` and `INSTRUCTOR` and all off until someone checks them:

| Field             | On screen        | Used for                                                                                      |
| ----------------- | ---------------- | --------------------------------------------------------------------------------------------- |
| `renalPrecaution` | Precaución renal | Warns when prescribed or dispensed to a patient with renal problems (`docs/prescriptions.md`) |
| `sentinel`        | Centinela        | Recorded for the sentinel medication reports                                                  |
| `controlled`      | Controlado       | Recorded for the controlled medication reports                                                |

No mark stops anything, and the catalog's data ships without them.

### What is prescribed

Only an **active medication** is prescribed: the prescribing catalog (`GET /medications`), the depleted list and `POST /patients/:id/prescriptions` leave out supplies and deactivated articles, and a prescription that names one is refused with `400` (`items has a medication that cannot be prescribed`).

Deactivating an article, or turning it into a supply, never touches what was already issued: those prescriptions keep their reservation and can still be dispensed and cancelled while they are valid, and the stock stays in its warehouse.

## Receptions

A reception brings stock into a warehouse (RAYEN's "Recepción de Artículos"). It has a header and lines, and it is **append-only**: it is never edited or deleted, and a correction is a [movement](#movements) or another reception. The database rejects an `UPDATE` or `DELETE` of either table, like the dispensing ledger.

Header: `warehouseId`, `originType` (`INSTITUTION`, `PATIENT_RETURN`, `OTHER`), `originName` (1 to 120 characters), `originRut` (optional, 1 to 20), `documentType` (`INVOICE`, `DISPATCH_GUIDE`, `RECEIPT`, `NONE`), `documentNumber` (1 to 30; required unless the type is `NONE`), `reason` (`PURCHASE`, `DONATION`, `RETURN`, `LOAN`, `OTHER`) and `eventId`. The manual shows the document types and reasons only in screenshots, so those lists are assumptions of this simulation. The reception also records `receivedById` (the account that sent it), `createdAt` and a correlative `number` (increasing; a reception that rolled back leaves a gap).

Lines (1 to 50): `medicationId` (an active article, a medication or a supply), `lotNumber` (1 to 40), `expirationDate` (a real day, `YYYY-MM-DD`, not before today on the Chile clock), `quantity` (a whole number from 1 to 1,000,000) and `unitPrice` (whole Chilean pesos, 0 to 10,000,000). Two lines may not name the same article, lot and expiry: send the sum.

| Method and path         | Roles               | Does                                                                                                                            |
| ----------------------- | ------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `POST /receptions`      | every clinical role | Receives the lines (201) and answers the reception with its lines and `totalPrice`                                              |
| `GET /receptions?page=` | every clinical role | The receptions newest first, 20 per page: `number`, `createdAt`, warehouse, origin, document, reason, `lineCount`, `totalPrice` |
| `GET /receptions/:id`   | every clinical role | One reception with its lines and who received it                                                                                |

### What a reception does

In one transaction, each line adds its quantity to the batch with the same article, warehouse, lot and expiry (the one with the lowest id, if a lot was ever split), or creates a batch when there is none. A batch cannot go past 1,000,000,000 units (`409 RECEPTION_STOCK_LIMIT`). A storage-only warehouse can receive; an inactive one cannot. A reception that is refused changes nothing.

Refusals: `400` for a body that does not validate, an unknown or inactive warehouse, an unknown or inactive article, or an expiry that has passed; `404 RECEPTION_NOT_FOUND` for an id that is not there; `409 RECEPTION_EVENT_MISMATCH`; `409 RECEPTION_STOCK_LIMIT`.

### Sending it again

`eventId` is chosen by the client. Sending the same one again answers the stored reception (also `201`) and receives nothing more, even if the world changed meanwhile: the rules are not asked again. Sending it with different content is `409 RECEPTION_EVENT_MISMATCH`. The id is a `uuid` column, so one written in upper case is the same event.

### Locks

Always in this order, so a reception cannot deadlock with reserving, dispensing, a movement or a change of warehouse: an advisory lock on the event; an advisory lock per article, sorted (two writers never create the same new lot twice); the batches of those articles in the warehouse, by id (`FOR UPDATE`); and the warehouse row, shared (`FOR SHARE`), whose state is read under that lock.

## Movements

A movement takes units out of lots of one warehouse (RAYEN's "Movimiento de Artículos"). It is **append-only**, like a reception: a mistaken one is [annulled](#annulling-a-movement), not edited.

| `type`          | In RAYEN                          | Destination                               | `reason`                                                    |
| --------------- | --------------------------------- | ----------------------------------------- | ----------------------------------------------------------- |
| `INTERNAL_UNIT` | Despacho a Unidad Interna         | `destinationName`                         | `EXCHANGE`, `DEMONSTRATION`, `REGULAR`, `SWAP` or `OTHER`   |
| `LOAN`          | Préstamo de Artículos             | `destinationName`                         | none                                                        |
| `LOAN_RETURN`   | Devolución de Artículos Prestados | `destinationName`                         | none                                                        |
| `DONATION`      | Traspaso por Donación             | `destinationName`                         | none                                                        |
| `TRANSFER`      | Traspaso por Almacenamiento       | `destinationWarehouseId`, another, active | none                                                        |
| `WASTE`         | Registrar Mermas                  | none                                      | `EXPIRED`, `DAMAGED`, `LOST`, `STOCK_ADJUSTMENT` or `OTHER` |

A field that does not belong to the type is refused. The types and the reasons of an internal unit are those of the manual (pages 52 and 53); it does not show the reasons of a waste, so that list is an assumption.

The rest of the body: `eventId`, `originWarehouseId`, `note` (optional, 1 to 500 characters) and `lines` (1 to 50): `batchId`, a lot of the origin warehouse named once, and `quantity`, a whole number from 1 to 1,000,000. `destinationName` has 1 to 120 characters. The movement also records `recordedById`, `createdAt` and a correlative `number`.

| Method and path                 | Roles                 | Does                                                                                                                                                                                                                                                                                              |
| ------------------------------- | --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /movements`               | every clinical role   | Records it (201) and answers it with its lines and `totalQuantity`                                                                                                                                                                                                                                |
| `GET /movements`                | every clinical role   | Newest first, 20 per page, with `lineCount`, `totalQuantity` and `annulledAt` (`null` when it is not annulled). Filters, together: `page`, `type`, `originWarehouseId`, `destinationWarehouseId`, `medicationId`, `from` and `to` (days on the Chile clock, both included, of years 1000 to 2999) |
| `POST /movements/:id/annulment` | `ADMIN`, `INSTRUCTOR` | Annuls it (201) with a `reason` of 1 to 500 characters and answers it                                                                                                                                                                                                                             |
| `GET /movements/:id`            | every clinical role   | One movement with its lines, who recorded it, and its `annulment`: `null`, or the `reason`, `annulledById` and `createdAt`                                                                                                                                                                        |

### What a movement does

In one transaction, each line lowers its lot. A transfer also adds the units to the lot with the same article, number and expiry in the destination, or creates it: the number and the expiry of a lot never change.

- Any warehouse can be the origin, also an inactive or a storage-only one: what it holds has to be able to leave.
- An expired lot leaves only as a `WASTE` or a `TRANSFER` (`400` otherwise). RAYEN offers expired lots for every type; here one is never delivered, lent or donated.
- A movement cannot leave an article with less deliverable stock than issued prescriptions hold reserved (`409 MOVEMENT_STOCK_RESERVED`), the rule a warehouse that stops dispensing follows. Expired stock, and stock of a warehouse that does not dispense, promises nothing and never blocks. A transfer between two warehouses that dispense moves reserved units freely.

Refusals: `400` for a body that does not validate, a lot that is not in the origin, a destination that does not exist or is inactive, or an expired lot; `404 MOVEMENT_NOT_FOUND`; `409 MOVEMENT_STOCK_SHORT` when a lot has fewer units than asked; `409 MOVEMENT_STOCK_RESERVED`; `409 MOVEMENT_STOCK_LIMIT` when a lot of the destination would pass 1,000,000,000 units; `409 MOVEMENT_EVENT_MISMATCH`. A refused movement changes nothing. An `eventId` sent again behaves as in a reception.

### Annulling a movement

RAYEN edits a saved movement. Here nothing is edited: an annulment gives back what the movement took and is recorded beside it, once, so the movement and its correction both stay.

The units return to the lots they left, and those of a transfer leave the lots they arrived in. It is refused, changing nothing, when:

- those lots no longer have the units (`409 MOVEMENT_STOCK_SHORT`): they were delivered or moved since;
- taking them would leave an article with less deliverable stock than issued prescriptions hold reserved (`409 MOVEMENT_STOCK_RESERVED`);
- a lot would pass 1,000,000,000 units (`409 MOVEMENT_STOCK_LIMIT`);
- it was already annulled (`409 MOVEMENT_ALREADY_ANNULLED`), or it does not exist (`404 MOVEMENT_NOT_FOUND`).

The expiry of a lot does not matter, as nothing is delivered. Sending the `eventId` of an annulled movement again answers it, annulment included, and moves nothing. An annulment locks like a movement, after an advisory lock on the movement.

### Locks of a movement

The order of a reception: the event, the articles, every batch of those articles by id and, once it has them all, the warehouses, shared. Prescribing, dispensing and cancelling a prescription follow it too. A warehouse is never locked along with its batches one by one: a change of that warehouse could hold a batch and wait for it, and both would wait forever.

Prescribing, dispensing and cancelling a prescription also lock the articles before the batches: a transfer can move a lot to a batch that does not exist yet, and whoever waited only for the old batch would find it empty and miss the new one.

A change of warehouse does not lock the articles. If it waits for a transfer to a new lot elsewhere, it does not count that lot and may answer `409 WAREHOUSE_STOCK_RESERVED` when it could go ahead; asking again is enough.

Like a reception, a movement or an annulment that waits more than 5 seconds for these locks answers `500` and changes nothing: send it again, a movement with the same `eventId`.

## Stock

`GET /stock` (every clinical role) answers what each article has, by warehouse and lot. It only reads.

Each entry has the `article` (`id`, `code`, `name`, `strength`, `form`, `kind`, `isActive`, `minimumStock`, `criticalStock`; a level that is not set is `null`), its `batches` and four amounts:

| Field       | Meaning                                                                                                                     |
| ----------- | --------------------------------------------------------------------------------------------------------------------------- |
| `total`     | Every unit in stock, whatever its warehouse or expiry                                                                       |
| `eligible`  | Units that can be delivered: in an active warehouse that is not storage-only, with an expiry that has not passed            |
| `reserved`  | Units that issued, unexpired prescriptions hold reserved. A reservation belongs to the article, not to a lot or a warehouse |
| `available` | `eligible` minus `reserved`, never below 0                                                                                  |

Each batch has `id`, `warehouse` (`id`, `code`, `name`, `isActive`, `storageOnly`), `lotNumber`, `expirationDate` (`YYYY-MM-DD`), `stock`, `expired` (its day is before today on the Chile clock) and `dispensable` (whether its units count in `eligible`). A batch stored with an expiry that is not a calendar day (only SQL can write one) is shown and is not dispensable.

Listed are the active articles, with or without stock, and an inactive one while it has stock or units reserved. Emptied lots are left out. Articles are ordered by name, then strength and form, then code; their batches by warehouse name, expiry and lot. Stock and reservations are read from one snapshot, so a delivery in between is never seen by half. The list is not paginated, like `/articles`.

## Article history

`GET /stock/:medicationId/history` (every clinical role) is the "Bincard" of an article: what entered and left it, with the balance after each line. It only reads, and answers `404 ARTICLE_NOT_FOUND` for an article that does not exist. It also answers for an inactive or emptied article.

| Parameter     | Meaning                                                                                     |
| ------------- | ------------------------------------------------------------------------------------------- |
| `warehouseId` | Only the lots of that warehouse                                                             |
| `lotNumber`   | Only the lots with that number, written exactly (1 to 40 characters)                        |
| `from`, `to`  | First and last day shown, on the Chile clock, both included (`YYYY-MM-DD`, years 1000–2999) |
| `page`        | 20 lines a page                                                                             |

Lines come newest first. Each has `id`, `kind`, `at`, `reference` (`id` and `number`), `movementType`, `warehouse` (`id`, `code`, `name`), `lotNumber`, `expirationDate`, `quantity` (positive entering, negative leaving) and `balance`, the units the chosen lots held after it.

| `kind`      | One line per                                                    | `reference`      |
| ----------- | --------------------------------------------------------------- | ---------------- |
| `RECEPTION` | Reception line                                                  | The reception    |
| `DISPATCH`  | Lot delivered for a prescription item                           | The prescription |
| `REVERSAL`  | Lot returned by an undone dispatch, at the time it was undone   | The prescription |
| `MOVEMENT`  | Movement line; a transfer has one leaving and one arriving      | The movement     |
| `ANNULMENT` | Line of an annulled movement, undone at the time of annulment   | The movement     |
| `OPENING`   | The balance before the first line shown; always the oldest line | `null`           |

`movementType` is set for `MOVEMENT` and `ANNULMENT`. An `OPENING` line has no date, lot or warehouse either; its `quantity` equals its `balance`.

The balances are worked out back from the stock of today, so they agree with `GET /stock`. The units count whether or not they can be delivered: expired and reserved ones too. What no record explains, such as stock stored before receptions existed, is part of the `OPENING` balance; with `from`, that line is the balance at the start of that day. The lots and their records are read from one snapshot. Every record of the article is read to build a page.

## Orders

Pharmacy asks the central warehouse (RAYEN's "Bodega Central") for articles. The central warehouse, played by an `INSTRUCTOR` or `ADMIN` and holding no stock of its own, dispatches or rejects it. Stock goes up only when pharmacy receives what was dispatched.

| Method and path               | Roles                 | Does                                                                                                                                                      |
| ----------------------------- | --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /orders`                | every clinical role   | Creates a new order (201)                                                                                                                                 |
| `GET /orders`                 | every clinical role   | The orders newest first, 20 per page, filtered by `status`, `reason`, `from`, `to`                                                                        |
| `GET /orders/:id`             | every clinical role   | One order with its lines, its warehouse and who created, sent and annulled it; also its dispatched lots, who dispatched or rejected it, and its reception |
| `PUT /orders/:id`             | every clinical role   | Replaces the content of a new order                                                                                                                       |
| `POST /orders/:id/submission` | every clinical role   | Sends a new order: it then waits for its dispatch (201)                                                                                                   |
| `POST /orders/:id/annulment`  | every clinical role   | Annuls a new or waiting order: `{version, reason, note?}` (201). The annulment is not reverted                                                            |
| `POST /orders/:id/dispatch`   | `ADMIN`, `INSTRUCTOR` | Records what is sent for a waiting order: `{version, lines}` (201)                                                                                        |
| `POST /orders/:id/rejection`  | `ADMIN`, `INSTRUCTOR` | Refuses a waiting order: `{version, reason}`, a reason of 1 to 500 characters (201)                                                                       |
| `POST /orders/:id/reception`  | every clinical role   | Receives a dispatched order: `{version, documentType, documentNumber?, reason}` (201)                                                                     |

The content of an order is `{reason, warehouseId, articleKind, priority, note?, lines}`, and each line `{medicationId, quantity}`: 1 to 200 articles, each once, with 1 to 1,000,000 units. The warehouse must be active, and every article an active one of `articleKind`. `POST` also takes an `eventId` (a uuid).

| Field               | Values                                                                                                                                                                                                                            |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `reason`            | `MONTHLY` (Pedido mensual), `OVER_CONSUMPTION` (Sobre consumo), `OTHER`                                                                                                                                                           |
| `priority`          | `NORMAL`, `URGENT`                                                                                                                                                                                                                |
| `status`            | `NEW` (Nueva), `AWAITING_DISPATCH` (En espera despacho), `ANNULLED` (Anulada), `DISPATCHED` (Despacho completado), `PARTIALLY_DISPATCHED` (Despacho parcial), `REJECTED` (Solicitud rechazada), `RECEIVED` (Recepción completada) |
| reason of annulment | `STAFF_DECISION`, `WITHDRAWN_BY_MINISTRY`, `ARTICLE_REPLACED`, `CONVERSION_FACTOR_CHANGED`, `TYPING_ERROR`, `ORDER_CLOSED`, `OTHER`                                                                                               |

### Changing an order

Every change names the `version` of the order it was made over. The change raises it by one.

- Sending the same change again answers the order as it left it, and changes nothing.
- A change over an older version is refused with `ORDER_CHANGED` (409).
- A change the state does not allow is refused with `ORDER_NOT_EDITABLE` (409): only a new order is replaced or sent, only a waiting one is dispatched or rejected, only a dispatched one is received, and a rejected, received or annulled one takes no change.
- `POST /orders` with an `eventId` already used creates nothing. It answers that order while the order still holds what is sent, and is otherwise refused with `ORDER_EVENT_MISMATCH` (409), also when someone edited it since.

### Dispatch and reception

A dispatch has 1 to 400 lines `{medicationId, lotNumber, expirationDate, quantity, unitPrice}`, limited as in a reception, never repeating an article, lot and expiry. Each names an article the order asks for and an unexpired lot; the quantity may be below or above the one asked. An order is dispatched once, and is `PARTIALLY_DISPATCHED` when an article gets fewer units than asked, or none.

While the warehouse or any article of an order is inactive it is neither sent nor dispatched (`409 ORDER_INACTIVE_CONTENT`); it can still be annulled or rejected.

A reception of an order takes its lines from the dispatch, into the order's warehouse, with `originType` `INSTITUTION` and `originName` "Bodega Central". It is a reception like any other, listed under `/receptions` and in the article history. What was dispatched is received even if the warehouse or an article was deactivated since, or a lot expired on the way; expired units are never delivered. It can still be refused with `RECEPTION_STOCK_LIMIT`.

### Obtaining an order

The screen proposes lines like RAYEN's "Obtener pedido": the active articles of the chosen type with fewer `available` units than their `minimumStock`, each for the difference. Orders already on the way are not taken off.

## Reports

| Report                                            | Says                                                                                        | Filters           |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------- | ----------------- |
| Artículos bajo stock crítico                      | Active articles with no more units available than their critical stock                      | warehouse         |
| Artículos bajo stock mínimo                       | Active articles with fewer units available than their minimum, the critical ones included   | warehouse         |
| Artículos despachados de recetas                  | Units delivered from prescriptions of each article, and on how many prescriptions           | period            |
| Informe por tipos de movimiento                   | Every line of the movements, by type, annulled ones marked                                  | period, type      |
| Informe de recetas pendientes                     | Each article still to deliver of the partly dispatched prescriptions, oldest first          |                   |
| Consumo v/s stock actual                          | Units delivered on prescriptions plus units sent to internal units, against available stock | period            |
| Movimiento y saldo de artículos                   | Units held before the period, what entered and left, and units held after it                | period, warehouse |
| Stock a final de mes                              | Units held of each article at the end of the month; today's while it lasts                  | month, warehouse  |
| Consolidado de recetas valorizadas                | What was delivered on each prescription and what it is worth, with a total                  | period            |
| Recetas despachadas por horario                   | Dispatches, prescriptions and units of each hour of the day                                 | period            |
| Informe de recetas ingresadas administrativamente | Prescriptions typed from paper, with who typed each one                                     | period            |

The two stock reports can be of one warehouse. They then judge the units it
holds that have not expired, whatever its kind: reservations are of an article,
not of a warehouse, so none is taken off.

A period is first and last day on the Chile clock, both included, at most 366
days; it starts as the month so far. An annulled movement consumed nothing.
Every active article is listed in the consumption report, and an inactive one
only if it was consumed.

### Balances

The balance and month-end reports count the units physically held, expired ones
included, and work them out back from the stock of today, as the
[Bincard](#article-history) does, so a period up to today closes with the current
stock. A transfer between warehouses is neither an entry nor an exit unless one
warehouse is chosen. An annulment counts when it was made. Every active article
is listed, and an inactive one while it had units or changes.

### Values and dates

A lot (article, lot number and expiry, in any warehouse) costs the weighted
average price of all its receptions, so a later reception changes what an earlier
delivery of it is worth. Units of a lot with no reception are listed as "Unidades
sin precio" and are never valued at $0; the demonstration data has no
receptions.

The valued and hourly reports go by the day of the dispatch; the paper report by
the day the prescription was typed in, not the date written on it.

### Patients

| Report                                         | Says                                                                                                  | Filters |
| ---------------------------------------------- | ----------------------------------------------------------------------------------------------------- | ------- |
| Informe GES pacientes crónicos                 | Each active chronic [GES](health-problems.md) guarantee, with the last time the patient took anything |         |
| Monitoreo de medicamentos centinela            | Each delivery of a sentinel medication, with the patient, their age and the diagnosis                 | period  |
| Pacientes que retiran centinelas y controlados | Times and units each patient took of each sentinel or controlled medication                           | period  |
| Recetas por grupo etario y diagnóstico         | Prescriptions and patients of each age group and diagnosis                                            | period  |

- Chronic GES problems are those of diabetes, hypertension and hypothyroidism:
  the pneumonia is acute and depression is left out. Passive patients are not
  listed. These are assumptions.
- "Sentinel" and "controlled" are the [marks](#marks) the article has now. No
  article of the demonstration data is marked, so those two reports start empty.
- The age groups are 0 to 9, 10 to 19, 20 to 64 and 65 or more, at the date of
  the prescription. Annulled and rejected prescriptions are not counted; one with
  nothing to say what it was for reads "Sin diagnóstico".
- The two medication reports go by the day of delivery, the last one by the date
  of the prescription.

### Routes

The API answers these to every clinical role, because no list gives them whole.
The month-end report is the balance of the month asked.

| Route                             | Takes                        | Answers                                                                                        |
| --------------------------------- | ---------------------------- | ---------------------------------------------------------------------------------------------- |
| `GET /reports/dispatched`         | `from`, `to`                 | For each article: `medication`, `quantity` and `prescriptions`                                 |
| `GET /reports/movements`          | `from`, `to`, `type?`        | For each movement line: its movement, article, lot and `quantity`                              |
| `GET /reports/balance`            | `from`, `to`, `warehouseId?` | For each article: `medication`, `opening`, `entries`, `exits` and `closing`                    |
| `GET /reports/valued`             | `from`, `to`                 | For each prescription: `number`, `patient`, `units`, `value`, `unpricedUnits`                  |
| `GET /reports/hourly`             | `from`, `to`                 | For each `hour` (0 to 23): `dispensings`, `prescriptions` and `units`                          |
| `GET /reports/paper`              | `from`, `to`                 | Each prescription typed from paper: patient, type, origin, diagnosis, state                    |
| `GET /reports/ges`                |                              | For each patient and guarantee: `age`, `gesProblem`, `startedOn`, `lastDispensedAt`            |
| `GET /reports/sentinel`           | `from`, `to`                 | For each delivery and medication: `patient`, `age`, `units`, `prescriptionNumber`, `diagnosis` |
| `GET /reports/monitored-patients` | `from`, `to`                 | For each patient and medication: `retrievals`, `units`, `lastDispensedAt`                      |
| `GET /reports/age-diagnosis`      | `from`, `to`                 | For each age group and diagnosis: `fromAge`, `toAge`, `prescriptions`, `patients`              |

## Printing

Printing is the browser's print, which also makes the PDF. The sheet takes the
place of the page, and every page says that it is a simulation and not an
official record.

| Printed              | From                                   |
| -------------------- | -------------------------------------- |
| Reception            | the detail of a reception              |
| Movement             | the detail of a movement               |
| Order request        | the detail of an order, in any state   |
| Dispatch guide       | the detail of a dispatched order       |
| Prescription voucher | the patient's sheet and the dispatch   |
| Prescription labels  | the same places, one label per article |
| Dispatch sheet       | each delivery in the dispatch history  |

A voucher, labels and a dispatch sheet identify a foreigner without RUN by the
document and its country.

A dispatch sheet is one delivery: the lots handed over, who delivered and who
took them, what was left out and why, the next date, and a line to sign for each
of the two. One that was undone says so in large letters, with its reason.

A report prints from its screen under its name and filters, across the page
when it has more than eight columns.

A reception and a dispatch guide take the price of a line as net and add IVA
19%, rounded to pesos; the screens show the sum of the lines. An annulled
movement, an order that is not sent, annulled or rejected, and a prescription
that is annulled, rejected, closed or expired say so in large letters, with the
reason where the record has one. A periodic article of a prescription also says
what each delivery takes.

## Export

"Exportar CSV" downloads every line of what is on screen, all its pages, under
the current filters. The file opens in Excel set up for Chile: semicolons as
separator, UTF-8 with a byte order mark, numbers bare and dates as
day-month-year. Text that a spreadsheet would run as a formula is kept as text
with a leading apostrophe. The reports and the history of an article are
exported this way.

## Screens

The "Farmacia" page (`/app/pharmacy`) has nine views, chosen in the query (`?view=`) because the API serves only listed pages. Every clinical role can open them.

| View                     | Address                         | Does                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ------------------------ | ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Stock                    | `/app/pharmacy`                 | The depleted medications, and the stock of every article by warehouse and lot, with a search by name, strength, form or code. Marks the articles that are `Crítico` or `Bajo el mínimo`, and can show only those                                                                                                                                                                                                                   |
| Despacho                 | `/app/pharmacy?view=dispatch`   | The queue of prescriptions and the dispatch of one (`docs/prescriptions.md`)                                                                                                                                                                                                                                                                                                                                                       |
| Pedidos                  | `/app/pharmacy?view=orders`     | Lists the orders to the central warehouse with their filters, opens one, and creates one, proposing what is under its minimum. A new order is edited and sent; a new or waiting one is annulled with a reason. `ADMIN` and `INSTRUCTOR` dispatch a waiting one lot by lot, after a summary to confirm, or reject it; a dispatched one is received into its warehouse, with the dispatched lines and the chosen document and reason |
| Recepciones              | `/app/pharmacy?view=receptions` | Lists and opens receptions, and registers one: general data, article lines, then a summary to confirm                                                                                                                                                                                                                                                                                                                              |
| Movimientos              | `/app/pharmacy?view=movements`  | Lists the lots that expired or expire within 90 days, and the movements with their filters and detail, and records one: general data, lots of the origin warehouse, then a summary to confirm. `ADMIN` and `INSTRUCTOR` also annul one from its detail                                                                                                                                                                             |
| Historial                | `/app/pharmacy?view=history`    | The history of one article, filtered by warehouse, lot and dates, each dispatch line linking to its prescription. Each article of the stock view links to its own                                                                                                                                                                                                                                                                  |
| Informes                 | `/app/pharmacy?view=reports`    | The pharmacy reports, each shown, exported and printed with its filters (see Reports)                                                                                                                                                                                                                                                                                                                                              |
| Calendario Institucional | `/app/pharmacy?view=calendar`   | The blocked days and the deliveries of each day; `ADMIN` and `INSTRUCTOR` block and unblock (`docs/institutional-calendar.md`)                                                                                                                                                                                                                                                                                                     |
| Catálogo y bodegas       | `/app/pharmacy?view=catalog`    | Lists articles and warehouses. `ADMIN` and `INSTRUCTOR` also create, edit and deactivate them, and set the stock levels and marks of an article; a `STUDENT` only reads                                                                                                                                                                                                                                                            |

The reception and movement forms repeat the `eventId` when the same data is sent again, so one whose answer was lost is not recorded twice. Closing the form keeps it. Changing view or reloading loads the page again and forgets it, so check the list before sending it again.

A movement left unconfirmed cannot be edited: the view asks to send it again as it was, or to discard it, before another one. By then its lots may hold fewer units, and typing it anew would record a second movement. A date filter with a year outside 1000–2999 is not applied, and the screen says so.

The expiry alert is worked out on the screen from `GET /stock`: every lot with stock whose day, on the Chile clock, is past or at most 90 days ahead, in any warehouse. The movement form offers the lots of the origin warehouse that the type can take (an expired one, marked, only for a waste or a transfer) and lowers a quantity above what the lot has.
