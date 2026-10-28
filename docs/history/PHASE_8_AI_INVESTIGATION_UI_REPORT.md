# Phase 8 — AI Investigation UI & Evidence Experience

## Scope and repository inspection

Phase 8 is implemented in the existing React 18 / TypeScript Vite application at `apps/frontend`. It uses React Router 6 for the protected incident-detail route, Axios for authenticated requests, and the existing `AuthProvider` token interceptor. There is no frontend test runner configured in `apps/frontend/package.json`; no testing dependency was introduced.

The incident detail page is `apps/frontend/src/pages/incidents/IncidentDetailPage.tsx`. It embeds `components/incidents/InvestigationPanel.tsx`. Existing cards, badges, spinner, typography, and responsive application styles are reused.

## API and security model

The UI consumes only these existing, JWT-authenticated, gateway-proxied AI routes:

- `GET /ai/investigations/incidents/:incidentId`
- `POST /ai/investigations/incidents/:incidentId/investigate`

The incident ID comes exclusively from the protected route parameter and is URI-encoded. The browser sends no organization, tenant, tool-permission, command, or service-URL parameters. The AI service scopes reads and starts by the JWT's `orgId`; no backend, database, or infrastructure changes were needed.

AI output is rendered as React text, never as HTML or Markdown. The UI does not expose tool inputs/outputs, error details, authorization headers, tokens, internal prompts, hidden reasoning, or raw metadata. API failures use generic status-aware messages.

## UI behavior

The panel supports absent, queued/running, completed, insufficient-evidence, failed, and cancelled investigations. It renders backend-provided root cause and confidence separately from evidence and hypotheses. Evidence is separated into live operational evidence and historical/operational knowledge; knowledge is explicitly contextual rather than live proof. Evidence summaries and hypothesis evidence links are collapsed by default. Only the safe persisted `observedAt` metadata field is read; metadata payload content is never rendered.

Recommendations are displayed as informational, approval-required items with no remediation controls. Tool activity exposes only tool name, status, timestamp, and duration. Unavailable integrations remain absent or backend-reported; the UI does not synthesize successful telemetry, deployment, Kubernetes, or knowledge data.

Polling is limited to queued/running investigations, at five-second intervals with a 24-attempt cap. A request-in-flight guard prevents overlapping fetches, and interval cleanup prevents polling after unmount or terminal states. Start requests are deduplicated while a request is in progress.

## Validation

- Type check: `./apps/frontend/node_modules/.bin/tsc --noEmit -p apps/frontend/tsconfig.json` — passed.
- Production build: `./node_modules/.bin/vite build` from `apps/frontend` — passed. Vite reported its existing CommonJS PostCSS module-type warning and a >500 kB chunk-size advisory.
- `git diff --check` — passed after final Phase 8 edits.

## Known limitations

The current backend enum uses `QUEUED`, not `PENDING`; the UI follows the actual backend contract. There is no configured frontend test framework, so no automated Phase 8 UI test suite was added. The backend does not persist a separate safe tool-call summary, so the UI intentionally omits one rather than infer or expose raw tool output.

## File boundaries

Frontend-only changes: `apps/frontend/src/components/incidents/InvestigationPanel.tsx`, `apps/frontend/src/index.css`, and this report. No backend, migration, dependency, configuration, or infrastructure file was changed by Phase 8.

## Final acceptance audit

### Executive summary and acceptance status

Final acceptance status: **ACCEPTED WITH DOCUMENTED LIMITATIONS**. The audit preserved the existing incident-detail, Axios, React Router, and authentication architecture. It found and corrected two frontend-only defects: Strict Mode could leave the panel's mounted guard false after development effect replay, and the incident-detail two-column layout did not collapse on narrow screens.

### API integration and lifecycle

`GET /ai/investigations/incidents/:incidentId` returns the tenant-scoped persisted investigation (including hypotheses, evidence, tool calls, and recommendations). `POST /ai/investigations/incidents/:incidentId/investigate` returns `202` with the investigation id and status. Both pass the existing Bearer token through the shared Axios client; neither takes a tenant or organization value from the browser.

The backend's actual lifecycle is `QUEUED`, `RUNNING`, `COMPLETED`, `INSUFFICIENT_EVIDENCE`, `FAILED`, and `CANCELLED`; no `PENDING` enum exists. Queued/running polling is five seconds, capped at 24 attempts, protected by an in-flight request guard, and cleaned up on terminal state and unmount. The start action is deduplicated.

### RCA, evidence, hypotheses, and knowledge

RCA, summary, confidence, hypotheses, evidence, and recommendations are rendered only from persisted backend fields. Evidence and hypothesis relationships are collapsible and use stable persisted ids. Historical knowledge is visibly separated from live evidence. Backend `NOT_CONFIGURED` results are persisted as tool-call status and shown as such in activity; no unavailable integration is presented as successful data.

### Recommendations, tool activity, and security

Recommendations are informational only; there are no remediation controls. Tool activity exposes only tool name, status, timestamp, and duration. The UI does not render tool input/output, internal prompts, error messages, raw metadata, tokens, headers, or model reasoning.

Authentication is retained through the existing `/auth/me` session validation and Axios Bearer interceptor. The AI service derives `orgId` from the JWT, queries investigations by `organizationId` plus incident ID, and uses tenant-scoped internal incident and knowledge reads. The audit found no client tenant override, unsafe HTML/Markdown rendering, embedded API key, or Phase 8 secret exposure.

### UX, responsiveness, and accessibility

Loading, empty, running, completed, insufficient-evidence, failed, cancelled, and generic unavailable states are represented without backend stack traces. Long evidence and evidence references collapse with native keyboard-accessible `details` controls. At 880px the incident detail becomes one column; at 520px page spacing, key/value detail fields, panel headings, and tool activity wrap to prevent narrow-screen overflow. Buttons have visible text, disabled states, and native keyboard behavior.

### Final validation and limitations

- Frontend type check passed: `./node_modules/.bin/tsc --noEmit -p tsconfig.json` from `apps/frontend`.
- Frontend production build passed: `./node_modules/.bin/vite build` from `apps/frontend`.
- AI service build and configured `node --test test/tool-framework.spec.js` passed: 19/19 tests. The first test attempt revealed a stale generated Prisma client; `prisma generate` regenerated derived output only, followed by a successful rebuild and retry.
- `git diff --check` passed.

The frontend has no configured automated UI test runner. Vite still reports its existing PostCSS module-type warning and a generated bundle-size advisory. Availability of embeddings, observability, Git, deployment, and Kubernetes backends remains environment-dependent and is truthfully represented when the backend returns unavailable statuses.
