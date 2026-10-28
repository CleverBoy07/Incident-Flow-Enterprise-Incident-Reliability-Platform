# Architecture

This document describes the architecture that exists in the repository today, the decisions behind
it, and the alternatives that were considered.

## System overview

```mermaid
flowchart TB
  subgraph Edge
    N[Nginx<br/>static SPA · same-origin reverse proxy · rate limits · CSP · /internal blocked]
  end
  subgraph Services["NestJS services (one PostgreSQL schema each)"]
    A[auth-service :4001]
    I[incident-service :4002<br/>Socket.IO /incidents]
    NO[notification-service :4003]
    AN[analytics-service :4004]
    AU[audit-service :4005]
    F[file-service :4006]
    W[worker-service :4010<br/>cron scans, DLQ re-drive]
    AI[ai-service :4011]
  end
  subgraph Infra
    PG[(PostgreSQL 16)]
    MQ[(RabbitMQ 3.13<br/>topic exchange incident.events)]
    R[(Redis 7)]
    M[(MinIO)]
    P[Prometheus + Grafana]
  end
  N --> A & I & NO & AN & AU & F & AI
  I -- "outbox relay" --> MQ
  NO -- "outbox relay" --> MQ
  W --> MQ
  MQ --> AN & AU & AI & NO
  I --> R
  W --> R
  F --> M
  AI -. "service token, tenant header" .-> I
  AI -. "service token" .-> F
  F -. "invalidate knowledge" .-> AI
  W -. "worker token" .-> I & NO
  P -->|scrape /metrics| Services
```

| Service | Owns (PostgreSQL schema) | Responsibilities |
| --- | --- | --- |
| auth | `auth`: Organization (+suspension), User, Invitation, PasswordResetToken, Team, OtpChallenge (unused) | Registration (creates a new org), login, refresh rotation, logout/revocation, invitations, password reset, user management, platform-operator org management |
| incident | `incident`: Service, Incident, Responder, Comment, Attachment, Activity, **OutboxEvent** | Incident lifecycle state machine, comments, responders, service catalog, realtime fan-out, worker/AI read models |
| notification | `notification`: Notification, **OutboxEvent** | Queue + deliver email/webhook/in-app with a delivery lease; emits `notification.sent` |
| analytics | `analytics` | Event-driven incident projections, MTTA/MTTR, daily aggregates |
| audit | `audit` | Append-only, tenant-scoped audit trail from domain events |
| file | `files` | Validated uploads, streamed downloads, AI text extraction endpoint |
| ai | `ai`: Investigation, Hypothesis, Evidence, ToolCall, Recommendation, KnowledgeDocument/Chunk, EventCheckpoint | Bounded investigation agent, knowledge ingestion, hybrid retrieval |
| billing | `billing`: BillingAccount, Payment, WebhookEvent | Trial, Razorpay/Stripe autopay subscriptions, signed webhooks, entitlements, platform revenue views ([billing.md](billing.md)) |
| worker | — (stateless; Redis locks) | Escalation and SLA scans, notification retry sweep, DLQ re-drive and poison quarantine |

## Request path (example: declare an incident)

1. Browser `POST /incidents` with a bearer token and `x-idempotency-key` → Nginx (rate limit) → incident-service.
2. JWT guard verifies the token; `RolesGuard` requires OWNER/ADMIN/RESPONDER; the organization comes from the token.
3. Redis idempotency: a cached response for `(org, user, key)` is returned as-is; a concurrent duplicate gets 409.
4. One PostgreSQL transaction inserts the Incident, its first Activity row, and an `OutboxEvent` row.
5. After commit: the outbox relay is kicked, list caches for the tenant are invalidated, and a Socket.IO event goes to the tenant's room.
6. The relay claims the row (`FOR UPDATE SKIP LOCKED` + lease), publishes with a broker confirm, then marks it published.
7. Analytics, Audit, and AI consume `incident.created`, validate the contract, and process idempotently by `eventId`.

