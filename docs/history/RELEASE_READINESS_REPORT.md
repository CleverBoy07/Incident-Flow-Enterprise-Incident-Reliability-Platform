# IncidentFlow Release Readiness Report

Date: 2026-10-11
Branch: `main`
HEAD at inspection: `3b2dede` (`Initial commit`)
Overall status: **NOT YET VERIFIED**

Latest security verification: 2026-10-01. No confirmed unresolved P0 security vulnerability remains in the current source; production readiness is still blocked by non-security capability gaps and untested live failure scenarios.

## Initial Repository State

The repository was already a heavily modified worktree containing Stage 2-8 source, generated clients, frontend changes, infrastructure changes, and implementation reports. Existing changes were preserved. The current architecture remains a pnpm monorepo with seven Prisma-owning services, NestJS services, a Vite frontend, PostgreSQL, Redis, RabbitMQ, MinIO, Nginx, Prometheus, and Grafana.

The implementation audit and Phase 8 report identify substantial known limitations, including incomplete direct-service authorization, dummy Worker jobs, incomplete operational integrations, missing broad automated coverage, and production migration discipline concerns.

## Changes Made During This Stabilization Pass

- Added service-local Prisma output configuration to the seven source schemas under `apps/*/prisma/schema.prisma`.
- Redirected Prisma imports in service TypeScript and existing seed scripts from the shared `@prisma/client` output to each service's `generated/prisma` client.
- Exported the existing `IncidentInternalClient` and `KnowledgeService` providers from the AI tool framework module so the AI application can start.
- Secured direct Notification, Analytics, Audit, and File routes with JWT-derived tenant scope and added tenant-isolation regressions.
- Removed known JWT fallback secrets from Auth, Incident, and AI and added fail-closed startup regressions.
- Hardened Worker and Notification DLQ handling, Redis lock ownership, RabbitMQ backpressure, and Worker shutdown with isolated reliability tests.
- No database data, volumes, secrets, dependency versions, or Git history were deleted or reset.

Generated client directories are build outputs and remain present in the current worktree; they should be handled according to the repository's intended tracking policy before release.

## Validation Results

| Area | Status | Evidence |
|---|---|---|
| Prisma isolation | **PASS** | Each of the seven Prisma services generated its local client and built successfully. Analytics and AI were generated/built repeatedly in alternating order without cross-service type failures. |
| Full workspace build | **PASS** | `pnpm build` completed for contracts, shared, all Nest services, and the frontend. |
| Frontend production build | **PASS** | Vite build completed. Existing advisory: generated JavaScript chunk is 651.59 kB and exceeds the 500 kB warning threshold. |
| AI tests | **PASS** | 20 tests passed, 0 failed, including the JWT fail-closed regression. |
| Notification tests | **PASS** | 7 tests passed, 0 failed, including tenant scope and DLQ handoff regressions. |
| Auth and Incident security tests | **PASS** | 1 JWT fail-closed regression passed in each service; Incident Service has 7/7 focused tests passing, including tenant-scoped service listing and creation. |
| Analytics, Audit, and File security tests | **PASS** | 1 tenant-scope regression passed in each service. |
| Worker reliability tests | **PASS** | 6 isolated tests passed, covering lock ownership, Rabbit backpressure, DLQ retry/quarantine, and shutdown cleanup. |
| Workspace configured tests | **PASS** | 46 meaningful tests passed across AI, Analytics, Audit, Auth, File, Incident, Notification, and Worker packages. API Gateway, contracts, and shared package scripts remain placeholders. |
| Frontend tests | **NOT CONFIGURED** | No frontend test framework exists; the production build remains the available automated frontend check. |
| Compose syntax | **PASS** | `docker compose config --quiet` completed. It warned that optional `AI_SERVICE_TOKEN` is unset. |
| Container builds | **PASS** | `docker compose build` completed for all configured images. |
| Runtime startup | **PASS** | Stack started without volume deletion. PostgreSQL, Redis, RabbitMQ, MinIO, application services, Nginx, Prometheus, and Grafana were running. |
| Health endpoints | **PASS** | Nginx `/healthz`, gateway `/api/v1/health`, and service health endpoints returned 200 after startup. |
| Gateway routing | **PARTIAL** | Gateway health routing was verified. The complete authenticated incident workflow was not exercised. |
| AI runtime | **PASS** | AI initially exposed two missing Nest provider exports; both were fixed. The rebuilt service starts and `/health` returns 200. External LLM operation remains unconfigured. |
| External AI provider integration | **BLOCKED** | The adapter is OpenAI-compatible chat completions with bearer auth, JSON response mode, registered tool-call aliases, and a 30-second default timeout. `LLM_BASE_URL` and `LLM_API_KEY` are present in `.env` but empty; `AI_SERVICE_TOKEN` is missing. No live request was attempted. |
| Deterministic AI/provider verification | **PASS** | AI build passed and 20/20 tests passed, covering tool allowlisting, tenant override rejection, bounded calls/timeouts, redaction, unavailable providers, knowledge retrieval, agent persistence, and JWT fail-closed behavior. These tests use fakes and do not prove live provider connectivity. |
| Browser end-to-end verification | **PARTIAL** | Authentication, protected-route redirect, dashboard, incident SPA routing, empty state, validation, logout, desktop navigation, and narrow mobile login were exercised. The full incident lifecycle now passes through authenticated HTTP integration; browser-control infrastructure was unavailable for a visual rerun. |
| Diff whitespace | **PASS** | `git diff --check` completed without findings. |

