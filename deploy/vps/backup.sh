#!/usr/bin/env bash
# Backup of the Neon database for the single-VPS deployment.
#
# Usage: bash deploy/vps/backup.sh [output-dir]
# Default output: /var/backups/job-hooker/<UTC timestamp>/
#
# No Docker: this uses the host's pg_dump (NixOS `postgresql_18`), reading
# DATABASE_URL from /etc/jobhooker.env (or deploy/vps/.env.vps on a dev box).
# pg_dump must be >= the Neon server major version, hence 18.
#
# The archive holds personal data (CV, answers, applications). Keep it where the
# data policy allows it and never in the repository. A copy of the PII key is
# written next to the dump: without that key the encrypted rows cannot be read,
# so a backup without it is not a backup.
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"

# The VPS keeps the deployed env outside the release tree; a fresh checkout
# falls back to the repo-local file.
if [ -z "${ENV_FILE:-}" ]; then
  if [ -r /etc/jobhooker.env ]; then
    ENV_FILE=/etc/jobhooker.env
  else
    ENV_FILE="$HERE/.env.vps"
  fi
fi
RETAIN_DAYS="${RETAIN_DAYS:-14}"
if [ -z "${PII_KEY_FILE:-}" ]; then
  if [ -r /var/lib/jobhooker/var/pii-key ]; then
    PII_KEY_FILE=/var/lib/jobhooker/var/pii-key
  else
    PII_KEY_FILE="$ROOT/var/pii-key"
  fi
fi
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
pg_dump "$DATABASE_URL" --format=custom --compress=9 --no-owner --no-privileges \
  > "$OUT_DIR/db.dump"
# Reading the table of contents proves the archive is not truncated.
pg_restore --list "$OUT_DIR/db.dump" > "$OUT_DIR/toc.txt"
psql "$DATABASE_URL" -t -A -F ',' -c "
  SELECT 'jobs', count(*) FROM job
  UNION ALL SELECT 'applications', count(*) FROM application
  UNION ALL SELECT 'cv_variants', count(*) FROM cv_variant
  UNION ALL SELECT 'migrations', count(*) FROM schema_migration;" > "$OUT_DIR/rows.csv"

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
  echo "postgres_version: $(pg_dump --version)"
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