## Key decisions

### Keep separately deployable services, but share one PostgreSQL cluster (schema per service)

**Context.** The repository already had eight NestJS services with clean data ownership (no
cross-schema foreign keys) and service-local Prisma clients.

**Alternatives.**
1. *Modular monolith* — one deployable, in-process events, one database transaction across modules.
   Simpler to operate and would remove the need for an outbox between modules.
2. *Keep services* (chosen) — independent deploys and failure isolation (e.g. a hung LLM call or a slow
   analytics projection cannot exhaust the incident API's event loop).

**Decision.** Keep the services. The AI agent (long, external, untrusted I/O) and the projection
consumers genuinely benefit from isolation; rewriting into a monolith was high-risk churn for a
working system. The cost — distributed consistency — is paid explicitly with the outbox and
idempotent consumers rather than ignored. Services share one PostgreSQL *cluster* with a schema each,
which keeps local operations cheap while preserving ownership boundaries; splitting clusters later is
a configuration change.

### Remove the API gateway service; Nginx is the edge

The `api-gateway` NestJS app only served its own health check and Swagger page; no traffic was routed
through it. It was removed. Nginx already performed routing, so it now also serves the built SPA
(replacing a Vite **dev server** that was running in Compose), applies per-IP rate limits (stricter on
`/auth/login|register|refresh`), sets security headers and CSP, and returns 404 for `/internal/*` and
`/metrics`. Same-origin serving removed the need for CORS.

### Transactional outbox instead of "publish after commit"

See [reliability.md](reliability.md). Publisher confirms alone cannot close the gap between a database
commit and a broker publish; only writing the event in the same transaction can.

### RabbitMQ (kept) vs. Kafka / Redis Streams

RabbitMQ was retained: the workload is low-volume business events that need routing (topic exchange),
per-consumer queues, TTL-based delayed retry, and dead-lettering — all native features. Kafka would add
partition/offset management without a need for log replay at this scale. Redis Streams would couple
messaging durability to a cache.

### PostgreSQL full-text + optional embeddings vs. a vector database

See [ai-architecture.md](ai-architecture.md). Retrieval needed to work without paid external services,
be tenant-scoped by construction, and stay transactional with document deletion. PostgreSQL already
holds the data; a separate vector store would add a second consistency problem. `pgvector` is the
documented scaling path.

### Server-proxied uploads vs. presigned URLs

Presigned URLs pointed at the internal MinIO hostname, so browser uploads could not work, and completion
trusted client-reported size/etag. Uploads now stream through file-service (≤20 MB, validated by
allowlist and magic bytes) and downloads are streamed with `Content-Disposition: attachment`. MinIO is
never exposed. Trade-off: file-service carries the bytes; acceptable for incident attachments. The
presigned endpoints remain for API clients and now verify the object with `statObject`.

## Data ownership and consistency

- No service reads another service's schema. Cross-service reads use internal HTTP endpoints protected
  by a shared service token (constant-time compared) plus a server-supplied organization header.
- Analytics and audit are eventually consistent projections (typically sub-second lag).
- Consumers store a checkpoint per `eventId` in the same transaction as their side effect.
- Incident ordering: events for one incident are produced in commit order; a single relay preserves it.
  With several relay replicas, ordering across events of the same incident is not guaranteed (see
  [reliability.md](reliability.md#ordering)).

## Directory layout

```
apps/
  auth-service  incident-service  notification-service  analytics-service
  audit-service  file-service  worker-service  ai-service  frontend
packages/
  contracts   # event names + zod schemas + validateDomainEvent()
  shared      # RabbitMqClient, EventBus, OutboxRelay, metrics, cache, idempotency, logging
infra/
  nginx       # edge image (builds the SPA)   migrate  # one-shot migration job
  monitoring  # prometheus.yml, alerts.yml, grafana provisioning + dashboard
scripts/      # integration.sh, migrate-deploy.sh, schema evidence collection
```
