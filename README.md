# Incident Flow – Enterprise Incident & Reliability Platform

Incident Flow is a production-oriented, enterprise-style incident management platform inspired by PagerDuty/Opsgenie/FireHydrant/ServiceNow.

## Tech Stack

- **Frontend:** React, TypeScript, TailwindCSS
- **Backend:** Node.js, NestJS (microservices)
- **Database:** PostgreSQL + Prisma
- **Infra:** Redis, RabbitMQ, MinIO, Nginx, Docker Compose
- **Observability:** Prometheus-ready metrics, centralized logs
- **Realtime:** WebSocket + Event-driven workflows

## Monorepo Layout

- `apps/` → API gateway + microservices + frontend
- `packages/` → shared configs, types, utilities, auth contracts, event schemas
- `infra/` → docker, nginx, monitoring, local infra provisioning
- `docs/` → system design, ERD, sequence diagrams, API specs

## Services (planned)

- API Gateway
- Auth Service
- Incident Service
- Notification Service
- Analytics Service
- Audit Logging Service
- File Storage Service
- Background Worker

## Quick Start (after all modules are generated)

```bash
cp .env.example .env
docker compose up --build
```

## Development Principles

- Clean architecture per service
- Strict typing and validation
- RBAC and JWT security
- Idempotent critical operations
- Retries, circuit breaker, health checks
- Unit + integration tests
- No TODO/placeholder code in deliverables