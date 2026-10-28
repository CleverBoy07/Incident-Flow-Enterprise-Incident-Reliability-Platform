# Incident-Flow Implementation Audit

> Phase 6 addendum (2026-09-17): Local Git inspection is now available only through bounded, read-only AI tools when an operator configures a read-only checkout. It is explicitly source-history metadata, not deployment truth. No CI/CD provider, deployment backend, Kubernetes client/cluster/manifest/Helm chart, Docker runtime client, or tenant-to-namespace mapping was found; corresponding deployment and Kubernetes tools return `NOT_CONFIGURED` and generate no evidence. See `docs/PHASE_6_DEPLOYMENT_GIT_KUBERNETES_REPORT.md`.

> Phase 7 addendum (2026-09-18): File Service/MinIO is the only real knowledge source found. AI Service now supports tenant-filtered, text-only file ingestion and a bounded `knowledge.search` tool when a real embedding provider is configured. There is no dedicated vector infrastructure, postmortem/runbook repository, historical-incident index, document ACL model, or automatic deletion-sync event. See `docs/PHASE_7_RAG_KNOWLEDGE_REPORT.md`.

**Audit date:** 2026-09-10

**Scope:** Read-only audit of the current monorepo. No production code was changed for this audit. The running local stack and the source tree were inspected, including `apps/`, `packages/`, Prisma schemas, NestJS services/controllers, RabbitMQ, Redis, PostgreSQL, MinIO, Nginx, Docker Compose, frontend, AI service, documentation, environment configuration, and tests.

## Classification Method

- **REAL:** The code performs the stated operation against a real dependency or durable local state, with no evidence of simulation in the inspected path.
- **PARTIAL:** A real slice exists, but important production behavior, authorization, failure handling, or integration coverage is incomplete.
- **DUMMY:** The code demonstrates hard-coded data, simulated delay, fabricated identifiers, or a non-functional provider in an operational path.
- **MISSING:** No implementation or dependency was found for the capability.

The totals at the end count the assessed capability rows in the audit matrix, not source files or individual functions. A component can be REAL for one capability and PARTIAL for another.

## Architecture Summary

```mermaid
flowchart LR
  Browser[React frontend] --> Nginx[Nginx]
  Nginx --> Gateway[API gateway]
  Nginx --> Services[NestJS services]
  Services --> Postgres[(PostgreSQL schemas)]
  Incident[Incident service] --> Redis[(Redis)]
  Incident --> Rabbit[RabbitMQ]
  Rabbit --> Analytics[Analytics projection]
  Rabbit --> Audit[Audit projection]
  Rabbit --> Notify[Notification consumer]
  Rabbit --> AI[AI consumer]
  File[File service] --> MinIO[(MinIO)]
  Worker[Worker] --> Redis
  Worker --> Rabbit
  AI --> AIDB[(AI Prisma schema)]
```

The repository preserves service ownership and does not use cross-service database joins. Each Prisma-owning service has its own PostgreSQL schema and emits or consumes RabbitMQ events. The AI service is an asynchronous consumer and does not block incident creation.

## Audit Matrix

