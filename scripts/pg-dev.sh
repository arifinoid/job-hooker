#!/usr/bin/env bash
# Local dev Postgres cluster (without Docker) — see .env.example.
# Used while the colima/Docker daemon is not running.
#
# Usage: bash scripts/pg-dev.sh <init|start|stop|psql|reset>
# Port 55432 (not 5432) so it does not clash with system services.
#
# Nix note: the `initdb`/`postgres` wrappers in PATH cannot find share/postgresql
# and refuse to run (the profile symlink is treated as a relocated binary). That is
# why this script uses the toolchain straight from the store path when available.
set -euo pipefail

PGDATA="${PGDATA:-$(cd "$(dirname "$0")/.." && pwd)/var/pg}"
PORT="${PGPORT:-55432}"
DB="${PGDATABASE:-jobhooker}"
LOG="$(dirname "$PGDATA")/pg.log"

PGROOT="$(ls -d /nix/store/*postgresql-17*/ 2>/dev/null | grep -v -E 'man|lib$|fish' | head -1 || true)"
PGROOT="${PGROOT%/}"
if [ -n "${PGROOT:-}" ] && [ -x "$PGROOT/bin/initdb" ]; then
  INITDB="$PGROOT/bin/initdb"; PGCTL="$PGROOT/bin/pg_ctl"
  PSQL="$PGROOT/bin/psql"; ISREADY="$PGROOT/bin/pg_isready"; CREATEDB="$PGROOT/bin/createdb"
  SHARE="-L $PGROOT/share/postgresql"
else
  INITDB=initdb; PGCTL=pg_ctl; PSQL=psql; ISREADY=pg_isready; CREATEDB=createdb; SHARE=""
fi

case "${1:-start}" in
  init)
    [ -d "$PGDATA" ] && { echo "already exists: $PGDATA"; exit 0; }
    mkdir -p "$(dirname "$PGDATA")"
    "$INITDB" -D "$PGDATA" -U postgres --auth=trust --encoding=UTF8 --locale=C $SHARE >/dev/null
    echo "cluster created: $PGDATA"
    ;;
  start)
    "$PGCTL" -D "$PGDATA" -o "-p $PORT -k /tmp -c listen_addresses=127.0.0.1" -l "$LOG" start
    for _ in $(seq 1 30); do "$ISREADY" -h 127.0.0.1 -p "$PORT" -q && break; sleep 0.3; done
    "$PSQL" -h 127.0.0.1 -p "$PORT" -U postgres -tAc \
      "SELECT 1 FROM pg_database WHERE datname='$DB'" | grep -q 1 \
      || "$CREATEDB" -h 127.0.0.1 -p "$PORT" -U postgres "$DB"
    echo "postgres is ready on 127.0.0.1:$PORT (db=$DB)"
    ;;
  stop)  "$PGCTL" -D "$PGDATA" stop -m fast ;;
  psql)  "$PSQL" -h 127.0.0.1 -p "$PORT" -U postgres -d "$DB" ;;
  reset) "$PGCTL" -D "$PGDATA" stop -m immediate 2>/dev/null || true; rm -rf "$PGDATA"; echo "deleted" ;;
  *) echo "usage: $0 <init|start|stop|psql|reset>"; exit 1 ;;
esac
