#!/bin/bash
set -e
export PATH="/home/ubuntu/.bun/bin:/home/ubuntu/.local/bin:$PATH"
cd /home/ubuntu/job-hooker
# .env loaded by systemd EnvironmentFile, but for manual runs:
set -a; [ -f .env ] && . ./.env; set +a
bun run cli ingest --limit 100
