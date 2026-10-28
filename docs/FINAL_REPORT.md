# IncidentFlow — Engineering Report (2026-10-28)

**IncidentFlow by Chaitanya Batole.** This report covers one autonomous engineering pass over the
existing repository: what was found, what changed and why, what was verified (and how), and what remains.
Verified facts are marked with the evidence; anything not verified says so.

## 1. Initial assessment

Starting point: `main` at `3b2dede` with ~160 uncommitted files of prior work (preserved; a snapshot was
taken before any change). Baseline: workspace build passed; 57 unit tests passed; no integration or e2e
tests; frontend not type-checked; Docker daemon stopped; persistent volume
`incident-flow_incident_postgres_data` present (created by `prisma db push`, no migration history).

| Area | State found | Evidence |
| --- | --- | --- |
| Registration | **Broken / insecure** — existing org slug ⇒ caller becomes OWNER of that tenant | `auth.service.ts` used `organization.upsert` by slug |
| Incident idempotency | **Insecure** — keys global across tenants | Redis key = raw header |
| Status changes | **Incorrect** — any transition allowed, read-then-write race | No transition table; unconditional update |
| Event publication | **Partially implemented** — publisher confirms, but commit-to-publish gap; outbox documented as blocked | Publish after commit in service code |
| Consumers | **Incorrect** — `nack(requeue=true)` on any error ⇒ infinite hot loop on poison messages; zod contracts unused | All four consumers |
| Broker recovery | **Missing** — no reconnect; services deaf after broker restart | `RabbitMqClient` |
| Sessions | **Missing** — refresh token issued but no refresh/logout endpoint | Auth controller |
| User management | **Missing** — no legitimate way to add a user to an organization | Only the takeover path |
| AI tools | **Broken** — incident and git tools received `undefined` dependencies (Nest DI); agent never had evidence | `design:paramtypes` undefined, found live |
| RAG | **Partially implemented** — nothing searchable without an embedding key; semantic search ranked an arbitrary 500 chunks | `knowledge.service.ts` |
| File uploads | **Broken + insecure** — no upload UI; presigned URLs pointed at the internal MinIO host; completion trusted client size/etag | `files.service.ts`, `FilesPage.tsx` |
| Webhook SSRF guard | **Bypassable** — `[::ffff:127.0.0.1]`, `[::]`, most of `fe80::/10`, NAT64 | String-prefix checks |
| Observability | **Not functional** — no service exposed `/metrics`; Prometheus scraped only itself | `prometheus.yml` |
| Edge | **Partially implemented** — rate limiting lived in an unused gateway; internal routes publicly reachable (token-only); `/audit` exact path unmatched | `incident-flow.conf` |
| API gateway | **Dead code** — served only its own health/Swagger | No routes proxied |
| Frontend | Functional core; dev server in production; no landing/branding; mobile hid all navigation; 694 KB single chunk; service column showed raw IDs; no service onboarding for new orgs; misleading OTP "email verified" flow | Browser inspection |
| CI | **Missing** | No `.github` |
| Migrations | Clean-install baselines existed; persistent DB gated pending backup evidence | Runbook |

## 2. Architecture decisions

