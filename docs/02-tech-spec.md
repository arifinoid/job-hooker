# 02 — Tech Spec: Job Hooker

> Bergantung pada `docs/00-brainstorm.md` §12 (keputusan final) dan `docs/01-prd.md`.
> Prinsip: setiap keputusan teknis di sini punya alasan yang bisa dibantah. Yang tidak punya alasan, dihapus.

## 1. Keputusan Arsitektur (ADR ringkas)

| # | Keputusan | Alasan | Alternatif yang ditolak |
|---|---|---|---|
| A1 | **Monorepo Bun workspaces**, TypeScript strict | Keputusan §12-3. Satu toolchain, type sharing antar package tanpa build step berlapis | Turborepo (overhead tanpa kebutuhan), polyrepo (sinkronisasi tipe manual) |
| A2 | **Postgres sebagai satu-satunya store** (+ Redis untuk queue) | Sudah ada di env, FTS `tsvector` cukup untuk v1, transaksional. Menambah search engine = menambah titik gagal | Meilisearch/Elasticsearch (prematur), MongoDB (butuh relasi + FTS) |
| A3 | **Drizzle ORM** | Type-safe, SQL-first (bukan abstraksi bocor), migrasi terkontrol, hasil query = tipe TS yang dipakai lintas package | Prisma (engine biner, kontrol SQL kurang), query builder manual |
| A4 | **`curl-impersonate` sebagai fetcher Tier-2** | **Terbukti** satu-satunya cara akses Bayt/Indeed (§6.2 brainstorm). Bukan asumsi | `fetch` (403), `curl-impersonate` versi lama (403), headless browser (berat, dan Chromium belum jalan di host ini) |
| A5 | **`pgvector/pgvector:pg17` untuk dev & prod** | Menyelesaikan blocker §9-2. Embedding jadi mungkin tanpa menambah service | Postgres sistem tanpa pgvector (memblokir FR-MATCH-1) |
| A6 | **Playwright di dalam container** | Menyelesaikan blocker §9-1: kegagalan Chromium adalah masalah *host Nix*, bukan masalah aplikasi. Container punya lib lengkap | Memperbaiki lib host (rapuh, tidak reprodusibel) |
| A7 | **BullMQ + Redis untuk job queue** | Redis sudah ada, retry/backoff/dedup bawaan. Connector = job yang bisa gagal dan di-retry | Cron polos (tanpa retry/observability), Trigger.dev (dependency luar) |
| A8 | **Verifier deterministik, bukan LLM-graded** | FR-TAILOR-2/3 butuh jaminan keras. LLM memverifikasi LLM = tidak ada jaminan | "LLM judge" untuk anti-fabrikasi (bisa ikut berhalusinasi) |
| A9 | **Renderer HTML/CSS → Chromium untuk PDF** | Kontrol layout penuh, iterasi cepat, satu sumber kebenaran dengan DOCX lewat model data yang sama | LaTeX (toolchain terpisah, tidak ada di env), pdfkit (layout manual menyakitkan) |

## 2. Struktur Monorepo

```
joob-hooker/
├── package.json                     # Bun workspaces root
├── docker-compose.yml               # postgres(pgvector) + redis + app
├── .env.example
├── docs/
│   ├── 00-brainstorm.md
│   ├── 01-prd.md
│   ├── 02-tech-spec.md              # dokumen ini
│   └── probes/probe-sources.sh
├── packages/
│   ├── core/                        # domain types, schema, verifier, matching
│   ├── db/                          # drizzle schema + migrations + client
│   ├── fetcher/                     # HTTP layer: plain | impersonate | browser
│   ├── connectors/                  # satu file per sumber + registry
│   ├── llm/                         # provider abstraction (cloud + ollama)
│   ├── cv/                          # parse, fact extraction, render (pdf/docx/txt)
│   └── ats/                         # keyword engine, coverage, linter, playbook
├── apps/
│   ├── cli/                         # entry point v0.1–v0.4
│   ├── worker/                      # BullMQ workers (ingest, enrich, tailor)
│   └── web/                         # Next.js (F9)
└── fixtures/
    ├── cvs/                         # CV uji (termasuk kasus 2 kolom & tabel)
    └── jobs/                        # JD uji untuk eval keyword
```

**Aturan dependensi (ditegakkan, bukan saran):**

```
core  ←  db, fetcher, llm, ats, cv, connectors
                ↑         ↑
             worker, cli, web
```

`core` tidak boleh mengimpor apa pun dari package lain. `connectors` tidak boleh mengimpor `db` (hanya `core` + `fetcher`) — supaya connector bisa diuji tanpa database.

### 2.1 Konvensi `ts-pattern` (keputusan JH-044)

