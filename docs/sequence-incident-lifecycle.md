# Incident Lifecycle Sequence

This sequence describes the current create-to-resolve flow. Consumers build projections asynchronously; an immediately returned incident may therefore precede its analytics or audit representation.

```mermaid
sequenceDiagram
  actor Responder
  participant Edge as Nginx
  participant Incident as Incident Service
  participant Redis
  participant DB as Incident DB
  participant MQ as RabbitMQ
  participant WS as WebSocket Gateway
  participant Analytics
  participant Audit
  participant Notify as Notification Service

  Responder->>Edge: POST /incidents/ + JWT + x-idempotency-key
  Edge->>Incident: Proxied request
  Incident->>Redis: Check cached result for (org, user, key) / acquire key
  Incident->>DB: BEGIN; create incident + activity + OutboxEvent; COMMIT
  DB-->>Incident: Committed incident
  Incident->>WS: emit incident.created (tenant room)
  Note over Incident,MQ: OutboxRelay (kicked + 1s poll): claim SKIP LOCKED, publish with confirm, mark published
  Incident->>MQ: incident.created (messageId = eventId)
  Incident->>Redis: Store idempotent response; release lock
  Incident-->>Responder: 201 incident
  MQ-->>Analytics: incident.created
  Analytics->>Analytics: Upsert projection and checkpoint
  MQ-->>Audit: incident.created
  Audit->>Audit: Write audit log and checkpoint

  Responder->>Edge: PATCH /incidents/{id}/status
  Edge->>Incident: Status request
  Incident->>DB: BEGIN; compare-and-set status; activity; OutboxEvent; COMMIT (400 invalid move, 409 concurrent)
  Incident->>MQ: incident.status_changed via outbox relay
  Incident->>WS: emit incident.updated
  MQ-->>Analytics: Update metric/projection
  MQ-->>Audit: Write status-change audit record

  Note over Notify,MQ: POST /notifications commits row + notification.queued outbox event
  MQ-->>Notify: Consume notification.jobs
  Notify->>Notify: Claim delivery lease; deliver via provider; mark SENT or FAILED
  Notify->>MQ: notification.sent via outbox relay
  MQ-->>Audit: Record notification lifecycle
```

## State Rules

| Event | Incident state effect | Side effects |
| --- | --- | --- |
| `incident.created` | Creates an `OPEN` incident with responders and activity | Cache invalidation, realtime `incident.created`, analytics and audit projections |
| `incident.status_changed` | Updates status and the corresponding transition timestamp | Cache invalidation, realtime `incident.updated`, analytics and audit projections |
| `incident.comment_added` | Adds comment and activity | Realtime `incident.comment.added`, audit projection |
| `notification.queued` | Creates or queues a notification record | Notification consumer dispatches to a provider |
| `notification.sent` | Records delivery | Audit projection |

## Failure Handling

Incident creation uses a Redis idempotency key scoped to the tenant and user. A repeat request returns
the stored result; a concurrent request with the same key gets 409. Events are never published inline:
they are committed with the business change and published by the outbox relay, so a broker outage
delays but never loses them. Consumers validate contracts, acknowledge only after their local work and
checkpoint succeed, retry failures through TTL delay queues (1 s, 5 s, 30 s, 2 min), and dead-letter
after the attempt limit. Failed notification jobs land in `notification.dlq`, which the worker re-drives.

The worker's escalation, SLA, retry, and DLQ sweeps use Redis locks to avoid duplicate execution across
replicas. Cron cadence is configured through `WORKER_*_CRON` environment variables. Full detail:
[reliability.md](reliability.md).