## Docker and Infrastructure Notes

The stack was started with `docker compose up -d` and no destructive command was used. The AI service initially entered a restart loop because its module did not export providers consumed by another module. Those provider-boundary defects were corrected and the service became healthy. Compose still reports an unset `AI_SERVICE_TOKEN`; this is a configuration limitation, not a fabricated successful LLM integration.

## P0 Security Remediation

| Finding | Disposition | Root cause and evidence | Fix and regression validation |
|---|---|---|---|
| Direct service controllers accepted caller-supplied tenant/user scope | **CONFIRMED and FIXED** | Notification, Analytics, Audit, and File public controllers had no JWT guard and passed body/query organization IDs into tenant-scoped operations. | Added fail-closed JWT strategies/guards, derived organization and uploader IDs from `req.user`, and preserved the worker/AI token routes. Regression tests passed: Notification 1, Analytics 1, Audit 1, File 1. |
| Known JWT fallback secret | **CONFIRMED and FIXED** | Auth, Incident, and AI accepted `change_me_access_secret` when `JWT_ACCESS_SECRET` was missing; Auth signing configuration had the same fallback. | Removed all executable-source fallback secrets and made startup throw when the access secret is absent. Regression tests passed: Auth 1, Incident 1, AI 1. |
| AI tool authorization/security boundary | **P0 classification not reproduced as an access bypass** | Current tool policy requires server-created organization, incident, and investigation context; validator rejects tenant fields in model arguments; existing tests cover tenant override rejection and redaction. | No speculative redesign made. Existing AI security tests pass, including tool tenant override, bounded tools, redaction, and unavailable integrations. Remaining risks are documented below. |
| Worker synthetic operational behavior | **STALE / NOT REPRODUCED** | The historical audit names fixed fixtures, but current Worker source uses authenticated Incident/Notification service queries and real DLQ reads. | Preserved current implementation; Worker reliability regressions are covered below. |
| Missing AI operational integrations/RAG/remediation | **CAPABILITY GAP, NOT A CONFIRMED SECURITY VULNERABILITY** | Integrations remain unavailable, but current registered tools require server-side investigation context and reject tenant overrides. | No speculative security redesign. Existing AI security regressions pass; capability work remains blocked/out of scope. |

The direct-route fixes changed `apps/notification-service`, `apps/analytics-service`, `apps/audit-service`, and `apps/file-service` controllers, auth modules, JWT strategies, and tenant-scoped service methods. The fallback-secret fix changed Auth, Incident, and AI JWT configuration and added fail-closed tests.

## Remaining Security and Reliability Findings

- **P1:** Event contracts lack consistent consumer-side schema validation and outbox/publisher-confirm guarantees.
- **P1:** Production Docker startup uses `prisma db push` in multiple services rather than a demonstrated migration deployment workflow.
- **P1:** Webhook DNS validation does not fully eliminate DNS-rebinding risk without controlled egress.
- **P1:** File upload completion trusts client metadata and needs object verification and stronger limits.
- **P1:** AI failed-event checkpoint semantics can prevent automatic retry after provider failure.

No unsafe security change was made without a focused implementation and integration test. These findings prevent a production-ready classification.

## Automated Coverage Expansion

The highest-priority deterministic gaps were covered without external credentials or shared infrastructure:

- Incident Service: idempotency-key enforcement, authenticated tenant-scoped creation and event publication, cross-tenant read denial, status/activity persistence, and status event publication.
- Analytics Service: incident-created projection writes, tenant propagation, SLA metric derivation, and duplicate-event idempotency.
- Audit Service: tenant-scoped audit persistence and duplicate-event idempotency.
- File Service: tenant-scoped download lookup.
- Notification Service: authenticated tenant scope and DLQ publication failure recovery, alongside existing provider tests.
- Worker Service: lock ownership, RabbitMQ backpressure, transient DLQ retry, malformed-message quarantine, Redis/Rabbit shutdown, and existing reliability coverage.
- AI Service: existing deterministic tool-policy, tenant-override, bounded execution, redaction, unavailable-provider, and JWT regression coverage.

The normal package scripts now execute these tests. No test claims live RabbitMQ, Redis, PostgreSQL, MinIO, SMTP, external LLM, or browser integration; those remain separate prerequisites.

## External AI Provider Verification