Cabang yang Closed set ditulis dengan [`ts-pattern`](https://github.com/arcanis/ts-pattern) v5, bukan dengan rantai `if`/ternary bertingkat. Tujuannya satu: **kompilator yang memastikan cabang lengkap**, bukan gaya penulisan.

**Pakai `ts-pattern` kalau:**

- subjeknya union dari literal (`"pdf" | "docx" | "txt"`, `"ok" | "skipped" | "failed"`, `"error" | "warning" | "info"`);
- subjeknya objek dengan discriminator (`{ kind: "covered" }`, `{ kind: "weak" }`);
- cabang-cabangnya punya nilai balik berbeda (ikon, label, payload).

Selalu tutup dengan `.exhaustive()`. Tanpanya, `match` hanya jadi `if` yang lebih panjang dan tidak catching typo.

**Tetap pakai `if`/ternary biasa kalau:**

- ambangnya angka (`weight >= 2`, `length > 300`);
- polanya regex (`.test(...)`);
- pohon guard di JSX (`cond && <div/>`);
- `instanceof` atas kelas yang tidak saling berkerabat (lihat jebakan di bawah);
- flag berbentuk `string | boolean | undefined` — bukan closed set, jadi tidak bisa diexhaustif.

**Jebakan `ts-pattern` v5 (sudah ketemu di repo ini):** saat mencocokkan union dari kelas error, ts-pattern menghitung sisa tipe dengan `Exclude<Input, Error & Class>`. Kalau ada kelas yang **tidak menambah member baru di luar `Error`** (mis. `class TailorPreconditionError extends Error {}`), sisa itu collapse jadi `never` dan semua `.with()` setelahnya menerima `never` — arm-nya tidak bisa di-body-kan. Casting ke union kelas tidak memperbaikinya. Untuk rantai `instanceof` seperti itu, `if` biasa adalah bentuk yang benar.

**Dependency:** `ts-pattern` ditambahkan ke workspace yang memakainya saja (`packages/cv`, `apps/api`, `apps/cli`) — Bun tidak hoist dependency workspace ke root, jadi `scripts/` tidak bisa mengimpornya.

## 3. Skema Database

```sql
-- Ekstensi
CREATE EXTENSION IF NOT EXISTS vector;      -- via image pgvector/pgvector

-- ============ IDENTITAS ============
CREATE TABLE app_user (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email        text UNIQUE,
  locale       text NOT NULL DEFAULT 'en',
  created_at   timestamptz NOT NULL DEFAULT now()
);

-- ============ CV ============
CREATE TABLE master_cv (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  version      int  NOT NULL DEFAULT 1,
  is_current   boolean NOT NULL DEFAULT true,
  source_path  text,
  source_kind  text NOT NULL,                  -- pdf | docx | json_resume
  data         jsonb NOT NULL,                 -- MasterCv (lihat §4)
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, version)
);
CREATE UNIQUE INDEX ON master_cv (user_id) WHERE is_current;

CREATE TABLE cv_fact (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  master_cv_id uuid NOT NULL REFERENCES master_cv(id) ON DELETE CASCADE,
  kind         text NOT NULL,                  -- role | bullet | skill | edu | cert
  text         text NOT NULL,
  entities     text[] NOT NULL DEFAULT '{}',   -- tool/teknologi/nama
  numbers      text[] NOT NULL DEFAULT '{}',   -- metrik: "40%", "$2M"
  start_date   date, end_date date,
  provenance   jsonb NOT NULL DEFAULT '{}'     -- {section, index, source_span}
);
CREATE INDEX ON cv_fact USING gin (entities);

-- ============ LOWONGAN ============
CREATE TABLE company (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name       text NOT NULL,
  name_norm  text NOT NULL,
  domain     text,
  UNIQUE (name_norm)
);

CREATE TABLE job (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id       uuid REFERENCES company(id) ON DELETE SET NULL,
  title            text NOT NULL,
  title_norm       text NOT NULL,
  location         text,
  remote           boolean,
  seniority        text,                       -- junior|mid|senior|lead|principal
  salary_min       numeric, salary_max numeric, currency text,
  description      text,
  description_hash text NOT NULL,              -- sha256(normalized) → cache + dedupe
  posted_at        timestamptz,
  first_seen_at    timestamptz NOT NULL DEFAULT now(),
  last_seen_at     timestamptz NOT NULL DEFAULT now(),
  is_active        boolean NOT NULL DEFAULT true,
  search          tsvector GENERATED ALWAYS AS (
                    to_tsvector('english', coalesce(title,'') || ' ' || coalesce(description,''))
                  ) STORED
);
CREATE INDEX ON job USING gin (search);
CREATE INDEX ON job (description_hash);
CREATE INDEX ON job (posted_at DESC);

-- Satu job bisa punya banyak listing (Greenhouse + Indeed = job yang sama)
CREATE TABLE job_source (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id         uuid NOT NULL REFERENCES job(id) ON DELETE CASCADE,
  source         text NOT NULL,                -- greenhouse | bayt | indeed | ...
  source_job_id  text NOT NULL,
  url            text NOT NULL,
  raw            jsonb,                        -- payload asli (audit)
  first_seen_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (source, source_job_id)
);

CREATE TABLE job_keyword (
  job_id  uuid NOT NULL REFERENCES job(id) ON DELETE CASCADE,
  term    text NOT NULL,
  term_norm text NOT NULL,
  weight  real NOT NULL,
  kind    text NOT NULL,                       -- must | nice
  method  text NOT NULL,                       -- extract | jd_parsed
  PRIMARY KEY (job_id, term_norm)
);

CREATE TABLE job_embedding (
  job_id  uuid PRIMARY KEY REFERENCES job(id) ON DELETE CASCADE,
  model   text NOT NULL,
  vector  vector(768) NOT NULL
);
CREATE INDEX ON job_embedding USING hnsw (vector vector_cosine_ops);

-- ============ MATCHING ============
CREATE TABLE match (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id       uuid NOT NULL REFERENCES job(id) ON DELETE CASCADE,
  master_cv_id uuid NOT NULL REFERENCES master_cv(id) ON DELETE CASCADE,
  score        real NOT NULL,
  subscores    jsonb NOT NULL,                 -- {skill, seniority, location, domain}
  reasons      jsonb NOT NULL DEFAULT '[]',
  model        text,
  computed_at  timestamptz NOT NULL DEFAULT now(),
  feedback     text,                           -- null | shortlisted | dismissed | applied
  UNIQUE (job_id, master_cv_id)
);

-- ============ TAILORING & APLIKASI ============
CREATE TABLE cv_variant (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  master_cv_id uuid NOT NULL REFERENCES master_cv(id) ON DELETE CASCADE,
  job_id       uuid REFERENCES job(id) ON DELETE SET NULL,
  template     text NOT NULL DEFAULT 'ats-classic',
  data         jsonb NOT NULL,                 -- MasterCv termodifikasi
  fact_map     jsonb NOT NULL,                 -- {bulletKey: fact_id} → traceability
  diff_summary jsonb NOT NULL DEFAULT '{}',
  violation_log jsonb NOT NULL DEFAULT '[]',   -- apa yang ditolak verifier
  renders      jsonb NOT NULL DEFAULT '{}',    -- {pdf: {format,path,size,createdAt,violations}, ...}
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE application (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id         uuid NOT NULL REFERENCES job(id) ON DELETE CASCADE,
  match_id       uuid REFERENCES match(id) ON DELETE SET NULL,
  cv_variant_id  uuid REFERENCES cv_variant(id) ON DELETE SET NULL,
  status         text NOT NULL DEFAULT 'found',
  applied_at     timestamptz,
  channel        text,                         -- url | email | manual
  answers        jsonb NOT NULL DEFAULT '{}',  -- jawaban pertanyaan form
  notes          text,
  updated_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (job_id)                              -- cegah apply 2× (FR-TRACK-4)
);

CREATE TABLE outcome_event (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id uuid NOT NULL REFERENCES application(id) ON DELETE CASCADE,
  kind           text NOT NULL,                -- applied | replied | interview | offer | rejected
  at             timestamptz NOT NULL DEFAULT now(),
  raw            jsonb NOT NULL DEFAULT '{}'
);

-- ============ PLAYBOOK ============
CREATE TABLE role_playbook (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  role_family  text NOT NULL,
  taxonomy_ref text,                           -- ESCO/O*NET id (null = belum dipetakan)
  keywords     jsonb NOT NULL,                 -- [{term, weight, kind}]
  corpus_size  int NOT NULL DEFAULT 0,         -- 0 = berbasis taksonomi (FR-ATS-4 AC2)
  updated_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (role_family)
);

-- ============ OPERASIONAL ============
CREATE TABLE connector_run (
  id           bigserial PRIMARY KEY,
  source       text NOT NULL,
  started_at   timestamptz NOT NULL DEFAULT now(),
  finished_at  timestamptz,
  records      int NOT NULL DEFAULT 0,
  inserted     int NOT NULL DEFAULT 0,
  updated      int NOT NULL DEFAULT 0,
  status       text NOT NULL DEFAULT 'running',  -- running|ok|degraded|failed
  error        text,
  duration_ms  int
);
CREATE INDEX ON connector_run (source, started_at DESC);
```

**Catatan desain kunci:**

1. `job.description_hash` — kunci untuk (a) cache LLM, (b) dedupe, (c) deteksi perubahan isi lowongan.
2. `UNIQUE (source, source_job_id)` di `job_source` — idempotensi ingest (NFR-6). `ON CONFLICT DO UPDATE` untuk `last_seen_at`.
3. `UNIQUE (job_id)` di `application` — enforce FR-TRACK-4 di level database. Tidak bisa di-bypass kode.
4. `connector_run` — sumber data untuk health check NFR-4. Query alert: `status='degraded'` atau `status='failed'` dalam 24 jam.
5. `master_cv` versioning + partial unique index `WHERE is_current` — audit trail tanpa kehilangan versi lama (FR-CV-1 AC1).

## 4. Domain Types (`packages/core`)

```ts
// ---- CV ----
export interface Contact { name: string; email?: string; phone?: string; location?: string; links: string[] }
export interface Experience {
  company: string; title: string; location?: string;
  start?: string; end?: string | null;        // null = present
  bullets: string[];
}
export interface Education { institution: string; degree?: string; field?: string; start?: string; end?: string }
export interface MasterCv {
  contact: Contact;
  summary?: string;
  experience: Experience[];
  education: Education[];
  skills: string[];
  projects: { name: string; description: string; links: string[] }[];
  certifications: { name: string; issuer?: string; date?: string }[];
  meta: { parsedAt: string; parserVersion: string; sourceKind: 'pdf'|'docx'|'json_resume' };
}

export interface CvFact {
  id: string;
  masterCvId: string;
  kind: 'role'|'bullet'|'skill'|'edu'|'cert';
  text: string;
  entities: string[];
  numbers: string[];
  startDate?: string; endDate?: string;
  provenance: { section: string; index: number; sourceSpan?: [number, number] };
}

// ---- Job postings ----
export interface RawJob {                    // raw connector output
  source: string;
  sourceJobId: string;
  url: string;
  title: string;
  company?: string;
  location?: string;
  remote?: boolean;
  description?: string;
  postedAt?: string;
  salary?: { min?: number; max?: number; currency?: string };
  raw?: unknown;
}
export interface NormalizedJob extends RawJob {
  titleNorm: string;
  descriptionHash: string;
  seniority?: 'junior'|'mid'|'senior'|'lead'|'principal';
}

// ---- Keyword & ATS ----
export interface Keyword { term: string; termNorm: string; weight: number; kind: 'must'|'nice' }
export type CoverageBucket = 'missing' | 'weak' | 'covered';
export interface CoverageReport {
  score: number;                              // 0..1
  items: { term: string; bucket: CoverageBucket; weight: number; evidence?: string }[];
}
export interface LintFinding {
  severity: 'error'|'warning'|'info';
  code: string;                               // e.g. SKILLS_IN_TABLE
  message: string;
  locator?: { section: string; index?: number };
}

// ---- Tailoring ----
export interface TailorResult {
  data: MasterCv;
  factMap: Record<string, string>;            // bulletKey → factId
  diffSummary: { added: string[]; removed: string[]; reordered: boolean };
  violations: Violation[];
}
export interface Violation {
  kind: 'unknown_entity'|'unknown_number'|'seniority_inflation';
  detail: string;
  rejectedText: string;
}
```

## 5. Fetcher Layer (`packages/fetcher`)

Ini lapisan paling menentukan, karena §6.2 membuktikan sebagian sumber **hanya** bisa diakses dengan TLS fingerprint tertentu.

```ts
export type FetchMode = 'plain' | 'impersonate' | 'browser';

export interface FetchRequest {
  url: string;
  mode?: FetchMode;                           // default: 'plain'
  profile?: ImpersonateProfile;               // default: 'chrome124'
  headers?: Record<string, string>;
  timeoutMs?: number;
  retries?: number;
}
export interface FetchResponse {
  status: number;
  url: string;                                // final URL after redirects
  body: string;
  headers: Record<string, string>;
  mode: FetchMode;
  elapsedMs: number;
}

export type ImpersonateProfile =
  | 'chrome119' | 'chrome120' | 'chrome123' | 'chrome124'   // ✅ lolos Cloudflare (terverifikasi)
  | 'ff117' | 'safari17_0';                                  // ✅ lolos Cloudflare (terverifikasi)
// NOTE: chrome99..chrome116 and edge99/101 are BLOCKED. Do not use them. (§6.2 brainstorm)
```

**Implementasi `impersonate`:** shell-out ke binary `curl-impersonate`, bukan binding. Alasan: binary ini sudah tersedia & terverifikasi; binding Python (`curl_cffi`) keluar dari stack TS (keputusan §12-3).

```ts
// packages/fetcher/src/impersonate.ts (sketch)
function resolveImpersonateBin(profile: ImpersonateProfile): string {
  const bin = process.env.CURL_IMPERSONATE_DIR;   // verified at startup
  if (!bin) throw new ConfigError('CURL_IMPERSONATE_DIR is not set');
  const path = join(bin, `curl_${profile}`);
  if (!existsSync(path)) throw new ConfigError(`Binary not found: ${path}`);
  return path;
}

export async function impersonateFetch(req: FetchRequest): Promise<FetchResponse> {
  const bin = resolveImpersonateBin(req.profile ?? 'chrome124');
  // -s silent, -L follow, -w writes status metadata after the body
  const proc = Bun.spawn([bin, '-sL', '--max-time', String((req.timeoutMs ?? 20_000) / 1000),
                          '-w', '\n__META__%{http_code}', req.url]);
  const out = await new Response(proc.stdout).text();
  // ... split body/meta, build the FetchResponse
}
```

**Aturan wajib (dari temuan §6.3):** fetcher TIDAK BOLEH menyimpulkan sukses dari HTTP 200. Helper `assertNonEmpty(records, source)` memunculkan `DegradedSourceError` bila record kosong pada sumber yang normalnya berisi. Connector yang melempar error ini → `connector_run.status = 'degraded'` → alert.

**Startup check:** aplikasi gagal start (bukan gagal diam-diam) bila `CURL_IMPERSONATE_DIR` hilang atau binary profil default tidak ada. Fail fast.

## 6. Connector Interface (`packages/connectors`)

```ts
export interface ConnectorContext {
  fetch(req: FetchRequest): Promise<FetchResponse>;
  log(msg: string, meta?: Record<string, unknown>): void;
  /** Token/credentials from config (e.g. a Greenhouse board token) */
  config: Record<string, unknown>;
}

export interface Connector {
  /** Unique ID, stored as job_source.source */
  readonly id: string;
  /** Which source is accessed (documentation + health check) */
  readonly meta: {
    kind: 'ats' | 'aggregator' | 'html';
    requiresImpersonate: boolean;
    /** Minimum record count considered healthy (0 = may be empty) */
    expectedMinRecords: number;
    rateLimit: { rps: number; burst?: number };
  };
  /** Fetch postings. Returns an AsyncIterable so large sources can stream. */
  fetchJobs(ctx: ConnectorContext, query: JobQuery): AsyncIterable<RawJob>;
  /** Normalize to the canonical shape. Pure, no I/O. */
  normalize(raw: RawJob): NormalizedJob;
}

export interface JobQuery {
  keywords?: string[];
  location?: string;
  remote?: boolean;
  limit?: number;
  /** Fan-out: the connector may split 1 query into many requests (FR-JOB-4) */
  fanout?: boolean;
}
```

**Registry** (`packages/connectors/src/registry.ts`):

```ts
export const connectors: Connector[] = [
  greenhouse({ tokens: cfg.greenhouseTokens }),
  ashby({ orgs: cfg.ashbyOrgs }),
  lever({ slugs: cfg.leverSlugs }),
  smartrecruiters({ companyIds: cfg.srCompanyIds }),
  remotive(), remoteok(), arbeitnow(), himalayas(), jobicy(), weworkremotely(), hnHiring(),
  bayt({ countries: ['uae','saudi-arabia','qatar'] }),   // requiresImpersonate: true
];
```

Menambah connector = menulis 1 file + 1 baris registry. Tidak ada perubahan kode inti (FR-JOB-1 AC1).

**Health check** (NFR-4, FR-JOB-2 AC2): setiap run menulis ke `connector_run`. Alert jika:
- `status IN ('failed','degraded')` dalam 24 jam terakhir, ATAU
- `records < meta.expectedMinRecords`, ATAU
- sumber yang sebelumnya punya data sekarang 0 record → `degraded`.

## 7. Verifier Anti-Fabrikasi (`packages/core/src/verifier.ts`)

Inti diferensiasi produk (FR-TAILOR-2/3). **Deterministik, tanpa LLM.**

```
Input:  tailoredText, sourceFacts: CvFact[]
Output: Violation[]

1. ENTITY CHECK
   - ekstrak entity dari tailoredText: (a) kamus skill/tool (statis + playbook),
     (b) pencocokan terhadap entity yang sudah dikenal di seluruh master CV
   - allowed = ∪ fact.entities untuk fact yang dirujuk
   - setiap entity terdeteksi ∉ allowed → Violation('unknown_entity')

2. NUMBER CHECK
   - regex angka + satuan: /\b\d+(\.\d+)?\s?(%|k|m|juta|rb|x|jam|hari|bulan|tahun)?\b/i
   - allowed = ∪ fact.numbers untuk fact yang dirujuk
   - angka baru → Violation('unknown_number')
   - PENGECUALIAN SADAR: angka yang muncul dari konteks aman (mis. "2 tim", "3 proyek"
     yang memang ada di fakta) tetap harus ada di allowed. Tidak ada pengecualian implisit.

3. SENIORITY CHECK
   - deteksi eskalasi kata level: {membantu→memimpin, familiar→expert, terlibat→memiliki}
   - kalau verb di tailoredText lebih tinggi dari verb di fakta sumber → Violation
   - PENTING: mudah salah. Default konservatif = flag, bukan block. Lihat §7.1.

4. VERDICT
   - ada violation → retry maks 2× dengan instruksi lebih ketat
   - masih ada → fallback: pakai teks fakta VERBATIM (selalu aman)
   - semua percobaan dicatat di cv_variant.violation_log
```

**§7.1 — Keputusan jujur soal seniority check.** Deteksi eskalasi verb itu heuristik dan gampang false-positive ("membantu migrasi" → "mendukung migrasi" tidak salah, tapi terdeteksi). Karena itu: **v1 hanya memblokir `unknown_entity` dan `unknown_number`** (keduanya deterministik dan berbahaya). Seniority check = **warning saja**, ditampilkan ke user untuk review manual. Mengklaim "0 fabrikasi" untuk hal yang tidak bisa dijamin justru merusak kredibilitas produk.

**Uji negatif wajib (FR-TAILOR-2 AC5):** fixture master CV tanpa "Kubernetes" + JD yang menuntut Kubernetes → assert output tidak memuat "Kubernetes". Ini test pertama yang harus lulus sebelum tailoring dianggap berfungsi.

## 8. LLM Abstraction (`packages/llm`)

```ts
export interface LlmProvider {
  readonly id: string;
  complete(req: { system: string; prompt: string; maxTokens?: number;
                  temperature?: number; json?: boolean }): Promise<{ text: string; usage: TokenUsage }>;
  embed(texts: string[]): Promise<number[][]>;
}

// Routing by task type (decision §12-4):
export type TaskKind = 'section_split' | 'fact_extract' | 'keyword_extract' | 'tailor' | 'rerank' | 'embed';
export const routing: Record<TaskKind, { tier: 'small'|'large'|'local'; cache: boolean }> = {
  section_split:   { tier: 'small', cache: false },
  fact_extract:    { tier: 'small', cache: false },   // murah, struktur
  keyword_extract: { tier: 'small', cache: true  },   // cache by description_hash
  tailor:          { tier: 'large', cache: false },   // quality critical
  rerank:          { tier: 'small', cache: true  },
  embed:           { tier: 'local', cache: true  },   // Ollama
};
```

**Kenapa routing berbasis task, bukan model hardcoded:** supaya penurunan biaya (NFR-2) bisa dilakukan tanpa mengubah logika bisnis, dan supaya penggantian vendor tidak menyentuh kode fitur.

**Cache:** tabel `llm_cache(key text primary key, response jsonb, created_at)`, key = `sha256(taskKind + model + prompt)`. Ini yang membuat NFR-2 (< $0.05/lamaran) realistis.

## 9. Render Pipeline (`packages/cv`)

Satu model data → tiga output. Sumber kebenaran tunggal mencegah PDF dan DOCX berbeda isi.

```
MasterCv → (templating: HTML) → Chromium(print) → PDF
MasterCv → (docx library)                        → DOCX
MasterCv → (plaintext serializer)                → TXT
```

Aturan ATS untuk semua renderer:
- Tanpa kolom ganda, tanpa tabel untuk konten penting, tanpa header/footer berisi kontak.
- Teks diekstrak memakai urutan baca DOM, bukan posisi absolut.
- **Uji kualitas render (FR-RENDER-2):** render PDF → ekstrak teks kembali → assert urutan section benar. Ini menangkap bug layout yang tidak terlihat secara visual.

## 10. Docker Compose (deploy v1, keputusan §12-6)

```yaml
services:
  db:
    image: pgvector/pgvector:pg17        # A5: menyelesaikan blocker pgvector
    environment: [POSTGRES_PASSWORD, POSTGRES_DB=jobhooker]
    volumes: [pgdata:/var/lib/postgresql/data]
    healthcheck: { test: ["CMD-SHELL", "pg_isready -U postgres"], interval: 5s, retries: 10 }

  redis:
    image: redis:7-alpine
    healthcheck: { test: ["CMD", "redis-cli", "ping"], interval: 5s }

  app:
    build:
      context: .
      dockerfile: docker/Dockerfile      # base: Playwright image (A6) → lib Chromium lengkap
    depends_on:
      db: { condition: service_healthy }
      redis: { condition: service_healthy }
    environment:
      DATABASE_URL: postgres://postgres:${POSTGRES_PASSWORD}@db:5432/jobhooker
      REDIS_URL: redis://redis:6379
      CURL_IMPERSONATE_DIR: /opt/curl-impersonate/bin
    volumes: [./var/artifacts:/app/var/artifacts]

  worker:
    build: { context: ., dockerfile: docker/Dockerfile }
    command: bun run apps/worker/src/index.ts
    depends_on: [app]

volumes: { pgdata: }
```

**Dockerfile (poin penting):**
1. Base = `mcr.microsoft.com/playwright:v1.4x-jammy` → Chromium + seluruh lib sistem sudah ada (**menyelesaikan blocker §9-1**: masalahnya di host Nix, bukan aplikasi).
2. Layer terpisah: unduh `curl-impersonate` release, ekstrak ke `/opt/curl-impersonate`. Diverifikasi ada saat build (fail build kalau tidak ada), bukan saat runtime.
3. Copy workspace → `bun install --frozen-lockfile` → jalankan migrasi → start.

**Mount `./var` (keputusan JH-043 + JH-054):** `./var` berisi key PII dan
artifact render, jadi keduanya tidak boleh punya aturan yang sama.

- `./var` → `/app/var` **read-only**: key PII tidak boleh berubah selama
  container jalan, dan tidak boleh ditulis dari dalam.
- `./var/artifacts` → `/app/var/artifacts` **writable**: `POST /api/render`
  menulis file hasil render di sini. Docker memasang mount yang lebih dalam
  terakhir, jadi direktori ini tetap bisa ditulis sementara key PII tetap
  read-only. Tanpa mount ini, endpoint tersebut balas 500 dengan
  `EROFS: read-only file system`.
- `./var/artifacts` harus ada di host sebelum stack jalan (lihat README),
  supaya file-nya milik user host, bukan root.

## 11. Konfigurasi

`.env.example`:

```env
DATABASE_URL=postgres://postgres:pass@localhost:5432/jobhooker
REDIS_URL=redis://localhost:6379
CURL_IMPERSONATE_DIR=/nix/store/.../bin        # dari: nix build nixpkgs#curl-impersonate

# Keamanan API
API_TOKEN=                                     # wajib untuk mutasi saat AUTH_DISABLED=0
AUTH_DISABLED=1                                # dev lokal saja
CORS_ORIGINS=http://localhost:5173             # allowlist, dipisah koma
RATE_LIMIT_MAX=120
RATE_LIMIT_WINDOW_MS=60000

# Sumber ber-token (kosong = connector di-skip, bukan error)
GREENHOUSE_TOKENS=figma,stripe,...
ASHBY_ORGS=ramp,...
LEVER_SLUGS=outreach,matchgroup,...
SMARTRECRUITERS_IDS=BoschGroup,...

# LLM
LLM_PROVIDER=openrouter
LLM_API_KEY=
OLLAMA_HOST=http://localhost:11434
```

**Aturan:** tidak ada kredensial hardcoded. Connector yang butuh token tapi tokennya kosong → **di-skip dengan log jelas**, bukan gagal (supaya developer baru bisa menjalankan tanpa 10 API key).

### 11.1 Enkripsi PII at-rest (NFR-5, keputusan JH-043)

CV adalah PII, jadi payload yang memuat isi CV dienkripsi sebelum ditulis ke
database: `master_cv.data`, `cv_fact.text`, `cv_variant.data`,
`llm_cache.response`.

- **Algoritma:** AES-256-GCM, envelope `v1.<iv>.<tag>.<ciphertext>` (self
  describing, jadi algoritmanya bisa diganti tanpa merusak baris lama).
  Implementasi: `packages/pii/src/index.ts`.
- **Key dari file, bukan dari environment.** `PII_KEY_FILE` (default
  `var/pii-key`, mode 0600, gitignored, tidak pernah masuk Docker image) adalah
  sumber kebenaran. `PII_ENCRYPTION_KEY` hanya fallback untuk deployment yang
  tidak memakai file. Alasannya: key yang hanya hidup di variabel shell hilang
  bersama shell, dan baris yang terenkripsi tidak punya recovery.
- **Opt-in:** tanpa key, payload disimpan apa adanya, jadi checkout baru tetap
  jalan. CLI menolak `--encrypt`/`--rotate` kalau key tidak berasal dari file.
- **Rotate:** `bun run cli pii --rotate` mendekripsi semua baris dengan key
  lama, mengenkripsi ulang dengan key baru, lalu menulis key baru ke file.
  API dan worker harus di-restart karena key di-cache per proses.
- **Gagal keras:** key hilang atau salah → error, tidak pernah data separuh
  terbaca. API menjawab 503 dengan pesan yang bisa ditindaklanjuti.

### 11.2 Retensi data + hak pengguna (keputusan JH-048)

Kebijakan retensi lengkap (tabel, hak pengguna, sub-processor, template DPA)
ada di [`06-privacy.md`](06-privacy.md). Yang penting buat engineer:

- **Sumber kebenaran: `packages/db/src/retention.ts`.** `RETENTION_POLICY`
  adalah array 15 aturan (`table`, `purpose`, `ttlDays`, `reason`, `personal`).
  Halaman web, `GET /api/privacy/policy`, dan dokumentasi membaca dari sana,
  jadi tabel di docs tidak bisa berbeda isi.
- **Data pribadi tidak pernah kedaluwarsa sendiri.** `ttlDays: null` berarti
  "ikut umur akun". Yang boleh bertimer hanya `llm_cache` (30 hari) dan
  `cv_variant` (365 hari), dan varian yang masih dirujuk lamaran selalu
  disimpan.
- **Purge: `packages/db/src/retention.ts` → `purgeExpiredData(sql, opts)`.**
  Default-nya **dry run**; `dryRun: false` yang menghapus. CLI: `data purge`
  (dry run) dan `data purge --apply`. Flag `--days=<n>` menimpa semua TTL
  untuk QA. Purge hanya menyentuh data operasional.
- **Ekspor & penghapusan: `packages/db/src/privacy.ts`.**
  `exportUserData(sql, userId)` mengembalikan JSON berisi seluruh data user
  (CV **didekripsi**); `deleteUserData(sql, userId, { account })` menghapus data
  atau sekaligus akunnya. `alert_webhook` tidak ikut diekspor (write-only).
- **Atribusi user lewat `master_cv`.** `application` belum punya `user_id`,
  jadi lamaran user dicari lewat `match → master_cv` dan
  `cv_variant → master_cv`. Ini juga alasan urutan penghapusan penting:
  lamaran dihapus lebih dulu, baru baris yang mereka rujuk.
- **Endpoint (semua di `/api/privacy`):**
  `GET /policy`, `GET /export`, `DELETE /data`, `DELETE /account`. Dua yang
  terakhir adalah mutasi → butuh `Authorization: Bearer <API_TOKEN>` atau
  session cookie.
- **CLI:** `data policy`, `data export [--output=<file>]`,
  `data delete --yes [--account]`, `data purge [--apply] [--days=<n>]`.
  `data delete` menolak jalan tanpa `--yes`.
- **Web:** halaman `/privacy` ("Data & Privacy") — unduh data, hapus data,
  hapus akun (konfirmasi dua langkah), dan tabel retensi.

## 12. Live-View / Observability

- `connector_run` → dashboard kesehatan sumber (NFR-4).
- Setiap log terstruktur: `{ source, run_id, records, duration_ms, error }`.
- Alert (v1: log + exit code non-nol dari job `healthcheck`; v1.0: webhook opsional).
- CLI: `jobhook sources health` → tabel status semua connector 7 hari terakhir.

## 12.1 Strategi Localization (keputusan JH-046)

- **English = source of truth.** Semua string UI user-facing tinggal di
  `apps/web/src/i18n/en.json`; `id.json` membawa key yang sama. Helper
  `t(key, args?, fallback?)` ada di `apps/web/src/i18n/catalog.ts`, tanpa
  framework i18n.
- **Fallback wajib.** Key yang hilang di locale aktif jatuh ke English, lalu
  ke fallback pemanggil, lalu ke key itu sendiri — tidak pernah string kosong.
- **Locale aktif** dipegang `LocaleProvider` di atas router. Pilihan disimpan
  di `localStorage` (`jh-locale`); tanpa pilihan, `navigator.language`
  menentukan (`id`/`in` → Indonesian, selain itu English). `useI18n()` memberi
  `t`, `locale`, `setLocale`, dan formatter.
- **Static guard.** `scripts/i18n.test.ts` memindai source web dan gagal kalau
  ada key yang tidak ada di katalog, key yatim, placeholder berbeda, atau teks
  English yang masih ditulis langsung di JSX/atribut/toast.
- **API error code (as-built fase 2).** Setiap respons error membawa `code`
  stabil di samping pesan English, mis.
  `{ "code": "CV_NOT_FOUND", "error": "CV version not found" }`. Katalog ada di
  `apps/api/src/presentation/errors.ts` (`API_ERROR_CODES`), dan
  `describeApiError(err)` memetakan error yang dikenal (Zod, CV parse/edit,
  tailor precondition, PII key, `cv_variant` hilang) ke status + code. Error
  tak dikenal tetap `500 INTERNAL_ERROR` tanpa detail. Route tak dikenal
  menjawab `404 NOT_FOUND` dalam bentuk JSON yang sama. `errors.test.ts`
  memastikan tidak ada respons `{ error }` tanpa code dan semua code yang
  dipakai ada di katalog. Web mengekspos code lewat `ApiError`; pesan yang
  ditampilkan masih English — terjemahan per code masuk backlog berikutnya.

**Katalog code (25):**

| Status | Code |
|---|---|
| 400 | `VALIDATION_FAILED`, `INVALID_JSON`, `INVALID_MULTIPART`, `CV_FILE_REQUIRED`, `JOB_IDS_OR_TOP_REQUIRED`, `JOB_ID_OR_APPLICATION_ID_REQUIRED`, `APPLICATION_ID_MISMATCH` |
| 401 | `AUTH_REQUIRED` |
| 403 | `INVALID_API_TOKEN` |
| 404 | `CV_NOT_FOUND`, `JOB_NOT_FOUND`, `APPLICATION_NOT_FOUND`, `APPLY_REVIEW_NOT_FOUND`, `SCREENSHOT_NOT_FOUND`, `NOT_FOUND` |
| 413 | `CV_TOO_LARGE` |
| 422 | `CV_PARSE_FAILED`, `CV_EDIT_FAILED`, `NO_MASTER_CV`, `POSTING_HAS_NO_URL`, `TAILOR_PRECONDITION_FAILED` |
| 429 | `RATE_LIMITED` |
| 500 | `INTERNAL_ERROR` |
| 503 | `API_NOT_CONFIGURED`, `PII_KEY_INVALID` |

Bentuk respons: `{ "code": "...", "error": "English message", ...detail }`.
Menambah code tidak breaking; mengganti nama code breaking.
- **CLI/worker tetap English** (dev-facing). **Stopword list, sample CV/job,
  dan parser tetap multi-bahasa** — itu data, bukan UI.
- Angka/tanggal mengikuti locale: `Intl.NumberFormat`/`toLocaleString` dan
  `formatDistanceToNow` dengan `date-fns/locale/id`.

## 12.1 Settings Pengguna (keputusan JH-025)

- Tabel `user_settings` (migrasi `0003_user_settings.sql`), satu baris per user:
  default pencarian, konfigurasi LLM (provider/model), webhook alert.
- `GET /api/settings` aman dipanggil tanpa token dan tidak memuat secret.
  `PUT /api/settings` memvalidasi input (Zod) dan menyimpan per user.
- **Webhook alert bersifat write-only:** API hanya mengembalikan flag
  `hasAlertWebhook`, tidak pernah URL-nya.
- **API key LLM tidak pernah masuk ke DB maupun browser** — hanya `provider` dan
  `model` yang disimpan; key dibaca dari environment.
- Web UI memakai **session cookie HttpOnly** (`POST /api/session`): token
  ditukar sekali menjadi cookie bertanda tangan HMAC, sehingga mutasi tetap
  terlindungi tanpa menyimpan token di browser. `SESSION_SECRET` (opsional)
  dipakai sebagai kunci HMAC; bila kosong, `API_TOKEN` yang dipakai.

## 12.2 Browser Stack (keputusan JH-015/JH-030)

**Satu stack: Playwright.** Renderer PDF, smoke test browser, dan adapter
autofill (JH-031) memakai Chromium lewat package `@jh/browser`.

- `packages/browser` mengekspor `launchChromium()` dan
  `resolveChromiumExecutable()`. Resolusi binary berurutan:
  1. `CHROME_PATH` / `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH`
  2. Browser dari install `playwright-core` (`~/.cache/ms-playwright`)
  3. Image Docker `mcr.microsoft.com/playwright` (`/ms-playwright`)
- `puppeteer` tidak lagi dipakai; tidak ada dua stack browser.
- `docker/Dockerfile` memakai image `mcr.microsoft.com/playwright` dengan
  `PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1` (browser bawaan image, tanpa unduhan
  kedua).
- Bila Chromium tidak bisa start (mis. host tanpa `libglib`), renderer
  jatuh ke fallback `pdf-lib` deterministik dan memberi warning.
- Smoke test: `bun run smoke:browser` (di host: `docker compose exec api bun
  run smoke:browser`).

## 12.3 Onboarding Tour (keputusan JH-045)

**Implementasi custom, tanpa dependency baru.** driver.js/joyride butuh
dependency dan styling sendiri; kebutuhan kita kecil (6 step, satu spotlight),
jadi kode sendiri lebih ringan dan tidak menambah ukuran bundle.

- `apps/web/src/components/tour/tour-steps.ts` — data step + status storage +
  math penempatan. **Modul murni tanpa import React**, supaya bisa diuji di
  CI (`bun test scripts/`) tanpa DOM.
- `apps/web/src/components/tour/tour-provider.tsx` — state, navigasi antar
  halaman, polling target, auto-start. Dipasang di `main.tsx` di atas `<App />`
  (butuh router, dan harus di atas halaman).
- `apps/web/src/components/tour/tour-overlay.tsx` — spotlight + kartu.
  `pointer-events-none` supaya halaman tetap bisa diklik, `role="dialog"`,
  Escape/panah kiri-kanan, `aria-live`, fokus pindah ke tiap step.
- Elemen yang disorot ditandai `data-tour="…"` di halaman terkait. Step yang
  targetnya bisa hilang (tombol download hanya ada setelah tailor) memakai
  `fallbackTarget`; kalau tetap tidak ketemu, kartu pindah ke tengah layar.
- Halaman yang butuh menyiapkan data mendengarkan event `jh-tour:prepare`
  (Jobs melakukan sample search). Tour tidak pernah menjalankan tailor atau
  apply.
- Status selesai disimpan di `localStorage` key `jh-tour-status`
  (`completed` | `skipped`) → tour tidak muncul lagi otomatis; bisa diputar
  ulang dari Settings.
- `scripts/tour.test.ts` adalah test penjaga: ia memindai source web dan
  membuktikan setiap target dan route di step benar-benar ada.

## 13. Pertanyaan Terbuka untuk Tech Spec

- **Q-T1:** Drizzle vs SQL mentah untuk migrasi. *(Rekomendasi: Drizzle, tapi migrasi ditulis sebagai SQL eksplisit yang di-commit, bukan generate-and-forget.)*
- **Q-T2:** Company→token mapping untuk Greenhouse/Ashby/Lever — dibangun dari harvest otomatis atau daftar manual dulu? *(Rekomendasi: manual 20–50 token dulu di config, harvest otomatis nanti.)*
- **Q-T3:** Apakah `description_hash` cukup untuk deteksi perubahan, atau perlu simpan versi JD? *(Rekomendasi: cukup hash + `last_seen_at` untuk v1.)*
- **Q-T4:** Rate limit global vs per-connector saat banyak sumber jalan paralel. *(Rekomendasi: per-connector, dengan semaphore global kecil agar tidak membanjiri keluar.)*

## 14. Asumsi yang Sudah Diverifikasi dengan Kode

Spike dijalankan 2026-10-07 (Bun 1.4.2, Node 22) untuk menguji asumsi paling rapuh di spec ini sebelum membangun di atasnya. **Semua lulus.**

| Asumsi | Status | Bukti |
|---|---|---|
| A4: Bun bisa spawn `curl-impersonate` dan menembus Cloudflare | ✅ | Bayt HTTP 200, 248 KB HTML, exit code 0 |
| A4: `chrome124` = profil yang benar | ✅ | Terverifikasi di probe §6.2 (chrome116 → 403) |
| FR-JOB-2: Bayt HTML bisa di-parse deterministik tanpa LLM | ✅ | **30 job** ter-parse dalam 646 ms, termasuk title/company/lokasi |
| FR-JOB-2 AC2: silent failure bisa dideteksi | ✅ | SmartRecruiters `BoschGroup`=4.872 vs token palsu=0, keduanya HTTP 200 → terdeteksi lewat jumlah record |
| NFR-6: parse idempoten | ✅ | Parse 2× menghasilkan JSON identik |
| §6.3: Bayt path-slug diblokir, query-param lolos | ✅ | `?text=` → 200 (reproduksi ulang) |

**Detail penting Bayt yang ditemukan saat spike** (melengkapi §6.3):
- Kartu lowongan: `<li data-js-job data-job-id="{id}">`, judul di `<a data-js-link title>`.
- Company dari `<img class="jb-logo" title="{Company} logo">` → perlu strip sufiks `" logo"`.
- Lokasi di `<dt class="jb-label-location">` berisi `<span>Dubai</span>, <span>UAE</span>` — **nested span**, bukan teks langsung. Regex naif akan menghasilkan `undefined`.
- **Bonus:** `<dt class="jb-label-careerlevel">` berisi level karier (mis. "Management") → bisa dipetakan langsung ke field `seniority`.

**Catatan koreksi:** `expectedMinRecords` untuk Bayt ≥ 1 tidak cukup. Hasil uji menunjukkan 30 job untuk 1 query; nilai minimum yang realistis harus ditetapkan per-connector berdasarkan observasi (mis. Bayt ≥ 5), bukan angka generik.
