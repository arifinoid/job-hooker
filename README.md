# Job Hooker

Automated job search, CV tailoring, and application tracking for technical roles.

## Overview

Job Hooker aggregates job postings from multiple sources (Greenhouse, Lever, Ashby, SmartRecruiters, LinkedIn, Glints, Bayt, jobs.ch, and public remote job boards), matches them against your CV using keyword coverage analysis, generates tailored CV variants (PDF/DOCX/TXT) with anti-fabrication verification, and tracks applications through a CRM pipeline.

**Stack:** Bun + TypeScript monorepo, PostgreSQL + pgvector, Redis + BullMQ, Playwright (Chromium), Docker Compose.

---

## Quick Start (Docker)

```bash
git clone https://github.com/arifinoid/job-hooker.git
cd job-hooker

# The render artifacts live here (gitignored). The API writes them from its
# container, so the directory has to exist and be writable before the stack
# starts.
mkdir -p var/artifacts

# Set the Postgres password and the API token
export POSTGRES_PASSWORD=your_secure_password
export API_TOKEN=$(openssl rand -hex 32)

# Start all services
docker compose up -d --build

# Verify health
docker compose ps
# All services should show "healthy"

# Run ingest to populate jobs
docker compose exec api bun run cli ingest --limit 100
```

The Docker web UI reaches the API from the container network, so it is not a
localhost peer. For the PII pages (CV, applications, answers, export), open
http://localhost:5173 → **Settings → API Session** and paste the `API_TOKEN`
from your shell. `AUTH_DISABLED=1` still keeps writes open, but it no longer
opens PII reads to non-localhost peers.

Encrypting the CV data is opt-in and needs a key file on the host, because
the API and the worker read it from `./var`:

```bash
bun run cli pii --init-key   # creates var/pii-key (mode 0600)
bun run cli pii --encrypt    # encrypt the CV rows
docker compose restart api worker
```

