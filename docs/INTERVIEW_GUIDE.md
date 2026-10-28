# IncidentFlow — Technical Interview Guide

Project-specific questions with answers grounded in this repository. File references point at the real
implementation so you can open them while you practise. Answers describe what the code does and what was
verified; where something is not implemented or not verified, the answer says so — keep it that way in
an interview.

**How to use this guide:** first practise the 60-second pitch, then work through the sections in order
(fundamentals → implementation → failure modes → system design). For each answer, be ready to (1) point
to the file, (2) name the alternative you rejected, and (3) say what can still go wrong.

---

## 0. The pitch

**Q: Describe IncidentFlow in a minute.**

IncidentFlow is a multi-tenant incident management platform — think a small PagerDuty/FireHydrant. Teams
declare incidents, move them through an enforced lifecycle, collaborate on a live timeline, attach logs
and runbooks, and get analytics like MTTA/MTTR. An AI agent can investigate an incident using read-only,
tenant-scoped tools and a hybrid search over the team's runbooks.

Technically it's a React SPA behind Nginx, eight NestJS services each owning a PostgreSQL schema, RabbitMQ
for domain events, Redis for idempotency and caching, MinIO for files, and Prometheus/Grafana. The
interesting engineering is reliability: every state change and its event commit in one transaction
(transactional outbox), consumers are idempotent with bounded retries and dead-letter queues, and I
verified behaviour by actually stopping the broker mid-write — the API kept working and the backlog
drained in about eight seconds once it came back.

**Likely follow-up:** "What was the hardest bug?" → see §12.

---

## 1. Architecture and design decisions

**Q1. Why microservices for a project this size? Wouldn't a monolith be simpler?**

A modular monolith would be simpler to operate and would let one database transaction span incident,
analytics, and audit writes — I considered it seriously. I kept the services because (a) they already
existed with clean data ownership, so rewriting was high-risk churn, and (b) some workloads genuinely
benefit from isolation: the AI agent makes slow, external, untrusted calls, and projection consumers can
lag — neither should be able to starve the incident API. The price is distributed consistency, which I
paid explicitly with the outbox and idempotent consumers. I also *removed* a service — the API gateway —
because it routed nothing; Nginx already was the gateway. See [architecture.md](architecture.md).

*Follow-up: "When would you merge services?"* If deploys always happen together and the team is small,
I'd merge analytics + audit into one "projections" service first: same consumption pattern, no isolation
benefit between them.

**Q2. How do services share data without sharing a database?**

Each service owns a PostgreSQL schema and no service reads another's tables. Cross-service reads go over
internal HTTP endpoints (e.g. AI → `incidents/internal/worker/ai/...`) protected by a shared service
token compared in constant time (`safeTokenEquals`), plus a server-supplied organization header. Writes
propagate as events. Nginx returns 404 for any `/internal` path so these are unreachable from outside.

**Q3. Why is Nginx serving the frontend instead of a Node server?**

Previously Compose ran the Vite **dev server** in production. Now the edge image builds the SPA in a
multi-stage Dockerfile and serves static files, with immutable caching for hashed assets. Same-origin
serving also removed CORS entirely, and it's where rate limits, CSP, and security headers live
([infra/nginx](../infra/nginx)).

**Q4. Why RabbitMQ rather than Kafka?**

The events are low-volume business facts that need routing to several consumers, per-consumer retry with
delay, and dead-lettering — all native in RabbitMQ (topic exchange, TTL + DLX). Kafka shines for
high-throughput log replay and stream processing, which we don't need, and it would add partition and
offset management. If we later needed to rebuild projections from history, Kafka (or keeping the outbox
as an event log) would become attractive.

---

## 2. Backend implementation (NestJS)

**Q5. Walk me through `POST /incidents`.**

[`incidents.service.ts`](../apps/incident-service/src/incidents/incidents.service.ts) `createIncident`:
1. JWT guard + `RolesGuard` (OWNER/ADMIN/RESPONDER). Organization comes from the token.
2. Validate `x-idempotency-key` format; build a key scoped to `(orgId, userId, key)`.
3. Redis: return the cached response if present; otherwise acquire an in-progress lock (409 if held).
4. Check the service belongs to the tenant (404 otherwise — no existence oracle).
5. One transaction: create incident (+responders), activity row, and `OutboxEvent` row.
6. After commit: kick the relay, invalidate the tenant's list cache, emit to the tenant's socket room,
   store the idempotent response, release the lock.

