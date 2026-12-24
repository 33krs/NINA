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

Errors: `400` for a body that does not validate (`VALIDATION_FAILED`; `null` is never accepted for a field) or an id that is not a UUID (a plain `BAD_REQUEST`); `404 WAREHOUSE_NOT_FOUND`; `409 WAREHOUSE_CODE_TAKEN`; `409 WAREHOUSE_STOCK_RESERVED`.

### A warehouse that stops dispensing

Deactivating a warehouse or turning it storage-only removes its stock from what can be delivered. The change is refused (`409 WAREHOUSE_STOCK_RESERVED`) when, for a medication it holds, the unexpired stock left in the other dispensing warehouses is smaller than what issued prescriptions hold reserved: the stock was promised to them. Expired or empty stock promises nothing, so it never blocks. Turning a warehouse back on is never refused.

The check and the update run in one transaction that locks the batches of the medications stored in the warehouse, by id, then the warehouse row. Reserving and dispensing lock batches by id and share-lock the warehouse row after them, so a delivery in flight finishes before the change, and one that starts later no longer sees the stock.
