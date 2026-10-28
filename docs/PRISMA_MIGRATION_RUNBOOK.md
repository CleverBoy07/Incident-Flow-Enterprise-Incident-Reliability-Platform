# Prisma Migration Runbook

## Status and scope

Each state-owning service owns one PostgreSQL schema: Auth (`auth`), Incident
(`incident`), Notification (`notification`), Analytics (`analytics`), Audit
(`audit`), File (`files`), and AI (`ai`). Application images never run `prisma
db push` or migrations at startup. A deployment controller must run reviewed
migrations once, serially, before changing application replicas.

## Current migration inventory

| Service | Prisma schema | History | Deployment status |
| --- | --- | --- | --- |
| Auth | `apps/auth-service/prisma/schema.prisma` | `20261011061427_verified_baseline`, `20261028000000_user_token_version` | Clean initialization verified; existing-schema baselining still requires authoritative evidence and approval |
| Incident | `apps/incident-service/prisma/schema.prisma` | `20261011061434_verified_baseline`, `20261028000100_transactional_outbox` | Clean initialization verified; existing-schema baselining still requires authoritative evidence and approval |
| Notification | `apps/notification-service/prisma/schema.prisma` | `20261011061435_verified_baseline`, `20261028000200_outbox_and_delivery_lease` | Clean initialization verified; existing-schema baselining still requires authoritative evidence and approval |
| Analytics | `apps/analytics-service/prisma/schema.prisma` | `20261011061436_verified_baseline` | Clean initialization verified; existing-schema baselining still requires authoritative evidence and approval |
| Audit | `apps/audit-service/prisma/schema.prisma` | `20261011061436_verified_baseline` | Clean initialization verified; existing-schema baselining still requires authoritative evidence and approval |
| File | `apps/file-service/prisma/schema.prisma` | `20261011061437_verified_baseline` | Clean initialization verified; existing-schema baselining still requires authoritative evidence and approval |
| AI | `apps/ai-service/prisma/schema.prisma` | `20260910000000_verified_baseline` plus three phase migrations | Reconstructed history clean-initialization verified; existing-schema baselining still requires authoritative evidence and approval |

The current persistent databases were initialized by `prisma db push`. Do
**not** run `migrate deploy` or `migrate resolve` against them until the owning
schema has been compared to an authoritative restored copy and the exact
reviewed baseline has been approved. Do not treat clean-database validation as
evidence of an existing database's historical migration state.

## Update 2026-10-28: additive migrations and the Compose migration gate

Three additive migrations were added and verified on empty disposable
databases (deploy + `migrate diff --exit-code` = no drift for all seven
schemas): `User.tokenVersion` (auth), `OutboxEvent` (incident), and
`OutboxEvent` + `Notification.deliveryLockedUntil` (notification). They contain
no drops, renames, or type changes.

Docker Compose now runs a one-shot `migrate` job (`infra/migrate`) before any
service starts. Its safety property was verified on a disposable database: for
a schema created by `prisma db push` and containing data, `prisma migrate
deploy` fails with **P3005**, creates no `_prisma_migrations` table, and leaves
tables and rows unchanged. Consequently:

- Fresh environments migrate automatically.
- The existing persistent volume (`incident-flow_incident_postgres_data`) is
  **not** migrated; the job fails closed and services do not start against it
  until this runbook's baselining procedure is completed. No command in this
  work was run against that volume.

The gate remains **blocked** for existing databases pending the evidence listed
below. To unblock: provide the backup/snapshot identity, location, checksum,
source database identity, capture time, completeness confirmation, and approval;
restore it to an isolated container; diff it against the
`*_verified_baseline` migrations; on approval, `migrate resolve --applied
<baseline>` on that copy, then `migrate deploy` to apply the 2026-10-28
migrations; repeat on the real database in a change window after a fresh backup.

## Validation recorded on 2026-10-11