*Follow-up: "Why is the realtime emit after commit and not from the event?"* Latency — the UI updates
immediately. It's best-effort; if it's missed, the client refetches on reconnect (`resync`), and the
source of truth is the database.

**Q6. How do you validate input?**

Global `ValidationPipe` with `whitelist` and `forbidNonWhitelisted`, so unknown fields are rejected, plus
class-validator bounds on every user string (e.g. description ≤ 10,000). Events are validated on the
consumer side with zod contracts from `@incident/contracts` (`validateDomainEvent`).

**Q7. How does the incident state machine work, and how do you handle two people changing status at once?**

`STATUS_TRANSITIONS` defines allowed moves (CLOSED terminal, RESOLVED reopenable). The update is a
compare-and-set: `updateMany({ where: { id, organizationId, status: <observed> } })`. If someone else
moved it first, zero rows match and we return 409 — no lost update, no activity or event written. The
frontend mirrors the table, and a test asserts the UI and server tables are identical.

*Follow-up: "Why not `SELECT … FOR UPDATE`?"* That holds a row lock across the read and the write; CAS
needs no lock, keeps the transaction short, and turns the conflict into an explicit 409 the client can
act on.

---

## 3. Authentication, authorization, multi-tenancy

**Q8. Tell me about a security bug you found.**

The worst: `POST /auth/register` did `organization.upsert({ where: { slug } })` and then created the caller
as **OWNER** of that org. Anyone who knew or guessed a slug could register and own an existing tenant.
I changed registration to always create a new organization inside a transaction (409 on a taken slug)
and added owner/admin-only `POST /auth/users` as the legitimate way to join. There's a unit test and an
end-to-end test that tries the attack.

**Q9. How do access and refresh tokens work here?**

Access tokens are 15-minute JWTs. Refresh tokens are 7-day JWTs signed with a different secret, carrying
`typ: 'refresh'` and `ver` — the user's `tokenVersion`. `/auth/refresh` verifies signature and type,
loads the user, and requires `isActive` and `ver === tokenVersion`, then issues a new pair. Logout,
deactivation, and role change increment `tokenVersion`, revoking every refresh token at once. Services
reject refresh tokens as access tokens and refuse to start if the two secrets are equal.

*Follow-ups:*
- *"Access tokens are still valid after logout?"* Yes, up to 15 minutes — a conscious trade-off for
  stateless verification. A `jti` denylist in Redis would close it.
- *"Why localStorage, not an httpOnly cookie?"* The SPA attaches tokens to API and Socket.IO calls. The
  mitigation is a strict CSP (`script-src 'self'`) and short access TTL. The better design is an httpOnly
  `SameSite=Strict` refresh cookie scoped to `/auth/refresh`; I'd do that next.
- *"Refresh-token reuse detection?"* Not implemented; with versioned tokens a stolen refresh token stays
  valid until logout or expiry. Rotation families with reuse detection would fix that.

**Q10. How is tenant isolation enforced?**

Defense in depth: the organization is *only* ever taken from the verified JWT — DTOs that used to accept
`organizationId` now ignore it. Every Prisma query includes `organizationId`. Redis keys, Socket.IO rooms
(`organization:<id>`, joined server-side), MinIO object keys (`<orgId>/…`), knowledge chunks, and AI tool
context are tenant-scoped. Cross-tenant IDs return 404. The e2e suite tries cross-tenant reads, updates,
comments, downloads, socket delivery, and idempotency-key replay.

**Q11. Another tenant-isolation bug?**

Idempotency keys were global. If tenant B sent the same `x-idempotency-key` as tenant A, Redis returned
A's cached incident to B — a data leak through a performance feature. Keys are now scoped to
`(orgId, userId, key)`.

**Q12. RBAC model?**

OWNER, ADMIN, RESPONDER, VIEWER. Only an OWNER can create or grant OWNER; the last active owner cannot be
demoted; nobody can deactivate themselves. VIEWERs can read and comment but cannot change status, send
notifications, or read the audit log (the last two were open before this pass).