| Component | Status | Evidence | Problem | Recommended Action | Priority |
|---|---|---|---|---|---|
| Auth registration/login | REAL | `apps/auth-service/src/auth/auth.service.ts`: `register`, `login`; Argon2 password hashing and JWT issuance | Registration upserts an organization by slug and does not itself establish a broader provisioning workflow | Keep; add integration tests, email verification policy, and production secret validation | P2 |
| Auth OTP persistence/verification | REAL | `AuthService.requestOtp`, `verifyOtp`; `OtpChallenge` in `apps/auth-service/prisma/schema.prisma` | SMTP delivery behavior is separate and needs provider verification | Add delivery tests, rate-limit tests, and secret/config validation | P2 |
| Auth RBAC | REAL | Auth and Incident `RolesGuard` implementations; role update protections in `AuthService` | Some direct services expose routes without equivalent JWT/RBAC enforcement | Apply authentication and organization-derived scoping consistently to every public service route | P1 |
| Tenant isolation in Incident service | REAL | `apps/incident-service/src/incidents/incidents.service.ts`: organization filters on create/list/read/update/comment | Responder IDs are accepted without an Auth-service membership check | Validate responders through an authenticated organization-aware identity boundary | P1 |
| Incident CRUD/state | REAL | Incident Prisma models and `IncidentsService.createIncident`, `updateIncidentStatus`, `getIncidentById` | State transitions are not visibly validated against an explicit transition graph; arbitrary enum-to-enum changes are accepted | Add a transition policy and tests for invalid transitions and timestamp semantics | P1 |
| Incident comments/activity | REAL | Incident schema relations and `addComment`, `activity`, `listComments` | Comment event publication is post-transaction and not outbox-backed | Add outbox relay and event contract validation | P1 |
| Incident idempotency | REAL | Redis `IdempotencyStore` in `createIncident`; required `x-idempotency-key` | Result and lock operations are separate from the database transaction | Add durable outbox/idempotency coordination and failure tests | P1 |
| Incident realtime WebSocket | REAL | `apps/incident-service/src/incidents/incidents.gateway.ts`; emit calls in `IncidentsService` | Authentication/tenant handling for socket connections needs explicit verification | Add socket auth, organization room scoping, and integration tests | P1 |
| Authentication direct service routes | PARTIAL | JWT guards exist in Auth and Incident modules | Notification, Analytics, Audit, and File controllers accept direct requests with organization IDs or user IDs; source does not show equivalent JWT enforcement | Route through gateway or add JWT/RBAC/tenant guards to every direct controller | P0 |
| RabbitMQ event bus | REAL | `packages/shared/src/messaging/event-bus.ts`, `rabbitmq-client.ts`; durable topic exchange and queues | No schema validation at consumer boundary; publish occurs after local DB commit | Validate events with shared Zod contracts and add outbox/relay | P1 |
| RabbitMQ delivery guarantees | PARTIAL | Durable exchange/queues, ack/nack, consumer checkpoints | No publisher confirms, transactional outbox, dead-letter policy for all queues, or bounded retry strategy | Add outbox, publisher confirms, DLX/TTL policies, and poison-message handling | P1 |
| Redis cache | REAL | `RedisCache`; incident list cache and invalidation | Cache keys and invalidation are narrow; no broad cache failure behavior is documented | Add cache failure tests and metrics | P2 |
| Redis distributed locks | REAL | Worker `setNx` locks and `IdempotencyStore` | Lock ownership tokens are not used when deleting keys, so an expired lock can be deleted by a later worker | Use lease tokens/compare-delete and test expiry races | P1 |
| PostgreSQL/Prisma ownership | REAL | Separate schemas and Prisma clients for Auth, Incident, Notification, Analytics, Audit, File, and AI | All schemas use the default Prisma client output path; recursive parallel builds can expose the wrong generated model set | Configure per-service Prisma outputs or isolate generation/builds | P1 |
| Docker Compose | REAL | `docker-compose.yml` defines PostgreSQL, Redis, RabbitMQ, MinIO, services, Nginx, Prometheus, Grafana | Existing persisted volumes can retain credentials inconsistent with the current `.env`; startup then enters restart loops | Document volume lifecycle and use explicit initialization/migration checks | P2 |
| Nginx edge routing | REAL | `infra/nginx/conf.d/incident-flow.conf` routes frontend, gateway, service paths, `/ai/`, and `/healthz` | Route-level security depends on downstream services, several of which are unauthenticated | Enforce one authenticated public API boundary and restrict direct service exposure | P0 |
| Health endpoints | REAL | Each Nest service has `/health`; Nginx and gateway health routes exist | Health is liveness-oriented and generally does not check dependency readiness | Add readiness checks for PostgreSQL, RabbitMQ, Redis, MinIO, and AI provider state | P2 |
| Prometheus/Grafana | PARTIAL | `infra/monitoring/prometheus` and `infra/monitoring/grafana`; containers run | Application metrics and AI-specific metrics are not demonstrated; Grafana logs showed missing provisioning directories during startup | Add service metrics, dashboards, scrape verification, and AI cost/latency metrics | P2 |
| Worker scheduling | REAL | `apps/worker-service/src/worker/job.scheduler.ts` uses configurable Nest cron decorators | Scheduling is real, but the invoked jobs are seed-driven or fabricated | Keep scheduler; replace job internals with real data access | P1 |
| Worker escalation scan | DUMMY | `WorkerService.runEscalationScan`: `candidates = [{ incidentId: 'seed_incident_1', organizationId: 'org_acme', severity: 'SEV2' }]` | No incident query or service API call; every scan republishes one fixed fixture | Query authoritative incident/SLA/escalation state through an owned service/API and publish only eligible incidents | P0 |
| Worker SLA scan | DUMMY | `WorkerService.runSlaBreachScan`: fixed `seed_incident_1`, `org_acme`, threshold `120`, actual `130` | No elapsed-time query, severity policy lookup, or real incident state; emits a permanent synthetic breach | Query incident/analytics data, apply organization policy, deduplicate breach events, and notify actual responders | P0 |
| Worker notification retry sweep | DUMMY | `WorkerService.runNotificationRetrySweep`: creates `retry-${Date.now()}` and fixed `org_acme`/`user_sre_1` | It does not query failed notifications and republishes synthetic work | Query Notification service for retryable records and publish their real IDs with bounded attempts/backoff | P0 |
| Worker DLQ requeue | DUMMY | `apps/worker-service/src/worker/dlq.reprocessor.ts`: `requeueOnce` constructs `{ requeuedAt, source }` and sends it to `notification.jobs` without reading DLQ messages | It reports moved messages while moving none; it can create invalid jobs | Read/ack/nack actual DLQ messages, preserve payload and retry metadata, and enforce poison-message limits | P0 |
| Notification queue persistence | REAL | `NotificationsService.queue` creates a Prisma `Notification` with `QUEUED` status | Controller is not authenticated and accepts caller-supplied organization/recipient IDs | Add JWT/RBAC and derive organization from the authenticated user | P0 |
| Notification RabbitMQ consumer | REAL | `QueueConsumer` consumes `notification.queued`, calls `processQueued`, ack/nack and sends failures to DLQ | No event schema validation; DLQ behavior is not bounded or policy-driven | Validate events and add retry count/TTL/DLX metadata | P1 |
| Email delivery | REAL | `EmailProvider` uses Nodemailer SMTP with connection/socket timeouts and persists the actual SMTP `messageId` | A recipient email must be supplied as `metadata.recipientEmail`; no cross-service identity lookup exists | Add a tenant-scoped identity lookup only when an authenticated service boundary is available | P1 |
| Webhook delivery | REAL | `WebhookProvider` performs signed HTTP delivery, validates response status, propagates correlation IDs, and blocks private/loopback destinations | DNS validation cannot fully eliminate DNS-rebinding risk without a controlled egress proxy | Use an egress proxy or pinned DNS resolver for high-assurance deployments | P1 |
| In-app notification | PARTIAL | The durable `Notification` row is the authoritative in-app delivery record; `InAppProvider` no longer fabricates a provider ID | Notification Service has no existing authenticated realtime gateway to push a live event | Add an authenticated tenant-scoped realtime adapter in a later phase | P1 |
| Notification retry/circuit breaker | PARTIAL | `NotificationsService.processQueued` classifies real provider failures, persists failure reasons, and Phase 1 Worker scans actual retryable rows with backoff | DLQ poison-message policy remains unbounded | Add explicit poison-message limits/TTL policy | P1 |
| Analytics event projection | REAL | `AnalyticsService.processIncidentCreated` and `processIncidentStatusChanged` upsert projections/metrics and checkpoints | SLA breach events from the worker are not shown as consumed by Analytics in the inspected consumer; direct controller is unauthenticated | Add contract-driven SLA event consumer and secure controller | P1 |
| Analytics MTTA/MTTR | REAL | Analytics projection computes timestamps and averages from event times | Values depend on event ordering and incomplete transition validation | Add out-of-order event handling and metric tests | P2 |
| Audit projection | PARTIAL | `AuditService` writes immutable-looking logs and checkpoints for incident/notification events | `processNotificationSent` hard-codes `organizationId: 'unknown_org'`; direct listing accepts caller-supplied organization ID without auth | Carry organization ID in the event contract and enforce authenticated tenant scope | P0 |
| Audit idempotency | REAL | `writeOnce` and `EventCheckpoint` transactionally pair audit write/checkpoint | Concurrent duplicate handling relies on unique failure rather than explicit conflict handling | Add concurrency tests and graceful duplicate handling | P2 |
| File metadata/MinIO upload | REAL | `FilesService` creates bucket, presigned PUT/GET URLs, metadata, completion, and soft delete | Controller authorization and ownership checks require review; completion trusts caller-supplied ETag/size/checksum | Add JWT/tenant ownership, object HEAD verification, and upload limits | P1 |
| Auth email provider | PARTIAL | Auth OTP calls `AuthEmailService.sendOtp`; SMTP configuration exists | Delivery success and failure behavior were not demonstrated by tests; user-facing notification provider is separate/dummy | Add SMTP integration contract tests and explicit failure handling | P2 |
| AI Prisma Investigation | REAL | `apps/ai-service/prisma/schema.prisma`: `Investigation`, used by `processIncidentCreated` | Current investigation is one record per organization/incident and does not model multiple runs/versions | Add run/version identity if re-investigation is required | P2 |
| AI Prisma Evidence | REAL | `Evidence` model and nested creation in `InvestigationService` | Disabled provider creates only a generic incident-event evidence record | Populate from authorized tool results with source IDs and immutable snapshots | P1 |
| AI Prisma Hypothesis | REAL | `Hypothesis` model and nested creation | No actual hypothesis generation when AI is disabled; enabled output is not deeply schema-validated | Validate each hypothesis statement/confidence/rank and preserve model provenance | P1 |
| AI Prisma ToolCall | REAL | `ToolCall` model; creation for `incident.event` and `incident.status_changed`; UI reads it | These are event records, not infrastructure/data investigation tools; no tool input authorization layer exists | Add typed tool registry, authorization, timeout, audit, and result schemas | P0 |
| AI Prisma Recommendation | REAL | `Recommendation` model and frontend rendering | Recommendations have no policy evaluation, approval record, execution state, or enforcement | Add risk policy, approval, action allowlist, execution, and verification entities | P0 |
| AI EventCheckpoint | REAL | `EventCheckpoint` model and consumer checkpoint writes | Checkpoint is marked even after provider failure, preventing automatic retry of failed AI analysis | Separate event receipt from terminal processing or add retryable investigation state | P1 |
| AI RabbitMQ consumer | REAL | `InvestigationConsumer` subscribes to `incident.created` and `incident.status_changed` on `ai.incident.events` | Consumer casts payloads instead of validating shared event schemas; no bounded retry/dead-letter policy | Validate contracts and configure AI retry/DLQ behavior | P1 |
| AI disabled provider | DUMMY | `DisabledLlmProvider.investigate` returns fixed empty analysis and generic evidence | It is an intentional graceful-degradation provider, but it is not an investigation or RCA implementation | Keep only as explicit disabled mode; label status clearly and do not present it as analysis | P1 |
| AI enabled LLM provider | PARTIAL | `OpenAiCompatibleProvider.investigate` makes a real `fetch` call to `/chat/completions`, with timeout and basic shape checks | It receives only incident ID/org/title/severity/status/timestamp; no context retrieval or tool calls; provider name is generic and credentials are env-only | Build a context engine and tool-calling loop before treating output as RCA | P0 |
| AI provider abstraction | PARTIAL | `LlmProvider` interface and configuration-based disabled/OpenAI-compatible selection | Only one external protocol is implemented; no provider capability model, token budget, usage capture, or model telemetry | Add provider adapters, usage/latency persistence, and explicit budget controls | P2 |
| AI investigation API | REAL | `InvestigationController`: authenticated list and incident lookup; `InvestigationService` filters by `orgId` | No trigger/retry/reinvestigate endpoint and no pagination metadata on list | Add explicit operator-triggered rerun with authorization and idempotency | P1 |
| AI frontend investigation UI | REAL | `IncidentDetailPage.tsx` calls `/ai/investigations/incidents/:incidentId` and renders status, root cause, confidence, hypotheses, evidence, recommendations, and tool activity | UI can display disabled-provider output as an investigation; no refresh/action state and no approval workflow | Distinguish disabled/no-analysis from completed RCA and add operator actions only after policy backend exists | P1 |
| AI incident context engine | MISSING | No context-builder module or bounded aggregation of timeline, logs, metrics, deployments, dependencies, or documents | LLM sees only initial event metadata | Implement a tenant-scoped context builder with relevance limits and provenance | P0 |
| AI controlled tools | PARTIAL | Phase 3 registry/executor/policy/audits and Phase 4 bounded tool-calling agent; Phase 5 adds allowlisted service/observability read tools | Incident and service reads are available, but no logs/metrics/traces/deployments/Git/Kubernetes backend is available | Add tenant-safe operational integrations behind the existing tool boundary | P0 |
| Logs retrieval | PARTIAL | Phase 5 registers a bounded, validated log-query tool | No tenant-safe log backend exists, so it truthfully returns `NOT_CONFIGURED` | Add an organization-scoped logging backend and allowlisted adapter | P0 |
| Metrics retrieval | PARTIAL | Phase 5 registers an allowlisted metrics tool and inspected Prometheus | Prometheus only scrapes itself; no tenant-safe application metrics exist, so it returns `NOT_CONFIGURED` | Instrument services with tenant-safe metrics before enabling queries | P0 |
| Traces retrieval | PARTIAL | Phase 5 registers a trace lookup tool with validated input | No tracing backend exists, so it truthfully returns `NOT_CONFIGURED` | Add tracing infrastructure in a later phase | P2 |
| Deployment/Git retrieval | MISSING | No GitHub/GitLab/deployment API integration found | AI cannot correlate changes or deployments | Add read-only deployment/change tools with scoped credentials | P0 |
| Kubernetes/service-health retrieval | PARTIAL | Phase 5 `service.get_health` performs bounded reads of server-allowlisted service `/health` endpoints; `service.get_dependencies` exposes configuration-derived dependencies | No Kubernetes integration, readiness checks, or verified dependency health exists | Add least-privilege Kubernetes/service-health integrations only after an authoritative backend is available | P1 |
| Historical incident retrieval | MISSING | No incident search tool or AI query over historical incident data found | AI cannot compare prior incidents | Add tenant-scoped structured search before vector retrieval | P1 |
| Runbook/document retrieval | MISSING | No document ingestion, chunking, embedding, vector store, or runbook search found | No operational knowledge retrieval | Add tenant-isolated knowledge ingestion and retrieval | P0 |
| RAG/vector database | MISSING | No embedding dependency, vector schema, vector DB, or retriever found | No semantic retrieval | Reuse PostgreSQL only if an appropriate vector extension is available; otherwise add a justified vector store | P1 |
| AI evidence-backed RCA | PARTIAL | Phase 4 bounded agent invokes authorized incident tools, persists tool-derived evidence and hypotheses, and emits structured RCA or insufficient-evidence outcome | Evidence is limited to incident/timeline/comment/activity sources; operational telemetry and knowledge retrieval are absent | Add authorized logs, metrics, deployment, and knowledge integrations in later phases | P0 |
| AI confidence scoring | PARTIAL | `confidence` fields exist in Prisma and UI; enabled provider can return a number | No calibration, evidence-weighting rule, or validation that confidence is meaningful | Define confidence semantics, bounds, provenance, and evaluation metrics | P1 |
| Remediation policy | MISSING | Recommendations are persisted/displayed only; no policy engine or action allowlist | No risk classification enforcement | Add policy evaluator and immutable approval records | P0 |
| Human approval | MISSING | UI displays “Approval required” text but has no approve/reject API or persistence | No human-in-the-loop control exists | Add RBAC-protected approval state machine and audit events | P0 |
| Remediation execution | MISSING | No execution tool, action runner, or rollback implementation found | AI cannot safely execute actions | Add allowlisted action adapters only after policy/approval | P0 |
| Verification | MISSING | No post-action health/metric/log comparison or bounded remediation loop found | No proof that an action worked | Add verification jobs with baseline comparison and attempt limits | P0 |
| AI postmortems | MISSING | No postmortem model, generator, approval, or knowledge feedback loop found | No learning/postmortem workflow | Add draft generation, edit/approve lifecycle, and ingestion back to knowledge | P1 |
| AI observability/cost | MISSING | No token usage, model latency, tool failure, acceptance, false-positive, or remediation-success metrics found | AI operations cannot be measured | Persist usage and emit Prometheus metrics with tenant-safe labels | P1 |
| AI security | PARTIAL | JWT-protected reads, organization filtering, disabled-by-default provider, and no execution path | Provider input/output lacks full schema/prompt-injection controls; tool authorization is absent; API fallback secret exists | Add strict config validation, output schemas, untrusted-content boundaries, tool auth, rate limits, and secret hardening | P0 |
| Frontend core operator UI | REAL | Existing dashboard, incident list/detail, comments, status changes, admin pages, and auth routes | No automated browser tests found | Add smoke and role-based UI tests | P2 |
| Automated tests | MISSING | `find` found no `*.spec.ts`, `*.test.ts`, `*.spec.tsx`, or `*.test.tsx`; several package scripts only echo `test configured` | No executable unit/integration/agent test suite | Add tests by risk: worker/notification first, then AI tools/RAG/security and lifecycle integration | P0 |
| Linting | PARTIAL | Several package scripts are `echo "lint configured"`; builds provide TypeScript checks | No actual lint rule execution | Add ESLint/Prettier checks to CI and workspace scripts | P2 |
| Database migrations | PARTIAL | Prisma schemas and `prisma db push` Docker startup paths exist | Deployment uses `db push` in several Dockerfiles; migration history/production migration discipline is not demonstrated | Use committed migrations and `prisma migrate deploy` for deployed environments | P1 |
| Documentation | PARTIAL | Architecture, API, deployment, ERD, lifecycle, and AI architecture docs exist | Documentation describes capabilities beyond current worker/provider reality; this audit is the first explicit gap inventory | Update docs from verified behavior and add tool/security/RAG/remediation runbooks | P2 |

