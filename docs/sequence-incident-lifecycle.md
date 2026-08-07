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
  Incident->>Redis: Check cached result / acquire key
  Incident->>DB: Validate local service; create incident and activity
  DB-->>Incident: Committed incident
  Incident->>MQ: publish incident.created
  Incident->>WS: emit incident.created
  Incident->>Redis: Store idempotent response; release lock
  Incident-->>Responder: 201 incident
  MQ-->>Analytics: incident.created
  Analytics->>Analytics: Upsert projection and checkpoint
  MQ-->>Audit: incident.created
  Audit->>Audit: Write audit log and checkpoint

  Responder->>Edge: PATCH /incidents/{id}/status
  Edge->>Incident: Status request
  Incident->>DB: Update status/timestamp; write activity
  Incident->>MQ: publish incident.status_changed
  Incident->>WS: emit incident.updated
  MQ-->>Analytics: Update metric/projection
  MQ-->>Audit: Write status-change audit record

  Note over Notify,MQ: Notification requests publish notification.queued
  MQ-->>Notify: Consume notification.jobs
  Notify->>Notify: Deliver via provider; update status
  Notify->>MQ: publish notification.sent or notification.failed
  MQ-->>Audit: Record notification lifecycle
```

## State Rules

| Event | Incident state effect | Side effects |
| --- | --- | --- |
| `incident.created` | Creates an `OPEN` incident with responders and activity | Cache invalidation, realtime `incident.created`, analytics and audit projections |
| `incident.status_changed` | Updates status and the corresponding transition timestamp | Cache invalidation, realtime `incident.updated`, analytics and audit projections |
| `incident.comment_added` | Adds comment and activity | Realtime `incident.comment.added`, audit projection |
| `notification.queued` | Creates or queues a notification record | Notification consumer dispatches to a provider |
| `notification.sent` / `notification.failed` | Updates notification delivery result | Audit projection; failed work may reach the notification DLQ |

## Failure Handling

Incident creation uses a Redis idempotency key. A repeat request returns the stored result; a concurrent request with the same key is rejected as in progress. Event publication is retried behind a circuit breaker. Consumers acknowledge messages only after their local work succeeds; unsuccessful notification jobs are sent to `notification.dlq`, where the worker performs scheduled reprocessing.

The worker's escalation, SLA, retry, and DLQ sweeps use Redis locks to avoid duplicate execution across replicas. Cron cadence is configured through `WORKER_*_CRON` environment variables.
