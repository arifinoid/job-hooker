#!/usr/bin/env bash
# Backup of the database and of the PII key.
#
# Usage: bash scripts/backup.sh [output-dir]
# Default output: var/backups/<UTC timestamp>/
#
# The dump is a custom-format archive (pg_dump -Fc), so pg_restore can read it.
# The PII key is copied next to it: without that file the encrypted CV rows
# cannot be read anymore, so a backup without it is not a backup.
#
# The archive holds personal data (the CV, the answers, the applications).
# Keep it where the data policy allows it, and never in the repository.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

DB_SERVICE="${DB_SERVICE:-db}"
DB_NAME="${DB_NAME:-jobhooker}"
DB_USER="${DB_USER:-postgres}"
PII_KEY_FILE="${PII_KEY_FILE:-$ROOT/var/pii-key}"

STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
OUT_DIR="${1:-$ROOT/var/backups/$STAMP}"

if ! docker compose ps --status running --services 2>/dev/null | grep -qx "$DB_SERVICE"; then
  echo "the database service '$DB_SERVICE' is not running." >&2
  echo "start the stack first: docker compose up -d" >&2
  exit 1
fi

mkdir -p "$OUT_DIR"
chmod 700 "$OUT_DIR"

echo "dumping the database '$DB_NAME'..."
docker compose exec -T "$DB_SERVICE" pg_dump \
  -U "$DB_USER" --format=custom --compress=9 --no-owner --no-privileges "$DB_NAME" \
  > "$OUT_DIR/db.dump"

# The row counts are the proof that a restore really brought the data back.
counts="$(docker compose exec -T "$DB_SERVICE" psql -U "$DB_USER" -d "$DB_NAME" -t -A -F ',' -c "
  SELECT 'jobs', count(*) FROM job
  UNION ALL SELECT 'applications', count(*) FROM application
  UNION ALL SELECT 'cv_variants', count(*) FROM cv_variant
  UNION ALL SELECT 'migrations', count(*) FROM schema_migration;")"

sha256sum "$OUT_DIR/db.dump" | awk '{print $1}' > "$OUT_DIR/db.dump.sha256"

if [ -f "$PII_KEY_FILE" ]; then
  cp "$PII_KEY_FILE" "$OUT_DIR/pii-key"
  chmod 600 "$OUT_DIR/pii-key"
  key_state="copied"
else
  key_state="missing (the CV rows are not encrypted, or the key is elsewhere)"
fi

{
  echo "created_at: $(date -u +%Y-%m-%dT%H:%M:%SZ)"
  echo "database: $DB_NAME"
  echo "postgres_image: $(docker compose images "$DB_SERVICE" 2>/dev/null | awk 'NR==2 {print $2":"$3}')"
  echo "pii_key: $key_state"
  echo "dump_sha256: $(cat "$OUT_DIR/db.dump.sha256")"
  echo "rows:"
  echo "$counts"
} > "$OUT_DIR/manifest.txt"

echo "backup written to: $OUT_DIR"
echo "  db.dump       $(du -h "$OUT_DIR/db.dump" | cut -f1)"
echo "  pii-key       $key_state"
echo "  manifest.txt  row counts and the checksum"