## Explicit Marker Findings

### Demonstrably dummy or simulated

- `apps/worker-service/src/worker/worker.service.ts`
  - `runEscalationScan`: fixed `seed_incident_1`, `org_acme`, `SEV2`.
  - `runSlaBreachScan`: fixed threshold/actual-minute fixture.
  - `runNotificationRetrySweep`: fabricated notification ID and fixed recipient.
- `apps/worker-service/src/worker/dlq.reprocessor.ts`
  - `requeueOnce` sends synthetic metadata to `notification.jobs` and never reads `notification.dlq`.
- Seed scripts under `apps/*/prisma/seed.ts`
  - These are legitimate development fixtures, not automatically defects. They become a production defect where operational code depends on their IDs, as in Worker Service.

### Not classified as dummy

- `packages/shared/src/resilience/retry.ts` uses `setTimeout` as actual backoff, not simulated work.
- `packages/shared/src/resilience/timeout.ts` uses `setTimeout` for a real timeout mechanism.
- `console.log` startup messages in service `main.ts` files are operational startup logging, not fake business behavior.
- Frontend input `placeholder` attributes are normal UX labels, not placeholder implementations.

## AI Capability Summary

| AI capability | Current state |
|---|---|
| Dedicated AI service | REAL |
| Async RabbitMQ integration | REAL for `incident.created` and `incident.status_changed` |
| AI persistence | REAL for Investigation, Evidence, Hypothesis, ToolCall, Recommendation, EventCheckpoint |
| Real LLM HTTP request | PARTIAL and opt-in; OpenAI-compatible only |
| Default local behavior | DUMMY/non-analytical disabled provider by design |
| Incident metadata context | REAL but minimal |
| Tool calling | PARTIAL; Phase 4 bounded agent invokes only registered tools through the Phase 3 executor |
| Logs/metrics/traces | PARTIAL; registered, validated tools truthfully return `NOT_CONFIGURED` because no tenant-safe backend exists |
| Deployments/Git | MISSING |
| Kubernetes/dependencies | MISSING |
| Historical incidents | MISSING |
| Runbooks/RAG/embeddings/vector store | MISSING |
| Evidence-backed RCA | MISSING |
| Confidence field | PARTIAL; storage/UI exists without calibration |
| Investigation API | REAL, read-only and JWT-protected |
| Frontend AI UI | REAL display-only surface |
| Remediation policy/approval/execution | MISSING |
| Verification | MISSING |
| Postmortems | MISSING |
| AI observability/cost analytics | MISSING |

