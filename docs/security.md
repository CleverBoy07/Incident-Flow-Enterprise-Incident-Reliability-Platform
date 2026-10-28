# Security

This is an engineering security review, not a certification. It records the threat model, the controls
that exist in code, the vulnerabilities found and fixed (with regression tests), and residual risk.

## Threat model (summary)

| Actor | Goal | Primary controls |
| --- | --- | --- |
| Anonymous internet user | Take over a tenant, brute-force logins, abuse uploads | Registration creates only new orgs; Argon2; edge rate limits; upload validation |
| Authenticated user of tenant A | Read/modify tenant B data | Org derived from JWT on every query, cache key, socket room, file key, AI tool; 404 on cross-tenant IDs |
| Low-privilege user (VIEWER/RESPONDER) | Escalate role, read audit log, send external notifications | Role guards on admin routes, owner-only owner grants, audit/notification role checks |
| Malicious document / prompt injection | Make the AI call tools for another tenant or take actions | Tool context is server-owned; model arguments cannot contain tenant fields; tools are read-only; retrieved content is labelled untrusted |
| Network attacker reaching internal routes | Call service-to-service endpoints | Edge 404s `/internal/*` and `/metrics`; shared tokens compared in constant time; services bound to 127.0.0.1 in Compose |
| Compromised browser (XSS) | Steal tokens | Strict CSP (`script-src 'self'`), no inline scripts, short-lived access tokens, server-side refresh revocation |

## Vulnerabilities found and fixed in this pass

| Severity | Issue | Fix | Regression test |
| --- | --- | --- | --- |
| **Critical** | `POST /auth/register` upserted the organization by slug and created the caller as **OWNER** of it → anyone knowing a slug could take over a tenant | Registration always creates a new org in a transaction; existing slug → 409. Users join orgs only via owner/admin `POST /auth/users` | `auth-service/test/session.spec.js`, e2e journey |
| **High** | Incident idempotency keys were global: tenant B sending tenant A's key received A's cached incident | Keys scoped to `(orgId, userId, key)`; key format validated | `incident-service/test/lifecycle.spec.js`, e2e |
| **High** | Any status transition allowed (e.g. `CLOSED → OPEN`), read-then-write race | State machine + compare-and-set update; 409 on concurrent change | `lifecycle.spec.js`, e2e |
| **High** | File completion trusted client `sizeBytes`/`etag`; presigned URLs pointed at internal host | Server-proxied upload with allowlist + magic-byte checks; presigned completion uses `statObject` | `file-service/test/upload.spec.js`, e2e |
| Medium | `GET /audit` readable by every role | OWNER/ADMIN only | `audit-service/test/security.spec.js` |
| Medium | VIEWER could send email/webhook notifications | OWNER/ADMIN/RESPONDER only | `notification-service/test/security.spec.js` |
| Medium | Webhook SSRF guard used string prefixes: `[::ffff:127.0.0.1]` (normalized by URL to `::ffff:7f00:1`), `[::]`, most of `fe80::/10`, and NAT64 `64:ff9b::/96` bypassed it | Subnet matching with `net.BlockList` (IPv4 rules also cover mapped IPv6); bracket-stripping; non-IP fails closed | `providers.spec.ts` (bypass notations) |
| Medium | Internal service routes reachable through public Nginx locations (token-protected only) | Edge returns 404 for any `/internal` path and `/metrics` | e2e journey |
| Medium | Non-constant-time comparison of service tokens | `safeTokenEquals` (SHA-256 + `timingSafeEqual`) in all internal controllers | — |
| Medium | No rate limiting at the edge (the throttler lived in an unused gateway) | Nginx `limit_req`: 10/min on login/register/refresh, 50 r/s general, upload limits | e2e journey (429 observed) |
| Medium | No logout / session revocation; refresh tokens unusable | `POST /auth/refresh` (rotation) and `/auth/logout`; `tokenVersion` revokes on logout, deactivation, role change; refresh tokens rejected as access tokens | `session.spec.js`, e2e |
| Low | Login timing revealed unknown emails | Dummy Argon2 verify for unknown users; emails normalized | `session.spec.js` |
| Low | Unbounded `limit` on notification list; unbounded incident description | Clamped (≤200); `@MaxLength(10000)` | `security.spec.js` |
| Low | Open CORS (`enableCors()`) on incident-service | Same-origin SPA; services allow only `CORS_ORIGIN` | — |
| Low | Infrastructure ports (Postgres, Redis, RabbitMQ, MinIO, services) published on all interfaces | Bound to `127.0.0.1` in Compose; only the edge is public | — |
| Low | Misleading "email verified" OTP flow (verified nothing) | Removed UI and endpoints | — |
| Defect with security impact | AI incident/git tools received `undefined` dependencies (Nest DI), so the agent never read authorized evidence | `@Injectable()` on abstract bases | `ai-service/test/di-wiring.spec.js` |