---

## 4. Database and Prisma

**Q13. How are migrations handled safely?**

Replicas never migrate on startup (`db push` was removed from entrypoints). Compose runs a one-shot
`migrate` job before services start; it runs `prisma migrate deploy` serially for seven schemas and fails
fast. CI applies every migration history to an empty database and asserts zero drift with
`prisma migrate diff --exit-code`.

**Q14. What about the existing database that was created with `db push`?**

That's the tricky part. It has tables but no migration history. I verified on a disposable copy that
`migrate deploy` fails with P3005 and changes nothing, so the gate is fail-safe. Baselining it
(`migrate resolve --applied`) requires an authoritative backup, a diff against the baseline, and
approval — documented in the runbook and deliberately not done without that evidence. The new migrations
are all additive, so rollback of application code doesn't require schema rollback.

**Q15. Indexes you rely on?**

`Incident(organizationId, status, severity, createdAt)` for filtered lists; `IncidentActivity(incidentId,
createdAt)` for timelines; `OutboxEvent(publishedAt, deadAt, availableAt, createdAt)` for relay claims;
`Service(organizationId, slug)` unique for per-tenant slugs; `KnowledgeChunk(organizationId, documentId)`.

*Follow-up: "Search uses `contains` with `insensitive` — scalable?"* No — it's a sequential scan per
tenant. A `pg_trgm` GIN index or full-text column would be the fix at scale.

---

## 5. Event-driven architecture, RabbitMQ, outbox

**Q16. What problem does the transactional outbox solve? Aren't publisher confirms enough?**

Confirms tell you the *broker* accepted a message; they don't connect that to your *database* commit. If
you commit and then crash before publishing, the event is lost; if you publish first and the commit
fails, you've announced something that never happened. The outbox writes the event as a row in the same
transaction as the business change, so it exists if and only if the change committed. A relay publishes
it later with confirms and marks it published.

**Q17. How does the relay avoid two replicas publishing the same row?**

[`outbox.ts`](../packages/shared/src/messaging/outbox.ts): an `UPDATE … WHERE id IN (SELECT … FOR UPDATE
SKIP LOCKED LIMIT n) RETURNING …` claims a batch and sets a lease (`lockedUntil`, `lockedBy`). SKIP LOCKED
means concurrent relays take disjoint rows without blocking. The lease means rows held by a crashed relay
become claimable again. The "mark published" update includes `lockedBy = me`. An integration test runs
two relays over 60 rows and gets exactly 60 unique publishes.

**Q18. Can events still be duplicated?**

Yes, and that's by design — delivery is at-least-once. If the relay crashes after the broker confirm but
before marking the row, the lease expires and the same row is republished with the *same* `eventId`.
Consumers write a checkpoint keyed by `eventId` in the same transaction as their side effect, so the
second delivery is a no-op. That exact crash is an integration test.

**Q19. How do consumer retries work, and why not just `nack(requeue=true)`?**

Requeue retries immediately and forever — a poison message becomes a hot loop, which is what the old
code did. Now [`EventBus.subscribe`](../packages/shared/src/messaging/event-bus.ts) on failure publishes
the message to a delay queue (`Q.retry.1000ms`, `5000ms`, `30000ms`, `120000ms`) whose TTL dead-letters
it back to `Q`, increments an attempt header, then acks the original. After `maxAttempts` it goes to
`Q.dlq`. Invalid JSON or contract violations go straight to the DLQ. The copy is confirmed *before* the
ack, so a crash in between duplicates rather than loses.

*Follow-up: "Why several delay queues instead of per-message TTL?"* RabbitMQ only expires messages at the
head of a queue, so a 2-minute message would block 1-second ones behind it. One queue per tier avoids
head-of-line blocking.

**Q20. What happens when RabbitMQ goes down?**

I tested it live by stopping the broker: incident creation returned 201 and a status change 200, because
writes don't touch the broker. The outbox showed two pending events with `lastError: ENOTFOUND rabbitmq`
and exponential backoff; the `OutboxBacklog` alert would fire after two minutes. When the broker came
back, `RabbitMqClient` reconnected (jittered backoff), replayed its registered topology and consumer
hooks, and the backlog drained in about eight seconds; the audit service received both events.

**Q21. Ordering guarantees?**

