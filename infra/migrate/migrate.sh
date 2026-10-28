#!/usr/bin/env sh
# Serial, fail-fast migration gate (see docs/PRISMA_MIGRATION_RUNBOOK.md).
#
# Safety: `prisma migrate deploy` refuses (P3005) to touch a schema that has
# tables but no migration history, e.g. a legacy database created with
# `db push`. Such a database must be baselined through the runbook's
# authoritative-backup procedure first; this job never bypasses that.
set -eu

run() {
  name="$1"; url="$2"
  if [ -z "$url" ]; then echo "missing DATABASE_URL for ${name}" >&2; exit 1; fi
  echo "==> ${name}: migrate deploy"
  DATABASE_URL="$url" prisma migrate deploy --schema "/migrations/${name}/prisma/schema.prisma"
}

run auth "${AUTH_DATABASE_URL:-}"
run incident "${INCIDENT_DATABASE_URL:-}"
run notification "${NOTIFICATION_DATABASE_URL:-}"
run analytics "${ANALYTICS_DATABASE_URL:-}"
run audit "${AUDIT_DATABASE_URL:-}"
run file "${FILE_DATABASE_URL:-}"
run ai "${AI_DATABASE_URL:-}"
run billing "${BILLING_DATABASE_URL:-}"
echo "==> all schemas up to date"