The current adapter is `OpenAiCompatibleProvider` in `apps/ai-service/src/llm/llm-provider.service.ts`. It sends requests to `${LLM_BASE_URL}/chat/completions` using `LLM_API_KEY` as a bearer token and `LLM_MODEL` as the model identifier. The investigation agent sends only registered tool schemas, maps dotted internal tool names to provider-safe aliases, bounds tool turns through existing agent limits, and validates final JSON before persistence.

Configuration status was checked by variable presence/non-empty state only; no secret values were printed. `LLM_BASE_URL` and `LLM_API_KEY` are empty in the local `.env`, and `AI_SERVICE_TOKEN` is absent. Therefore:

- **BLOCKED:** Live provider connectivity, minimal model request, real function/tool calling, and a real persisted investigation.
- **PASS:** Deterministic provider error, timeout, response-shape, tool-call, tenant-boundary, and unavailable-provider tests.
- **NOT TESTED:** External provider rate-limit behavior and provider-specific structured-output/tool-call compatibility.

To perform the bounded live check later, provide these variables through the existing secret/environment mechanism without committing them:

```text
AI_ENABLED=true
LLM_PROVIDER=<openai-compatible-provider-name>
LLM_BASE_URL=<provider-base-url>
LLM_API_KEY=<secret-at-runtime>
LLM_MODEL=<deployed-model-name>
LLM_TIMEOUT_MS=30000
AI_SERVICE_TOKEN=<internal-service-secret>
```

Then run `pnpm --filter @incident/ai-service build`, `pnpm --filter @incident/ai-service test`, start only the required isolated stack if appropriate, and make one bounded investigation request using a non-sensitive local incident. Do not report live success unless the provider request and persisted investigation are observed.

## Browser End-to-End Verification

Environment: local Docker Compose stack, frontend through `http://localhost`, and the existing Nginx/API paths. A non-sensitive local browser verification owner account was created through the real signup flow; credentials are intentionally not recorded.

| Workflow | Status | Evidence / limitation |
|---|---|---|
| Signup and authenticated dashboard | **PASS** | Organization/user creation completed and dashboard rendered zero-state analytics. |
| Invalid login | **PASS** | Wrong password produced the safe `invalid credentials` message and retained the login page. |
| Protected route while signed out | **PASS** | After sign-out, direct `/dashboard` navigation redirected to `/login`. |
| Incident SPA routing | **PASS after fix** | Dashboard navigation originally sent `/incidents/` to the Incident API and returned 401 JSON. SPA routes were moved to `/app/incidents` while API paths remain `/incidents`; the browser then rendered the incident list. |
| Incident empty state and required fields | **PASS** | `/app/incidents` rendered the empty state; submitting an empty declaration was blocked by native required/min-length validation. |
| Incident creation/detail/status/comments | **PASS (authenticated HTTP integration)** | A tenant-scoped service was created through the supported API, then used to create, open, acknowledge, comment on, and inspect an incident. Browser-control infrastructure was unavailable for a visual rerun in this environment. |
| Notifications/external delivery | **NOT TESTED** | No real email/webhook destination was used. |
| AI investigation | **BLOCKED** | Provider configuration remains unavailable; no live AI call was attempted. |
| Desktop navigation | **PASS** | At 1280x800, sidebar, admin links, logout, dashboard, and incident navigation rendered. |
| Narrow mobile login | **PASS** | At 288x640, login form and controls remained visible and usable; a screenshot was captured. |

Two reproducible defects were fixed during this browser pass: the `/incidents` SPA/API route collision, and stale incident list results after creation because query-specific Redis keys were not invalidated. The route fix changed frontend SPA paths in `apps/frontend/src/App.tsx`, dashboard/sidebar/detail/list links. The cache fix changed `packages/shared/src/cache/redis-cache.ts` and `apps/incident-service/src/incidents/incidents.service.ts`, with an Incident lifecycle regression covering prefix invalidation.

The browser console also reported a WebSocket handshake failure against `ws://localhost/?token=...` and existing React Router future-flag warnings. Source inspection confirms the frontend has no Socket.IO/WebSocket client and Incident Service exposes a Socket.IO namespace at `/incidents`; Nginx has no WebSocket upgrade proxy to the Incident Service. The reported root URL does not match that backend namespace or any current frontend source. No speculative proxy or authentication change was made; realtime remains unverified.

## Service Setup and Incident Lifecycle Verification (2026-10-11)

### Root Cause and Safe Setup

`Service` is owned by Incident Service and requires an organization ID, but the application had no authenticated service-management endpoint. The existing seed creates only the hard-coded `org_acme` fixture, while the browser-created organization has a different tenant ID. The incident form therefore asked users for a raw `serviceId` they could not safely discover.

Added the smallest supported management surface: authenticated `GET /services` returns only active, non-deleted services in the JWT organization; `POST /services` is limited to owner/admin roles and derives the organization from the JWT. Per-tenant slug uniqueness remains enforced by the existing database constraint. The declaration modal now loads this list as a required selector. No schema migration, database reset, or direct database fabrication was used.