With one relay, events for an incident are published in commit order and each queue preserves order.
With several relays, two events of the same incident can be reordered. Current consumers tolerate it
(audit is append-only; analytics stores per-transition data keyed by event). If strict order mattered:
a single active relay via advisory lock, or per-aggregate version numbers with consumers rejecting stale
versions.

**Q22. Exactly-once?**

Not end to end — no system gives exactly-once *side effects* across a broker and an external provider.
We get effectively-once *processing* inside our databases via idempotent consumers. Emails/webhooks are
at-least-once at the provider boundary; a delivery lease prevents concurrent double sends, but a crash
after the provider accepted and before `SENT` is recorded can resend once.

---

## 6. Redis: caching, idempotency, locking

**Q23. What is Redis used for?**

(1) Idempotent incident creation: cached response + in-progress lock. (2) Per-tenant list caching with
20 s TTL and prefix invalidation on writes. (3) Worker distributed locks so cron sweeps don't run on two
replicas at once.

**Q24. How are the worker's locks safe?**

`SET key token EX ttl NX` with a random ownership token, and release is an atomic compare-and-delete Lua
script, so a slow worker whose lock expired can't delete a lock now held by another worker. (This was a
real bug fixed in an earlier pass.)

*Follow-up: "Is a Redis lock enough for correctness?"* No — it's an efficiency lock. Correctness comes
from idempotent downstream processing; if two sweeps overlapped, the delivery lease and checkpoints
would still prevent double effects.

**Q25. Cache invalidation bug?**

The list cache key included the query parameters, but invalidation deleted only the base key, so a new
incident was invisible for 20 seconds on filtered views. Fixed (in an earlier pass) with a `SCAN`-based prefix deletion on
writes — `SCAN`, not `KEYS`, so Redis is never blocked.

---

## 7. WebSockets / realtime

**Q26. How does realtime stay tenant-isolated?**

The client sends the access token in the Socket.IO handshake `auth.token`. The gateway verifies it and
joins the socket to `organization:<orgId>` — the client cannot choose a room. Emits go only to that room
and payloads omit `organizationId`. The e2e test confirms tenant B receives nothing for tenant A.

**Q27. What happens when a token expires or the connection drops?**

The client reconnects indefinitely with capped backoff. On an `unauthorized` handshake error it refreshes
the access token and reconnects with the new one. After any reconnect it emits a local `resync`, and
views refetch — so events missed during a gap don't leave stale UI. HTTP always remains the source of
truth.

*Follow-up: "Multiple incident-service replicas?"* Rooms are per process, so you need the Socket.IO
Redis adapter. Not implemented — documented as a limitation; run one replica or add the adapter.

---

## 8. AI agent, tool calling, RAG

**Q28. How does the AI investigation work?**

[`investigation-agent.service.ts`](../apps/ai-service/src/investigation/investigation-agent.service.ts):
it always first calls `incident.get` — no evidence, no reasoning. Then it loops up to 8 steps / 60 s: the
model either requests one registered tool or returns a final answer. Tool calls go through a registry,
JSON-schema validator, policy, timeout, size cap, and redaction, and every call is persisted as a
`ToolCall`. Final answers keep evidence separate from hypotheses; a root cause is only accepted if there
is evidence; recommendations are stored with `requiresApproval` and never executed.

**Q29. How do you stop prompt injection from a malicious runbook?**

The model never controls authorization. Tenant and incident context are server-owned; the validator
rejects any tool argument that tries to set tenant fields; all tools are read-only; retrieved text is
passed as data and labelled untrusted. The worst an injected document can do is distort the *wording* of
a hypothesis, which the UI presents as model-generated, not as evidence.

**Q30. Tell me about the AI bug you found.**

The incident and git tools extended an abstract base class that wasn't decorated with `@Injectable()`.
TypeScript only emits constructor parameter metadata for decorated classes, so Nest had nothing to read
and injected `undefined` for the HTTP client. Every call threw inside a try/catch and was reported as
`UNAVAILABLE` — so in every real deployment the agent never had incident evidence and always concluded
"insufficient evidence". Unit tests constructed the tools manually with fakes, which hid it. I found it
by watching the live tool-call log in the UI while the internal endpoint returned 200 from inside the
container. The fix is one decorator per base class, and I added a test that scans every provider for
missing constructor metadata.

