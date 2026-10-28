# AI architecture

The AI service is an optional, asynchronous layer. It never participates in the incident write path,
cannot change incident state, and cannot execute infrastructure actions. Its outputs are clearly
separated into **evidence** (what a tool actually observed) and **hypotheses/recommendations** (what
a model proposes).

```mermaid
flowchart LR
  I[incident-service] -->|incident.created via outbox| MQ[(RabbitMQ)]
  MQ --> C[InvestigationConsumer<br/>checkpoint per eventId]
  UI[Operator: Investigate button] --> API[InvestigationController]
  C --> S[InvestigationService<br/>begin / stale-run recovery]
  API --> S
  S --> A[InvestigationAgentService<br/>bounded loop]
  A -->|next turn| L[LLM provider<br/>disabled or OpenAI-compatible]
  A -->|tool request| X[ToolExecutor]
  X --> P[ToolPolicy<br/>allowlist · server-owned context]
  X --> V[ToolValidator<br/>JSON schema · no tenant fields]
  X --> T[Read-only tools]
  T --> IS[incident internal API]
  T --> K[KnowledgeService<br/>hybrid retrieval]
  T --> G[git · health · deps · observability]
  A --> DB[(ai schema:<br/>Investigation · Evidence · ToolCall · Hypothesis · Recommendation)]
```

## Investigation agent

`InvestigationAgentService.run` ([source](../apps/ai-service/src/investigation/investigation-agent.service.ts)):

1. **Baseline evidence.** Always calls `incident.get` first. If the authorized incident cannot be read,
   the run ends as `INSUFFICIENT_EVIDENCE` — the model is never asked to reason without it.
2. **Bounded loop.** Up to `AI_MAX_INVESTIGATION_STEPS` (8) turns and `AI_MAX_INVESTIGATION_DURATION_MS`
   (60 s) overall. Each turn the model either requests one tool or returns a final answer.
3. **Tool execution.** Every request passes the registry (unknown tool → rejected), validator (schema,
   unexpected/tenant fields rejected), policy, per-call timeout, result-size cap, and redaction. Every call
   is persisted as a `ToolCall` with status and duration (the audit trail shown in the UI).
4. **Final answer.** A root cause is only accepted if evidence exists; confidence is clamped to [0, 1];
   hypotheses keep supporting/contradicting evidence; recommendations are stored with
   `requiresApproval = true` and are never executed.
5. **Failure.** Provider errors are redacted (`Bearer …`, `api_key=…`) and the investigation is marked
   `FAILED`. Runs left `RUNNING` by a crashed process become restartable after
   `2 × duration + 30 s`.

With `AI_ENABLED=false` (default) the `DisabledLlmProvider` immediately returns
"AI investigation is disabled." The baseline evidence is still collected, and the UI shows
`INSUFFICIENT_EVIDENCE` — the system never fabricates analysis.

### Tools (all read-only)

| Tool | Source | Notes |
| --- | --- | --- |
| `incident.get`, `incident.get_timeline`, `incident.get_comments`, `incident.get_activity` | incident-service internal API | Tenant from server context, never from model arguments |
| `knowledge.search` | KnowledgeService | Results labelled *untrusted historical context, not live proof* |
| `service.get_health`, `service.get_dependencies` | Allowlisted internal `/health` URLs | The model cannot supply a URL |
| `observability.logs.query / metrics.query / traces.get` | — | Return `NOT_CONFIGURED`: no tenant-labelled telemetry exists |
| `git.get_recent_commits / get_commit / get_changed_files / get_diff_summary` | Operator-configured read-only repo path | `NOT_CONFIGURED` unless `AI_GIT_REPOSITORY_PATH` is set |
| `deployment.get_for_incident`, `kubernetes.get_for_incident` | — | `NOT_CONFIGURED` |

**Defect fixed in this pass:** the incident and git tools inherited their constructor from an
undecorated abstract class, so Nest injected `undefined` and every call failed as `UNAVAILABLE` — in
practice the agent never had incident evidence. `@Injectable()` on the base classes fixes it, and
`test/di-wiring.spec.js` scans every provider for the failure class. Verified live: `incident.get` now
returns `SUCCESS` and evidence is persisted.

## Security model

- **Tenant context is server-owned.** `organizationId`, `incidentId`, and `investigationId` come from the
  persisted investigation, not from the model. The validator rejects tool arguments containing tenant
  fields, so a prompt-injected document cannot redirect a tool to another tenant.
- **No write tools exist.** Recommendations are data; executing one would require a separate approval
  workflow (not implemented).
- **Untrusted content.** Retrieved knowledge and tool output are passed as data in the user message and
  flagged untrusted; the system prompt forbids inventing observations. Prompt injection can at worst
  influence the *text* of a hypothesis, which is displayed as model-generated, never as evidence.
- **Redaction.** Secrets matching common patterns (passwords, API keys, bearer tokens, private keys) are
  redacted from tool results before persistence and before the model sees them, and from documents
  before indexing.