Nginx now proxies `/services` to Incident Service. Exact `/incidents` and `/services` proxy locations were added after live verification exposed an HTTP 301 trailing-slash redirect that could convert frontend POSTs to GETs.

### Live Authenticated HTTP Results

A non-sensitive test owner and service were created through the public Auth and Service APIs; a second non-sensitive test organization was created for isolation verification. No credentials or tokens are recorded here.

| Workflow | Result | Evidence |
|---|---|---|
| Create and list tenant service | **PASS** | `POST /services` returned 201; authenticated `GET /services` returned exactly the created service. |
| Create and open incident | **PASS** | `POST /incidents` returned 201 with the tenant service ID; `GET /incidents/:id` returned 200. |
| Update status | **PASS** | `PATCH /incidents/:id/status` returned 200 with `ACKNOWLEDGED`. |
| Add and retrieve comment | **PASS** | Comment POST returned 201; comments endpoint returned one comment. |
| Timeline/activity and list refresh | **PASS** | Activity endpoint returned three entries (create, status change, comment); tenant incident list returned the new incident. |
| Cross-tenant incident access | **PASS** | A second tenant received 404 for the first tenant's incident ID. |
| Cross-tenant service access | **PASS (list surface)** | The second tenant's `GET /services` returned an empty list and exposes no ID-addressable service read route to alter. |

Focused Incident Service tests passed **7/7**, including added tenant-scoped service-listing and creation regressions. Docker rebuilt Incident Service, Frontend, and Nginx successfully; the frontend production build passed. `git diff --check` passed.

## Worker Reliability Remediation

| Finding | Disposition | Root cause and evidence | Fix and validation |
|---|---|---|---|
| Worker used synthetic escalation/SLA/retry/DLQ fixtures | **NOT REPRODUCED in current source** | Current `WorkerService` queries Incident and Notification internal endpoints, publishes real candidate IDs, and reads `notification.dlq`. The audit evidence is stale relative to the current worktree. | No rewrite was made. The current authenticated service-token paths remain preserved. |
| Redis lock could delete a newer owner after TTL expiry | **CONFIRMED and FIXED** | Worker used constant lock values and unconditional `del`; a slow owner could delete a replacement worker's lock. | Added random ownership tokens and atomic compare-and-delete `releaseLock`. Regression covered lock ownership and passed. |
| RabbitMQ writes could return before channel backpressure drained or broker confirmation | **CONFIRMED and FIXED** | Shared `publish`/`sendToQueue` exposed amqplib's boolean buffer result while callers treated the operation as complete. | Shared writes now await both broker confirmation and `drain` when the channel reports backpressure; negative confirms, channel close/error, and a bounded confirmation timeout reject the operation. Focused fake-channel regressions cover these paths. |
| DLQ forwarding failure could discard the message | **CONFIRMED and FIXED** | Worker sent to `notification.jobs`, then acknowledged on success; the failure path used `nack(false)`, removing the original DLQ message. | Forwarding failures now use `nack(true)`. Regression passed with a simulated broker failure. |
| Malformed DLQ payload could be lost or loop forever | **CONFIRMED and FIXED** | Invalid JSON shared the transient-failure path and had no quarantine destination. | Added durable `notification.poison` quarantine; quarantine failure requeues the original. Regression passed. |
| Notification consumer could lose an event if DLQ publication failed | **CONFIRMED and FIXED** | The consumer attempted `sendToQueue('notification.dlq', event)` and then used `nack(false)`; a failed DLQ publish escaped into the non-requeue path. | DLQ publication failure now uses `nack(true)`. Regression passed. |
| Worker shutdown left Redis/Rabbit connections unmanaged | **CONFIRMED and FIXED** | Worker did not enable shutdown hooks or close its clients. | Added Nest shutdown hooks and `OnApplicationShutdown` cleanup. Regression passed. |
| Escalation event deduplication | **REMAINING RISK / BLOCKED** | Escalation events have no observed downstream consumer or durable idempotency record. A Redis marker cannot safely eliminate the publish-then-crash duplicate/loss window. | No unsafe deduplication was added. Next safe step is a durable consumer-side idempotency contract or outbox-backed event identity. |

Worker changes are in `apps/worker-service`, `apps/notification-service/src/notifications/queue.consumer.ts`, `packages/shared/src/cache/redis-cache.ts`, and `packages/shared/src/messaging/rabbitmq-client.ts`. The isolated suites are `apps/worker-service/test/reliability.spec.js` and the Notification tests.

## Known Limitations and Blockers