**Q31. Why hybrid search in PostgreSQL instead of a vector database?**

Requirements: work with no paid services, be tenant-scoped by construction, and delete transactionally.
PostgreSQL full-text (`ts_rank_cd`, OR of stemmed terms) gives real ranked retrieval with zero external
dependencies, and is strong on exact identifiers that runbooks are full of. If an embedding provider is
configured, cosine similarity runs too and the two rankings are fused with reciprocal-rank fusion
(k = 60). A separate vector store would add another consistency boundary. The scaling path is a GIN
index on a `tsvector` column and `pgvector` with HNSW.

*Follow-up: "What was wrong before?"* Semantic search loaded an arbitrary 500 chunks — no ordering — and
ranked only those, so relevant chunks beyond 500 silently disappeared. And without embeddings, nothing
was stored at all.

**Q32. What is reciprocal-rank fusion?**

Each retriever returns a ranked list; a document's fused score is Σ 1/(k + rank). It needs no score
normalization across very different scorers (BM25-like rank vs cosine), and documents found by both
retrievers float to the top. A unit test asserts exactly that.

**Q33. Chunking strategy?**

Paragraph-aware packing up to 1,800 characters, splitting only oversized paragraphs. Chunk IDs are
content hashes, so re-indexing unchanged text is a no-op, and re-indexing changed text atomically
replaces chunks and bumps the document version. Secrets are redacted before chunking.

**Q34. How do you evaluate retrieval?**

Integration tests on real PostgreSQL: the failover runbook ranks first for "database failing over to
replica" (stemming), tenant isolation, type filters, deletion, stop-word queries. Honestly, that's a smoke
evaluation; a real one needs a labelled query set with recall@k and MRR, which I'd build from real
postmortems. Live LLM quality is **not** verified — no provider credentials were available.

---

## 8b. Billing, autopay, and SaaS operations

**Q. How does autopay work, and why didn't you build your own recurring charging?**

Recurring charging requires storing a payment credential and handling mandates (RBI e-mandate rules for
UPI/cards in India, SCA in Europe), retries, and dunning. Razorpay Subscriptions and Stripe Billing do all
of that. We create a subscription (Razorpay) or a subscription-mode Checkout session (Stripe) with the
organization ID in metadata, redirect the customer to the provider's hosted page to authorize recurring
payment, and from then on the provider charges every month and tells us the outcome by webhook. We never
touch card or UPI data, which keeps PCI scope minimal ([billing.md](billing.md)).

**Q. Why support two providers, and how did you keep that clean?**

Razorpay is the natural fit for Indian customers (UPI Autopay, INR); Stripe for international USD
customers. Both implement one `BillingProviderAdapter` interface (create checkout, cancel, manage,
verify webhook, parse webhook → a provider-neutral `NormalizedEvent`). Everything downstream — state
machine, idempotency, entitlements — is provider-agnostic, so adding a third provider is one adapter.

**Q. Webhooks can be duplicated, delayed, reordered, or forged. How do you handle each?**

- *Forged:* HMAC-SHA256 over the exact raw bytes (Nest `rawBody`), constant-time compare; Stripe's signed
  timestamp is checked within 5 minutes to stop replays.
- *Duplicated:* a `WebhookEvent` ledger with a unique `(provider, eventId)`; the insert is the first
  statement of the transaction, so a duplicate fails on the constraint and is acknowledged as `DUPLICATE`.
  Tested with five concurrent deliveries against real PostgreSQL: exactly one is applied.
- *Reordered:* each status change records the provider's event time in `lastEventAt`; older events can't
  overwrite newer state (`STALE`) but their payments are still recorded.
- *Partial failure:* everything is one transaction, so if applying fails the ledger row rolls back, we
  return 5xx, and the provider's retry processes it again.

**Q. What happens when a customer's card fails?**