The seven histories were applied to one newly created empty database in the
explicitly named disposable PostgreSQL validation container. Each service used
its own schema (`auth`, `incident`, `notification`, `analytics`, `audit`,
`files`, or `ai`). For every service, `prisma migrate deploy`, `prisma migrate
status`, and `prisma migrate diff --from-url ... --to-schema-datamodel ...
--exit-code` completed successfully with no difference. AI applied its
reconstructed base plus the three existing phase migrations in order.

This validates clean initialization and migration/schema alignment only. The
repository has no backup identifier, schema-only dump, or provenance record
that establishes an available restored copy as authoritative evidence of any
persistent database. No existing-schema `migrate resolve` or deployment check
was run.

## Existing-schema evidence audit recorded on 2026-10-11

The repository, Git history, deployment documentation, scripts, ignored-file
rules, local configuration metadata, and Docker object metadata were inspected
without reading secrets or modifying any database. No backup artifact (`.dump`,
`.backup`, `.bak`, archive, or schema-only SQL dump), backup location,
snapshot identifier, backup job, or restore manifest was found. Git has only
the initial referenced commit and no tracked migration history. Unreferenced
Git tree objects were also inspected and contained no migration, backup,
snapshot, restore, or dump path. Deployment documentation states that
PostgreSQL volumes should be backed up, but supplies no backup location,
identifier, timestamp, or restore record.

The running Compose PostgreSQL instance has only its named persistent data
volume. The separate disposable validation container has an anonymous data
volume. Its local `restored_copy` database contains the proposed migration
metadata with timestamps shortly after that container was created; it has no
source database identity, dump checksum, backup identifier, or restore log.
It is therefore a validation fixture, not a restored copy of an existing
database. It must not be used to establish historical migration state.

| Service schema | Authoritative, recoverable evidence | Existing-schema comparison | Status |
| --- | --- | --- | --- |
| `auth` | None found | Not performed | Blocked |
| `incident` | None found | Not performed | Blocked |
| `notification` | None found | Not performed | Blocked |
| `analytics` | None found | Not performed | Blocked |
| `audit` | None found | Not performed | Blocked |
| `files` | None found | Not performed | Blocked |
| `ai` | None found | Not performed | Blocked |

For each schema, the database owner or infrastructure operator must provide:

1. A backup or snapshot identifier and immutable storage location, plus a
   checksum where the backup format supports one.
2. The source environment, PostgreSQL/database identity, service schema, and
   capture timestamp (including timezone), with confirmation that it is the
   intended existing database.
3. Confirmation of completeness: a restorable full backup or schema-only dump
   that includes tables, columns, types, defaults, indexes, constraints,
   enums, and migration metadata if present.
4. Explicit approval to restore that evidence into an isolated disposable
   environment for comparison, and approval of the exact proposed baseline
   before any `migrate resolve --applied` action.

## Controlled deployment procedure

1. Take and verify a restorable backup of every affected database/schema.
2. Build images and generate clients in CI. Review every new migration SQL file.
3. Run `prisma migrate status` for each service using its own `DATABASE_URL`.
4. Run `sh scripts/migrate-deploy.sh` once. It is serial and fail-fast; a non-zero
   result blocks application rollout. Never invoke it from a replica entrypoint.
5. Roll out replicas only after the migration gate succeeds, then verify health
   checks and migration status.

The order is Auth, Incident, Notification, Analytics, Audit, File, AI. There
are no cross-service database foreign keys; this is an operational lock/order.

## Existing-database baselining

Use a disposable restored copy first, never production:

1. Record `migrate status` and take a schema-only backup.
2. Generate a proposed baseline from the reviewed Prisma schema and review SQL
   and data-loss risk.
3. Use `prisma migrate diff` against the restored database. Any non-empty or
   destructive difference is a stop signal.
4. Apply the baseline to a clean disposable database; verify `migrate status`,
   service tests, and a schema diff.
