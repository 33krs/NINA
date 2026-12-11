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

- [x] T1 (S1, S2, S5, S6): Persist the outbox atomically with completed dispensing; route inline; independently verified, native review approved and acknowledged; commit a3b26f5.
- [ ] T2 (S3, S5, S6): Implement reliable publisher and explicit runtime lifecycle; route inline; native review pending; shared work-unit commit pending.
- [ ] T3 (S4, S5, S6): Implement idempotent consumer and end-to-end verification; route inline; native review pending; shared work-unit commit pending.

## Log

- L1: "vamos con el siguiente paso"
- L2: Approved design: user said "apruebo el diseño" after the outbox, publisher confirmation/routing, manual acknowledgement and idempotency proposal.
- L3: Pharmacy is not mounted as an HTTP route; preserve the guard. Migration staging may omit the pharmacy ledger while copying later migrations. No source changes yet.
- L4: T1 implemented locally: RED on missing outbox creation; focused Jest 68 passed, API 1580 passed, lint/build passed, and isolated PostgreSQL pharmacy suite passed including injected outbox failure rollback. Independent verification pending; no commit.
- L5: Independent verifier found no defects; added its partial-delivery and failure probes plus PostgreSQL outbox cardinality checks. Focused Jest 70, full API 1582, lint/build and isolated PostgreSQL pharmacy suite passed; cleanup confirmed. Native review remains pending.
- L6: Local work-unit commit a3b26f5; native review consent pending for lineage review-dd453c3024e387b7. Publisher and consumer remain unimplemented.
- L7: Native review review-dd453c3024e387b7 approved without findings; exact acknowledgement burned authority. T2 needs an AMQP client dependency not available in the offline npm cache; external registry access requires user authorization.
- L8: User authorized anonymous npm registry access. Installed amqplib and its types without lifecycle scripts. T2 started with row-locked outbox dispatch and confirmation/mandatory-return tests; runtime integration and real broker verification remain pending.
- L9: Independent verifier found an unbounded AMQP lifecycle. Added a disposable child with a hard deadline; targeted recheck confirmed all four stalled stages terminate. Initial isolated RabbitMQ container exited before readiness; cleanup completed, real broker verification remains pending. Continue independent consumer work without claiming end-to-end proof.
- L10: Diagnosed RabbitMQ temporary-volume ownership and readiness sequencing. With UID/GID 100:101 and port-connectivity readiness, isolated RabbitMQ proof passed for mandatory unroutable rejection and confirmed routed delivery; owned container and temporary credentials were removed. Full PostgreSQL-to-broker-to-consumer proof remains pending.
- L11: Full isolated PostgreSQL/RabbitMQ proof passed: an unroutable event stayed pending, then reached the consumer; a second remained pending during broker outage and was delivered after restart. The first attempt used a Docker-assigned host port that changed on restart; a focused probe confirmed this test-fixture issue and the successful repeat used a stable loopback port. Owned resources cleaned.
- L12: API suite 61/61 suites and 1607/1607 tests passed; lint, build and diff check passed. Independent source review found no defects; targeted mock-only probes passed independently, while the PostgreSQL concurrency test was source-inspected rather than independently rerun. Publisher and consumer share one cohesive delivery unit because each is needed for the end-to-end behavior; its authored size exceeds the 400-line heuristic. Native review pending.