The provider retries automatically. We move to `PAST_DUE` with a 7-day grace window measured from the
*first* failure (repeated failures don't extend it). Access continues during grace; afterwards only *new*
paid actions return 402 — the customer's data stays readable. A successful retry returns the account to
`ACTIVE` and clears the grace period.

**Q. Your entitlement check fails open. Isn't that a revenue leak?**

It's a deliberate trade-off. The product is an incident-management tool: if the billing service is down
in the middle of a customer's production outage, blocking them from declaring an incident would be the
worst possible failure. So other services cache the answer (60 s positive, 15 s negative) and, if billing
is unreachable, allow the action and increment `incidentflow_entitlement_checks_total{outcome="fail_open"}`
for alerting. The worst case is brief free access during a billing outage.

**Q. How do the two admin panels differ?**

The customer's workspace admin is tenant-scoped: OWNER/ADMIN manage their own users, invitations,
billing, audit log, and files. The Platform panel is for the company: it sees every organization, revenue
(MRR estimate, collected revenue, failed payments), the payment and webhook ledgers, and can extend trials
or suspend an organization. Platform access is a JWT claim granted only to emails in
`PLATFORM_ADMIN_EMAILS` — no API can grant it — and it is recomputed on each token refresh.

**Q. How are invitation and password-reset tokens secured?**

256-bit random tokens, emailed once, stored only as SHA-256 hashes (a database leak doesn't leak usable
links), short-lived, and single-use via a conditional `updateMany … where acceptedAt is null` inside the
transaction, so two concurrent accepts can't both win. Password-reset requests return the same response
whether or not the email exists, and a reset bumps `tokenVersion`, signing out every session.

**Q. A bug you found while building billing?**

An outbox integration test started failing intermittently: a freshly inserted event wasn't claimed. Prisma
fills `@default(now())` with the *application's* clock, while the relay compared it to the *database's*
`now()`; Docker's VM clock was a fraction of a second behind the Mac. In production, any app server whose
clock runs ahead of the DB would delay events the same way. Since `availableAt` only matters for retry
backoff (always written with the DB clock), never-attempted rows are now always claimable, and a
regression test inserts a row stamped 10 minutes in the future.


---

## 9. Security

**Q35. Walk me through your SSRF defence for webhooks.**

HTTPS only (HTTP only outside production with an explicit flag), no credentials in URLs, block
`localhost`/metadata hostnames, resolve DNS and check every address against private, loopback,
link-local, CGNAT, multicast, NAT64, and 6to4 subnets using `net.BlockList`. I replaced the earlier
string-prefix checks because `new URL('https://[::ffff:127.0.0.1]')` normalizes the host to
`::ffff:7f00:1`, which didn't look like IPv4 to the old code and reached localhost. Remaining risk: DNS
rebinding between check and connect — an egress proxy fixes that.

**Q36. How are uploads secured?**

Uploads are proxied through file-service: ≤20 MB, content-type allowlist, and the bytes must match —
magic numbers for PDF/PNG/JPEG/GIF/WebP, strict UTF-8 without NULs for text. File names are sanitized,
keys are tenant-prefixed, downloads stream with `Content-Disposition: attachment` and `nosniff`, and MinIO
is never exposed. The old flow trusted client-reported size and used presigned URLs pointing at an
internal hostname the browser couldn't even reach.

**Q37. Other hardening?**

Edge rate limits (10/min on login/register/refresh, 50 r/s general), CSP and security headers, `/internal`
and `/metrics` blocked at the edge, constant-time token comparison, infrastructure ports bound to
localhost, login timing equalized for unknown emails.

---

## 10. Observability, testing, deployment

**Q38. How do you know the system is healthy?**

Every service exposes Prometheus metrics: request rate/latency/status by route template (never IDs in
labels — cardinality), outbox pending and oldest-age, dispatch outcomes, consumer outcomes
(success/retry/dead_lettered), handler latency, and Node runtime metrics. Six alert rules cover service
down, 5xx ratio, p95, outbox backlog, parked events, and dead-lettered messages. I verified all eight
targets scrape and the outbox gauges moved during the broker outage. No tracing yet — OpenTelemetry would
be next.

**Q39. What's your testing strategy?**

Unit tests on compiled output with fakes (110 across packages); contract tests (zod, UI/server state
machine parity); a DI-wiring scan; real-infrastructure tests in throwaway containers for the outbox
(crash windows, concurrency, outage, retries, DLQ, reconnect) and retrieval; a 19-step end-to-end journey
through the Nginx edge including Socket.IO; and live failure injection. CI runs build, unit, migration
drift, and integration jobs.

*Follow-up: "Why did unit tests miss the DI bug?"* They constructed classes manually, bypassing the
container. That's why I added a wiring test and the e2e suite runs against real containers.

**Q40. How would you deploy this to production?**

For this scale, one VM with Compose behind a TLS load balancer is proportionate. On AWS I'd use ECS
Fargate, RDS PostgreSQL, Amazon MQ for RabbitMQ, ElastiCache, S3, and Secrets Manager, running the
migrate image as a pre-deploy task after a verified backup. AWS fits better than Azure mainly because of
managed RabbitMQ. Rollback is redeploying previous images; migrations are additive, so no schema
rollback, but drain the outbox first because the old code doesn't read it.

---

## 11. System design and scaling

**Q41. 100× more incidents and tenants — what breaks first?**

(1) `contains` search on incidents → trigram/FTS index. (2) Socket.IO across replicas → Redis adapter.
(3) Knowledge semantic search (brute-force cosine in Node) → pgvector + HNSW. (4) Outbox polling — fine
with SKIP LOCKED, but at high volume consider logical decoding / Debezium instead of polling.
(5) Analytics aggregates computed on read → materialized daily rollups. (6) A single PostgreSQL cluster
→ split hot schemas to separate clusters (already possible; no cross-schema joins).

**Q42. How would you add escalation policies and on-call schedules?**

A scheduling service owning rotations and policies, consuming `incident.created` and the worker's
`incident.escalated`, producing `notification.queued` through its own outbox. Acknowledgement would cancel
pending escalation steps via an `incident.status_changed` consumer. Idempotency by
`(incidentId, policyStep)`.

**Q43. How would you let the AI take actions (e.g. roll back a deploy)?**

Not by giving the model a write tool. Recommendations become proposals; a human approves; a separate
executor with its own RBAC, allowlisted actions, dry-run, audit, and post-action verification performs
them. The model never holds credentials.

---

## 12. Hardest problems (be ready to tell these as stories)

1. **The invisible AI bug (§8 Q30).** Symptom looked like "AI disabled" behaviour; root cause was
   TypeScript decorator metadata and Nest DI. Lesson: test through the container, not around it.
2. **Closing the commit-to-publish gap (§5).** The previous team had added publisher confirms and
   documented the outbox as blocked. I implemented it with SKIP LOCKED + leases, then proved each crash
   window with real PostgreSQL and RabbitMQ — including the subtle one where the confirm arrives but the
   process dies before marking the row.
3. **A test that lied.** My first failure-injection run "passed" with zero failed dispatches — suspicious.
   The shell hadn't split my command variable, so the broker was never stopped. I treated the clean result
   as a red flag, found it, reran correctly, and only then recorded the numbers.
4. **Migration safety vs. progress.** I needed schema changes but the persistent database had no
   migration history. Instead of bypassing the gate I made it enforceable — verified P3005 refusal — and
   ran all verification on isolated stacks.
5. **Tenant takeover through registration (§3 Q8).** One `upsert` in the happy path; found by reading the
   code with an attacker's question: "what if the slug already exists?"

---

## 13. Rapid-fire follow-ups

- *What does `forbidNonWhitelisted` protect against?* Mass assignment — e.g. a client sending `role` or
  `organizationId`.
- *Why 404 instead of 403 cross-tenant?* Avoids confirming that an ID exists elsewhere.
- *Why `FOR UPDATE SKIP LOCKED` instead of advisory locks?* Row-level, no global coordinator, scales with
  replicas, and the lease handles crashes.
- *Why per-message `messageId = eventId`?* Lets consumers or broker tooling deduplicate and trace.
- *Why separate JWT secrets for access and refresh?* A leaked access-signing key shouldn't mint
  long-lived sessions, and a refresh token can never verify as an access token.
- *Why hash before `timingSafeEqual`?* It requires equal-length buffers; hashing avoids leaking the
  secret's length.
- *What does `limit_req … nodelay` do?* Serves the burst immediately instead of queuing, then rejects
  with 429.
- *Why bound `close()` on the RabbitMQ channel?* After the broker drops the socket, `channel.close()` can
  wait forever; unbounded, graceful shutdown hangs (found by an integration test).