- **Limits.** Steps, wall-clock time, tool calls, per-tool timeout, and result size are all bounded.

## Knowledge pipeline (RAG)

```mermaid
flowchart LR
  U[Upload via file-service<br/>allowlist + magic bytes] --> IDX[POST /ai/knowledge/files/:id/index<br/>owner/admin]
  IDX --> F[file-service internal text endpoint<br/>tenant + size checked]
  F --> R[redact] --> CH[chunk ≤1800 chars<br/>paragraph-aware] --> E{embedding<br/>provider?}
  E -- yes --> V[store chunk + embedding<br/>status INDEXED]
  E -- no --> L[store chunk, embedding NULL<br/>status PENDING_EMBEDDING]
  Q[knowledge.search] --> LEX[PostgreSQL full-text<br/>ts_rank_cd, OR of stemmed terms]
  Q --> SEM[cosine over embeddings<br/>if configured]
  LEX --> RRF[reciprocal-rank fusion k=60] 
  SEM --> RRF --> TOP[top-K with source, document type, version, matchedBy]
```

1. **Authorized ingestion.** Only owners/admins can index; the AI service fetches the file through a
   tenant-checked internal endpoint (text types only, ≤1 MB).
2. **Extraction & validation.** UTF-8 text/markdown/JSON/YAML; empty-after-redaction documents rejected.
3. **Chunking.** Paragraph-aware packing up to 1,800 characters; oversized paragraphs are split. Chunk IDs
   are content-addressed, so re-indexing unchanged content is a no-op.
4. **Embeddings.** Any OpenAI-compatible `/embeddings` endpoint (`EMBEDDING_*` variables). Optional.
5. **Storage.** PostgreSQL (`KnowledgeDocument`, `KnowledgeChunk`), in the same database as the rest of the
   AI data, so delete/update is transactional.
6. **Tenant-scoped retrieval.** Every query filters `organizationId` on both chunk and document, as bound
   SQL parameters.
7. **Grounding.** Results carry `documentId`, `chunkId`, title, type, version, and `matchedBy`; the agent
   persists them as `HISTORICAL_KNOWLEDGE` evidence with source references.
8. **Updates & deletion.** Re-indexing replaces chunks atomically and bumps the version; deleting a file
   first invalidates its knowledge (file deletion is refused if invalidation fails).

### Why PostgreSQL full-text + optional embeddings, not a vector database

- Retrieval had to work **without paid external services** (the default deployment has no embedding
  key). Full-text search provides real, stemmed, ranked retrieval out of the box.
- Runbooks and postmortems are full of exact identifiers (service names, error codes) where lexical
  matching beats embeddings; hybrid fusion gets the best of both when embeddings exist.
- One datastore keeps tenant filtering and deletion transactional; a separate vector DB would add a
  second consistency boundary.
- **Previous defect:** semantic search loaded an arbitrary 500 chunks (no ordering) and ranked only
  those, silently missing relevant content beyond 500 chunks, and nothing was searchable without an
  embedding provider.
- **Scaling path:** add a `tsvector` generated column with a GIN index for lexical search, and a
  `pgvector` column with an HNSW index (fixed dimension per model) for semantic search; the
  `KnowledgeService` interface stays the same.

### Evaluation

`test/integration/retrieval.integration.spec.js` runs against real PostgreSQL and checks ranking
(the failover runbook ranks first for "database failing over to replica" via stemming), tenant isolation,
document-type filtering, deletion, and stop-word-only queries. Unit tests cover fusion (documents found
by both retrievers rank first), parameterized SQL (no injection surface), and redaction before storage.
A larger labelled query set with recall@k / MRR is a recommended next step once real runbooks exist.

## Configuration

| Variable | Purpose |
| --- | --- |
| `AI_ENABLED`, `LLM_PROVIDER`, `LLM_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL`, `LLM_TIMEOUT_MS` | Model provider (OpenAI-compatible chat completions with tool calling) |
| `AI_SERVICE_TOKEN` | Shared secret for AI ↔ incident/file internal APIs |
| `AI_MAX_INVESTIGATION_STEPS`, `AI_MAX_INVESTIGATION_DURATION_MS`, `AI_MAX_TOOL_CALLS`, `AI_TOOL_EXECUTION_TIMEOUT_MS`, `AI_MAX_TOOL_RESULT_SIZE` | Agent bounds |
| `EMBEDDING_PROVIDER=openai-compatible`, `EMBEDDING_BASE_URL`, `EMBEDDING_API_KEY`, `EMBEDDING_MODEL` | Optional semantic retrieval |
| `AI_RAG_*` | Chunk size, top-K, candidate cap, context size, document size, timeout |

## Not verified

No live LLM or embedding provider was configured, so real model tool-calling, answer quality, and
semantic retrieval quality are **not verified**. Everything above the provider boundary — tool execution,
evidence persistence, tenant isolation, lexical retrieval, and the disabled-provider path — is verified
by unit, integration, and live end-to-end tests.
