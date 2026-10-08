#!/usr/bin/env bash
# Klaster Postgres dev lokal (tanpa Docker) — lihat .env.example.
# Dipakai selama colima/Docker daemon belum jalan.
#
# Pakai: bash scripts/pg-dev.sh <init|start|stop|psql|reset>
# Port 55432 (bukan 5432) supaya tidak bentrok dengan service sistem.
#
# Catatan Nix: wrapper `initdb`/`postgres` di PATH tidak menemukan share/postgresql
# dan menolak jalan (symlink profile dianggap binary "dipindahkan"). Karena itu
# skrip ini memakai toolchain dari store path langsung bila tersedia.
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
    [ -d "$PGDATA" ] && { echo "sudah ada: $PGDATA"; exit 0; }
    mkdir -p "$(dirname "$PGDATA")"
    "$INITDB" -D "$PGDATA" -U postgres --auth=trust --encoding=UTF8 --locale=C $SHARE >/dev/null
    echo "klaster dibuat: $PGDATA"
    ;;
  start)
    "$PGCTL" -D "$PGDATA" -o "-p $PORT -k /tmp -c listen_addresses=127.0.0.1" -l "$LOG" start
    for _ in $(seq 1 30); do "$ISREADY" -h 127.0.0.1 -p "$PORT" -q && break; sleep 0.3; done
    "$PSQL" -h 127.0.0.1 -p "$PORT" -U postgres -tAc \
      "SELECT 1 FROM pg_database WHERE datname='$DB'" | grep -q 1 \
      || "$CREATEDB" -h 127.0.0.1 -p "$PORT" -U postgres "$DB"
    echo "postgres siap di 127.0.0.1:$PORT (db=$DB)"
    ;;
  stop)  "$PGCTL" -D "$PGDATA" stop -m fast ;;
  psql)  "$PSQL" -h 127.0.0.1 -p "$PORT" -U postgres -d "$DB" ;;
  reset) "$PGCTL" -D "$PGDATA" stop -m immediate 2>/dev/null || true; rm -rf "$PGDATA"; echo "dihapus" ;;
  *) echo "pakai: $0 <init|start|stop|psql|reset>"; exit 1 ;;
esac