5. Only on the restored copy, mark the exact reviewed baseline applied with
   `prisma migrate resolve --applied <migration_name>`, then run `migrate
   deploy` and verify it makes no schema change.
6. Record backup identifier, diff, commands, and approval before repeating the
   reviewed procedure in the production change window.

For AI, compare the reconstructed base and its phase migrations with the
authoritative historical schema before marking any existing database applied.
The clean initialization result does not substitute for that comparison.

## Authoritative-backup validation workflow

This workflow is prepared for a future externally supplied artifact. It is
**blocked** until the database owner supplies that artifact and its completed
metadata; none of the commands below may be pointed at a persistent database.
Do not put the artifact, URLs, passwords, or generated evidence in this
repository.

### Required intake record

Record the following in the approved change/evidence system before any restore:

| Field | Required value |
| --- | --- |
| Backup ID and immutable location | Provider/object/version ID and read-only location, not only a filename |
| Integrity | SHA-256 or provider checksum, algorithm, and verified result |
| Source identity | Environment, PostgreSQL cluster/database identity, and included schemas |
| Capture time | Timestamp with timezone and retention/point-in-time reference where applicable |
| Completeness | Backup format and confirmation that it includes all schema objects; state whether it includes data and `_prisma_migrations` |
| Authorization | Database-owner approval to restore into isolation and change-approval reference for a later `migrate resolve` decision |

Reject the intake if any value is missing, the checksum fails, the artifact is
not immutable/readable, or its source cannot be tied to the intended database.
The database owner must explicitly identify the expected schemas: `auth`,
`incident`, `notification`, `analytics`, `audit`, `files`, and `ai`.

### Isolated restore prerequisites

Use a dedicated Docker host or runner when available. On a shared Docker host,
use a new `--internal` network, a new uniquely named volume, no published
ports, no Compose network, no host networking, and no mount of any existing
PostgreSQL volume. The artifact is mounted read-only. Put protected temporary
environment files and evidence outside the repository; do not echo their
contents. The following variables are placeholders, not values to commit:

```sh
export VALIDATION_ID='approved-change-id-and-backup-id'
export BACKUP_PATH='/secure/read-only/incoming/database.backup'
export BACKUP_SHA256='supplied-sha256'
export VALIDATION_ENV_FILE='/secure/incidentflow-validation/postgres.env'
export RESTORE_ENV_FILE='/secure/incidentflow-validation/restore-reader.env'
export EVIDENCE_DIR='/secure/incidentflow-validation/evidence'
export VALIDATION_NETWORK="incidentflow-backup-${VALIDATION_ID}"
export VALIDATION_VOLUME="incidentflow-backup-${VALIDATION_ID}-data"
export VALIDATION_DB="incidentflow-backup-${VALIDATION_ID}-postgres"
```

`$VALIDATION_ENV_FILE` supplies only the new disposable container's
`POSTGRES_USER`, `POSTGRES_PASSWORD`, and `POSTGRES_DB`. `$RESTORE_ENV_FILE`
supplies a `DATABASE_URL` whose host is the internal alias `postgres` and whose
database is the restored disposable database. It must not name a production,
staging, Compose, host, or externally routable address.

Before restore, verify the supplied checksum without printing credentials:

```sh
test -r "$BACKUP_PATH"
test "$(shasum -a 256 "$BACKUP_PATH" | awk '{print $1}')" = "$BACKUP_SHA256"
mkdir -p "$EVIDENCE_DIR"
docker network create --internal "$VALIDATION_NETWORK"
docker volume create "$VALIDATION_VOLUME"
docker run -d --name "$VALIDATION_DB" --network "$VALIDATION_NETWORK" \
  --network-alias postgres --env-file "$VALIDATION_ENV_FILE" \
  --mount "type=volume,src=$VALIDATION_VOLUME,dst=/var/lib/postgresql/data" \
  postgres:16-alpine
docker exec "$VALIDATION_DB" sh -c 'until pg_isready -U "$POSTGRES_USER" -d "$POSTGRES_DB"; do sleep 1; done'
test "$(docker network inspect "$VALIDATION_NETWORK" --format '{{.Internal}}')" = true
test -z "$(docker inspect "$VALIDATION_DB" --format '{{range $p, $_ := .NetworkSettings.Ports}}{{$p}}{{end}}')"
test "$(docker inspect "$VALIDATION_DB" --format '{{range $n, $_ := .NetworkSettings.Networks}}{{$n}} {{end}}')" = "$VALIDATION_NETWORK "
```

