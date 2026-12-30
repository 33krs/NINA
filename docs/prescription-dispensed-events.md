# Prescription dispensed events

When a prescription becomes fully dispensed, the API stores a pending event in the same PostgreSQL transaction. Partial deliveries and exact replays do not create another event. Existing prescriptions are not backfilled.

Undoing the dispatch that completed a prescription (`docs/prescriptions.md`) deletes its event while it is not marked as published, waiting first for a publication of it in progress. One already published is not withdrawn, and no event says that the dispatch was undone: a consumer that needs to know reads the prescription. Completing it again creates a new event, with its own ID.

## Run locally

1. Apply the API migrations to the intended PostgreSQL database and build the API.
2. Set `DATABASE_URL` and `RABBITMQ_URL` explicitly in the environment. Use dedicated credentials. Plain AMQP is accepted only for loopback; remote brokers require AMQPS. The publisher and consumer child processes receive only these URLs plus the TLS trust settings `NODE_EXTRA_CA_CERTS`, `SSL_CERT_FILE` and `SSL_CERT_DIR` when set, so a broker or database behind a private CA keeps working.
3. Start `npm --workspace @nina/api run outbox:consumer` and `npm --workspace @nina/api run outbox:publisher` as separate processes. They are not started by the HTTPS API.

The consumer declares the durable `nina.prescription-dispensed.v1` queue. The publisher first targets that queue through RabbitMQ's default exchange; until the queue exists, mandatory publication is rejected and the outbox row remains pending, even if unrelated queues exist. After that confirmation it also publishes to the `nina.pharmacy` direct exchange with routing key `PrescriptionDispensed`, preserving delivery to other bound subscribers. The exchange publication is non-mandatory: subscribers must have their own queues bound before publication to receive a copy. The outbox row is marked published only after both broker confirmations; retries can duplicate either copy. The consumer requests a 10-second heartbeat by default and preserves an explicitly configured heartbeat.

## Design decision: amqplib instead of NestJS Microservices

The roadmap (step 9) suggests NestJS Microservices with RabbitMQ. The publisher uses `amqplib` directly instead, decided on 2026-12-11.

- **Why:** an event may be marked published only after RabbitMQ confirms that it **accepted and routed** it. `amqplib` provides both: publisher confirms on a dedicated confirm channel, and a `mandatory` publication whose return reveals an unroutable message, which then stays pending in the outbox. The NestJS RabbitMQ client documents publisher confirms for `emit()`, but not `mandatory` publication or returned messages, so it could report success for an event that reached no queue.
- **Trade-off:** the project owns the AMQP setup that the framework would otherwise hide: channels, confirmations, the child-process deadline and the consumer supervisor. Tests and the isolated broker proofs pin that behavior.
- **Revisit when:** the NestJS RabbitMQ transport or the `@nestjs/outbox` package documents routing confirmation for unroutable messages. Evaluate that migration as a separate change that keeps the same guarantees.

## Delivery and operations

- Each event carries a stable event ID, prescription ID, type and version. It does not carry patient or medication details.
- The design retries for **at-least-once delivery** while PostgreSQL and the broker retain their durable state. A process can fail after the broker accepts a message but before PostgreSQL records publication. The inbox stores event IDs durably to avoid processing the same event twice; conflicting duplicates are rejected.
- The consumer uses manual acknowledgements. Malformed messages and conflicting duplicates are rejected without requeue and logged as `PrescriptionDispensed rejected`; the queue has no dead-letter exchange, so the outbox row in PostgreSQL remains the record for investigation or republication. Publisher and consumer share one event identity check, so the publisher refuses an event the consumer would reject and leaves it pending. Transient database failures are requeued and cause a consumer reconnect. The generic `PrescriptionDispensed received` and `PrescriptionDispensed rejected` logs are best-effort, not a durable audit trail.
- The publisher and consumer require a running PostgreSQL database. A broker outage leaves unsent outbox rows pending for retry. Monitor pending rows and process health; neither process is installed as a service by this project.
- Broker credentials and database URLs are secrets. Keep them out of source control and logs. Loopback binding does not replace RabbitMQ authentication or protect against other local processes.

## Verification

Run API unit tests and `npm --workspace @nina/api run test:pharmacy:dispensing:postgres` for isolated PostgreSQL checks. RabbitMQ and full publisher/consumer recovery also require a real broker integration check; those checks are not yet part of CI.
