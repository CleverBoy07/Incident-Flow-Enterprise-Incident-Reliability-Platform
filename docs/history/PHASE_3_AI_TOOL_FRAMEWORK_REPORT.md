# Phase 3 — AI Read-Only Tool Framework

## Tool architecture

The AI service now has a typed registry, validator, policy gate, executor, audit/redaction helper, and provider-neutral `AiTool` contract. Tools are registered at service startup; unknown names are rejected and duplicate registrations fail at startup. No model response is executed as code.

## Authorization and organization isolation

The executor obtains `organizationId`, `incidentId`, and `investigationId` from the server-side investigation context. Tool schemas deliberately do not accept an organization ID. The Incident Service private AI endpoints require a separate `AI_SERVICE_TOKEN` and use the caller's server-provided organization header in every owned-database query. An LLM argument cannot switch tenants.

## Implemented tools

- `incident.get`
- `incident.get_timeline`
- `incident.get_comments`
- `incident.get_activity`
- `service.get_health` — returns `NOT_CONFIGURED` until an authoritative health provider exists.
- `service.get_dependencies` — returns `NOT_CONFIGURED` until an authoritative dependency provider exists.

The incident tools call the authenticated Incident Service internal API, not its database. They return truthful `NOT_FOUND`, authorization, timeout, unavailable, and error states.

## Auditing, limits, and errors

Every executor attempt creates an existing `ToolCall` record with sanitized input/output, status, correlation ID, duration, and completion time. Reusable recursive redaction removes token, password, authorization, cookie, secret, API-key, and SMTP-named fields. Defaults are `MAX_TOOL_CALLS=20`, `AI_TOOL_EXECUTION_TIMEOUT_MS=5000`, and `MAX_INVESTIGATION_TOOL_RESULT_SIZE=65536`. Internal calls use the shared bounded timeout utility.

## Database and configuration

The existing `ToolCall` model was extended with optional `correlationId` and `durationMs`; migration `20260911000000_phase_3_ai_tool_framework` records the change. `AI_SERVICE_TOKEN` is a dedicated internal credential, distinct from `WORKER_SERVICE_TOKEN`. `.env.example` contains placeholders and limit documentation only.

## Remaining limitations

This phase intentionally does not invoke tools from an LLM, build a planner/investigation loop, implement RAG, or integrate logs, metrics, traces, Git, deployments, Kubernetes, remediation, approval, or postmortems. Metrics emission and a formal test runner remain follow-up work; structured logs contain correlation, tool, status, duration, and organization context.
