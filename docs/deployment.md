# Deployment

## Local / single host (Docker Compose)

```bash
cp .env.example .env          # replace every replace_with_… value
docker compose up -d --build
docker compose ps             # all services healthy; `migrate` exited 0
```

Startup order is enforced by Compose:

1. `postgres`, `redis`, `rabbitmq`, `minio` become healthy.
2. `migrate` (one-shot, [infra/migrate](../infra/migrate)) runs `prisma migrate deploy` for the seven
   schemas serially and exits. Any failure stops the rollout.
3. Services start only after `migrate` completed successfully; each has an HTTP health check.
4. `nginx` (edge) starts after auth and incident are healthy; it serves the SPA built into its image.

Only the edge port (`EDGE_PORT`, default 80) is published on all interfaces; everything else binds to
`127.0.0.1`. Run several isolated stacks with `docker compose -p <name> --env-file <file> …`
(`ENV_FILE` selects the env file the services load).

### Persistent data and the migration gate

Volumes: `incident_postgres_data`, `incident_redis_data`, `incident_rabbitmq_data`, `incident_minio_data`.
`make down` keeps volumes. **Never run `docker compose down -v` against data you need.**

Databases created by earlier versions with `prisma db push` have tables but no migration history.
`prisma migrate deploy` refuses to touch them (error P3005) — verified against a db-push-created schema
with data, which was left unchanged. The `migrate` job therefore fails and services do not start until
the schema has been baselined following [PRISMA_MIGRATION_RUNBOOK.md](PRISMA_MIGRATION_RUNBOOK.md).
This is intentional: no automated process marks migrations applied on an unverified database.

New migrations added in this release (all additive, verified on clean databases with zero drift):

| Schema | Migration | Change |
| --- | --- | --- |
| auth | `20261028000000_user_token_version` | `User.tokenVersion INT NOT NULL DEFAULT 0` |
| incident | `20261028000100_transactional_outbox` | `OutboxEvent` table + 2 indexes |
| notification | `20261028000200_outbox_and_delivery_lease` | `OutboxEvent` table + indexes; `Notification.deliveryLockedUntil` |

## CI ([.github/workflows/ci.yml](../.github/workflows/ci.yml))

| Job | What it proves |
| --- | --- |
| `build-test` | Clean install from the lockfile, Prisma generation, type-checked build of every package (frontend included), all unit/contract tests, advisory dependency audit |
| `integration` | Every migration history applies to an empty PostgreSQL with **zero drift** against the Prisma schema; real PostgreSQL + RabbitMQ reliability and retrieval tests |
| `docker` | `docker compose config` and image builds for the migrator, edge (SPA build), and a service |

CI has not been run on GitHub from this environment (no push was made); the same commands were run
locally — see [testing.md](testing.md).

## Production recommendations

This repository is deployable as-is to **one VM** with Compose behind a TLS-terminating load balancer,
which is proportionate for a team-scale incident tool. Recommended managed equivalents when moving to
a cloud provider (no cloud resources were created as part of this work):

| Concern | AWS | Azure |
| --- | --- | --- |
| Containers | ECS Fargate (one service per app) | Azure Container Apps |
| PostgreSQL | RDS for PostgreSQL 16 (Multi-AZ, PITR) | Azure Database for PostgreSQL Flexible Server |
| RabbitMQ | Amazon MQ for RabbitMQ | RabbitMQ on AKS / Container Apps (no first-party managed RabbitMQ) |
| Redis | ElastiCache | Azure Cache for Redis |
| Objects | S3 (MinIO client is S3-compatible) | Blob Storage via S3 gateway or SDK change |
| Secrets | Secrets Manager / SSM | Key Vault |
| Edge/TLS | ALB + ACM (keep Nginx for SPA + routing, or CloudFront + ALB path routing) | Application Gateway / Front Door |
| Metrics | Amazon Managed Prometheus + Grafana | Azure Monitor managed Prometheus + Managed Grafana |

AWS is the simpler fit because of Amazon MQ for RabbitMQ.

Production checklist:

- Terminate TLS in front of Nginx; add `Strict-Transport-Security`; set `real_ip_header` /
  `set_real_ip_from` so rate limits key on the client, not the load balancer.
- Inject every secret from a secret manager; use distinct `JWT_ACCESS_SECRET` / `JWT_REFRESH_SECRET`,
  `WORKER_SERVICE_TOKEN`, and `AI_SERVICE_TOKEN`; rotate MinIO/RabbitMQ/Postgres defaults.
- Run the `migrate` image as a one-off pre-deploy task (never in replica entrypoints); take a verified
  backup first.
- Multiple incident-service replicas are safe for the outbox (SKIP LOCKED + leases) and Socket.IO only
  with a shared adapter (Redis adapter) — **not implemented**; run one replica or add the adapter.
- Configure an egress proxy for webhooks (DNS-rebinding defence).

## Rollback

- **Application:** redeploy the previous image tags. All migrations in this release are additive, so the
  previous version runs against the new schema (it ignores `OutboxEvent`, `tokenVersion`,
  `deliveryLockedUntil`). Rolled-back incident/notification code publishes directly again, so drain the
  outbox first (`incidentflow_outbox_pending_events == 0`) to avoid stranding events.
- **Schema:** forward-fix only. Do not `migrate resolve --rolled-back` or drop tables on a live database;
  restore from backup if a migration is destructive (none are in this release).

## Public website

The landing page ships with the app at `/`. No public domain or hosting was configured or verified in
this work; any public URL must be set up and checked separately.
