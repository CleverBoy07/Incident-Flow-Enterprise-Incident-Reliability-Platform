# Phase 5 — Observability Intelligence

## Backends discovered

Prometheus and Grafana are present, but Prometheus only scrapes itself and no application exposes `/metrics`; these shared metrics have no organization label. No Loki/Elasticsearch logging backend, OpenTelemetry instrumentation, or Jaeger/Tempo/Zipkin tracing backend exists. Logs, metrics, and traces therefore return truthful `NOT_CONFIGURED` and do not leak shared telemetry.

## Tools

The Phase 3 registry now contains `observability.logs.query`, `observability.metrics.query`, and `observability.traces.get`, plus upgraded `service.get_health` and `service.get_dependencies`. All calls still go through the existing validator, policy, executor, timeout, redaction, size cap, and `ToolCall` audit path.

`service.get_health` uses only configured, server-owned URLs for the existing Incident, Notification, and Analytics `/health` endpoints. Service names are allowlisted; a model cannot supply a URL. It reports actual HTTP reachability/status/latency and does not claim readiness. `service.get_dependencies` reports architecture dependencies as `CONFIGURED` with `runtimeHealth: NOT_CHECKED`; it never fabricates health.

## Limits and security

Observability inputs accept no backend URL or PromQL. Log-style time windows are bounded by `OBSERVABILITY_MAX_LOG_QUERY_RANGE_MS` and `OBSERVABILITY_MAX_LOOKBACK_MS`; result count is bounded by `OBSERVABILITY_MAX_LOG_RESULTS`. `OBSERVABILITY_TIMEOUT_MS` bounds internal health requests. Existing AI result caps and redaction apply before audit/evidence persistence.

Organization context continues to come only from the server-side investigation. Because available Prometheus data is global and lacks tenant labels, it is intentionally not exposed to an investigation.

## Agent and evidence

The Phase 4 agent receives the newly registered tool metadata automatically. Successful health and configured-dependency calls produce concise evidence through the existing agent path. Missing signals produce no fabricated evidence and do not stop an investigation from using available incident evidence.

## Known limitations

There are no tenant-safe logs, application metrics, or traces to query yet. Health checks are liveness-only and dependency inventory is configuration-derived, not runtime verified. No observability infrastructure was added because doing so would be a material architecture decision outside this phase.

## Validation

- AI Service: `node_modules/.bin/prisma generate && node_modules/.bin/nest build && node --test test/tool-framework.spec.js` — 13 tests passed, including allowlisted health checks, explicit `UNAVAILABLE`/`TIMEOUT` health behavior, dependency inventory, bounded unavailable telemetry, result-size capping, registry/policy/executor audit behavior, and tenant-override rejection.
- Incident Service: `node_modules/.bin/prisma generate && node_modules/.bin/nest build` — passed.
- `git diff --check` — passed.

The repository currently shares Prisma client output across services. AI tests must be run after regenerating the AI client; regenerating Incident Service immediately beforehand causes an expected unrelated generated-client mismatch.