## Database Assessment

### Implemented and used

- Auth: organizations, users, OTP challenges, teams, memberships.
- Incident: services, incidents, responders, comments, attachments, activity.
- Notification: notification records and retry/status fields.
- Analytics: incident projections, metrics, daily aggregates, checkpoints.
- Audit: audit logs and checkpoints.
- Files: file objects and upload status.
- AI: `Investigation`, `Evidence`, `Hypothesis`, `ToolCall`, `Recommendation`, and `EventCheckpoint`.

### Database risks

- Cross-service IDs are scalar references by design, but some services trust caller-supplied IDs without authenticated tenant derivation.
- AI checkpointing marks failed provider work as processed, preventing automatic event retry.
- The default Prisma client output is shared across service builds, creating generated-client drift in recursive/parallel builds.
- Production Dockerfiles use `prisma db push --skip-generate` rather than a committed migration deployment flow in several services.

## RabbitMQ and Redis Assessment

### RabbitMQ publishers/consumers

- Incident Service publishes incident lifecycle events after local transactions.
- Analytics consumes incident create/status events.
- Audit consumes incident and notification events.
- Notification Service consumes notification jobs and sends failures to a DLQ.
- Worker publishes scheduled events and attempts DLQ processing.
- AI consumes incident create/status events.

The event model is real and durable, but contracts are mostly TypeScript casts at consumers. There is no demonstrated transactional outbox or end-to-end publisher confirmation.