- **BLOCKED:** Real LLM investigation verification because `AI_SERVICE_TOKEN` is unset and no external model configuration was supplied.
- **NOT TESTED:** Full browser visual rerun of service selection, incident lifecycle, and responsive screenshots because browser-control infrastructure was unavailable. Authenticated HTTP integration verified the lifecycle and tenant isolation against the running stack.
- **NOT TESTED:** Live RabbitMQ/Redis failure injection, worker restart recovery against external services, and end-to-end DLQ movement. The six worker regressions use isolated fakes and do not alter shared queues or Redis keys.
- **BLOCKED:** Production-readiness certification until the remaining P1 reliability risks, unavailable integrations, and live failure-injection checks are resolved or formally accepted.
- Frontend has the existing PostCSS module-type warning and bundle-size advisory.

## Reproduction Commands

```bash
pnpm install --frozen-lockfile
pnpm --filter @incident/analytics-service prisma:generate
pnpm --filter @incident/analytics-service build
pnpm --filter @incident/ai-service prisma:generate
pnpm --filter @incident/ai-service build
pnpm build
pnpm test
pnpm --filter @incident/incident-service test
pnpm --filter @incident/analytics-service test
pnpm --filter @incident/audit-service test
pnpm --filter @incident/file-service test
pnpm --filter @incident/notification-service test
pnpm --filter @incident/worker-service test
pnpm --filter @incident/ai-service build
pnpm --filter @incident/ai-service test
cd apps/frontend && pnpm build
pnpm --filter @incident/incident-service test
docker compose config --quiet
docker compose build
docker compose up -d
curl http://localhost/healthz
curl http://localhost:8080/api/v1/health
curl http://localhost:4011/health
```

Do not use `docker compose down -v` against an environment whose persisted data must be retained.

## Release Decision

## Final Release Readiness Audit (2026-10-11)

### Commands Executed in This Audit

| Command / check | Result |
| --- | --- |
| `docker compose config --quiet` | **PASS**; Compose remains syntactically valid. It reports unset optional `AI_SERVICE_TOKEN`. |
| `docker compose build` | **PASS**; all configured application and Nginx images built successfully. |
| `docker compose exec -T <service> pnpm test` for Auth, Incident, Notification, Analytics, Audit, File, Worker, and AI | **PASS**; 48 tests passed, 0 failed: Auth 1, Incident 7, Notification 7, Analytics 3, Audit 3, File 1, Worker 6, AI 20. |
| `docker compose exec -T frontend pnpm build` | **PASS**; Vite production build completed. PostCSS module-type and 651.59 kB chunk-size advisories remain. |
| `docker compose ps` and Incident Service `/health` | **PASS**; the audited application containers were running and Incident Service returned HTTP 200. |
| `git diff --check` | **PASS**; no whitespace errors. |
| Environment-example and runtime-presence review | **PASS with production action**; example LLM values are blank and internal-token entries are placeholders. The local runtime has empty `LLM_BASE_URL` and `LLM_API_KEY`, and no `AI_SERVICE_TOKEN`. No values were exposed. |

The root `pnpm -r test` and `pnpm -r build` aggregate commands were not used because this already-running Compose environment builds/tests service-local workspaces. The executed per-service commands cover every non-placeholder test script; API Gateway has only `echo "test configured"`, and the frontend has no test script.

### Capability Classification

| Capability | Classification | Audit evidence |
| --- | --- | --- |
| Authentication, role authorization, tenant-scoped services/incidents, incident lifecycle, cache invalidation | **Verified** | Focused tests plus the recorded live authenticated workflow and cross-tenant HTTP checks. |
| Worker lock/DLQ handling and notification failure behavior | **Verified deterministically** | Worker 6/6 and Notification 7/7 tests; no live broker-failure injection was performed. |
| Email and webhook providers | **Implemented, not end-to-end verified** | Provider tests cover absent configuration, SMTP result/error mapping, webhook URL validation, and HTTP response handling. No configured safe recipient/endpoint exists. |
| AI investigation | **Blocked by configuration** | AI deterministic suite is 20/20, but no live provider or internal AI service token is configured. |
| Realtime incident updates | **Verified locally, not a production-readiness clearance** | Authenticated Socket.IO uses server-derived organization rooms, Nginx WebSocket proxying, focused tests, and a bounded live cross-tenant test. Production still needs the separate operational controls listed below. |
| Browser visual lifecycle rerun | **Unverified in this audit environment** | No controllable browser session was available. Earlier browser findings and the live HTTP lifecycle evidence remain documented separately. |

### Confirmed Audit Findings

- Corrected `docs/api.md`: the create-incident example sent an unsupported `tags` property that the strict DTO rejects, and it omitted the implemented tenant-scoped Service API.
- Realtime is an implemented and locally verified client workflow; its authenticated tenant-room design and evidence are recorded in the final Secure Realtime Verification section below.
- `.env.example` contains development defaults for local database/broker/object-store passwords in addition to placeholders for JWT and internal service tokens. They are not live credentials, but production deployment must replace every example/default value through a secret manager and must never reuse them.

### Prioritized Blockers and Closure Steps

