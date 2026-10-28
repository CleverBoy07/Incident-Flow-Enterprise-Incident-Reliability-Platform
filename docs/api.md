# API reference

All browser traffic goes through the Nginx edge (same origin). Paths below are relative to the edge
(`http://localhost` locally). Unless noted, routes require `Authorization: Bearer <accessToken>`.
The organization is always taken from the token; any `organizationId` in a body or query is ignored.

Errors use NestJS's shape: `{ "statusCode": 400, "message": "…" | ["…"], "error": "Bad Request" }`.
Unknown body fields are rejected (`forbidNonWhitelisted`). Cross-tenant IDs return **404**.

## Auth (`auth-service`)

| Method | Path | Auth | Notes |
| --- | --- | --- | --- |
| POST | `/auth/register` | — | Creates a **new** organization and its OWNER. Body: `email, fullName, password, organizationName, organizationSlug` (`^[a-z0-9][a-z0-9-]{1,46}[a-z0-9]$`). 409 if the email or slug is taken. Rate limited 10/min/IP |
| POST | `/auth/login` | — | `{ email, password }` → `200 { user, tokens: { accessToken, refreshToken } }`. Email is case-insensitive |
| POST | `/auth/refresh` | — | `{ refreshToken }` → new token pair. 401 if expired, revoked, not a refresh token, or the user is inactive |
| POST | `/auth/logout` | ✔ | Revokes all refresh tokens of the caller (`tokenVersion++`) |
| GET | `/auth/me` | ✔ | User + organization |
| GET | `/auth/users?page&limit&search&role&isActive` | OWNER/ADMIN | Paginated `{ items, total, page, limit }` |
| POST | `/auth/users` | OWNER/ADMIN | `{ email, fullName, role, initialPassword }`. Only an OWNER may create an OWNER |
| PATCH | `/auth/users/:id/role` | OWNER/ADMIN | `{ role }`; revokes the user's refresh tokens; last owner protected |
| PATCH | `/auth/users/:id/status` | OWNER/ADMIN | `{ isActive }`; deactivation revokes refresh tokens; cannot deactivate yourself |

Password policy: 10–128 characters with an uppercase letter, a lowercase letter, and a digit.

Account lifecycle:

| Method | Path | Auth | Notes |
| --- | --- | --- | --- |
| POST | `/auth/invitations` | OWNER/ADMIN | `{ email, role }` → `{ id, inviteUrl, emailSent, expiresAt }`; only an OWNER may invite an OWNER; link is single-use, 7 days |
| GET / DELETE | `/auth/invitations`, `/auth/invitations/:id` | OWNER/ADMIN | Pending invitations; revoke |
| GET | `/auth/invitations/lookup?token=` | — | `{ email, role, organizationName }` |
| POST | `/auth/invitations/accept` | — | `{ token, fullName, password }` → session |
| POST | `/auth/password/forgot` | — | `{ email }` → always `202 { accepted: true }` |
| POST | `/auth/password/reset` | — | `{ token, password }`; signs out all sessions |
| GET | `/auth/platform/organizations?search&page&limit`, `/auth/platform/stats` | platform operator | All customer organizations |
| PATCH | `/auth/platform/organizations/:id/suspension` | platform operator | `{ suspended, reason? }` |

## Billing (`billing-service`)

| Method | Path | Auth | Notes |
| --- | --- | --- | --- |
| GET | `/billing/pricing` | — | Plan, trial length, INR/USD options and availability |
| GET | `/billing/entitlement` | any | `{ active, status, reason, accessUntil, trialDaysLeft }` |
| GET | `/billing/subscription` | OWNER/ADMIN | Plan, account state, entitlement, payment history |
| POST | `/billing/checkout` | OWNER | `{ provider: RAZORPAY\|STRIPE }` → `{ url }` (hosted autopay page); 503 if not configured; 409 if already subscribed |
| POST | `/billing/cancel` | OWNER | Cancel at period end |
| POST | `/billing/manage` | OWNER | Stripe customer-portal URL (Razorpay: `null`) |
| POST | `/billing/webhooks/razorpay`, `/billing/webhooks/stripe` | signature | See [billing.md](billing.md) |
| GET | `/billing/platform/{accounts,metrics,payments,webhooks}` | platform operator | Revenue and support views |
| POST | `/billing/platform/accounts/:orgId/extend-trial` | platform operator | `{ days: 1–90 }` |