### Redis

- Incident list caching is real.
- Incident creation idempotency is real.
- Worker distributed locks are real but lack ownership-token-safe deletion.
- AI does not currently use Redis for context caching, rate limiting, or iteration budgets.

## Tests and Validation

- No test files were found in the repository.
- Several `test` scripts are placeholders that print `test configured`.
- Several `lint` scripts are placeholders that print `lint configured`.
- TypeScript/build validation exists and has been used successfully per service when Prisma clients are generated for that service.
- The pre-existing audit notes describe a prior live Compose smoke test of incident creation, asynchronous AI persistence, protected retrieval, and status activity. This Phase 0 source audit did not independently repeat that live test; repeat it as an automated integration test before relying on the claim.
- A live Compose stack was not required for this source audit; running-state claims should be revalidated as part of the integration test baseline.

## Totals

These totals count the 66 capability rows in the audit matrix.

1. **REAL:** 30
2. **PARTIAL:** 17
3. **DUMMY:** 8
4. **MISSING:** 11

The counts are capability assessments, not a claim that 30 source files are production-ready. Several REAL rows are surrounded by PARTIAL or DUMMY dependencies.

## Top 10 Highest-Priority Changes

1. Replace Worker escalation, SLA, retry, and DLQ fixtures with real database/service-backed processing.
2. Implement real email, webhook, and in-app notification providers; remove fabricated provider IDs.
3. Secure all direct service controllers with JWT/RBAC and derive tenant scope from the authenticated principal.
4. Add AI context construction and authorized read-only tools for incident details, logs, metrics, deployments, and health.
5. Add tenant-isolated historical incident/runbook retrieval and RAG with provenance.
6. Add strict event/schema validation, AI retry/DLQ behavior, and fix failed-AI checkpoint semantics.
7. Add transactional outbox/publisher confirms before relying on at-least-once event claims.
8. Implement remediation policy, action allowlists, human approval, audit events, and no-direct-LLM execution.
9. Add verification and bounded remediation attempts, then postmortem drafting/approval.
10. Add executable tests for providers, workers, tenant isolation, AI tools, prompt injection, malformed outputs, event retries, and end-to-end incident lifecycle.