1. **P1 — External notification delivery is unverified.** Configure an approved test SMTP recipient and/or public test webhook through the runtime secret mechanism; execute one bounded delivery per channel and record provider receipt and persisted status. Do not use arbitrary destinations.
2. **P1 — Live AI investigation is blocked.** Supply `AI_SERVICE_TOKEN`, `LLM_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL`, and the enabled provider setting through a secret manager; then perform one bounded non-sensitive investigation and verify its persisted result and audit trail.
3. **P1 — Production migration discipline remains incomplete.** Application startup no longer runs `prisma db push`, and clean migration initialization now passes, but each persistent schema still needs provenance-backed existing-schema baselining, approval, and one controlled deployment-window check. Resolve or accept the event-outbox and webhook DNS-rebinding risks, and conduct controlled live failure-injection/recovery checks.
4. **P2 — Documentation and production configuration hygiene.** Keep API docs generated/contract-tested against strict DTOs, replace all development example defaults at deployment, and address frontend PostCSS and bundle-size advisories.

### Recommendation

**Ready for a local demonstration of authenticated incident management, with limitations; not production-ready and not a verified release candidate.** Core HTTP incident workflows, tenant isolation, deterministic worker handling, and local startup evidence are strong. Production release remains blocked by required-but-incomplete realtime delivery, unverified external notifications, unavailable live AI credentials, and outstanding P1 operational controls.

## Secure Realtime Verification (2026-10-11)

Realtime is now implemented and locally verified as a tenant-isolated Incident Service capability. The design uses the existing access JWT and never accepts a client-supplied organization ID or room name:

- Clients connect to the Socket.IO `/incidents` namespace through Nginx `/socket.io/` and send the access token exclusively in the Socket.IO `auth.token` handshake field. The browser client derives its origin from the existing API endpoint and explicitly appends `/incidents`.
- Incident Service verifies the token with the required `JWT_ACCESS_SECRET`, derives `orgId`, stores the validated user on socket data, and joins only the server-owned `organization:<orgId>` room.
- Missing, malformed, expired, or invalid tokens receive a generic `unauthorized` connection error and join no room.
- Created and updated incident events and comments are emitted only to the originating organization room. Incident payloads omit `organizationId` and other unnecessary internal fields.
- The React incident list and detail pages establish one subscription per mounted view, use Socket.IO reconnect behavior, refetch the affected view instead of locally fabricating state, and remove every listener/socket on unmount or logout/session replacement. HTTP remains the fallback when realtime is unavailable.

### Realtime Tests Executed

| Validation | Result |
| --- | --- |
| Incident Service deterministic suite | **PASS: 11/11**. Includes valid authenticated room derivation; missing, invalid, and expired-token rejection; organization-scoped delivery; minimized payload checks; successful event publication; no false realtime event after failed creation; and JWT fail-closed behavior. |
| Frontend realtime-client suite | **PASS: 2/2**. Verifies the `/incidents` namespace, handshake auth payload, websocket path/transports, event forwarding, listener/socket cleanup, and session-wide logout cleanup. |
| Bounded local Nginx Socket.IO E2E | **PASS: 1/1**. Created two non-sensitive organizations, rejected an unauthenticated client, connected both authenticated clients through Nginx, delivered tenant A's creation only to tenant A, verified tenant B received nothing, then disconnected/reconnected tenant A and delivered its status update. |
| Nginx validation | **PASS**. `docker compose exec -T nginx nginx -t` completed after the affected services were rebuilt/restarted. |
| Affected Docker builds | **PASS**. Incident Service, frontend, and Nginx were rebuilt/restarted successfully. |
| Frontend production build / Compose config / `git diff --check` | **PASS**. Frontend bundle warning remains (694.62 kB); Compose reports optional `AI_SERVICE_TOKEN` unset; no correctness failure. |

The package-manager wrapper (`pnpm`) hung in this local execution context, and the Nest CLI build adapter is incompatible with installed Node 26 (`host.onUnRecoverableConfigFileDiagnostic is not a function`). Equivalent direct checks passed: `apps/incident-service/node_modules/.bin/tsc -p apps/incident-service/tsconfig.json --pretty false`, the service Node test suite, and `apps/frontend/node_modules/.bin/vite build`. These environment-specific runner limitations do not invalidate the containerized E2E result.

The E2E test does not deliberately fault the Socket.IO transport while retaining HTTP; the frontend’s HTTP path is independent of the realtime client and successful authenticated incident HTTP lifecycle verification is recorded above. A browser-level transport-failure injection remains desirable before a production release.

Realtime no longer blocks a local demonstration. It does not change the production recommendation: external notification delivery, live AI configuration, migration discipline, outbox/publisher guarantees, and controlled failure-injection verification remain outstanding P1 risks.

## Prisma Migration Safety Assessment (2026-10-11)

All seven state-owning service images now start the already-built application
only. `prisma db push` has been removed from the Auth, Incident, Notification,
Analytics, Audit, File, and AI Docker entrypoints, so application replicas can
no longer independently alter their owned PostgreSQL schemas at startup.