Paid actions (`POST /incidents`, `POST /files/upload`, `POST /files/initiate-upload`,
`POST /ai/investigations/.../investigate`, `POST /ai/knowledge/files/:id/index`) return
**402 Payment Required** when the organization's trial or subscription is not active. Reads never do.

## Incidents and services (`incident-service`)

| Method | Path | Roles | Notes |
| --- | --- | --- | --- |
| GET | `/services` | any | Active services of the organization |
| POST | `/services` | OWNER/ADMIN | `{ name, slug, description? }`; 409 on duplicate slug |
| POST | `/incidents` | OWNER/ADMIN/RESPONDER | Header `x-idempotency-key` (8–128 chars `[A-Za-z0-9._:-]`) **required**. Body `{ title(5–200), description(10–10000), severity: SEV1–SEV4, serviceId, responderIds? }`. Replays return the original response; a concurrent duplicate gets 409 |
| GET | `/incidents?page&limit&status&severity&search` | any | `{ items, pagination: { page, limit, total, totalPages } }` (cached 20 s per tenant+query; invalidated on writes) |
| GET | `/incidents/:id` | any | Incident with service, responders, comments, attachments, recent activity |
| PATCH | `/incidents/:id/status` | OWNER/ADMIN/RESPONDER | `{ status, note? }`. Allowed moves below; 400 for an invalid move, 409 if the status changed concurrently |
| PUT | `/incidents/:id/responders` | OWNER/ADMIN/RESPONDER | `{ userIds: string[] }` (≤30) — sets the responder list |
| POST | `/incidents/:id/comments` | any role | `{ message (1–2000) }` |
| GET | `/incidents/:id/comments` | any | Newest first |
| GET | `/incidents/:id/activity` | any | Timeline entries: `INCIDENT_CREATED`, `INCIDENT_STATUS_CHANGED` (`{from,to,note}`), `INCIDENT_COMMENT_ADDED`, `INCIDENT_RESPONDERS_CHANGED` |

Status machine (CLOSED is terminal; RESOLVED can be reopened):

```
OPEN          → ACKNOWLEDGED | INVESTIGATING | MITIGATED | RESOLVED
ACKNOWLEDGED  → INVESTIGATING | MITIGATED | RESOLVED
INVESTIGATING → MITIGATED | RESOLVED
MITIGATED     → INVESTIGATING | RESOLVED
RESOLVED      → INVESTIGATING | CLOSED
```

The first move out of OPEN records `acknowledgedAt/By` (MTTA); RESOLVED records `resolvedAt/By`.

## Files (`file-service`)

| Method | Path | Notes |
| --- | --- | --- |
| POST | `/files/upload` | `multipart/form-data`: `file` (≤20 MB), optional `incidentId`. Allowed: text/plain, text/markdown, text/csv, application/json, application/yaml, PDF, PNG, JPEG, GIF, WebP — verified by content (magic bytes / UTF-8), not by the client's claim |
| GET | `/files?incidentId=` | Up to 100 most recent uploaded files (optionally for one incident) |
| GET | `/files/:id/content` | Streams the file (`Content-Disposition: attachment`, `nosniff`) |
| DELETE | `/files/:id` | Soft delete; first invalidates any knowledge indexed from it |
| POST | `/files/initiate-upload`, `/files/complete-upload` | Presigned flow for API clients that can reach object storage; completion trusts only `statObject` |
| GET | `/files/:id/download-url` | Presigned URL (only useful when MinIO is reachable by the client) |

