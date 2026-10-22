#!/usr/bin/env bash
# Restore a backup made by scripts/backup.sh.
#
# Usage: bash scripts/restore.sh <backup-dir> [--force] [--with-key]
#
# The restore replaces the content of the target database: every table of the
# dump is dropped and created again. A database that holds data is therefore
# refused unless --force is given.
#
# --with-key also puts the PII key of the backup back into var/pii-key. Do it
# when the key was lost or rotated: without the matching key the encrypted CV
# rows cannot be read.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

DB_SERVICE="${DB_SERVICE:-db}"
DB_NAME="${DB_NAME:-jobhooker}"
DB_USER="${DB_USER:-postgres}"

BACKUP_DIR="${1:-}"
FORCE=""
WITH_KEY=""
for arg in "${@:2}"; do
  case "$arg" in
    --force) FORCE=1 ;;
    --with-key) WITH_KEY=1 ;;
    *) echo "unknown option: $arg" >&2; exit 2 ;;
  esac
done

if [ -z "$BACKUP_DIR" ]; then
  echo "usage: bash scripts/restore.sh <backup-dir> [--force] [--with-key]" >&2
  exit 2
fi

if [ ! -f "$BACKUP_DIR/db.dump" ]; then
  echo "no db.dump in '$BACKUP_DIR'" >&2
  exit 1
fi

if [ -f "$BACKUP_DIR/db.dump.sha256" ]; then
  expected="$(cat "$BACKUP_DIR/db.dump.sha256")"
  actual="$(sha256sum "$BACKUP_DIR/db.dump" | awk '{print $1}')"
  if [ "$expected" != "$actual" ]; then
    echo "the dump does not match its checksum — the backup is broken." >&2
    echo "  expected $expected" >&2
    echo "  actual   $actual" >&2
    exit 1
  fi
  echo "checksum ok"
else
  echo "warning: no checksum in the backup, the dump was not verified" >&2
fi

if ! docker compose ps --status running --services 2>/dev/null | grep -qx "$DB_SERVICE"; then
  echo "the database service '$DB_SERVICE' is not running." >&2
  echo "start the stack first: docker compose up -d" >&2
  exit 1
fi

jobs="$(docker compose exec -T "$DB_SERVICE" psql -U "$DB_USER" -d "$DB_NAME" -t -A -c \
  "SELECT count(*) FROM job;")"
if [ "${jobs:-0}" != "0" ] && [ -z "$FORCE" ]; then
  echo "the database holds $jobs jobs. The restore replaces everything." >&2
  echo "run it again with --force when that is what you want." >&2
  exit 1
fi

echo "restoring '$BACKUP_DIR' into '$DB_NAME'..."
# No file name: pg_restore reads the dump from standard input.
docker compose exec -T "$DB_SERVICE" pg_restore \
  -U "$DB_USER" --dbname="$DB_NAME" --clean --if-exists --no-owner --no-privileges \
  < "$BACKUP_DIR/db.dump"

if [ -n "$WITH_KEY" ]; then
  if [ -f "$BACKUP_DIR/pii-key" ]; then
    key_target="${PII_KEY_TARGET:-$ROOT/var/pii-key}"
    install -m 600 "$BACKUP_DIR/pii-key" "$key_target"
    echo "the PII key of the backup is back at $key_target"
  else
    echo "the backup has no pii-key" >&2
  fi
fi

echo "row counts after the restore:"
docker compose exec -T "$DB_SERVICE" psql -U "$DB_USER" -d "$DB_NAME" -t -A -F ',' -c "
  SELECT 'jobs', count(*) FROM job
  UNION ALL SELECT 'applications', count(*) FROM application
  UNION ALL SELECT 'cv_variants', count(*) FROM cv_variant
  UNION ALL SELECT 'migrations', count(*) FROM schema_migration;"

echo "restart the services so they read the restored rows:"
echo "  docker compose restart api worker"
