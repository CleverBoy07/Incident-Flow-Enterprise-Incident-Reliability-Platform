# IncidentFlow

**IncidentFlow by Chaitanya Batole** — a multi-tenant incident management platform with a reliable
event-driven backbone, real-time collaboration, and evidence-grounded AI investigation.

Declare an incident, coordinate responders on a live timeline, attach logs and runbooks, and let an
AI agent investigate with read-only, tenant-scoped tools — on infrastructure engineered so that a
broker outage, a crashed process, or a duplicate request never silently loses or corrupts state.

## Highlights

| Area | What is implemented |
| --- | --- |
| Incident lifecycle | Enforced state machine (compare-and-set), responders, comments, attachments, activity timeline, tenant-scoped idempotent creation |
| Reliable events | Transactional outbox → RabbitMQ with publisher confirms → idempotent consumers with bounded delay-queue retries, DLQs, contract validation, automatic reconnect |
| Multi-tenancy | Organization derived from the JWT on every route, query, cache key, socket room, file, and AI tool; cross-tenant regression tests |
| Auth | Argon2 passwords, short-lived access JWTs, rotating refresh tokens revocable via a per-user token version, owner/admin user management |
| AI | Bounded tool-calling agent (read-only tools, server-owned tenant context, redaction, step/time/size limits) and hybrid RAG (PostgreSQL full-text + optional embeddings, reciprocal-rank fusion) |
| Files | Server-proxied uploads with allowlist + magic-byte validation; storage never exposed publicly |
| Billing & autopay | Free trial → one monthly plan with autopay via **Razorpay** (INR: UPI Autopay, cards, e-mandate) or **Stripe** (USD); signed, idempotent, order-safe webhooks; HTTP 402 on paid actions when inactive while data stays readable |
| Panels | Customer workspace admin (users, invitations, billing, audit, files) and a separate **Platform** panel for the company: all customers, MRR/revenue, payments, webhook ledger, trial extension, suspension |
| Accounts | Email invitations, password reset, owner/admin user management |
| Operations | Prometheus metrics on every service, alert rules, provisioned Grafana dashboard, health checks, fail-safe migration gate, CI |

## Architecture

```mermaid
flowchart LR
  Browser -->|HTTPS same-origin| Nginx[Nginx edge<br/>SPA + rate limits + CSP]
  Nginx --> Auth & Incident & Notification & Analytics & Audit & Files & AI
  Incident -- outbox --> MQ[(RabbitMQ<br/>incident.events)]
  Notification -- outbox --> MQ
  MQ --> Analytics & Audit & AI & Notification
  Worker[Worker<br/>SLA/escalation/DLQ] --> MQ
  Incident --> Redis[(Redis)]
  Files --> MinIO[(MinIO)]
  Billing -->|signed webhooks| Providers[Razorpay / Stripe]
  Nginx --> Billing
  Incident & Files & AI -. entitlement .-> Billing
  Auth & Incident & Notification & Analytics & Audit & Files & AI & Billing --> PG[(PostgreSQL<br/>schema per service)]
  Prometheus -->|/metrics| Auth & Incident & Notification & Analytics & Audit & Files & AI & Worker
```

Details: [docs/architecture.md](docs/architecture.md) · [docs/reliability.md](docs/reliability.md) ·
[docs/security.md](docs/security.md) · [docs/ai-architecture.md](docs/ai-architecture.md)

## Quick start (local)

Requirements: Docker with Compose v2. Node 22 + pnpm 9 only for running tests outside Docker.

```bash
cp .env.example .env    # then replace every "replace_with_..." value (openssl rand -base64 48)
docker compose up -d --build
```

Open <http://localhost>, choose **Create a workspace**, register your first service from the
"Declare incident" dialog, and declare an incident. Grafana: <http://localhost:3001>, Prometheus:
<http://localhost:9090>, RabbitMQ UI: <http://localhost:15672> (all bound to 127.0.0.1).

> **Existing databases created by older versions with `prisma db push`:** the `migrate` job refuses to
> touch them (Prisma P3005) and the services will not start until the schema is baselined through
> [docs/PRISMA_MIGRATION_RUNBOOK.md](docs/PRISMA_MIGRATION_RUNBOOK.md). This is deliberate; no data is
> modified. For a fresh demo stack use a separate project: `docker compose -p incidentflow-demo up -d --build`.

## Development

```bash
pnpm install
pnpm prisma:generate
pnpm -r build
pnpm -r test            # unit + contract tests (no infrastructure needed)
make integration        # real PostgreSQL + RabbitMQ in throwaway containers
```

Environment variables are documented inline in [.env.example](.env.example). Testing strategy and
verified results: [docs/testing.md](docs/testing.md).

## Documentation

| Document | Contents |
| --- | --- |
| [docs/architecture.md](docs/architecture.md) | Services, data ownership, decisions and alternatives |
| [docs/reliability.md](docs/reliability.md) | Outbox, retries, DLQs, idempotency, crash recovery |
| [docs/billing.md](docs/billing.md) | Trial, autopay, webhooks, entitlements, platform panel, **go-live checklist** |
| [docs/security.md](docs/security.md) | Threat model, controls, fixed vulnerabilities, residual risk |
| [docs/ai-architecture.md](docs/ai-architecture.md) | Agent, tools, permissions, RAG, evaluation |
| [docs/api.md](docs/api.md) | HTTP, realtime, and event contracts |
| [docs/erd.md](docs/erd.md) | Database schemas |
| [docs/deployment.md](docs/deployment.md) | Compose, CI/CD, migrations, rollback, cloud options |
| [docs/operations.md](docs/operations.md) | Metrics, alerts, troubleshooting runbooks |
| [docs/testing.md](docs/testing.md) | Test strategy and verified results |
| [docs/INTERVIEW_GUIDE.md](docs/INTERVIEW_GUIDE.md) | Project-specific technical interview preparation |
| [docs/FINAL_REPORT.md](docs/FINAL_REPORT.md) | Engineering report: assessment, changes, verification, blockers |

## Author

Designed and built by **Chaitanya Batole**

- Email: [batolechaitanya29@gmail.com](mailto:batolechaitanya29@gmail.com)
- GitHub: [github.com/CleverBoy07](https://github.com/CleverBoy07)
- LinkedIn: [linkedin.com/in/chaitanya-batole-62a42a22b](https://www.linkedin.com/in/chaitanya-batole-62a42a22b/)
- Instagram: [instagram.com/chaitanya__86](https://www.instagram.com/chaitanya__86/)
