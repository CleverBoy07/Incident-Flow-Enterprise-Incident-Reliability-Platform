# Deployment

## Local Stack

The local environment is defined in `docker-compose.yml`.

```bash
# Create .env with the variables listed below.
docker compose up --build
```

The compose file starts PostgreSQL, Redis, RabbitMQ, MinIO, all application services, Nginx, Prometheus, and Grafana. PostgreSQL, Redis, RabbitMQ, and MinIO have health checks; dependent services wait for those checks before starting.

| Endpoint | Address |
| --- | --- |
| Public edge / frontend | `http://localhost` |
| API gateway | `http://localhost:8080/api/v1` |
| Gateway Swagger UI | `http://localhost:8080/api/docs` |
| RabbitMQ management | `http://localhost:15672` |
| MinIO console | `http://localhost:9001` |
| Prometheus | `http://localhost:9090` |
| Grafana | `http://localhost:3001` |

To stop local infrastructure and remove volumes:

```bash
docker compose down -v
```

## Required Configuration

Create a root `.env` before running Compose. The repository does not currently include a root `.env.example`. At minimum provide the PostgreSQL credentials and database URLs, RabbitMQ credentials and vhost, MinIO access keys, JWT access and refresh secrets, service ports, and frontend/gateway origin settings.

The Compose services consume these groups of variables:

| Group | Variables |
| --- | --- |
| PostgreSQL | `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`, `DATABASE_URL`, and per-service `*_DATABASE_URL` |
| Redis | `REDIS_HOST`, `REDIS_PORT` or `REDIS_URL` |
| RabbitMQ | `RABBITMQ_HOST`, `RABBITMQ_PORT`, `RABBITMQ_USER`, `RABBITMQ_PASS`, `RABBITMQ_VHOST` |
| Auth | `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `JWT_ACCESS_EXPIRES`, `JWT_REFRESH_EXPIRES` |
| Object storage | `MINIO_ENDPOINT`, `MINIO_PORT`, `MINIO_USE_SSL`, `MINIO_ACCESS_KEY`, `MINIO_SECRET_KEY`, `MINIO_BUCKET`, `SIGNED_URL_EXPIRY_SECONDS` |
| Worker | `WORKER_ESCALATION_SCAN_CRON`, `WORKER_SLA_SCAN_CRON`, `WORKER_DLQ_REPROCESS_CRON`, `WORKER_RETRY_SWEEP_CRON` |

Do not commit real secrets. Use a secret manager in non-local environments and supply values at container runtime.

## Database Lifecycle

Each Prisma-owning service has a schema in `apps/<service>/prisma/schema.prisma`. Generate clients and run migrations from the appropriate workspace after dependencies are installed:

```bash
pnpm --filter @incident/auth-service prisma:generate
pnpm --filter @incident/auth-service prisma:migrate
```

Repeat for Incident, Notification, Analytics, Audit, and File services, using their own workspace names and database URLs. Apply production migrations with each service's `prisma:deploy` command where available.

## Edge Routing and Health

Nginx listens on port 80 and routes `/auth/`, `/incidents/`, `/notifications/`, `/analytics/`, `/audit/`, and `/files/` directly to the named service. `/api/` reaches the API gateway, while `/healthz` is an Nginx liveness response. Nginx request logs are JSON-formatted and include request/upstream timing fields.

All Nest services expose `GET /health` on their own port. The API gateway enables `helmet`, CORS, validation, global exception handling, and request throttling. Configure `CORS_ORIGIN`, `THROTTLE_TTL`, and `THROTTLE_LIMIT` according to the deployed frontend and traffic profile.

## Production Notes

- Put TLS termination and certificate renewal in front of, or directly in, Nginx.
- Do not expose PostgreSQL, Redis, RabbitMQ, or MinIO ports publicly outside trusted networks.
- Run at least two replicas for stateless HTTP services. Redis locks prevent duplicate scheduled worker execution, but worker jobs must remain idempotent.
- Back up PostgreSQL and MinIO volumes, and monitor RabbitMQ queue depth and DLQ growth.
- Configure Prometheus scraping and Grafana dashboards from `infra/monitoring` before relying on those services for alerting.
