#!/usr/bin/env sh
# Collect schema evidence only. It never runs DDL/DML or Prisma commands.
set -eu

: "${DATABASE_URL:?DATABASE_URL must point to the isolated restored database}"
: "${SCHEMA_NAME:?SCHEMA_NAME is required}"
: "${OUTPUT_DIR:?OUTPUT_DIR is required}"

case "$SCHEMA_NAME" in
  *[!A-Za-z0-9_]* | '')
    echo "SCHEMA_NAME must contain only letters, digits, and underscores" >&2
    exit 2
    ;;
esac

mkdir -p "$OUTPUT_DIR"
export PGOPTIONS="${PGOPTIONS:-} -c default_transaction_read_only=on"

pg_dump --schema-only --no-owner --no-privileges --schema="$SCHEMA_NAME" \
  --exclude-table="$SCHEMA_NAME._prisma_migrations" \
  --dbname="$DATABASE_URL" > "$OUTPUT_DIR/${SCHEMA_NAME}.schema.sql"

psql --no-psqlrc --set=ON_ERROR_STOP=1 --pset=pager=off \
  --set=schema="$SCHEMA_NAME" --dbname="$DATABASE_URL" \
  > "$OUTPUT_DIR/${SCHEMA_NAME}.catalog.txt" <<'SQL'
BEGIN READ ONLY;

\echo === tables ===
SELECT c.relkind, c.relname
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = :'schema' AND c.relkind IN ('r', 'p')
ORDER BY c.relkind, c.relname;

\echo === columns ===
SELECT table_name, ordinal_position, column_name, data_type, udt_schema,
       udt_name, is_nullable, column_default
FROM information_schema.columns
WHERE table_schema = :'schema'
ORDER BY table_name, ordinal_position;

\echo === constraints ===
SELECT c.relname AS table_name, con.conname, con.contype,
       pg_get_constraintdef(con.oid, true) AS definition
FROM pg_constraint con
JOIN pg_class c ON c.oid = con.conrelid
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = :'schema'
ORDER BY c.relname, con.conname;

\echo === indexes ===
SELECT c.relname AS table_name, i.relname AS index_name,
       pg_get_indexdef(i.oid) AS definition
FROM pg_index x
JOIN pg_class c ON c.oid = x.indrelid
JOIN pg_class i ON i.oid = x.indexrelid
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = :'schema'
ORDER BY c.relname, i.relname;

\echo === enum types ===
SELECT t.typname AS enum_name, e.enumsortorder, e.enumlabel
FROM pg_type t
JOIN pg_namespace n ON n.oid = t.typnamespace
JOIN pg_enum e ON e.enumtypid = t.oid
WHERE n.nspname = :'schema'
ORDER BY t.typname, e.enumsortorder;

\echo === Prisma migration metadata table ===
SELECT to_regclass(format('%I._prisma_migrations', :'schema')) AS relation;

COMMIT;
SQL

migration_table=$(psql --no-psqlrc --tuples-only --no-align \
  --set=schema="$SCHEMA_NAME" --dbname="$DATABASE_URL" \
  -c "SELECT to_regclass(format('%I._prisma_migrations', :'schema'))")

if [ -n "$migration_table" ]; then
  pg_dump --data-only --no-owner --no-privileges --table="$migration_table" \
    --dbname="$DATABASE_URL" > "$OUTPUT_DIR/${SCHEMA_NAME}.prisma-migrations.sql"
else
  printf '%s\n' 'No _prisma_migrations table found.' \
    > "$OUTPUT_DIR/${SCHEMA_NAME}.prisma-migrations.sql"
fi