`docs/PRISMA_MIGRATION_RUNBOOK.md` defines the serialized, fail-fast deployment
gate (`scripts/migrate-deploy.sh`), backup requirement, migration order,
existing-database baselining procedure, and forward-fix recovery process.

| Service schema | Migration history / clean-validation result | Safe deployment status |
| --- | --- | --- |
| `auth` | `20261011061427_verified_baseline` | **Clean initialization verified; existing-schema baselining blocked pending authoritative evidence and approval** |
| `incident` | `20261011061434_verified_baseline` | **Clean initialization verified; existing-schema baselining blocked pending authoritative evidence and approval** |
| `notification` | `20261011061435_verified_baseline` | **Clean initialization verified; existing-schema baselining blocked pending authoritative evidence and approval** |
| `analytics` | `20261011061436_verified_baseline` | **Clean initialization verified; existing-schema baselining blocked pending authoritative evidence and approval** |
| `audit` | `20261011061436_verified_baseline` | **Clean initialization verified; existing-schema baselining blocked pending authoritative evidence and approval** |
| `files` | `20261011061437_verified_baseline` | **Clean initialization verified; existing-schema baselining blocked pending authoritative evidence and approval** |
| `ai` | Reconstructed `20260910000000_verified_baseline` plus three phase migrations | **Clean initialization verified; existing-schema baselining blocked pending authoritative evidence and approval** |

All seven source Prisma schemas validated with Prisma 5.22.0 using a non-live
placeholder URL, and all seven clients generated successfully. `docker compose
config --quiet` passed (with the existing optional `AI_SERVICE_TOKEN` warning),
and all seven changed service images built successfully with their new
non-mutating startup commands. Image inspection confirmed each command is
`["pnpm", "start"]`.
No migration, `migrate resolve`, `db push`, reset, schema deletion, or data
mutation was run against the existing persistent database. `git diff --check`
passed.

### Baseline reconstruction and disposable validation continuation

The six service baselines and the reconstructed AI base were reviewed with all
committed phase migrations. In an explicitly named disposable PostgreSQL
container, a newly created empty validation database was used with the seven
separate service schemas. For Auth, Incident, Notification, Analytics, Audit,
File, and AI, respectively, `prisma migrate deploy` succeeded, `prisma migrate
status` reported the schema up to date, and `prisma migrate diff --from-url
... --to-schema-datamodel ... --exit-code` reported no difference. AI applied
its base followed by Phase 3, Phase 4, and Phase 7 migrations in sequence.

The local disposable environment contains databases named as restored copies,
but the repository provides no backup identifier, schema-only dump, source
database identity, or provenance that proves either is authoritative evidence
for a persistent schema. They were not used to mark migrations applied, and no
`migrate resolve` was run. Therefore representative existing-schema baselining
and rollback/recovery execution remain **blocked**, not failed. Obtain a
verified backup/restored copy for each owned schema; on that copy, record a
schema diff, obtain approval for the exact baseline, then follow the runbook's
controlled `migrate resolve --applied` and `migrate deploy` procedure.

### Existing-schema evidence audit continuation

Repository-wide evidence collection found no identifiable database backup,
schema-only dump, snapshot identifier, backup job, restore manifest, or
historical migration record beyond the new untracked migration directories.
Git's referenced history contains only the initial commit and its tracked tree
has no Prisma migration history; unreferenced Git tree objects were also
inspected and contained no migration, backup, snapshot, restore, or dump path.
The deployment documentation advises backing up PostgreSQL volumes but names
no backup store or recovery point. Local configuration was inspected by key
name only; it supplies connection settings, not backup provenance.

Docker metadata identifies the running Compose PostgreSQL data volume and the
separate disposable validation volume, but no backup/snapshot volume. The
disposable `restored_copy` database is not independent evidence: its
`_prisma_migrations` rows contain exactly the proposed baseline/phase names and
were finished minutes after its disposable container was created. It has no
source environment, capture timestamp, restore-log, or checksum linkage.
No comparison against an authoritative existing schema was therefore
performed, and no schema drift can be reported.

| Schema | Authoritative evidence | Comparison result | Blocker |
| --- | --- | --- | --- |
| Auth | None found | Not performed | Backup/snapshot identity, provenance, restore approval |
| Incident | None found | Not performed | Backup/snapshot identity, provenance, restore approval |
| Notification | None found | Not performed | Backup/snapshot identity, provenance, restore approval |
| Analytics | None found | Not performed | Backup/snapshot identity, provenance, restore approval |
| Audit | None found | Not performed | Backup/snapshot identity, provenance, restore approval |
| File | None found | Not performed | Backup/snapshot identity, provenance, restore approval |
| AI | None found | Not performed | Backup/snapshot identity, provenance, restore approval |