## Billing and platform controls (2026-10-29)

- Payment details never touch IncidentFlow (provider-hosted pages); webhook endpoints verify HMAC
  signatures over raw bytes with constant-time comparison; Stripe signatures older than 5 minutes are
  rejected (replay protection); unknown organizations are ignored.
- Billing actions are OWNER-only; billing views OWNER/ADMIN; platform APIs require the `platform` claim,
  which only `PLATFORM_ADMIN_EMAILS` grants and which is never placed in refresh tokens.
- Invitation and reset tokens are 256-bit random values stored only as SHA-256 hashes, single-use
  (enforced with a conditional update inside a transaction), and short-lived (7 days / 1 hour).
  Password reset responses are identical for known and unknown emails; a reset revokes all sessions.
- Suspension is checked after password verification (no account-state oracle) and revokes refresh tokens.
- Entitlement checks fail open by design (availability of incident response over revenue protection);
  monitored via `incidentflow_entitlement_checks_total{outcome="fail_open"}`.

## Controls by area

**Authentication.** Argon2id hashing; passwords 10–128 chars with complexity; access JWT 15 min;
refresh JWT 7 days with `typ: refresh` and `ver` (token version); services fail closed if
`JWT_ACCESS_SECRET` is missing and refuse to start if access and refresh secrets are equal.

**Authorization.** Roles OWNER, ADMIN, RESPONDER, VIEWER. Only an OWNER can create or grant OWNER; the
last active owner cannot be demoted or deactivated; users cannot deactivate themselves. Role changes
revoke refresh tokens (access tokens remain valid until expiry, ≤15 min — documented trade-off).

**Tenant isolation.** Every query includes `organizationId` from the token; body/query `organizationId`
fields are ignored. Cross-tenant IDs return 404 (no existence oracle). Redis keys, Socket.IO rooms
(`organization:<id>`), MinIO object keys (`<orgId>/…`), knowledge chunks, and AI tool context are all
tenant-prefixed or tenant-filtered.

**Input validation.** Global `ValidationPipe` with `whitelist` + `forbidNonWhitelisted`; length bounds on
user text; consumers validate event contracts; uploads validated by bytes, not by client claims.

**Transport and headers.** CSP, `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy`,
`Permissions-Policy`; downloads forced to `attachment`. TLS must be terminated in front of the edge in
any non-local deployment (see [deployment.md](deployment.md)).

**Secrets.** No secrets in code; `.env` is git-ignored; `.env.example` contains placeholders only.
`.env.example` previously shipped working-looking JWT secrets; they are now `replace_with_…` values.

**SSRF (webhooks).** HTTPS only (HTTP only outside production with an explicit flag); no credentials in
URLs; `localhost`/metadata hostnames blocked; every resolved address checked against private,
loopback, link-local, CGNAT, multicast, NAT64, and 6to4 subnets before delivery. Residual risk: DNS rebinding between validation and connection — mitigate with an egress
proxy in production.

**AI.** See [ai-architecture.md](ai-architecture.md#security-model).

## Residual risks and recommendations

1. **Tokens in `localStorage`.** Mitigated by CSP and short access TTL. A stronger design is an
   httpOnly `SameSite=Strict` refresh cookie scoped to `/auth/refresh`.
2. **Access tokens are not revocable** before expiry (stateless). Acceptable at 15 minutes; a Redis
   denylist keyed by `jti` would close it.
3. **Webhook DNS rebinding** (see above).
4. **Responder IDs** on incidents are not validated against the auth service (they are tenant-bound
   strings but may reference non-existent users).
5. **Dependency audit** runs in CI as advisory (`pnpm audit --prod --audit-level high`, non-blocking)
   because some transitive advisories have no fix; review its output on each release.
6. **No WAF / bot management** beyond per-IP rate limits; behind a shared NAT the per-IP limits apply
   to the whole office.
