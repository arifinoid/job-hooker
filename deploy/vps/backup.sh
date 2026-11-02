#!/usr/bin/env bash
# Backup of the Neon database for the single-VPS deployment.
#
# Usage: bash deploy/vps/backup.sh [output-dir]
# Default output: /var/backups/job-hooker/<UTC timestamp>/
#
# scripts/backup.sh dumps the local Postgres container; this deployment has no
# database container, so the dump runs in a throwaway postgres image against
# DATABASE_URL from deploy/vps/.env.vps.
#
# The archive holds personal data (CV, answers, applications). Keep it where the
# data policy allows it and never in the repository. A copy of the PII key is
# written next to the dump: without that key the encrypted rows cannot be read,
# so a backup without it is not a backup.
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"

ENV_FILE="${ENV_FILE:-$HERE/.env.vps}"
# Must be >= the Neon server major version: pg_dump refuses a newer server.
# This project runs Postgres 18, so 18-alpine is the floor.
PG_IMAGE="${PG_IMAGE:-postgres:18-alpine}"
RETAIN_DAYS="${RETAIN_DAYS:-14}"
PII_KEY_FILE="${PII_KEY_FILE:-$ROOT/var/pii-key}"
BASE_DIR="${1:-/var/backups/job-hooker}"

STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
OUT_DIR="$BASE_DIR/$STAMP"

DATABASE_URL="${DATABASE_URL:-$(grep -m1 '^DATABASE_URL=' "$ENV_FILE" 2>/dev/null | cut -d= -f2- || true)}"
if [ -z "$DATABASE_URL" ]; then
  echo "no DATABASE_URL: set it in the environment or in $ENV_FILE" >&2
  exit 1
fi
case "$DATABASE_URL" in
  *ep-xxx*)
    echo "DATABASE_URL still holds the placeholder from .env.example" >&2
    exit 1
    ;;
esac

mkdir -p "$BASE_DIR" "$OUT_DIR"
chmod 700 "$BASE_DIR" "$OUT_DIR"

# A failed pg_dump leaves a truncated db.dump behind, which looks like a real
# backup to anything that only checks the directory. Remove it on failure.
cleanup_failed() {
  if [ ! -f "$OUT_DIR/manifest.txt" ]; then
    echo "backup failed; removing the partial directory $OUT_DIR" >&2
    rm -rf "$OUT_DIR"
  fi
}
trap cleanup_failed EXIT

echo "dumping Neon into $OUT_DIR ..."
docker run --rm -i \
  -e PGURL="$DATABASE_URL" \
  -v "$OUT_DIR:/out" \
  "$PG_IMAGE" sh -s <<'INNER'
set -e
pg_dump "$PGURL" --format=custom --compress=9 --no-owner --no-privileges > /out/db.dump
# Reading the table of contents proves the archive is not truncated.
pg_restore --list /out/db.dump > /out/toc.txt
psql "$PGURL" -t -A -F ',' -c "
  SELECT 'jobs', count(*) FROM job
  UNION ALL SELECT 'applications', count(*) FROM application
  UNION ALL SELECT 'cv_variants', count(*) FROM cv_variant
  UNION ALL SELECT 'migrations', count(*) FROM schema_migration;" > /out/rows.csv
INNER

if [ ! -s "$OUT_DIR/toc.txt" ]; then
  echo "the dump is empty or unreadable; removing it" >&2
  rm -rf "$OUT_DIR"
  exit 1
fi
rm -f "$OUT_DIR/toc.txt"

chmod 600 "$OUT_DIR/db.dump"
sha256sum "$OUT_DIR/db.dump" | awk '{print $1}' > "$OUT_DIR/db.dump.sha256"

if [ -f "$PII_KEY_FILE" ]; then
  install -m 600 "$PII_KEY_FILE" "$OUT_DIR/pii-key"
  key_state="copied"
else
  key_state="missing (no $PII_KEY_FILE on this host)"
fi

{
  echo "created_at: $(date -u +%Y-%m-%dT%H:%M:%SZ)"
  echo "database_host: $(printf '%s' "$DATABASE_URL" | cut -d@ -f2 | cut -d/ -f1)"
  echo "postgres_image: $PG_IMAGE"
  echo "pii_key: $key_state"
  echo "dump_sha256: $(cat "$OUT_DIR/db.dump.sha256")"
  echo "rows:"
  sed 's/^/  /' "$OUT_DIR/rows.csv"
} > "$OUT_DIR/manifest.txt"

echo
echo "backup written to: $OUT_DIR"
echo "  db.dump       $(du -h "$OUT_DIR/db.dump" | cut -f1)"
echo "  pii-key       $key_state"
echo "  manifest.txt  row counts and the checksum"

# Retention: only directories this script created, older than RETAIN_DAYS.
if [ "$RETAIN_DAYS" -gt 0 ] 2>/dev/null; then
  find "$BASE_DIR" -mindepth 1 -maxdepth 1 -type d -name '20*T*Z' \
    -mtime "+$RETAIN_DAYS" -print -exec rm -rf {} + 2>/dev/null || true
fi
