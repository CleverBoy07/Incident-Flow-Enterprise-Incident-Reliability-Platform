# Operations

## Telemetry that exists (verified)

Every service exposes `/metrics` on its internal port (prom-client). Prometheus scrapes all eight
services ([prometheus.yml](../infra/monitoring/prometheus/prometheus.yml)); a provisioned Grafana
dashboard "IncidentFlow — Service Overview" shows request rate, 5xx ratio, p95 latency, outbox age,
event throughput/outcomes, memory, and event-loop lag. Logs are structured JSON (pino) with
`service`, `organizationId`, `correlationId`, and event IDs; secrets are redacted. Nginx logs JSON with
`request_id`, forwarded to services as `X-Request-Id` / `X-Correlation-Id`.

| Metric | Meaning |
| --- | --- |
| `incidentflow_http_requests_total{service,method,route,status}` | Requests by route template (no IDs in labels) |
| `incidentflow_http_request_duration_seconds` | Latency histogram |
| `incidentflow_outbox_pending_events{service}` / `…_oldest_pending_age_seconds` | Unpublished events / age of the oldest |
| `incidentflow_outbox_dispatch_total{service,outcome}` | `published`, `failed`, `dead` |
| `incidentflow_events_published_total{type}` | Broker-confirmed publishes |
| `incidentflow_events_consumed_total{queue,type,outcome}` | `success`, `retry`, `dead_lettered` |
| `incidentflow_event_handler_duration_seconds{queue}` | Consumer handler latency |
| Node defaults (`process_*`, `nodejs_*`) | Memory, CPU, GC, event-loop lag |

Not implemented: distributed tracing (no OpenTelemetry), centralized log storage (use
`docker compose logs` or ship stdout to your platform), Alertmanager routing (rules evaluate in
Prometheus; add Alertmanager to page someone).

## Alerts ([alerts.yml](../infra/monitoring/prometheus/alerts.yml))

| Alert | Fires when | First checks |
| --- | --- | --- |
| `ServiceDown` | A scrape target is down 2 min | `docker compose ps`, service logs, `/health` |
| `HighHttp5xxRate` | >5% 5xx for 5 min | Logs filtered by `level>=50`; database/Redis reachability |
| `HighP95Latency` | p95 > 1 s for 10 min | Postgres slow queries, Redis latency, event-loop lag panel |
| `OutboxBacklog` | Oldest unpublished event > 2 min | Broker health; `OutboxEvent.lastError` |
| `OutboxDeadEvents` | Any event parked after max attempts | Inspect and re-drive (below) |
| `EventsDeadLettered` | Any message dead-lettered | Read the DLQ message headers |

## Runbooks

### RabbitMQ is down or unreachable

Expected behaviour (verified by stopping the broker during an incident write): APIs keep returning
success; events accumulate in each service's `OutboxEvent`; `OutboxBacklog` fires after 2 minutes;
consumers and producers reconnect on their own when the broker returns and the backlog drains within
seconds. Action: restore the broker. No replay is required.

```bash
docker compose exec postgres psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c \
  'SELECT type, attempts, "lastError", "createdAt" FROM incident."OutboxEvent" WHERE "publishedAt" IS NULL ORDER BY "createdAt" LIMIT 20;'
```

### Parked (dead) outbox events

After fixing the cause, re-drive them; consumers deduplicate by `eventId`, so this is safe:

```sql
UPDATE incident."OutboxEvent" SET "deadAt" = NULL, attempts = 0, "availableAt" = now() WHERE "deadAt" IS NOT NULL;
```

### Messages in a DLQ (`<queue>.dlq`)

Inspect in the RabbitMQ UI (http://localhost:15672) — headers carry `x-dead-letter-reason`,
`x-source-queue`, and the attempt count. Contract violations need a producer fix; transient failures
can be re-driven with the management UI's *Move messages* (shovel) back to the source queue.
`notification.dlq` is drained automatically by the worker; unparseable entries go to `notification.poison`.

### Stuck AI investigation (`RUNNING` for minutes)

A run older than `2 × AI_MAX_INVESTIGATION_DURATION_MS + 30 s` is stale and can be restarted with
**Reinvestigate** in the UI. Check `ai-service` logs for the `correlationId`.

### `migrate` job fails with P3005

The database was created by `db push`. Do not force it. Follow
[PRISMA_MIGRATION_RUNBOOK.md](PRISMA_MIGRATION_RUNBOOK.md) (authoritative backup → restore to a
disposable copy → diff → approved baseline).

### 502 Bad Gateway from the edge

Upstream names are re-resolved every 10 s via Docker DNS, so a restarted service is reachable again
within seconds without restarting Nginx. A persistent 502 means the service is down: check
`docker compose ps` and its logs.

### Users report 429 Too Many Requests

Edge limits: auth endpoints 10/min/IP (burst 10), API 50 r/s/IP (burst 100), uploads 30/min/IP.
Behind a corporate NAT or a load balancer, configure `set_real_ip_from` so limits use the real client IP.

### Realtime updates stop

Check the browser console for `unauthorized` (token expired and refresh failed → sign in again) and
Nginx logs for `/socket.io/`. Pages refetch on reconnect, so no data is lost; HTTP keeps working.

### Sessions

Force-sign-out a user: deactivate them (`PATCH /auth/users/:id/status {isActive:false}`) or change their
role — both revoke refresh tokens. Access tokens expire within 15 minutes.
