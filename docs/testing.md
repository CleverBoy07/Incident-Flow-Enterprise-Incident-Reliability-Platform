# Testing

## Strategy

| Layer | Tooling | Location | Infrastructure |
| --- | --- | --- | --- |
| Unit / service logic | `node:test` against compiled output | `apps/*/test/*.spec.js`, `packages/shared/test` | None (fakes) |
| Contract | zod schemas + `validateDomainEvent`; UI ↔ server state-machine parity test | `packages/contracts`, `apps/frontend/test/incident-status.spec.js` | None |
| DI wiring | Scans Nest providers for missing constructor metadata | `apps/ai-service/test/di-wiring.spec.js` | None |
| Database / migrations | Apply every migration history to an empty DB, `prisma migrate diff --exit-code` | `scripts/integration.sh`, CI `integration` job | Throwaway PostgreSQL |
| Messaging reliability | Outbox + RabbitMQ crash/outage/retry/DLQ/reconnect scenarios | `apps/incident-service/test/integration` | Throwaway PostgreSQL + RabbitMQ |
| Retrieval | Ranking, tenant isolation, filters, deletion on real full-text search | `apps/ai-service/test/integration` | Throwaway PostgreSQL |
| End-to-end journey | HTTP + Socket.IO through the Nginx edge | `tests/e2e/journey.mjs` | Full Compose stack |
| Type checking | `tsc` in every package build (frontend now type-checks before bundling) | `pnpm -r build` | None |

```bash
pnpm install && pnpm prisma:generate
pnpm -r build && pnpm -r test                     # unit + contract
make integration                                  # real Postgres + RabbitMQ, auto-cleaned
docker compose -p incidentflow-e2e up -d --build  # isolated stack, then:
BASE_URL=http://localhost node tests/e2e/journey.mjs
```

The integration and e2e suites create throwaway organizations/queues and truncate the `OutboxEvent`
table of the database they are pointed at. Point them only at disposable environments.

## Verified results (2026-10-28, macOS, Node 26, Docker Desktop)

Baseline before this work: workspace build passed; **57** tests passed (no integration or e2e suites,
frontend not type-checked).

| Suite | Result |
| --- | --- |
| `pnpm -r build` (all packages, frontend with `tsc --noEmit`) | **pass** |
| `pnpm -r test` | **111 / 111 pass** — ai 27, incident 19, shared 13, notification 13, auth 9, worker 9, file 8, frontend 6, audit 4, analytics 3 |
| Migrations, empty PostgreSQL 16, all 7 schemas | **apply cleanly, zero drift** |
| Legacy `db push` schema with data + `migrate deploy` | **refused (P3005), data and schema unchanged** |
| `make integration` (outbox/RabbitMQ 6, retrieval 5) | **11 / 11 pass**, containers cleaned up |
| E2E journey through the edge (`tests/e2e/journey.mjs`) | **19 / 19 pass** |
| Live failure injection: RabbitMQ stopped during writes | Writes 201/200; outbox showed 2 pending with `lastError`; drained ~8 s after broker start; audit received both events |
| Prometheus | 8/8 service targets up, 6 alert rules loaded, metrics populated |
| Browser (desktop + 375 px mobile) | Landing, sign-up, service onboarding, declare incident, detail page, AI panel verified; mobile navigation fixed and re-verified |

The 19 e2e steps cover: branded SPA + security headers + deep links; two-tenant registration; the
slug-takeover regression; login/refresh/refresh-type confusion; tenant-isolated realtime (and
anonymous rejection); service onboarding; idempotent creation and the cross-tenant idempotency
regression; cross-tenant read/update/comment denial; the full lifecycle including terminal CLOSED;
outbox → analytics/audit projections with tenant scoping; validated upload/download and spoofed-type
rejection; knowledge indexing; truthful AI behaviour with AI disabled; role restrictions for a created
responder; logout revocation; `/internal` and `/metrics` blocked at the edge; login rate limiting.

## Billing, platform, and account additions (2026-10-29)

| Suite | Result |
| --- | --- |
| billing-service unit (entitlements, both providers' signatures/parsing/requests, webhook idempotency/ordering/rollback, roles) | **24 / 24** |
| shared entitlement client (fail-open, caching) | 4 / 4 (shared total 17) |
| auth lifecycle (invitations, password reset, suspension, platform claim, paging) | auth total **17 / 17** |
| 402 enforcement in incident, file, AI | included in their suites |
| Real PostgreSQL: billing idempotency under 5 concurrent duplicates, stale events, rollback | **4 / 4** |
| Real PostgreSQL: outbox row stamped by an app clock 10 min ahead of the DB still publishes | **pass** (bug found and fixed: sub-second host/VM clock skew delayed fresh events) |
| E2E journey (31 steps incl. full autopay lifecycle via signed webhooks, invitations, password reset, platform panel) | **31 / 31** |

## Not tested (and why)

- **Real Razorpay/Stripe API calls and real payments** — no provider keys; webhooks were exercised with
  correctly signed payloads in the documented formats.

- **Live LLM / embedding providers** — no credentials were provided. Provider adapters are covered by
  fakes only; real tool-calling compatibility and answer quality are unverified.
- **External notification delivery** (SMTP, real webhooks) — no approved destinations; providers are
  unit-tested and report `NOT_CONFIGURED` truthfully.
- **CI on GitHub** — the workflow was written and its commands run locally; it has not executed on GitHub.
- **Load/performance testing** — no throughput or latency benchmarks were run beyond bundle-size
  measurement (initial JS 694 KB → 246 KB raw / 83 KB gzip for landing + login).
- **Multi-replica deployment** — outbox concurrency is verified (two relays); Socket.IO across replicas
  would need a shared adapter that does not exist yet.
- **Existing persistent database migration** — blocked by the migration safety gate (see runbook).