| Decision | Outcome | Rationale |
| --- | --- | --- |
| Microservices vs modular monolith | **Retained** services | Clean ownership already existed; AI and projections benefit from isolation; rewrite risk outweighed benefits. Trade-off paid with outbox + idempotent consumers ([architecture.md](architecture.md)) |
| API gateway | **Removed** | Routed nothing; Nginx was already the edge |
| Edge | **Rewritten** | Serves the built SPA (replacing the Vite dev server), same-origin (no CORS), rate limits, CSP/security headers, `/internal` and `/metrics` blocked |
| Event delivery | **Introduced** transactional outbox (incident, notification) | Only way to close the DB-commit-to-publish gap ([reliability.md](reliability.md)) |
| Consumer semantics | **Rewritten** in shared `EventBus` | Contract validation, TTL delay-queue retries, DLQs, confirm-before-ack, reconnect hooks |
| Messaging technology | **Retained** RabbitMQ | Native routing, TTL, DLX; Kafka unnecessary at this volume |
| RAG | **Redesigned** to hybrid PostgreSQL FTS + optional embeddings with RRF | Works without paid services; tenant-scoped; transactional deletes; pgvector documented as scaling path |
| Vector DB | **Not introduced** | No measured need; would add a consistency boundary |
| Uploads | **Replaced** presigned browser flow with server-proxied, byte-validated upload/download | Correctness (browser couldn't reach MinIO) and security (trusting client metadata) |
| Sessions | **Introduced** refresh rotation + `tokenVersion` revocation | Minimal schema change, revokes all sessions on logout/deactivation/role change |
| Observability | **Introduced** prom-client metrics, alert rules, Grafana dashboard | Previously non-functional |
| Migrations | **Introduced** one-shot Compose `migrate` job | Fails safe on legacy schemas (P3005 verified) |
| OTP verification | **Removed** (UI + endpoints; table kept) | Verified nothing and misled users; dropping the table would be destructive |

## 3. Implementation summary

- **Auth:** new-org-only registration (409 on taken slug), case-insensitive emails, login timing
  equalization, `/auth/refresh`, `/auth/logout`, `POST /auth/users` (owner/admin), refresh-type
  confusion rejected, equal-secret refusal. Migration `user_token_version`.
- **Incidents:** tenant/user-scoped idempotency with key validation, state machine with
  compare-and-set, responder assignment (`PUT /incidents/:id/responders`), outbox writes for created /
  status / comment, service included in detail, bounded DTOs. Migration `transactional_outbox`.
- **Shared messaging:** `RabbitMqClient` reconnect with replayed setup hooks and bounded close;
  `EventBus` retries/DLQ/validation/metrics; `OutboxRelay` (SKIP LOCKED + lease + backoff + parking +
  retention + gauges); `validateDomainEvent` contracts; `safeTokenEquals`.
- **Notifications:** outbox for `notification.queued` and (previously never emitted) `notification.sent`,
  delivery lease, removal of multiplicative in-process retries, role restriction, list clamp, SSRF guard
  rewritten with `BlockList`. Migration `outbox_and_delivery_lease`.
- **Audit:** fixed DTO that rejected every request without a redundant query param; owner/admin only.
- **Files:** `POST /files/upload` and `GET /files/:id/content`, allowlist + magic bytes, `statObject`
  completion, safe deletion when AI isn't configured.
- **AI:** DI fix for 8 tools (+ wiring test), hybrid retrieval, chunks stored without embeddings, stale
  RUNNING recovery, 403 for non-admin indexing, stale compiled `src/*.js` artifacts removed.
- **All services:** `/metrics`, shutdown hooks, restricted CORS.
- **Frontend:** public landing page with branding and contact links (GitHub, LinkedIn, Instagram,
  email), original logo/favicon/metadata, new auth page, refresh-token flow, lazy routes, error
  boundaries, accessible modal, user creation, service onboarding in the declare dialog, stable
  idempotency keys, valid-transition status control, readable activity, attachments with upload/
  download/knowledge indexing, realtime resync + token refresh, responsive mobile navigation, type-checked
  build, bundle split (initial JS 694 KB → 246 KB raw / 83 KB gzip).
- **Infra/DevEx:** new Compose (migrate gate, healthchecks, localhost-bound ports, RabbitMQ volume,
  project-isolatable), edge image builds the SPA, migrator image, Prometheus/alerts/Grafana provisioning,
  CI workflow, `scripts/integration.sh`, `tests/e2e/journey.mjs`, `make down` no longer deletes volumes.

## 4. End-to-end verification

Run on an **isolated** Compose project (`incidentflow-verify`, own volumes and generated secrets); your
`.env` and `incident-flow_*` volumes were not used.

| Journey / integration | Result |
| --- | --- |
| 19-step HTTP + Socket.IO journey through the edge (tenancy, lifecycle, events → projections, files, knowledge, AI, roles, sessions, edge protections) | **19/19 pass** |
| Browser: landing → sign-up → service onboarding → declare → detail → AI panel; mobile 375 px | **Verified visually**; 3 UI defects found and fixed (raw service IDs, pagination total, hidden mobile nav) |
| RabbitMQ stopped during writes | **Verified:** 201/200 responses; 2 events pending with `lastError`; drained ≈8 s after restart; audit received both |
| Prometheus | **Verified:** 8/8 targets up, 6 rules loaded, metrics populated |
| AI agent evidence after DI fix | **Verified live:** `incident.get` SUCCESS, evidence persisted |
| Live LLM / embeddings / SMTP / webhooks | **Not tested** — no credentials or approved destinations |

## 5. Test results

| Command | Result |
| --- | --- |
| `pnpm -r build` | pass |
| `pnpm -r test` | **111 / 111** (baseline 57) |
| `make integration` (= `scripts/integration.sh`) | migrations for 7 schemas apply with zero drift; **11 / 11** real-infra tests |
| Legacy `db push` schema + `migrate deploy` | refused with P3005; data/schema unchanged |
| `BASE_URL=http://localhost:8088 node tests/e2e/journey.mjs` | **19 / 19** |
| `git diff --check` | clean |

Details: [testing.md](testing.md).

## 6. Security and reliability review

Fixed (each with a regression test where feasible): tenant takeover via registration; cross-tenant
idempotency leak; unrestricted status transitions/race; client-trusted upload metadata; webhook SSRF
bypasses; audit log and notification-send role gaps; publicly reachable internal routes; no edge rate
limiting; no session revocation; open CORS; publicly bound infrastructure ports; event loss on
commit-then-crash; infinite consumer retry loops; no broker reconnect; possible duplicate notification
sends; unbounded graceful-shutdown hang on dead channels; non-functional AI tools.

Unresolved risks: tokens in `localStorage` (CSP-mitigated); access tokens valid ≤15 min after
revocation; webhook DNS rebinding without an egress proxy; external side effects at-least-once at the
provider boundary; Socket.IO not multi-replica; worker-originated events not outboxed; responder IDs not
validated against the auth service. See [security.md](security.md) and [reliability.md](reliability.md).

## 7. Performance

Measured: frontend initial JavaScript for landing/login from one 694 KB chunk to 246 KB raw (83 KB gzip),
with the 384 KB charting library loaded only on the dashboard. Correctness-driven efficiency changes:
removed multiplicative notification retries; retrieval no longer scans an arbitrary unordered candidate
set. **Not measured:** API latency/throughput under load — no load test was run, so no performance
improvement is claimed for the backend.

## 8. Deployment readiness

Ready: reproducible local/single-host deployment with Compose (verified from a clean volume), migration
gate, health checks, metrics/alerts, CI definitions. **Not done:** no cloud resources were created, no
public URL or domain configured, CI not executed on GitHub (no push), TLS not configured (must be
terminated in front of the edge). The existing persistent database cannot run this version until it is
baselined (see §10). Recommendations: [deployment.md](deployment.md).

## 9. Documentation

| Topic | Location |
| --- | --- |
| Overview, quick start, author contact | [README.md](../README.md) |
| Architecture & decisions | [architecture.md](architecture.md) |
| Reliability / messaging | [reliability.md](reliability.md), [sequence-incident-lifecycle.md](sequence-incident-lifecycle.md) |
| Security | [security.md](security.md) |
| AI & RAG | [ai-architecture.md](ai-architecture.md) |
| API & events | [api.md](api.md) |
| Database | [erd.md](erd.md), [PRISMA_MIGRATION_RUNBOOK.md](PRISMA_MIGRATION_RUNBOOK.md) |
| Deployment / CI / rollback | [deployment.md](deployment.md) |
| Operations runbooks | [operations.md](operations.md) |
| Testing | [testing.md](testing.md) |
| Interview preparation | [INTERVIEW_GUIDE.md](INTERVIEW_GUIDE.md) |
| Earlier phase reports | [history/](history/) |

## 10. Remaining blockers

1. **Existing persistent database** (`incident-flow_incident_postgres_data`): needs authoritative backup
   evidence (snapshot ID/location, checksum, source identity, capture time, completeness, approval) to
   baseline before the three new migrations can be applied. Until then the `migrate` job refuses it and
   this version will not start against it. Exact procedure: runbook "Update 2026-10-28".
2. **Live AI:** `AI_ENABLED=true`, `LLM_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL` (and optionally
   `EMBEDDING_*`) are required to verify real tool-calling and answer quality.
3. **External notifications:** an approved SMTP account/recipient and webhook endpoint.
4. **Publishing:** a GitHub push (to run CI) and a domain/hosting decision for a public site.

## 11. Next steps (only what is needed to finish)

1. Review the diff and commit it (nothing has been committed).
2. Provide backup evidence and approval to baseline the existing database, or start from a fresh volume.
3. Supply LLM (and optionally embedding) credentials via the secret mechanism and run one bounded
   investigation.
4. Push to GitHub to run CI; add TLS and a domain if the site should be public.
