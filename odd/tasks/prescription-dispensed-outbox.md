# Prescription dispensed outbox

Branch: `feature/prescription-dispensed-outbox` · Delivery: ask-on-risk · Estimated scope: over 400 authored lines.
Runner: API Jest, focused script tests, and isolated PostgreSQL/RabbitMQ integration where available.

## Specs

- S1: `PrescriptionDispensed` se emitirá **solo cuando la receta esté completamente dispensada**, no en entregas parciales.
- S2: "guardar `DISPENSED` y un evento pendiente en PostgreSQL **en la misma transacción**. Una entrega parcial o una transacción revertida no crea ese evento."
- S3: "Un publicador separado envía los pendientes a RabbitMQ y los marca como publicados **solo después de confirmar la aceptación y el enrutamiento**. Si RabbitMQ no está disponible, quedan pendientes para reintento."
- S4: "El consumidor usa confirmación manual y procesa cada identificador de evento de forma idempotente. Podrían llegar duplicados".
- S5: "cubrir entregas parciales, finalización, rollback, reintentos, caída del broker y duplicados."
- S6: Preserve existing pharmacy idempotency and access boundaries; do not introduce a clinical HTTP route.

## Tasks

- [ ] T1 (S1, S2, S5, S6): Persist the outbox atomically with completed dispensing; route inline; independently verified, native review pending; commit pending.
- [ ] T2 (S3, S5, S6): Implement reliable publisher and explicit runtime lifecycle; route inline; commit pending.
- [ ] T3 (S4, S5, S6): Implement idempotent consumer and end-to-end verification; route inline; commit pending.

## Log

- L1: "vamos con el siguiente paso"
- L2: Approved design: user said "apruebo el diseño" after the outbox, publisher confirmation/routing, manual acknowledgement and idempotency proposal.
- L3: Pharmacy is not mounted as an HTTP route; preserve the guard. Migration staging may omit the pharmacy ledger while copying later migrations. No source changes yet.
- L4: T1 implemented locally: RED on missing outbox creation; focused Jest 68 passed, API 1580 passed, lint/build passed, and isolated PostgreSQL pharmacy suite passed including injected outbox failure rollback. Independent verification pending; no commit.
- L5: Independent verifier found no defects; added its partial-delivery and failure probes plus PostgreSQL outbox cardinality checks. Focused Jest 70, full API 1582, lint/build and isolated PostgreSQL pharmacy suite passed; cleanup confirmed. Native review remains pending.