The restore command must match the supplied backup format. For a custom/tar
archive, use the following command against the blank disposable database; do
not add `--clean`, `--create`, a port publication, or a connection to another
network:

```sh
export BACKUP_DIR="$(dirname "$BACKUP_PATH")"
export BACKUP_FILE="$(basename "$BACKUP_PATH")"
docker run --rm --network "$VALIDATION_NETWORK" --env-file "$VALIDATION_ENV_FILE" \
  --mount "type=bind,src=$BACKUP_DIR,dst=/backup,readonly" postgres:16-alpine \
  sh -ec 'export PGPASSWORD="$POSTGRES_PASSWORD"; pg_restore --exit-on-error --no-owner --no-privileges -h postgres -U "$POSTGRES_USER" -d "$POSTGRES_DB" "/backup/$BACKUP_FILE"'
```

For a plain SQL backup, replace `pg_restore ... "/backup/$BACKUP_FILE"` with
`psql -v ON_ERROR_STOP=1 -h postgres -U "$POSTGRES_USER" -d "$POSTGRES_DB" -f
"/backup/$BACKUP_FILE"`. Record the exact tool version and restore exit status
in the evidence system. Stop on a restore error; do not repair the backup or
repeat against a non-disposable target.

### Read-only structural evidence and comparison

`scripts/collect-postgres-schema-evidence.sh` collects only a schema dump,
catalog listing, and Prisma migration metadata. It sets PostgreSQL's default
transaction mode to read-only, excludes `_prisma_migrations` from the
structural dump because that history is evaluated separately, and never runs
Prisma commands. Run it inside a disposable toolbox container connected only to
the internal network. Mount the source tree read-only and the protected
evidence directory read-write:

```sh
for schema in auth incident notification analytics audit files ai; do
  docker run --rm --network "$VALIDATION_NETWORK" --env-file "$RESTORE_ENV_FILE" \
    -e SCHEMA_NAME="$schema" -e OUTPUT_DIR="/evidence/restored" \
    --mount "type=bind,src=$PWD,dst=/workspace,readonly" \
    --mount "type=bind,src=$EVIDENCE_DIR,dst=/evidence" \
    postgres:16-alpine sh /workspace/scripts/collect-postgres-schema-evidence.sh
done
```

Build a separate **reference** disposable database on the same internal server
only after the restore evidence is preserved. Give each service a separate
reference `DATABASE_URL` with the intended schema, and run its reviewed image
with no published ports. Images must be built from the reviewed source and
identified in the evidence record before use:

```sh
# Each protected env file contains only DATABASE_URL for postgres on
# $VALIDATION_NETWORK, database baseline_reference, and its service schema.
for service in auth incident notification analytics audit file ai; do
  docker run --rm --network "$VALIDATION_NETWORK" \
    --env-file "/secure/incidentflow-validation/reference/${service}.env" \
    "incident-flow-${service}-service" pnpm prisma:deploy
done
```

Collect the same seven reference schema reports, changing `OUTPUT_DIR` to
`/evidence/reference`. Compare each pair and retain the output:

```sh
for schema in auth incident notification analytics audit files ai; do
  diff -u "$EVIDENCE_DIR/reference/${schema}.schema.sql" \
    "$EVIDENCE_DIR/restored/${schema}.schema.sql" \
    > "$EVIDENCE_DIR/${schema}.structural.diff" || true
done
```