The requested evidence for each schema is: an immutable backup/snapshot ID and
location (and checksum if available); source environment/database identity and
capture time with timezone; confirmation that it represents the intended
existing schema; completeness sufficient to recover all schema objects and
migration metadata; and explicit permission to restore it into an isolated
disposable environment. Until then, no existing database may be marked applied.

Production readiness remains unverified until that existing-schema evidence,
approval, and controlled deployment check are complete.

### Authoritative-backup validation workflow prepared

The migration runbook now contains an artifact-gated procedure for the first
authoritative backup. It requires immutable backup identity/location, checksum,
source environment/database identity, capture timestamp with timezone,
completeness statement, and restore/change approval before any action. It uses
a new internal-only Docker network, a new uniquely named disposable volume, no
published ports, no Compose network, no existing-volume mounts, and a
read-only backup mount.

The prepared workflow restores only to that isolated target, records catalog
and schema-only evidence for all seven schemas, creates a separate disposable
migration reference, and compares tables, columns, types, defaults, indexes,
constraints, enums, and Prisma migration metadata. Drift, missing provenance,
failed checksums, a failed restore, or non-empty structural/Prisma diffs stop
the process. `migrate resolve --applied` remains a separately approved,
explicit-target change-window action and is not part of validation.

No backup artifact was supplied for this work, so no restore or authoritative
existing-schema comparison was performed. Persistent databases remain
unmodified.

## Durable Event Delivery Reliability Audit (2026-10-11)

### Confirmed event-flow behavior and failure windows

Incident creation, status changes, and comments commit their Incident-service
database transaction before invoking RabbitMQ. Notification creation likewise
persists a `QUEUED` row before its controller publishes `notification.queued`.
Both publishers retry in-process, but a process crash or exhausted failure
after the commit and before a confirmed publish leaves durable business state
with no durable delivery intent. Retrying an HTTP request is not a safe
recovery mechanism for every operation, and it cannot repair a crash that
occurs after the request has returned. This is a confirmed transaction-to-
publish gap; no transactional outbox table exists in either owned schema.

Analytics and Audit consumers persist projection/audit work with their event
checkpoints in one local transaction, so an acknowledged duplicate is normally
idempotent after a successful commit. Notification persists delivery outcome
before acknowledging; its consumer requeues the original message if DLQ
forwarding fails, and Worker quarantines malformed DLQ payloads. These are
useful consumer-side protections, but Analytics and Audit currently use
unbounded `nack(true)` retries for persistent failures and none of these
consumer mechanisms can recreate an event absent from the producer.

### Implemented bounded correction

`RabbitMqClient` now creates a RabbitMQ confirm channel. Persistent publish and
queue writes wait for both a broker confirmation and channel-buffer drain; a
negative broker acknowledgement, channel close/error, or bounded confirmation
timeout rejects the caller instead of being reported as delivery success. This
narrows the broker-failure window and lets existing retry/circuit-breaker paths
react to an explicit failure. It does not claim atomic database-plus-broker
delivery.

Focused deterministic Worker/shared-messaging coverage passed **9/9**:
lock ownership, DLQ-forward failure requeue, poison-message quarantine,
backpressure drain, negative publisher confirmation, confirmation-channel
closure, confirmation timeout, Redis compare-and-delete, and graceful shutdown.
Package Shared TypeScript checking passed.

### Remaining delivery guarantees and recovery limitations

- **P1 / blocked from completion:** Incident and Notification need a
  service-owned transactional outbox: create the business row/activity and a
  stable event ID in one transaction; a relay publishes with confirms; it marks
  the outbox row dispatched only after confirmation; replay is at-least-once;
  consumers retain checkpoint idempotency. The required schema changes cannot
  be deployed to existing databases until authoritative backup baselining is
  completed.
- **Preparation recorded, implementation intentionally deferred:**
  `TRANSACTIONAL_OUTBOX_PREPARATION.md` maps the four affected write/event
  pairs, the proposed per-service durable outbox, leasing/`SKIP LOCKED` claim
  protocol, retry/dead-event handling, and duplicate-tolerant recovery after a
  broker confirm followed by dispatcher crash. No schema, migration, or
  persistent database was changed because the authoritative-evidence gate is
  still blocked.
- **P1:** Add bounded retry/DLX/TTL policy and observability for Analytics and
  Audit consumer failures; their current requeue behavior can loop forever on
  a permanent error.
- **P1:** Notification provider delivery remains at-least-once at the external
  provider boundary. A crash after a provider accepts work but before `SENT`
  persistence can duplicate delivery on recovery; provider idempotency keys or
  a delivery-attempt ledger are required for stronger guarantees.
- **Not run:** Live broker restart, confirm-loss, Redis restart, and full relay
  replay tests. They require an isolated broker/database deployment and were
  not injected into the running persistent Compose stack.

No persistent database, queue, Redis key, or Docker volume was modified during
this audit. The next recommended task is to design and implement the minimal
Incident and Notification transactional-outbox migrations and relays only after
the authoritative database-backup gate permits safe schema deployment.
