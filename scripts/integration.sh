#!/usr/bin/env sh
# Runs the real-infrastructure test suites against THROWAWAY containers.
# Uses unique container names, no named volumes, localhost-only ports, and
# removes everything it created on exit. Never touches the Compose stack.
set -eu
PG=ifv-it-pg-$$; MQ=ifv-it-mq-$$
cleanup() { docker rm -f "$PG" "$MQ" >/dev/null 2>&1 || true; }
trap cleanup EXIT INT TERM

docker run -d --rm --name "$PG" -e POSTGRES_USER=t -e POSTGRES_PASSWORD=t -e POSTGRES_DB=it -p 127.0.0.1::5432 postgres:16-alpine >/dev/null
docker run -d --rm --name "$MQ" -e RABBITMQ_DEFAULT_USER=t -e RABBITMQ_DEFAULT_PASS=t -p 127.0.0.1::5672 rabbitmq:3.13-alpine >/dev/null
PG_PORT=$(docker port "$PG" 5432 | head -1 | cut -d: -f2)
MQ_PORT=$(docker port "$MQ" 5672 | head -1 | cut -d: -f2)
wait_for() { # name, command...
  name="$1"; shift
  for _ in $(seq 1 60); do "$@" >/dev/null 2>&1 && return 0; sleep 2; done
  echo "timed out waiting for ${name}" >&2; docker logs --tail 30 "$name" >&2 || true; exit 1
}
wait_for "$PG" docker exec "$PG" pg_isready -U t -d it
wait_for "$MQ" docker exec "$MQ" rabbitmq-diagnostics -q check_port_connectivity

PRISMA=apps/auth-service/node_modules/.bin/prisma
for s in auth incident notification analytics audit file ai billing; do
  schema=$s; [ "$s" = file ] && schema=files
  url="postgresql://t:t@127.0.0.1:${PG_PORT}/it?schema=${schema}"
  DATABASE_URL="$url" $PRISMA migrate deploy --schema "apps/${s}-service/prisma/schema.prisma" >/dev/null
  DATABASE_URL="$url" $PRISMA migrate diff --from-url "$url" --to-schema-datamodel "apps/${s}-service/prisma/schema.prisma" --exit-code >/dev/null
  echo "migrations ok: ${s}"
done

INTEGRATION_INCIDENT_DATABASE_URL="postgresql://t:t@127.0.0.1:${PG_PORT}/it?schema=incident" \
INTEGRATION_AI_DATABASE_URL="postgresql://t:t@127.0.0.1:${PG_PORT}/it?schema=ai" \
INTEGRATION_BILLING_DATABASE_URL="postgresql://t:t@127.0.0.1:${PG_PORT}/it?schema=billing" \
INTEGRATION_RABBITMQ="127.0.0.1:${MQ_PORT}:t:t" \
INTEGRATION_RABBITMQ_CONTAINER="$MQ" \
  pnpm test:integration