## Recommended Implementation Order

1. **Reliability and access baseline:** secure direct routes, fix worker/DLQ behavior, implement real notification providers, and establish migration discipline.
2. **Testing baseline:** add unit/integration coverage around notification, worker, event contracts, tenant isolation, and core incident state transitions.
3. **AI context foundation:** define typed tool contracts, authorization wrappers, timeouts, audit records, budgets, and context provenance.
4. **Operational integrations:** implement incident, service-health, metrics, logs, deployment/Git, dependency, and Kubernetes read tools.
5. **Knowledge retrieval:** add historical incident search, runbook/document ingestion, embeddings, vector retrieval, and tenant isolation.
6. **Evidence-backed investigation:** build bounded multi-step investigation orchestration, structured outputs, confidence semantics, and evaluation fixtures.
7. **Operator workflow:** add refresh/reinvestigate controls, investigation status transitions, AI telemetry, and clearer disabled/unavailable states.
8. **Remediation governance:** implement risk classification, policy checks, approval workflow, allowlisted execution, rollback, and audit.
9. **Verification and learning:** implement post-action verification, bounded retries, postmortem drafts/approval, knowledge feedback, and analytics.
10. **Production hardening:** outbox, publisher confirms, readiness checks, secret validation, rate limits, PII filtering, dashboards, load tests, and disaster-recovery checks.