## Notifications (`notification-service`)

| Method | Path | Roles | Notes |
| --- | --- | --- | --- |
| POST | `/notifications` | OWNER/ADMIN/RESPONDER | `{ recipientUserId, channel: EMAIL\|WEBHOOK\|IN_APP\|SMS\|SLACK, subject, message, metadata? }` → `{ success, id, status: "QUEUED" }`. Row + event committed atomically (outbox) |
| GET | `/notifications?limit=` | any | Newest first, `limit` clamped to 1–200 |

SMS and Slack have no provider and are recorded as `NOT_CONFIGURED` failures, never as sent.

## Analytics and audit

| Method | Path | Roles | Notes |
| --- | --- | --- | --- |
| GET | `/analytics/overview` | any | Totals (open, resolved, SLA breaches) and average MTTA/MTTR |
| GET | `/analytics/incidents?limit=` | any | Incident projections |
| GET | `/analytics/daily?days=` | any | Daily opened/resolved counts |
| GET | `/audit?action&entityType&entityId&actorUserId&page&limit` | OWNER/ADMIN | `{ items, pagination }` |

Both are event-driven projections and may lag writes by a fraction of a second.

## AI (`ai-service`, proxied under `/ai/`)

| Method | Path | Roles | Notes |
| --- | --- | --- | --- |
| GET | `/ai/investigations?limit=` | any | Recent investigations with top hypotheses |
| GET | `/ai/investigations/incidents/:incidentId` | any | Investigation with hypotheses, evidence, tool calls, recommendations (empty body if none) |
| POST | `/ai/investigations/incidents/:incidentId/investigate` | any | `202 { id, status }`; runs asynchronously |
| POST | `/ai/knowledge/files/:fileId/index` | OWNER/ADMIN | `{ documentType: RUNBOOK\|POSTMORTEM\|…, service? }` → `{ status, documentId, chunks, retrieval: "lexical"\|"hybrid" }` |

## Realtime (Socket.IO)

Connect to namespace `/incidents` with path `/socket.io` and `auth: { token: <accessToken> }`. The server
verifies the token and joins the socket to `organization:<orgId>`; clients cannot choose rooms. Events:
`incident.created`, `incident.updated`, `incident.comment.added` (payloads omit `organizationId`).
Invalid or expired tokens fail with `unauthorized`; the bundled client refreshes and reconnects, and
emits a local `resync` after reconnecting so views refetch.

## Domain events (RabbitMQ, topic exchange `incident.events`)

Envelope: `{ eventId (uuid, = outbox row id), type, occurredAt (ISO), schemaVersion: 1, payload }`;
AMQP `messageId = eventId`. Schemas: [`packages/contracts`](../packages/contracts/src).

| Type | Producer | Payload | Consumers |
| --- | --- | --- | --- |
| `incident.created` | incident (outbox) | `incidentId, organizationId, title, severity, status, createdByUserId` | analytics, audit, ai |
| `incident.status_changed` | incident (outbox) | `incidentId, organizationId, previousStatus, newStatus, changedByUserId, note?` | analytics, audit, ai |
| `incident.comment_added` | incident (outbox) | `incidentId, organizationId, commentId, authorUserId, message` | audit |
| `notification.queued` | notification (outbox), worker retry sweep | `notificationId, organizationId, recipientUserId, channel, subject` | notification, audit |
| `notification.sent` | notification (outbox) | `notificationId, providerMessageId?, sentAt` | audit |
| `incident.escalated`, `analytics.sla.breach_detected`, `worker.dlq.reprocess.executed` | worker (direct) | — | none yet |

## Health and metrics

- `GET /healthz` — edge liveness.
- `GET /health` — each service (internal port).
- `GET /metrics` — Prometheus exposition on each service's internal port; **not** reachable via the edge.
