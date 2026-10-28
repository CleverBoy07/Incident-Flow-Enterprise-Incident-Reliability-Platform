# Phase 6 — Deployment, Git & Kubernetes Intelligence

## Discovery and capability status

| Capability | Status | What is actually available |
| --- | --- | --- |
| Local source Git history | IMPLEMENTED when configured | The AI service can use a server-configured, read-only local repository path. The checked-out repository has a Git remote, but no GitHub API credential or provider client is configured. |
| GitHub/GitLab/Bitbucket API | NOT_CONFIGURED | No provider client, token, webhook, or CI provider integration was found. |
| Deployment history | NOT_CONFIGURED | No deployment API, Argo CD, Flux, Jenkins, GitHub Actions, GitLab CI, cloud deployment backend, or registry deployment metadata was found. |
| Kubernetes runtime state | NOT_CONFIGURED | No manifest, Helm chart, kubeconfig, Kubernetes client, service account, namespace mapping, or cluster endpoint was found. |
| Docker Compose | IMPLEMENTED as STATIC_CONFIGURATION | `docker-compose.yml` defines a local development topology only. It is not queried as runtime state and does not establish deployment history. |
| Docker runtime state | NOT_CONFIGURED | There is no Docker socket/client integration. |

## Read-only tools

The existing Phase 3 registry, validator, policy, executor, timeout, redaction, result cap, and `ToolCall` audit record now register:

- `git.get_recent_commits`
- `git.get_commit`
- `git.get_changed_files`
- `git.get_diff_summary`
- `deployment.get_for_incident` — truthful `NOT_CONFIGURED` until an authorized deployment backend exists
- `kubernetes.get_for_incident` — truthful `NOT_CONFIGURED` until a tenant-safe Kubernetes integration exists

Git is invoked only through fixed `execFile('git', fixedArguments)` calls. The model can supply only a bounded limit or a hexadecimal commit identifier; it cannot provide a repository path, Git subcommand, shell expression, ref flag, namespace, URL, credentials, or environment. No write Git operation is registered. Diffs are summary-only: no diff body is returned.

`AI_GIT_REPOSITORY_PATH` is an operator-owned setting and must point to a mounted read-only source checkout. It is deliberately empty by default. The Docker image includes the Git executable but does not include a repository checkout, so Compose does not accidentally treat its build source as production truth.

## Limits and secret handling

- `AI_MAX_GIT_COMMITS` (default 20)
- `AI_MAX_GIT_CHANGED_FILES` (default 100)
- `AI_MAX_GIT_DIFF_SIZE` (default 65536 bytes of Git process output)
- `AI_GIT_TIMEOUT_MS` (default 5000 ms)
- Existing tool-call, result-size, and investigation-step/duration limits also apply.

Changed sensitive paths are redacted. Tool output is recursively redacted for sensitive fields and secret-bearing string values (including bearer values, private-key blocks, credentialed URLs, and common key/value assignments) before it reaches the model, evidence, logs, audit storage, or API flow. Oversized audited and returned results are replaced by a bounded status result.

## Authorization, tenant isolation, and evidence

Organization, incident, investigation, repository location, deployment backend, cluster, namespace, and credentials are never tool arguments. The executor derives the tenant/incident context from the server-side investigation. The current Git capability is source-repository metadata, not tenant data and not production deployment truth. Kubernetes is withheld because no organization-to-namespace mapping exists.

Only successful tool observations become evidence. Deployment and Kubernetes `NOT_CONFIGURED` outcomes create no evidence. Git evidence explicitly says that deployment state is unknown; it cannot by itself establish that a commit was deployed or caused an incident. Phase 4 continues to persist hypotheses/RCA through its existing bounded workflow, so temporal correlation must remain inconclusive without additional evidence.

## Known limitations

There is no live deployment, container, Kubernetes, registry, CI/CD, or Git-provider API connection. Docker Compose and Dockerfiles are static local configuration. Incident records contain a service ID but no configured mapping from that ID to a deployed service, repository, or Kubernetes namespace; therefore Phase 6 does not guess one. No remediation, rollout, scale, restart, `kubectl`, Docker command, Git write, or arbitrary filesystem access exists.

## Validation

Phase 6 tests extend the AI service's existing `node:test` suite to cover bounded Git metadata/file summaries, sensitive-path redaction, rejection of repository-path/tenant arguments, unavailable deployment/Kubernetes behavior, no fake evidence, and identical redaction for agent and audit output. The build/test results are recorded in the implementation handoff after validation in the working environment.
