# Phase 4 — Real AI Investigation Agent

## Architecture and lifecycle

`incident.created` now creates or resumes one tenant-scoped investigation and invokes a bounded `InvestigationAgentService`. The agent first obtains `incident.get` through the Phase 3 executor, then gives the provider only the authorized incident context, compact persisted evidence, registered tool metadata, and remaining step budget. It finishes as `COMPLETED`, `INSUFFICIENT_EVIDENCE`, or `FAILED`; `QUEUED`, `RUNNING`, and `CANCELLED` remain valid lifecycle states.

An authenticated `POST /investigations/incidents/:incidentId/investigate` returns `202` and starts the same workflow asynchronously. It verifies ownership through the authenticated Incident Service internal API; organizations are never supplied by the caller.

## Tool-calling and limits

The provider-neutral `nextAgentTurn` contract distinguishes a native structured tool request from a final structured RCA. The OpenAI-compatible adapter uses chat-completions function tools; it uses reversible underscore aliases only on the wire for providers that disallow dots in function names, then restores the registered name before execution. No natural-language command parsing or arbitrary execution is used. Every request goes through the Phase 3 registry, validator, policy, executor, timeout, redaction, audit record, and call budget.

Limits are server-enforced: `AI_MAX_TOOL_CALLS` (or Phase 3 fallback), `AI_MAX_INVESTIGATION_STEPS` (8), `AI_MAX_INVESTIGATION_DURATION_MS` (60000), and `AI_MAX_TOOL_RESULT_SIZE` (65536). A limit produces `INSUFFICIENT_EVIDENCE`, never a fabricated cause.

## Persistence and security

Successful tool observations become bounded/redacted `Evidence` records. Concise hypotheses, their supported/refuted/inconclusive status, referenced evidence labels, and non-destructive recommendations are persisted only on a model final answer. No chain-of-thought is requested, stored, or returned. `ToolCall` remains the audit source for every attempt.

The migration adds `INSUFFICIENT_EVIDENCE` and `CANCELLED` investigation states plus hypothesis status, description, and evidence-reference fields. All incident reads stay behind the token-authenticated Incident Service boundary. The model cannot set organization IDs, user IDs, credentials, URLs, policies, or tool permissions.

## Failure handling and idempotency

Provider timeouts/errors become `FAILED` with sanitized error text. Malformed/unknown/invalid/denied tools become audited structured results and do not crash the consumer. Event checkpoints prevent repeat event processing; an existing `RUNNING` investigation is not launched again.

## Validation

AI unit tests cover registry/validation/policy/redaction, unknown and tenant-override requests, executor audit, executor-to-evidence conversion, structured RCA/hypothesis persistence, step-limit insufficient evidence, and provider-timeout failure. No external LLM credential is used.

## Known limitations

There is no RAG or logs/metrics/traces/Git/deployment/Kubernetes integration, no remediation, no approval workflow, and no distributed lock beyond the existing investigation uniqueness/checkpoint protections. Health and dependency tools remain truthful `NOT_CONFIGURED` until authoritative providers exist.
