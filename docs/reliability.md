# Messaging reliability, idempotency, and crash recovery

## Guarantees

| Path | Guarantee | Mechanism |
| --- | --- | --- |
| Business write → event | **No lost events.** An event exists iff its business change committed | Transactional outbox row in the same DB transaction |
| Outbox → broker | **At-least-once**, stable `eventId` | Relay publishes with RabbitMQ publisher confirms; marks published only after the confirm |
| Broker → consumer | **At-least-once**, effectively-once side effects | Per-consumer durable queue; manual ack after the side effect; consumer checkpoint per `eventId` |
| Failing consumer | **Bounded retries**, then parked | TTL delay queues (1s, 5s, 30s, 2m) → DLQ after `maxAttempts` |
| Invalid/poison message | **Never loops**, never crashes the consumer | Envelope + zod contract validation → straight to DLQ |
| Notification delivery | **No concurrent double-send**; redelivery of a sent row is a no-op | Atomic delivery lease (`deliveryLockedUntil`) + `SENT` short-circuit |
| Incident creation API | Duplicate requests return the original response | Redis idempotency keyed by `(org, user, key)` + in-progress lock |
| Status transitions | No lost update under concurrency | Compare-and-set `UPDATE … WHERE status = <observed>` |
| Broker restart | Producers and consumers recover automatically | Client reconnect with jittered backoff; topology/consumers replayed from setup hooks |

## Transactional outbox

```mermaid
sequenceDiagram
  participant API as incident-service
  participant DB as PostgreSQL (incident schema)
  participant Relay as OutboxRelay
  participant MQ as RabbitMQ
  participant C as Consumer (analytics/audit/ai)
  API->>DB: BEGIN; INSERT Incident; INSERT Activity; INSERT OutboxEvent(id=eventId); COMMIT
  API->>Relay: kick() (low latency; polling every 1s is the fallback)
  Relay->>DB: UPDATE … SET lockedUntil=now()+lease, lockedBy=me, attempts++ WHERE id IN (SELECT … FOR UPDATE SKIP LOCKED) RETURNING …
  Relay->>MQ: publish(messageId=eventId) on a confirm channel
  MQ-->>Relay: basic.ack (confirm)
  Relay->>DB: UPDATE SET publishedAt=now() WHERE id=? AND lockedBy=me
  MQ->>C: deliver
  C->>C: validate contract
  C->>C: BEGIN; side effect + INSERT checkpoint(eventId); COMMIT
  C-->>MQ: ack
```

Implementation: [`packages/shared/src/messaging/outbox.ts`](../packages/shared/src/messaging/outbox.ts).

- **Claiming.** `FOR UPDATE SKIP LOCKED` lets any number of relays (one per replica) claim disjoint
  batches. The time-bounded lease (`lockedUntil`, default 30 s) means rows claimed by a relay that then
  crashed become claimable again on their own.
- **Ownership.** "Mark published" and "record failure" updates include `lockedBy = me`, so a relay that
  lost its lease cannot overwrite another relay's progress.
- **Failure.** A failed publish sets `availableAt = now() + min(5m, 2^attempts s)` and records `lastError`.
  After `maxAttempts` (default 10) the row gets `deadAt` and stops being retried (alert: `OutboxDeadEvents`).
- **Retention.** Published rows older than 7 days are deleted hourly.
- **Observability.** `incidentflow_outbox_pending_events`, `incidentflow_outbox_oldest_pending_age_seconds`,
  `incidentflow_outbox_dispatch_total{outcome}`; alert `OutboxBacklog` fires when the oldest row is >2 min.

### Crash windows and what happens