Back up `var/pii-key` together with the database: without it the encrypted
rows cannot be read. See [PII Encryption](#pii-encryption).

The containers mount `./var` read-only, so the key cannot change while they
run. The one exception is `./var/artifacts`: the API writes the rendered
files there, and the host-side CLI writes its screenshots and exports there.

**Operating the stack** (deploy from zero, migrations, health checks, token
rotation, backup, restore, rollback) is in
[`docs/08-runbook.md`](docs/08-runbook.md) — it is written for someone who has
not read this README.

**Deploying to a small VPS** (database on Neon, no Chromium/Redis/worker,
TLS terminated by a reverse proxy on the host) has its own kit and runbook:
[`deploy/vps/README.md`](deploy/vps/README.md).

---

## Local Development (without Docker)

### Prerequisites
- Bun 1.4+
- PostgreSQL 17 with pgvector extension
- Redis 7
- curl-impersonate (for the Bayt connector)

```bash
# Install curl-impersonate (NixOS)
nix build --no-link --print-out-paths nixpkgs#curl-impersonate
export CURL_IMPERSONATE_DIR=/nix/store/.../bin

# Or manual install
# Download from https://github.com/lwthiker/curl-impersonate/releases

# Start Postgres + Redis locally
bash scripts/pg-dev.sh start  # port 55432

# Install deps
bun install

# Run migrations
bun run migrate

# Ingest jobs
bun run cli ingest --limit 200
```

---

## Configuration (.env)

```env
# Database
DATABASE_URL=postgres://postgres:password@localhost:5432/jobhooker
REDIS_URL=redis://localhost:6379

# curl-impersonate (REQUIRED for Bayt)
CURL_IMPERSONATE_DIR=/path/to/curl-impersonate/bin

# Browser (Chromium)
# Path to the Chromium/Chrome binary. Empty = use the Playwright browser or the
# one bundled in the Playwright Docker image (/ms-playwright).
CHROME_PATH=

# API security
# Token required for mutations and for PII reads outside localhost.
# Send it as "Authorization: Bearer <token>" or the "X-API-Token" header.
API_TOKEN=
# Signs the session cookie of the web UI. Empty = API_TOKEN is used.
SESSION_SECRET=
# Local dev only: 1 = mutations without a token + PII reads from localhost.
# A remote peer (including the Docker web container) still needs API_TOKEN or
# a session. Public deploy: 0 + API_TOKEN.
AUTH_DISABLED=1
# Allowed cross-origin origins, comma separated. Empty = same-origin only.
CORS_ORIGINS=http://localhost:5173
RATE_LIMIT_MAX=120
RATE_LIMIT_WINDOW_MS=60000

# Job board tokens (optional - connector skipped if empty)
GREENHOUSE_TOKENS=figma,stripe
ASHBY_ORGS=ramp
LEVER_SLUGS=outreach,matchgroup
SMARTRECRUITERS_IDS=BoschGroup
BAYT_COUNTRIES=uae
# Country codes for Indeed (id, sg, uk, ...). Empty = derived from --location.
INDEED_COUNTRIES=

# LLM (for tailoring/rerank - optional, fallback deterministic)
# NVIDIA NIM free endpoint — Nemotron 3 Super
# The provider is chosen per user in the Settings page (dropdown: nvidia,
# openrouter, openai, ollama) and the model is a combobox with suggestions per
# provider, still free text. Only the key and the endpoint come from the
# environment.
LLM_API_KEY=
LLM_BASE_URL=https://integrate.api.nvidia.com/v1
LLM_MODEL=nvidia/nemotron-3-ultra-550b-a55b
# For a local Ollama, point LLM_BASE_URL at it:
# LLM_BASE_URL=http://host.docker.internal:11434/v1

# PII encryption (optional; the payloads stay in the clear without a key)
# The key lives in a file, not here: a key in a shell variable is lost with the
# shell and the encrypted rows cannot be read anymore.
PII_KEY_FILE=var/pii-key
PII_ENCRYPTION_KEY=

# Embedding hybrid search (optional; FTS-only without a key)
# Jina AI free tier, 768-dim, multilingual. Key is separate from chat.
LLM_EMBED_ENABLED=1
LLM_EMBED_BASE_URL=https://api.jina.ai/v1
LLM_EMBED_API_KEY=
LLM_EMBED_MODEL=jina-embeddings-v5-text-nano
LLM_EMBED_DIMENSIONS=768
PGVECTOR_ENABLED=
```

Embedding credentials can use `LLM_EMBED_API_KEY`/`LLM_EMBED_BASE_URL`
independently from chat, e.g. Nemotron for tailoring + Jina for search.
For local Ollama instead, point the same vars to
`http://host.docker.internal:11434/v1` and `nomic-embed-text`.

`docker compose` now loads `.env` into `api` and `worker`, so LLM settings are
available in containers without duplicating them under `environment`.

---

## CLI Commands

### Database
```bash
bun run cli migrate          # Run migrations
bun run cli stats            # DB summary (jobs, sources, seniority)
```

### Job Ingestion
```bash
bun run cli ingest [options]
  --source=<id>              # Comma-separated connector IDs (greenhouse, bayt, etc.)
  --keyword=<text>           # Search keyword
  --location=<text>          # Location filter
  --limit=<n>                # Max per connector (default 100)
  --concurrency=<n>          # Parallel connectors (default 3)
  --dry-run                  # No DB writes

# Example — popular Asia & Middle East locations
bun run cli ingest --keyword="backend engineer" --location="Jakarta" --limit 50
bun run cli ingest --source=linkedin,bayt --keyword="engineer" --location="Riyadh" --limit 20
bun run cli ingest --source=glints --keyword="developer" --location="Jakarta" --limit 20
bun run cli ingest --source=indeed --keyword="backend engineer" --location="Jakarta" --limit 20
bun run cli ingest --source=jobstreet --keyword="backend engineer" --location="Kuala Lumpur" --limit 20
```

Default connectors: `remotive`, `remoteok`, `arbeitnow`, `himalayas`, `jobicy`,
`weworkremotely`, `hn-hiring`, `linkedin`, `glints`, `jobstreet`, `jobsch`, plus
`bayt` and `indeed` when `CURL_IMPERSONATE_DIR` is available.

### Description backfill
```bash
bun run cli backfill --descriptions [--source=<id>] [--limit=500] [--dry-run]
```

A posting stored before its connector could read a description keeps that empty
row, and re-ingesting only refreshes the first page of a board. This walks the
rows that are still empty and asks the source itself, one request per posting,
paced at the connector's `rateLimit`. Only sources that implement `describe()`
are walked (`glints`, `smartrecruiters` today); the rest are reported, not
guessed at.

### Enrichment
```bash
bun run cli enrich [--limit=100]    # Newest 100 postings still missing keywords/embeddings
bun run cli enrich --all            # Work through the whole backlog, batch by batch
bun run cli enrich --all --max=500  # Stop after roughly 500 jobs
```

Keywords are extracted locally (no LLM); embeddings are only written when
`LLM_EMBED_ENABLED=1` and a key is set. `ingest` enriches the newest batch
automatically, so `--all` is for the backlog a first crawl leaves behind: it
pages by `(last_seen_at, id)`, which means a stopped run can be restarted
without skipping postings or revisiting the same head of the queue.

> `bayt` and `indeed` are Tier-2: they only work through TLS impersonation
> (`curl-impersonate`), because Cloudflare blocks on the TLS fingerprint — a
> plain HTTP request always gets a 403. Without `CURL_IMPERSONATE_DIR` they are
> not registered at all.
>
> `jobstreet` needs no impersonation: the HTML pages are Cloudflare-gated, but
> the search API behind them (`/{site}/api/jobsearch/v5/search`) answers plain
> HTTP with JSON. It is an internal SEEK endpoint, not a documented API — if it
> disappears the connector reports `degraded` instead of failing silently.
> Sites: `id`, `my`, `sg`, `ph` (`JOBSTREET_COUNTRIES`, default `id`); the site
> is derived from `--location` when possible. Postings arrive without a
> description, only the listing data and the job URL.
>
> `jobsch` reads the `ItemList` JSON-LD that jobs.ch embeds in its ordinary
> listing page (`/en/vacancies/?term=…&page=N`), not `/api/`, which `robots.txt`
> disallows. 20 postings per page; `--location` maps to `&location=`. The listing
> description is one sentence, so each posting gets one extra request to its
> detail page for the full JSON-LD description — a failed detail leaves the job
> in place without a description.
>
> Naukri (Naukrigulf) is still not enabled: the listing page is a JavaScript
> shell with no data in the HTML (verified 2026-10-28, even for Googlebot), so it
> needs a real browser render. Two more portals were probed on 2026-11-03 and are
> deliberately absent: **jobscout24.ch** answers 403 to every TLS fingerprint
> (Azure Front Door WAF, not a solvable challenge), and **expatriates.com** works
> only through impersonation while its JSON-LD carries a headline and a URL and
> nothing else — no company, date, or description to match against.

### Job Search (FTS + optional embeddings)
```bash
bun run cli search <query> [options]
  --limit=<n>                # Results (default 20)
  --seniority=senior,lead    # Filter seniority
  --remote                   # Remote only
  --location=<text>          # Location filter

# Example
bun run cli search "backend engineer" --seniority=senior,lead --remote --limit 10
```

Search always works with Postgres FTS. If `LLM_API_KEY` is set and the pgvector
migration is active, query/job embeddings are combined with FTS automatically;
otherwise it falls back to FTS without errors.

### Blocked portals
Some boards only show a posting after a sign-up or a subscription (`lemon.io`,
`remotive.com`, `weworkremotely.com`). Blocking a **host** hides every posting
whose link points at it, whichever source brought it in — including postings
that were fetched before the block. The same list lives in Settings → Blocked
portals.

```bash
bun run cli blocked                             # what is blocked, and how many postings it hides
bun run cli blocked --pick                      # multi-select the hosts that are in the DB
bun run cli blocked --add=lemon.io,toptal.com   # add more (a pasted URL works too)
bun run cli blocked --remove=remotive.com       # unblock
bun run cli blocked --set=                      # block nothing
bun run cli blocked --json                      # for scripts
```

`--pick` needs a terminal: it lists the hosts that really appear in the
database with their posting counts, type the numbers (`1,3-5`) to toggle and
press Enter to save (Ctrl+D saves too). An entry that is not a domain is
skipped with a message instead of being stored.

### CV Management
```bash
# Web UI: Master CV page (/cv)
# Supports PDF/DOCX/JSON/TXT, max 10 MB. Upload or edit creates a new master CV version.
# Parser warnings, version history, and activate-current are available on the page.
# After tailoring, download the tailored variant as PDF/DOCX/TXT from the Jobs page.

# Parse CV via CLI → master CV + atomic facts
bun run cli cv parse <file.pdf|docx|json>

# Edit the active CV → saves a new version (atomic facts are recomputed)
bun run cli cv edit --name="Nama Lengkap" --summary="Backend engineer"
bun run cli cv edit --skills="TypeScript,Postgres,Redis" --add-skill=Docker
bun run cli cv edit --json=patch.json

# Version history + promote an older version to current
bun run cli cv versions
bun run cli cv activate 2

# Gap report: CV vs job keywords
bun run cli cv gap <file.pdf> [--job=<job_id|title>]
```

### Tailoring (CV → Job)
```bash
bun run cli tailor <job_id|title_fragment> [options]
  --no-llm                   # Deterministic only (no LLM)
  --bullets=<n>              # Max bullets per role

# Output: coverage score, buckets (covered/weak/missing), violations, cv_variant UUID

# Bulk: many postings in one run (one cv_variant per posting)
bun run cli tailor --top=20              # The 20 best shortlist matches
bun run cli tailor --job-ids=<uuid,uuid> # An explicit list
  --max=<n>                 # Hard cap for the run (max 100)
  --query=<text>            # Search query for the shortlist selection
  --force                   # Tailor again even if a variant already exists

# Output: one line per posting (status, coverage, match, variant id) + a summary.
# A posting that fails does not stop the others; the run exits 1 if any failed.
```

### Rendering
```bash
bun run cli render <variant_uuid> [options]
  --format=pdf|docx|txt|all  # Default: all
  --output=<dir>             # Default: ./var/artifacts

# Output: PDF (32KB), DOCX (8KB), TXT (216B) with lint check
```

### Shortlist (Search + Match Score)
```bash
bun run cli shortlist [query] [--limit=20] [--candidates=60]
# Query boleh kosong: shortlist lalu diurutkan dari match score tertinggi.
# --candidates mengatur berapa banyak kandidat yang discoring sebelum
# diambil yang terbaik (default 3x --limit, maksimal 150).

bun run cli dismiss <job_id|title>   # hide from future shortlists
bun run cli save <job_id|title>      # mark match as saved
```

Jobs page juga menampilkan badge `Match <score>` (hover untuk subscores/reasons)
plus tombol simpan/dismiss. Hasil shortlist **diurutkan by match score**, bukan
by relevansi pencarian — jadi "top matches" benar-benar mean yang paling cocok.

### Application Tracking (CRM)
```bash
# Create application record
bun run cli apply <job_id|title> --variant=<cv_variant_uuid> [--channel=url|email]

# Record many applications in one command (bulk apply runner, JH-052).
# No browser is opened and nothing is submitted: it only writes the rows and
# attaches the tailored CV that already exists for each posting.
bun run cli apply --top=20              # The 20 best shortlist matches
bun run cli apply --job-ids=<uuid,uuid> # An explicit list
  --max=<n>             Hard cap for a bulk run (max 100)

# View single application
bun run cli track <job_id|title>

# List applications
bun run cli track list [--status=applied,interview] [--limit=20]

# Follow-up check (>7 days applied, no status change)
bun run cli followup

# Record outcome
bun run cli outcome <job_id|title> <kind>
# kind: applied|replied|interview|offer|rejected|ghosted
```

### Matching Insights (Feedback Loop)
```bash
# What the applications say about the matching: the callback rate and the
# buckets behind it (skill, seniority, location, score band, channel).
bun run cli match insights [--since=2026-10-01] [--min-samples=10] [--json]
```

```bash
curl "localhost:3000/api/matching/insights?since=2026-10-01&minSamples=10"
```

The same numbers are on the **Insights** page (`/insights`): the totals, the
weight proposal, and one table per dimension, with a range filter (all time,
30, 90 or 365 days) that lives in the URL.

The **callback rate** counts the applications that got an answer: a reply, an
interview or an offer. An application that is still waiting is *not* counted
as a refusal — it would make the rate look worse with every application that
is still in flight.

The insights also suggest new scoring weights (the component that separates
answered from refused applications gets more weight). The suggestion is
**advisory**: `MATCH_WEIGHTS` is a code constant and the insights never change
it. Applying a suggestion means editing the constant yourself — an explicit
decision, never a silent one.

### Connector Health
```bash
bun run cli sources
# Shows per-source: status, records, runs (7d), failures (7d), last run
```

### CV Tailoring

```bash
# Tailor a CV for a posting. With an LLM key the bullets are rewritten by the
# model; without one the deterministic path is used (the API response and the UI
# then say so, via fallbackReason / the "Deterministic" badge).
bun run cli tailor <job_id|title_fragment>

# Repair a CV parsed by an older parser: bullets that were split over two PDF
# lines are merged back and stored as a new version.
bun run cli cv repair
```

LLM notes: the model must be available for your account, otherwise the provider
answers 404 and tailoring falls back to the deterministic path. `LLM_TIMEOUT_MS`
(default 60s) should be raised for reasoning models.

A tailored CV is stored as a variant, and `/variants/<id>` shows it: the CV the
tailor wrote, the bullets it added and removed against the master CV, and what
the anti-fabrication verifier rejected. `/jobs` links to it after tailoring, and
the application row links to it afterwards, so the CV can be read before it is
sent rather than only downloaded.

### LLM Opt-in

```bash
# CV bullets are sent to a third-party model provider when the CV is tailored.
# That needs an explicit permission:
bun run cli llm            # show the status
bun run cli llm --enable   # allow it
bun run cli llm --disable  # forbid it again

# Or force it for every user on the server:
LLM_OPT_IN=1
```

Without the opt-in the deterministic path is used and no CV content leaves the
machine. The toggle lives in the UI too: Settings -> Preferences.

### PII Encryption

The CV is personal data, so the payloads that contain it are encrypted with
AES-256-GCM before they are stored (`master_cv.data`, `cv_fact.text`,
`cv_variant.data`, `llm_cache.response`).

```bash
bun run cli pii              # status: key file, number of rows
bun run cli pii --init-key   # create var/pii-key (mode 0600, gitignored)
bun run cli pii --encrypt    # encrypt the rows that are still in the clear
bun run cli pii --rotate     # re-encrypt everything with a new key
```

The key is read from `PII_KEY_FILE` (default `var/pii-key`). `--encrypt` and
`--rotate` are refused when the key does not come from a file: a key that only
lives in a shell variable is lost with the shell, and the rows encrypted with
it cannot be read anymore. `docker compose` mounts `./var` read-only into the
`api` and `worker` containers, so the key is available there without ending up
in the image.

The key is cached per process, so restart the API and the worker after
`--init-key` or `--rotate`. A missing or wrong key answers `503` with a clear
message.

**Back up `var/pii-key` together with the database.** Without it the CV rows
cannot be read.

### Data & Privacy (retention, export, delete)

The personal data of a user is never removed by a timer — it lives as long as
the account. Only the operational data expires on its own (LLM cache 30 days,
connector logs 90 days, unused tailored variants and unreferenced postings 365
days). The full policy, the data subject rights, the sub-processor list and a
DPA template are in [`docs/06-privacy.md`](docs/06-privacy.md).

```bash
bun run cli data policy              # the retention table
bun run cli data export              # all your data as JSON on stdout
bun run cli data export --output=data.json
bun run cli data delete --yes        # delete your personal data
bun run cli data delete --yes --account   # delete the account as well
bun run cli data purge               # dry run: what is past its TTL
bun run cli data purge --apply       # actually delete it
bun run cli data purge --days=7      # test with another TTL
```

`data delete` refuses to run without `--yes`. `data purge` is a dry run unless
`--apply` is given, and it never touches personal data.

The same thing is available over HTTP and in the web UI:

| | Endpoint | Web |
|---|---|---|
| Policy | `GET /api/privacy/policy` | Data & Privacy page |
| Export | `GET /api/privacy/export` | "Download my data" |
| Delete the data | `DELETE /api/privacy/data` | "Delete my data" |
| Delete the account | `DELETE /api/privacy/account` | "Delete my account" |

The export is a PII read, and the two `DELETE` endpoints are mutations: all
three need an API token (`Authorization: Bearer <API_TOKEN>`) or a session
cookie when the request does not come from localhost.

The export contains the CV in readable form (it is decrypted on the way out);
the `alert_webhook` is the one thing that is never exported, because it is a
write-only secret.

### ATS Autofill

```bash
# Fill an application form and stop at the review page. The submit button is
# never clicked — you review the screenshot and submit yourself.
bun run cli autofill https://boards.greenhouse.io/jobs/123456

  --dry-run               Report what would be filled, write nothing
  --output=<file>         Screenshot path (default: ./var/artifacts/autofill-review.png)
  --allow-host=<host>     Extra host to allow (comma separated), for local test forms

# Prepare the form of a recorded application (the application row + the
# answers). The run stops at the review page and stores the report.
bun run cli autofill --job=<application_id|job_id>
  --output-dir=<dir>      Where the review screenshot is written (default: ./var/artifacts)
```

Only `greenhouse.io`, `lever.co` and `ashbyhq.com` (and their subdomains) may be
opened. Fields we cannot map are reported and left empty, sensitive fields
(password, card number, SSN, OTP) are never filled, and every run stores a
screenshot of the filled form for review.

When a posting links to a board instead of a form (Indeed, Jobicy, a company
careers page), the runner follows **one** hop: it opens the page, clicks the
control whose whole text is an apply verb, and fills the form only if the
browser lands on an allowlisted ATS — that is how a Stripe posting ends up at
`job-boards.greenhouse.io/embed/job_app`. One click, one hop, never a submit;
the report keeps the posting URL in `resolvedFrom`. Set `APPLY_FOLLOW_HOP=0` to
turn the hop off (environments without a browser).

### Apply Runner (Bulk + Review Gate)

Two separate steps, on purpose:

```bash
# 1. Record. One command, N applications, no browser, nothing submitted.
bun run cli apply --top=20
bun run cli apply --job-ids=<uuid,uuid>

# 2. Prepare. Fill the form of a recorded application and stop at the review.
bun run cli autofill --job=<application_id>
```

```bash
# The same two steps over HTTP
curl -X POST localhost:3000/api/apply/bulk \
  -H "Authorization: Bearer $API_TOKEN" -H "Content-Type: application/json" \
  -d '{"top":20}'

curl -X POST localhost:3000/api/apply/prepare \
  -H "Authorization: Bearer $API_TOKEN" -H "Content-Type: application/json" \
  -d '{"applicationId":"<uuid>"}'

curl localhost:3000/api/apply/review/<application_id> \
  -H "Authorization: Bearer $API_TOKEN"                    # the report
curl localhost:3000/api/apply/screenshot/<application_id> \
  -H "Authorization: Bearer $API_TOKEN"                    # the PNG
```

In the web UI the "Apply" button opens the review page
(`/apply/review/:applicationId`): the filled fields, the fields left empty, the
unknown fields, the submit controls, and the screenshot.

**Semi-auto by design:** the submit control is never clicked, MFA is never
bypassed, and a prepared application keeps its previous status — filling a form
is not applying. A static test (`packages/apply/src/safety.test.ts`) scans
`packages/autofill/src` and `packages/apply/src` for any `.click(`/`.submit(`/
`requestSubmit(`/`.press(` call, so the guarantee cannot regress silently.

### Application Answers

```bash
# The answers ATS forms ask that the CV cannot answer (work authorization,
# notice period, salary expectation, relocation, ...).
bun run cli answers                       # show
bun run cli answers --json=answers.json   # replace from a file

# API: GET /api/answers, PUT /api/answers (invalid payload -> 400)
# Edit them in the UI: Settings -> Application Answers.
```

### Answer Bank

```bash
# Questions an ATS asks that the fixed answers do not cover, e.g.
# "How did you hear about us?" or "Have you ever worked for Figma before?".
# The filler matches the exact question wording, so the same question is
# answered once instead of on every posting. A company answer is only used on
# that company's postings.
# API: GET /api/answer-bank, POST /api/answer-bank, DELETE /api/answer-bank/:id
# UI: Settings -> Answer Bank. Every unknown question on
# /apply/review/:applicationId can be answered and saved in one click, and the
# form is filled again with the new answer.
```

### Role Playbook
```bash
bun run cli playbook seed       # Seed the taxonomy playbooks into the DB
bun run cli playbook list       # List the stored role playbooks
bun run cli playbook backend    # Show keywords, weights, and the source label
# Source is "taxonomy-based" for a curated list, "corpus-based (N postings)" when mined from postings.
```

### Settings
```bash
# The web UI stores its preferences in the database (Settings → Preferences).
# API: GET /api/settings and PUT /api/settings (validated).
# The alert webhook is write-only: the API never returns the URL.
# The LLM API key stays in the environment and is never sent to the browser.

# The web UI exchanges the API token for an HttpOnly session cookie:
curl -X POST http://localhost:3000/api/session \
  -H "Content-Type: application/json" \
  -d '{"token":"<API_TOKEN>"}'
# The cookie is then accepted on mutating requests and PII reads.
```

### Browser Smoke Test
```bash
# Verifies Chromium starts, renders a page, handles form input, and screenshots.
bun run smoke:browser --screenshot ./var/artifacts/browser-smoke.png

# On a host without the browser system libraries, run it in Docker:
docker compose exec api bun run smoke:browser
```

### Monitoring
```bash
# Prometheus + Grafana. The profile is optional and not started by default.
docker compose --profile monitoring up -d

# Prometheus: http://localhost:9090   (the firing rules are on /alerts)
# Grafana:   http://localhost:3001   (admin / admin)
```
The alerts are sent by the worker to the webhook of the user (Settings page)
and fall back to `SLACK_WEBHOOK` or `GENERIC_WEBHOOK`. See
[docs/07-monitoring.md](docs/07-monitoring.md).

---

## Architecture

```
packages/
  core/          Domain types, normalization
  browser/       Shared Chromium launcher (Playwright)
  fetcher/       HTTP layer: plain | impersonate | browser
  connectors/    17 connectors (Greenhouse, Lever, Ashby, SmartRecruiters, LinkedIn, Glints, JobStreet, Bayt, jobs.ch, remote boards)
  db/            postgres.js, migrations, repositories
  cv/            PDF/DOCX parsing, keyword extraction, linting
  tailor/        Fact selection, LLM rewrite, deterministic verifier
  renderer/      PDF (Playwright), DOCX (docx lib), TXT + round-trip lint
  matching/      Postgres FTS search + deterministic match scoring
  tracking/      Application lifecycle + outcome events
  apply/         Apply runner: bulk applications + the autofill (review gate)
  pipeline/      Ingest orchestration, tailoring orchestration
  llm/           Provider abstraction, caching

apps/
  cli/           All CLI commands
  worker/        BullMQ workers (ingest, enrich, tailor, healthcheck)
```

### Key Tables
- `job` + `job_source` — deduplicated postings
- `master_cv` + `cv_fact` — versioned CV + atomic facts
- `cv_variant` — tailored CV per job (data, fact_map, diff, violations, renders)
- `application` — status pipeline (found → shortlisted → tailored → applied → replied → interview → offer → rejected|ghosted)
- `apply_preparation` — the last form preparation per application (report + screenshot path)
- `outcome_event` — audit trail per application
- `connector_run` — observability per ingest run

---

## Anti-Fabrication Verifier

The tailoring pipeline guarantees **zero hallucination**:

1. **Entity check** — Every tool/tech in tailored CV must exist in source facts
2. **Number check** — Every metric (% , $, k, M) must exist in source facts
3. **Seniority check** — Verb escalation flagged (warning only in v1)
4. **Retry + fallback** — LLM retries 2× with stricter prompt, then falls back to verbatim fact text

Test: `bun test packages/tailor` — includes negative fixture (CV without "Kubernetes" + JD requiring Kubernetes → output must NOT contain "Kubernetes").

---

## Docker Services

| Service | Port | Description |
|---------|------|-------------|
| db | 5433→5432 | pgvector/pgvector:pg17 |
| redis | 6379 | redis:7-alpine |
| migrate | — | Runs the migrations, then exits (api/worker wait for it) |
| api | 3000→3000 | Hono API + CLI |
| worker | — | BullMQ consumers |
| web | 5173→80 | React SPA (nginx) |
| prometheus | 9090 | Metrics + alert rules (profile `monitoring`) |
| grafana | 3001 | Dashboard (profile `monitoring`) |

### Docker Commands
```bash
# Start/stop
docker compose up -d --build
docker compose down      # keeps the data (the pgdata volume)
docker compose down -v   # DELETES the database volume — only for a fresh start

# Logs
docker compose logs -f api
docker compose logs -f worker

# Exec into container
docker compose exec api bun run cli stats
docker compose exec api bun run cli ingest --limit 50

# Health check
docker compose exec db pg_isready -U postgres
docker compose exec redis redis-cli ping
```

### Backup and restore
```bash
bash scripts/backup.sh                       # -> var/backups/<timestamp>/
bash scripts/restore.sh var/backups/<stamp>  # refuses a database that holds data
bash scripts/restore.sh var/backups/<stamp> --force
```
The backup holds the database dump **and** the PII key. Without the key the
encrypted CV rows cannot be read anymore, so keep them together. The full
runbook (deploy, migrations, health, token rotation, rollback) is in
[`docs/08-runbook.md`](docs/08-runbook.md).

---

## Supported Job Sources (17)

| Source | Type | Auth | Notes |
|--------|------|------|-------|
| Greenhouse | ATS API | Board token | `GREENHOUSE_TOKENS` |
| Ashby | ATS API | Org slug | `ASHBY_ORGS` |
| Lever | ATS API | Company slug | `LEVER_SLUGS` |
| SmartRecruiters | ATS API | Company ID | `SMARTRECRUITERS_IDS` |
| LinkedIn | Public guest API/HTML | None | Guest search + per-job description fetch |
| Glints | Next.js HTML | None | Parses `__NEXT_DATA__`; description from the detail page; Indonesia/SEA |
| JobStreet | SEEK JSON API | None | `JOBSTREET_COUNTRIES` (id/my/sg/ph), location→site mapping |
| Bayt | HTML (impersonate) | None | `BAYT_COUNTRIES`, `safari15_5` profile, location→country mapping |
| Indeed | HTML (impersonate) | None | `INDEED_COUNTRIES`, `ff117` profile with fingerprint rotation, location→country host mapping |
| jobs.ch | HTML + JSON-LD | None | 20 postings/page from the listing `ItemList`; `?page=` and `?location=`; description from the detail page JSON-LD; Switzerland |
| RemoteOK | Aggregator | None | Public RSS |
| Remotive | Aggregator | None | Public API |
| Arbeitnow | Aggregator | None | Public API |
| Himalayas | Aggregator | None | Public API |
| Jobicy | Aggregator | None | Public API |
| WeWorkRemotely | Aggregator | None | Public RSS |
| HN Hiring | Aggregator | None | Hacker News "Who's Hiring" |

---

## API security

Every mutating request (`POST`/`PUT`/`PATCH`/`DELETE`) on `/api/*` must carry a
token. So must every PII read: the CV endpoints, `/api/variants/*`,
`/api/applications*`, `/api/apply/review|screenshot/*`, `/api/answers`,
`/api/settings`, and `/api/privacy/export`. Public reads stay open: health,
job search/shortlist, matching insights, policy, source health, stats, and
metrics.

For local dev, `AUTH_DISABLED=1` (the `docker-compose.yml` default) removes the
token requirement for mutations and for PII reads that come from a loopback
peer. A remote peer still needs `API_TOKEN` or a session cookie, so the Docker
web UI needs the token once (Settings → API Session). For a deployment, set
`AUTH_DISABLED=0` and provide `API_TOKEN`:

```bash
curl -X POST http://localhost:3000/api/tailor \
  -H "Authorization: Bearer $API_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"jobId":"<uuid>"}'

# Bulk: N postings -> N cv_variants, with a report per posting
curl -X POST http://localhost:3000/api/tailor/bulk \
  -H "Authorization: Bearer $API_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"top":20}'
```

CORS only sends headers for the origins in `CORS_ORIGINS`. The default rate
limit is 120 requests/minute per IP; tune it with `RATE_LIMIT_MAX` and
`RATE_LIMIT_WINDOW_MS`. CV uploads are capped at 10 MB and the file name is
sanitized before it reaches the logs or the database.

---

## Localization

The web UI ships in English and Indonesian. English
(`apps/web/src/i18n/en.json`) is the source of truth and the fallback: a key
missing from `id.json` shows the English text, never a blank label. The
switcher is in **Settings → Language**, the choice is kept in `localStorage`
(`jh-locale`), and dates, numbers, and relative times follow the active locale
(`date-fns/locale/id`).

The translation layer is a small module (`apps/web/src/i18n/catalog.ts`) plus a
React provider (`provider.tsx`), with no i18n framework. `scripts/i18n.test.ts`
is the guard: it checks that both catalogs carry the same keys and
placeholders, that every key the UI asks for exists, that no catalog key is
left unused, and that no user-visible English text remains in the pages.

Errors from the API carry a stable code next to the English message
(phase 2 of **JH-046**):

```json
{ "code": "CV_NOT_FOUND", "error": "CV version not found" }
```

The codes live in `apps/api/src/presentation/errors.ts`; a typo in a route is
caught by `apps/api/src/presentation/errors.test.ts`. The web client exposes
the code on `ApiError` (`apps/web/src/api/index.ts`), so a screen can translate
the failure itself instead of showing server English. The current screens still
show the server message; translating each code is tracked for the next
iteration in [`docs/09-next-iteration.md`](docs/09-next-iteration.md).

Note: the CV/job parser, keyword stopwords, and fixtures are intentionally
multilingual — that is data, not UI.

---

## Testing

```bash
# Seluruh suite, termasuk 137 test DB, di database sekali pakai.
# Butuh DATABASE_URL yang boleh CREATE DATABASE; stack compose sudah cukup.
bun run test

# Loop cepat: path sama, tanpa database. Test DB tampil sebagai skip.
bun run test:unit

# Specific package
bun test packages/tailor
bun test packages/renderer
bun test packages/matching
bun test packages/tracking

# Type check
bun run typecheck

# Match quality eval (offline, no DB/LLM)
bun run eval

# Coverage: database sekali pakai (create -> migrate -> suite -> drop),
# path sama dengan `bun run test`.
bun run coverage

# Ambang 75% baris / 80% fungsi
bun run coverage:check

# Browser tests: paket autofill + apply, di database sekali pakai.
# Pakai Chromium lokal kalau bisa launch; kalau tidak, lewat image compose
# `api` yang sudah punya Chromium + libs. Tidak ada yang di-skip.
bun run test:browser
```

Eval baseline saat ini: precision@10 **60%**, coverage calibration **100%**,
violations **0**. Hasil ditulis ke `var/eval/latest.json`; CI upload sebagai
artifact `match-eval`.

Current (2026-10-29): `bun run test` **527 pass / 7 skip / 0 fail** (534
test). `bun run test:unit` **434 pass / 144 skip / 0 fail** (578 test) — selisih
137 test itu yang butuh database.

Kenapa database sekali pakai: 137 test DB hanya jalan kalau `RUN_DB_TESTS=1`,
dan mengarahkannya ke database dev akan menghapus data — `retention.test.ts` dan
`privacy.test.ts` menghapus row sebagai bagian dari assertion. Jadi
`scripts/test.ts` membuat `<db>_cov`, migrate, menjalankan suite, lalu drop.
Database dev hanya dipakai sebagai koneksi maintenance untuk CREATE/DROP.
`scripts/scratch-db.ts` memegang logika itu dan dipakai bersama oleh
`bun run test` dan `bun run coverage`.

Tujuh skip yang tersisa di `bun run test` itu test browser
(`packages/autofill`, `packages/apply`) yang butuh Chromium lengkap dengan system
libraries. Itu sebabnya mereka punya perintah sendiri: `bun run test:browser`
memakai Chromium lokal kalau benar-benar bisa launch, dan kalau tidak
menjalankan suite yang sama di image compose `api` (base-nya image Playwright)
dengan working tree di-mount ke `/app`. CI menjalankannya di job
`browser-smoke`.

`bun run test:browser` tidak menyisakan skip: `scripts/browser-suite.ts` membuka
gate DB juga, jadi `applyMany` di `packages/apply` ikut jalan di database sekali
pakai. Hasilnya **37 pass / 0 skip / 0 fail**, sedangkan `bun run test` di host
tanpa Chromium menampilkan 527 pass / 7 skip.

Path `bun test` selalu eksplisit (`apps packages scripts`), tidak pernah `bun
test` polos: tanpa argumen, Bun ikut mengumpulkan `tests/e2e/specs/*.spec.ts`
dan gagal dengan "Playwright Test did not expect test.describe() to be called
here". Spec itu punya jalannya sendiri, `bun run test:e2e`.

Coverage: **76.83% baris (7871/10245)** dan **82.53% fungsi (808/979)** lokal,
dengan cakupan yang sama seperti `bun run test` (termasuk `apps/cli` dan
`apps/web`). Ambang 75% / 80% ditegakkan `scripts/coverage-gate.ts` karena Bun
1.4.2 menerima `--coverage-threshold` tapi mengabaikannya.

---

## Roadmap Status

Backlog per-task, acceptance criteria, dan status terkini: [`docs/04-roadmap.md`](docs/04-roadmap.md).
Sisa pekerjaan untuk iterasi berikutnya (JH-056+), termasuk item yang sengaja
ditunda: [`docs/09-next-iteration.md`](docs/09-next-iteration.md). Mulai dari
**P0 MVP sprint** di sana: ~~JH-066 (auth GET PII)~~ ✅, JH-074 (`cli mvp`
scorecard), dan JH-075 (pilot kit 50 lamaran).

Peta kesesuaian produk terhadap ide asli (YouTube Short referensi) plus checklist
verifikasi akhir: [`docs/05-video-fidelity.md`](docs/05-video-fidelity.md).

| Phase | Feature | Status |
|-------|---------|--------|
| v0.1 | Ingest 4+ sources → Postgres | ✅ |
| v0.2 | CV parse, facts, gap, lint | ✅ |
| v0.3 | Tailoring + verifier + PDF/DOCX/TXT | ✅ |
| v0.4 | FTS search + shortlist + match scoring/feedback | ✅ |
| v0.5 | Apply + tracking CRM | ✅ |
| v1.0 | Autofill (Chromium), Web UI, monitoring, eval set | 🔄 |

---

## Troubleshooting

### "CURL_IMPERSONATE_DIR is not set"
```bash
export CURL_IMPERSONATE_DIR=/path/to/curl-impersonate/bin
# Verify:
ls $CURL_IMPERSONATE_DIR/curl_chrome116
```

### "HTTP 403 (Cloudflare)"
- Source requires `mode: "impersonate"` in connector config
- Ensure `curl-impersonate` binary matches verified profile (chrome116, ff117, safari15_5)

### "could not determine data type of parameter $1"
- Postgres interval interpolation issue — use `now() - ${days} * interval '1 day'` not `interval '${days} days'`

### Docker port conflicts
- Change host ports in `docker-compose.yml`:
  - Postgres: `5433:5432` (if a local Postgres already uses 5432)
  - API: `3000:3000` (if a local dev server already uses 3000)

### The host CLI cannot reach the Docker database
`DATABASE_URL` in `.env` points at the **native** cluster of the project
(`scripts/pg-dev.sh`, port 55432). The Postgres of the compose stack is
published on **5433**. So a host-side `bun run cli ...` fails with
`ECONNREFUSED` while the containers are fine.

```bash
# Inside the containers (no port juggling):
docker compose exec api bun run cli stats

# Or on the host, with the Docker port:
DATABASE_URL=postgres://postgres:postgres@127.0.0.1:5433/jobhooker bun run cli stats
```

### The image does not build: "listed in bun.lock but not on disk"
Every workspace of the monorepo needs its `package.json` copied into the
build stage, because `bun install --frozen-lockfile` resolves the lockfile
against the disk. When a new package is added, add its manifest to
`docker/Dockerfile` too — `scripts/docker-workspaces.test.ts` fails the build
when that is forgotten.

### "Cannot find package '@jh/...' "
- Run `bun install` from repo root
- Ensure `tsconfig.base.json` has all `@jh/*` paths

---

## Extending

### Add New Connector
1. Create `packages/connectors/src/<name>.ts` implementing `Connector` interface
2. Add to `packages/connectors/src/registry.ts`
3. Add env vars to `.env.example` if needs auth
4. Test: `bun run cli ingest --source=<name> --dry-run`

### Add LLM Provider
1. Implement `LlmProvider` interface in `packages/llm/src/`
2. Add to routing table in `packages/llm/src/index.ts`

### Custom Renderer Template
- Modify `packages/renderer/src/renderer-pdf.ts` HTML template
- Or `renderer-docx.ts` docx structure
- Run round-trip test: `bun test packages/renderer`

---

## License

MIT — see LICENSE file.