For every schema, inspect the structural diff and catalog report for tables,
columns, data types/UDTs, nullability, defaults, primary/unique/check/foreign
key constraints, indexes, and enum labels/order. Review
`*.prisma-migrations.sql` separately: an old `db push` database may have no
metadata table; any partial, failed, unknown, or unexpected history is a stop
signal. Also run a Prisma read-only diff against the restored database for its
matching service and retain the output; it must produce no SQL:

```sh
DATABASE_URL="$RESTORED_AUTH_DATABASE_URL" \
  apps/auth-service/node_modules/.bin/prisma migrate diff \
  --from-url "$RESTORED_AUTH_DATABASE_URL" \
  --to-schema-datamodel apps/auth-service/prisma/schema.prisma --script \
  > "$EVIDENCE_DIR/auth.prisma.diff.sql"
```

Use the following exact service-to-variable mapping for the remaining six
commands; each variable is a protected URL to `postgres` on the internal
network, never a persistent database address.

| Service | URL variable | `--to-schema-datamodel` path | Evidence output |
| --- | --- | --- | --- |
| Incident | `RESTORED_INCIDENT_DATABASE_URL` | `apps/incident-service/prisma/schema.prisma` | `incident.prisma.diff.sql` |
| Notification | `RESTORED_NOTIFICATION_DATABASE_URL` | `apps/notification-service/prisma/schema.prisma` | `notification.prisma.diff.sql` |
| Analytics | `RESTORED_ANALYTICS_DATABASE_URL` | `apps/analytics-service/prisma/schema.prisma` | `analytics.prisma.diff.sql` |
| Audit | `RESTORED_AUDIT_DATABASE_URL` | `apps/audit-service/prisma/schema.prisma` | `audit.prisma.diff.sql` |
| File (`files` schema) | `RESTORED_FILE_DATABASE_URL` | `apps/file-service/prisma/schema.prisma` | `files.prisma.diff.sql` |
| AI | `RESTORED_AI_DATABASE_URL` | `apps/ai-service/prisma/schema.prisma` | `ai.prisma.diff.sql` |

For each row, substitute the URL variable, service directory, schema path, and
output name in the Auth command. A non-empty Prisma diff, structural diff
beyond explicitly accepted migration-metadata differences, or any failed
read-only command is drift and blocks baselining.

### Acceptance, decision, and cleanup

Accept an existing schema as a baselining candidate only when the intake record
is complete, the isolated restore succeeds, all expected objects are present,
the structural and Prisma diffs are empty, and migration metadata has an
explained expected state. Record the baseline migration checksum, Prisma and
PostgreSQL versions, image digests, command exit statuses, and reviewer
approval for each service.

If drift appears, preserve the evidence and backup unchanged, classify every
difference as intended source change, unreviewed historical state, or restore
problem, and stop. Do not edit/reorder a historical migration, run `db push`,
or use `migrate resolve`. Create a reviewed forward migration only after the
owner decides how to reconcile the evidence.

`prisma migrate resolve --applied <migration_name>` is a later, separate
change-window action. It requires the approved evidence record, an explicitly
authorized target URL, two-person/operator approval where required, and a
final target-specific `migrate status`. It must never be run from this restore
workflow or against a target inferred from local configuration.

After evidence retention and approval, remove only resources created with the
exact validation ID; never use wildcards or `docker compose down -v`:

```sh
docker rm -f "$VALIDATION_DB"
docker volume rm "$VALIDATION_VOLUME"
docker network rm "$VALIDATION_NETWORK"
```

## Failure, recovery, and local development

Stop rollout on a migration failure. Do not edit a migration that may have
run; inspect migration metadata and schema, restore the verified backup when
needed, and create a forward-fix migration for completed migrations. Roll back
application code only when it remains schema-compatible.

`prisma migrate dev` is for disposable developer databases. `prisma db push`
must never be in an image entrypoint, Compose command, CI deployment, or
production runbook.
