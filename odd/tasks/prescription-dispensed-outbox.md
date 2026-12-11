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
- S7: "bien, vamos con esos fixes ahora": fix review follow-ups R3-001/R3-002 (child processes must keep the CA/TLS settings needed for private-CA AMQPS) and R3-003 (rejected events must not vanish without an observable signal; publisher and consumer must agree on what is valid).

## Tasks

- [x] T1 (S1, S2, S5, S6): Persist the outbox atomically with completed dispensing; route inline; independently verified, native review approved and acknowledged; commit a3b26f5.
- [x] T2 (S3, S5, S6): Implement reliable publisher and explicit runtime lifecycle; route inline; native review review-61d12b85f1151e52 approved and acknowledged; commits 7ebd6d1, d55b2c6, 41e1d79.
- [x] T3 (S4, S5, S6): Implement idempotent consumer and end-to-end verification; route inline; native review review-61d12b85f1151e52 approved and acknowledged; commits 7ebd6d1, d55b2c6, 41e1d79.
- [x] T4 (S7, S5, S6): Forward TLS trust settings to child processes, report rejected events, and share the event identity check; route inline; commit 50a8dfa; native assess medium/under_budget, review not run.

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
- L13: Local work-unit commit 7ebd6d1. Native review consent pending for lineage review-4326963bbaa4eaa2; no push or PR. Real broker integration is manual and not yet a CI test.
- L14: Native review found R1–R4; correction d55b2c6 passed all original criteria and local 1610-test suite, lint/build, real queue-routing and PostgreSQL/RabbitMQ outage-recovery proofs. Targeted validator rejected it for TV-001: publishing directly to the pharmacy queue stops delivery to other subscribers of the previous exchange. Lineage review-4326963bbaa4eaa2 is escalated; no approval or publication. Read-only repair preflight offered a rejected-validator terminal disposition requiring explicit maintainer authorization. Recovery must not be inferred.
- L15: User provided exact maintainer authorization; native repair disposition committed for review-4326963bbaa4eaa2. This releases authority only; the rejected verdict and lack of delivery approval remain. A new correction must preserve pharmacy queue delivery and prior exchange subscribers.
- L16: Commit 41e1d79 requires confirmed delivery to the pharmacy queue before a second confirmed publication to the original exchange. Independent targeted probes found no blockers; unit suite 1614 passed, lint/build passed, and real isolated RabbitMQ dual-queue plus PostgreSQL/RabbitMQ outage-recovery proofs passed. Duplicate copies remain possible. New review review-247fc6fb940644aa awaits candidate-specific consent; no push or PR.
- L17: 2026-12-11. Lineage review-247fc6fb940644aa was never created because consent was pending. A fresh preflight for committed range a3b26f5..41e1d79 created review-61d12b85f1151e52 (lenses risk, resilience, reliability; untracked files excluded). The user replied "granted". The review was approved without blockers, and the exact acknowledgement burned its authority. The reviewed boundary is now 41e1d79. Non-blocking follow-ups:
  - R1-001: confirm amqplib 2.x provenance and run npm audit before release.
  - R3-001/R3-002: child processes receive only the URL variables, which drops CA/TLS settings such as NODE_EXTRA_CA_CERTS needed for private-CA AMQPS.
  - R3-003: rejected malformed or conflicting events are discarded silently with no dead-letter exchange, and the consumer validates more strictly than the publisher.
  - R3-004: the consumer-stopped and cancellation paths are untested.
  The roadmap asks for NestJS Microservices, but amqplib is used directly to get publisher confirms and mandatory returns. The amqplib dependency is recorded in apps/api/package.json, but this choice has not been explicitly confirmed by the user. Push and PR remain the user's decision.
- L18: 2026-12-11. User: "bien, vamos con esos fixes ahora". The child-process environment now forwards NODE_EXTRA_CA_CERTS, SSL_CERT_FILE and SSL_CERT_DIR when set. NODE_OPTIONS and any other parent variable stay excluded. The consumer reports rejected events through IPC, and the supervisor logs `PrescriptionDispensed rejected`. Publisher and consumer now share isValidDispensedEvent. A dead-letter exchange was not added: it would change the queue declaration arguments, and the outbox row already keeps the event in PostgreSQL. Evidence: RED was observed for 6 focused suites. GREEN: focused 26/26, full API 1646 passed and 3 skipped, lint, build and prettier all passed. The real-broker proof was not rerun because routing and confirmations are unchanged.
- L19: Work-unit commit 50a8dfa. Risk: none. The environment change forwards only non-secret CA path settings; NODE_OPTIONS and credentials stay contained, and tests pin both behaviors. Native assess for 41e1d79..50a8dfa returned medium/under_budget, so review_due is false. The reviewed boundary stays at 41e1d79 until a high-risk commit or an explicit review request. Remaining follow-ups: R1-001 (amqplib provenance and npm audit), R3-004 (untested consumer-stopped and cancellation paths), and an optional dead-letter exchange. Push and PR remain the user's decision.