## Audit Conclusion

Incident-Flow is a real deterministic incident-management prototype with meaningful service boundaries, durable local persistence, JWT/RBAC foundations, RabbitMQ projections, Redis idempotency/cache behavior, MinIO upload handling, and a working asynchronous AI persistence/read path.

It is not yet an enterprise AI incident-response platform. The largest gaps are not the existence of the AI service or Prisma entities; they are the absence of real context/tool integrations, RAG, evidence-backed RCA, governance, remediation, verification, and tests. Separately, Worker and Notification operational paths contain demonstrable dummy implementations that must be corrected before relying on the platform for production automation.

## Phase 0 Source-Indexed Matrix

This compact index uses the exact fields requested for Phase 0. It points to the detailed matrix and findings above for surrounding behavior and remediation order.

| Area | File | Function/Class | Status | Evidence | Problem | Recommended Fix | Priority |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Worker escalation | `apps/worker-service/src/worker/worker.service.ts` | `runEscalationScan` | DUMMY | Fixed `seed_incident_1`/`org_acme` candidate | Never reads eligible incidents | Add an authenticated/projection-backed eligible-incident query and idempotent events | P0 |
| Worker SLA | `apps/worker-service/src/worker/worker.service.ts` | `runSlaBreachScan` | DUMMY | Fixed threshold and duration fixture | Emits fabricated breach/notification data | Evaluate durable incident/SLA policy and deduplicate breach events | P0 |
| Worker retries | `apps/worker-service/src/worker/worker.service.ts` | `runNotificationRetrySweep` | DUMMY | Fabricated retry ID and recipient | Does not find failed notifications | Add a bounded retryable-notification API/projection | P0 |
| Worker DLQ | `apps/worker-service/src/worker/dlq.reprocessor.ts` | `requeueOnce` | DUMMY | Enqueues synthetic `{ requeuedAt, source }` messages | Does not consume DLQ messages | Preserve and requeue actual DLQ payloads with retry limits | P0 |
| Notification email | `apps/notification-service/src/notifications/providers/email.provider.ts` | `EmailProvider.send` | DUMMY | Delay plus fabricated message ID | No SMTP/API delivery occurs | Configure SMTP/provider client and record actual outcome | P0 |
| Notification webhook | `apps/notification-service/src/notifications/providers/webhook.provider.ts` | `WebhookProvider.send` | DUMMY | Delay plus fabricated message ID | No HTTP delivery or SSRF controls | Add validated HTTP delivery, signing, timeouts, retry, and circuit policy | P0 |
| In-app notification | `apps/notification-service/src/notifications/providers/inapp.provider.ts` | `InAppProvider.send` | DUMMY | Delay plus fabricated message ID | Neither persists nor pushes notifications | Persist in-app records and use an authenticated realtime channel | P0 |
| Notification API | `apps/notification-service/src/notifications/notifications.controller.ts` | `send`, `list` | PARTIAL | No JWT/RBAC guard; accepts organization/user IDs | Caller can select another tenant or recipient | Derive organization and authorization from principal | P0 |
| File API | `apps/file-service/src/files/files.controller.ts` | `FilesController` routes | PARTIAL | No JWT/RBAC guard | Upload/download/delete scope is caller controlled | Require authenticated tenant ownership and object verification | P0 |
| Analytics API | `apps/analytics-service/src/analytics/analytics.controller.ts` | `overview`, `listIncidents`, `daily` | PARTIAL | Organization ID comes from request query | Cross-tenant reads are possible from direct route | Guard routes and derive tenant from JWT | P0 |
| Audit API | `apps/audit-service/src/audit/audit.controller.ts` | `list` | PARTIAL | Organization ID comes from request query | Cross-tenant audit reads are possible | Guard routes and derive tenant from JWT | P0 |
| Audit notification event | `apps/audit-service/src/audit/audit.service.ts` | `processNotificationSent` | PARTIAL | Writes `organizationId: 'unknown_org'` | Audit event is not tenant attributable | Require organization in notification-sent contract | P0 |
| Incident lifecycle | `apps/incident-service/src/incidents/incidents.service.ts` | `updateIncidentStatus` | PARTIAL | Direct enum update with timestamps | Invalid status transitions are accepted | Introduce transition policy and tests | P1 |
| Incident event delivery | `apps/incident-service/src/incidents/incidents.service.ts` | `createIncident`, event publishers | PARTIAL | Publish happens after DB transaction | Database commit can succeed without event delivery | Add transactional outbox and relay for critical lifecycle events | P1 |
| RabbitMQ contracts | `packages/shared/src/messaging/event-bus.ts` | `subscribe` | PARTIAL | Parses/casts JSON without schema validation | Malformed events reach consumers | Validate shared Zod contracts at each consumer boundary | P1 |
| Redis locks | `packages/shared/src/cache/redis-cache.ts` | `setNx`, `del` callers | PARTIAL | Locks use value `1`; release is unconditional | Expired owner can delete a new owner's lease | Use random lease tokens with compare-and-delete | P1 |
| AI provider | `apps/ai-service/src/llm/llm-provider.service.ts` | `OpenAiCompatibleProvider.investigate` | PARTIAL | Real OpenAI-compatible HTTP call, but incident metadata only | No tool use, retries, usage limits, or output validation depth | Add capability model, strict schema, retry/rate/token budgets | P0 |
| AI disabled mode | `apps/ai-service/src/llm/llm-provider.service.ts` | `DisabledLlmProvider.investigate` | DUMMY | Fixed empty analysis and generic event evidence | Not a real investigation | Surface explicit disabled/not-configured result only | P1 |
| AI tools | `apps/ai-service/src/tools/tool-catalog.ts` | `READ_ONLY_TOOL_CATALOG` | MISSING | Two metadata entries only | No registry/executor/auth/audit or required integrations | Build typed, tenant-scoped read tool framework | P0 |
| AI investigation loop | `apps/ai-service/src/investigation/investigation.service.ts` | `processIncidentCreated` | PARTIAL | Single provider call and persistence | No evidence collection, hypotheses testing, bounded steps, or timeout budget | Add evidence-first bounded orchestration | P0 |
| AI event retry | `apps/ai-service/src/investigation/investigation.service.ts` | `processIncidentCreated` error path | PARTIAL | Failure creates terminal checkpoint | Failed provider calls cannot be retried from event | Separate receipt and terminal checkpoints; configure DLQ/retry | P1 |
| AI tenant reads | `apps/ai-service/src/investigation/investigation.service.ts` | `getByIncident`, `list` | REAL | Both query `organizationId: user.orgId` | Tool/integration paths do not yet exist to extend this boundary | Preserve this pattern in all future tools/RAG | P1 |
| RAG / runbooks | `apps/ai-service/` | Knowledge subsystem | MISSING | No document model, embedding client, vector store, or retriever | AI has no tenant-isolated knowledge source | Add indexed runbooks/history with metadata filtering and provenance | P0 |
| Remediation / verification | `apps/ai-service/` | Policy/execution subsystem | MISSING | Recommendation records only | No authorization, approval, action registry, executor, or verification | Implement after read-only investigation reaches evidence-backed output | P0 |
| Frontend investigation UI | `apps/frontend/src/pages/incidents/IncidentDetailPage.tsx` | Investigation panel | PARTIAL | Renders persisted fields/tool activity | Can show disabled output as completed analysis; no action/status UX | Distinguish unavailable/insufficient-evidence and add protected controls later | P1 |
| Prisma migrations | `apps/*/prisma/schema.prisma`, Dockerfiles | Prisma deployment flow | PARTIAL | Schemas exist; Docker starts with `prisma db push` | No committed migration history/production migration enforcement | Create Prisma migrations and use `migrate deploy` in production | P1 |
| Docker / Nginx | `docker-compose.yml`, `infra/nginx/conf.d/incident-flow.conf` | Service topology/routing | PARTIAL | Full local dependency topology and direct routes exist | Directly exposed unguarded services bypass the intended gateway boundary | Restrict service ports/routes and enforce one authenticated edge | P0 |
| Environment | `.env.example` | AI/infrastructure configuration | PARTIAL | AI and SMTP variables documented | Notification provider, tool integrations, limits, and production secret checks absent | Document all integration settings and validate startup config | P1 |
| Tests | repository-wide | Test suites | MISSING | No `*.spec.*` or `*.test.*` files found; several scripts echo success | No automated confidence for P0 paths | Add unit, integration, tenant-security, and end-to-end tests | P0 |

## Phase 0 Validation Performed

- `node_modules/.bin/tsc --noEmit -p packages/contracts/tsconfig.json` passed.
- `node_modules/.bin/tsc --noEmit -p packages/shared/tsconfig.json` passed.
- AI Service and Worker Service Nest builds passed.
- Frontend production build passed. Vite reported a package module-type warning and a 646.68 kB JavaScript chunk warning.
- Notification Service Nest build failed before code emission: its `@prisma/client` is generated for the AI schema (`InvestigationCreateInput`) rather than the notification schema (`NotificationCreateInput`). This corroborates the shared Prisma client-generation risk; it must be fixed through service-isolated Prisma client generation before trusting recursive builds.
- No executable repository test files were found. Root `pnpm test`, `pnpm lint`, and `pnpm build` did not produce a usable result in this shell environment, so package-local, direct validation commands were used where available. The listed `test`/`lint` scripts are also absent or placeholder commands in multiple workspaces.