| Crash point | Effect | Recovery |
| --- | --- | --- |
| Before COMMIT | Neither business row nor event exists | Client retries with the same idempotency key |
| After COMMIT, before publish | Row pending | Next poll (≤1 s) or next process start publishes it |
| After publish, before broker confirm | Unknown to relay → treated as failure | Republished later with the **same** `eventId`; consumers dedupe |
| After confirm, before "mark published" | Row still claimed | Lease expires → republished with the same `eventId` (verified by integration test) |
| Consumer: after side effect, before ack | Message redelivered | Checkpoint on `eventId` makes the second processing a no-op |
| Consumer: retry hand-off fails | Original is `nack(requeue=true)` | Never dropped; may be duplicated |

## Consumer framework

[`EventBus.subscribe`](../packages/shared/src/messaging/event-bus.ts) gives every consumer the same
semantics:

- Topology per consumer queue `Q`: `Q` bound to the topic exchange, `Q.retry.<ms>ms` queues with
  `x-message-ttl` and dead-letter routing back to `Q`, and `Q.dlq` (or a named DLQ).
- Attempt count travels in the `x-incidentflow-attempt` header. Using separate TTL queues per delay tier
  avoids head-of-line blocking that a single queue with per-message TTL would have.
- The retry/DLQ copy is published **with a confirm before** the original is acked. A crash in between
  produces a duplicate, never a loss.
- `NonRetryableError` short-circuits to the DLQ.
- Validation: envelope (`eventId`, `type`, ISO `occurredAt`, object `payload`, supported
  `schemaVersion`) and the zod contract from `@incident/contracts` (`validateDomainEvent`). Unknown event
  types are rejected rather than guessed at.

Queues: `analytics.incident.events`, `audit.domain.events`, `ai.incident.events`, `notification.jobs`
(DLQ `notification.dlq`, which the worker re-drives; unparseable entries go to `notification.poison`).

## Ordering

A single relay publishes rows in `createdAt` order, and RabbitMQ preserves order per queue, so with one
incident-service replica each consumer sees an incident's events in commit order. With multiple relays,
two events of the same incident can be published out of order. Current consumers tolerate this:
audit is append-only, and analytics stores per-transition timestamps keyed by `eventId`. If strict
per-aggregate ordering becomes necessary, the options are a single active relay (advisory lock) or
per-aggregate sequencing (`aggregateId` + version, consumers reject stale versions).

## Retries elsewhere

- Notification provider failures are retried **only** by the event bus (bounded), not additionally
  in-process. Previously, three in-process retries times unbounded redelivery multiplied external sends.
- The worker's retry sweep re-publishes `notification.queued` for `FAILED` rows with exponential spacing;
  the delivery lease makes this safe to overlap with bus retries.
- AI investigations: if the process dies mid-run, the investigation stays `RUNNING`. Such a run is
  treated as **stale** after `2 × AI_MAX_INVESTIGATION_DURATION_MS + 30 s` and may be restarted (manually
  from the UI, or by a new trigger).

## Known limits

- External side effects (email/webhook) are at-least-once at the provider boundary: a crash after the
  provider accepted a message but before `SENT` is recorded can resend once after the lease expires.
  Closing this needs provider idempotency keys (the webhook request already carries the notification id).
- Worker-originated events (escalations, SLA breach) are published directly, not through an outbox; they
  are re-derived on the next scan, so a lost publish is retried by design, and duplicates are possible.
- `analytics.sla.breach_detected` and `incident.escalated` currently have no consumer.

## Verified behaviour

Real PostgreSQL + RabbitMQ tests ([apps/incident-service/test/integration](../apps/incident-service/test/integration)),
run with `make integration` and in CI:

1. Business row and outbox row roll back together.
2. Two concurrent relays publish 60 events exactly once each (`SKIP LOCKED`).
3. Crash after confirm before marking: same `eventId` republished after lease expiry, never while leased.
4. Broker unreachable: rows stay pending with backoff and `lastError`, then publish when it returns.
5. Outbox → broker → consumer end to end, including two failures retried via real TTL queues, and a
   poison message landing in the DLQ.
6. `rabbitmqctl close_all_connections` mid-run: the consumer reconnects and receives new events.
