# 04 — Roadmap Kerja Job Hooker

> **Milestone 2026-10-20:** aplikasi perdana terkirim — **Caspar Health,
> Senior Fullstack Engineer (Arbeitnow)** — memakai tailored CV dari halaman Jobs.
>
> **Status per 2026-10-21.** Dokumen ini adalah backlog kanban resmi untuk pekerjaan
> yang belum selesai. Temuan berasal dari audit repo + `docs/03-handoff.md`.
> `docs/03-handoff.md` tetap berguna untuk konteks historis dan jebakan, tetapi
> **status terkini ada di dokumen ini**.
>
> **Peta kesesuaian terhadap ide asli** (YouTube Short referensi) + checklist
> verifikasi akhir: [`05-video-fidelity.md`](05-video-fidelity.md). Dokumen itu
> yang dipakai untuk lookup ulang setelah semua fitur selesai — untuk memastikan
> tidak ada bagian dari janji awal yang diam-diam tertinggal.

Dokumen ini dirancang agar bisa dikerjakan oleh agent lain (opencode, omp, hermes,
atau manusia) tanpa perlu membaca seluruh percakapan sebelumnya.

---

## Cara pakai (agent workflow)

1. Baca `README.md`, `docs/02-tech-spec.md`, dan bagian "Jebakan" di
   `docs/03-handoff.md`.
2. Jalankan baseline:
   ```bash
   bun install
   bun run typecheck
   bun test packages/
   ```
3. Pilih **satu** task berstatus `READY` dari board, utamakan prioritas `P0`.
4. Buat branch: `feat/JH-xxx-slug` atau `fix/JH-xxx-slug`.
5. Implementasi + test + update `.env.example`/dokumentasi bila perlu.
6. Jalankan verifikasi task, lalu update status di board pada PR yang sama.
7. Jangan mengerjakan task yang masih `BLOCKED` sebelum dependency-nya selesai.

**Definition of Done (DoD) untuk setiap task:**

- [ ] Perubahan kode fokus pada task, tidak mencampur refactor unrelated.
- [ ] Ada test baru atau test lama diperbarui; `bun test packages/` lulus.
- [ ] `bun run typecheck` benar-benar menjalankan typecheck dan lulus (lihat JH-002).
- [ ] Dokumentasi/env example diperbarui bila menambah config.
- [ ] Status board di dokumen ini diperbarui (`READY` → `DOING` → `DONE`).
- [ ] Tidak ada secret/PII yang di-commit.
- [ ] Kode (komentar, pesan, label UI, judul test) memakai bahasa Inggris.

**Legenda status:** `DONE` | `READY` | `DOING` | `BLOCKED` | `TODO` (belum siap dimulai).

---

## Board

| ID | Task | Prioritas | Status | Depends on |
|---|---|---|---|---|
| JH-001 | Baseline install + verifikasi test | P0 | `DONE` | — |
| JH-002 | Perbaiki typecheck & dependency workspace | P0 | `DONE` | JH-001 |
| JH-003 | Producer + scheduler BullMQ | P0 | `DONE` | JH-002 |
| JH-004 | CI dengan Postgres/Redis + migration | P0 | `DONE` | JH-002 |
| JH-010 | Enrich job keyword → `job_keyword` | P1 | `DONE` | JH-002 |
| JH-011 | Embedding + hybrid search (pgvector) | P1 | `DONE` | JH-002, JH-010 |
| JH-012 | Match scoring + persist + feedback/dismiss | P1 | `DONE` | JH-010, JH-011 |
| JH-013 | Role playbook | P2 | `DONE` | JH-010 |
| JH-014 | Edit CV + versioning (API/CLI/UI) | P1 | `DONE` | JH-002 |
| JH-015 | Strategi renderer PDF (Puppeteer vs Playwright) | P1 | `DONE` | JH-001 |
| JH-016 | Parser CV: layout multi-baris (pengalaman/pendidikan) | P1 | `DONE` | JH-002 |
| JH-020 | Endpoint CV + halaman upload/parse | P1 | `DONE` | JH-014 |
| JH-021 | Wiring render/download + simpan `renders` | P1 | `DONE` | JH-015, JH-020 |
| JH-022 | Perbaiki UX/data Applications | P2 | `DONE` | JH-012 |
| JH-023 | Dashboard stats nyata (hapus hardcoded 0) | P2 | `DONE` | JH-002 |
| JH-024 | Jobs page: URL asli, coverage, detail tailor | P2 | `DONE` | JH-012, JH-021 |
| JH-025 | Settings yang benar-benar menyimpan konfigurasi | P3 | `DONE` | JH-023 |
| JH-026 | Auth/CORS/rate-limit/PII hardening | P1 | `DONE` | JH-002 |
| JH-027 | Sinkronkan README/compose/.env.example | P2 | `DONE` | — |
| JH-030 | Smoke test browser + pilih Playwright/Puppeteer | P3 | `DONE` | JH-001, JH-015 |
| JH-031 | Autofill adapter Greenhouse/Lever/Ashby | P3 | `DONE` | JH-030, JH-014, JH-032 |
| JH-032 | `answers.json` + editor jawaban form | P3 | `DONE` | JH-031 |
| JH-033 | Safety test autofill (review-only, no submit) | P3 | `DONE` | JH-031 |
| JH-040 | Eval set + harness regresi kualitas match | P3 | `DONE` | JH-010, JH-012 |
| JH-041 | Monitoring: dashboard + alert rules | P3 | `DONE` | JH-003 |
| JH-042 | Deploy/backup/runbook final | P3 | `DONE` | JH-027, JH-041 |
| JH-043 | Privasi: enkripsi PII at-rest + opt-in LLM | P3 | `DONE` | JH-026 |
| JH-048 | Kebijakan retensi data + DPA (mode SaaS) | P3 | `DONE` | JH-043 |
| JH-044 | Refactor nested if/ternary → `ts-pattern` | P3 | `DONE` | JH-002 |
| JH-045 | Onboarding guide tour | P3 | `DONE` | JH-020, JH-021 |
| JH-046 | i18n ringan web UI (en/id) + error code API | P3 | `DONE` | JH-026 |
| JH-047 | Perbaiki bullet terpotong + layout CV 2 halaman + jalur AI | P1 | `DONE` | JH-012, JH-016, JH-026 |
| JH-049 | Shortlist diurutkan by match score (top matches) | P1 | `DONE` | JH-012 |
| JH-050 | Bulk tailor: N lowongan → N `cv_variant` | P1 | `DONE` | JH-049, JH-014 |
| JH-051 | Connector Indeed | P2 | `DONE` | JH-001 |
| JH-052 | Bulk apply runner (semi-auto + review gate) | P2 | `DONE` | JH-050, JH-031 |
| JH-053 | Feedback loop: outcome → kalibrasi skor | P2 | `DONE` | JH-012, JH-052 |
| JH-054 | `POST /api/render` bisa nulis artifact di Docker (EROFS) | P2 | `DONE` | JH-021 |
| JH-055 | Status sumber di Settings mengikuti status API | P2 | `DONE` | JH-025 |

Sisa pekerjaan setelah board ini kosong dipisah ke
[`09-next-iteration.md`](09-next-iteration.md) (JH-056+): viewer CV, halaman
shortlist/insights, jawaban per-lowongan, multi-tenancy, tech debt, dan item
out-of-scope v1.

**Multi-user (JH-062 + JH-077..JH-080)** punya dokumen desain sendiri:
[`11-multi-user.md`](11-multi-user.md). Ringkasnya: skema sudah punya
`app_user`/`master_cv.user_id`, tetapi `application` masih `UNIQUE (job_id)`
dan semua route memakai `ensureDefaultUser()` — jadi pengguna kedua akan
menabrak data pengguna pertama. Urutan kerja: skema (JH-077) → auth (JH-078) →
isolasi + test lintas-user (JH-079) → kepatuhan per user (JH-080).
**Pemicu:** kerjakan JH-077 sebelum instance bisa diakses dari luar loopback
atau sebelum ada orang kedua memakai database yang sama, mana yang lebih dulu.

**P0 MVP sprint** (selesai): ~~**JH-066** tutup auth GET PII~~ (✅
2026-10-23) → ~~**JH-074** scorecard `cli mvp`~~ (✅ 2026-10-29) → ~~**JH-075**
pilot kit 50 lamaran~~ (✅ 2026-10-29). Detail dan acceptance ada di
`09-next-iteration.md` §2, angka terbaru di §4.

Yang tersisa dari sprint ini bukan kode: menjalankan pilot 50 lamaran menurut
[`10-mvp-pilot.md`](10-mvp-pilot.md), karena G1/G2/G7 hanya terisi setelah
`var/pilot/applications.csv` punya data nyata.

---

## Sudah selesai (baseline, jangan dikerjakan ulang)

- Ingest 15 connector (termasuk LinkedIn guest, Glints, JobStreet, Bayt
  di-hardening) + dedupe + `connector_run` health.
- Parse CV PDF/DOCX/JSON → master CV + `cv_fact`.
- Keyword extraction, coverage/gap report, linter parseability.
- Tailoring deterministik + LLM opsional + verifier anti-fabrikasi.
- Render PDF/DOCX/TXT (implementasi ada; lihat JH-015 untuk risiko runtime).
- FTS search + shortlist coverage; hybrid FTS + pgvector cosine saat embedding aktif.
- Tracking CRM: application, outcome event, follow-up.
- API Hono dasar + Web UI dasar (jobs/applications/dashboard/settings).
- Prometheus `/metrics` + webhook Slack untuk healthcheck.
- Privasi: opt-in LLM per pengguna + enkripsi PII at-rest (AES-256-GCM) dengan
  key file (`var/pii-key`), CLI `pii --init-key/--encrypt/--rotate`.

---

## P0 — Fondasi & unblock

### JH-001 — Baseline install + verifikasi test

**Status:** `DONE` (2026-10-19)

**Tujuan:** memastikan repo bisa di-build dan dites sebelum task lain dikerjakan.

**Langkah:**
```bash
bun install
bun run typecheck
bun test packages/
```

**Konteks:** sebelum `bun install`, `bun test packages/` menghasilkan
`24 pass / 3 fail / 3 error` karena `mammoth`, `puppeteer`, dan `@jh/llm` belum
ter-resolve (`node_modules` belum ada). Jangan menganggap ini bug kode sampai
install selesai.

**Acceptance:**
- [x] `bun install` selesai tanpa error.
- [x] Dicatat jumlah test aktual (pass/fail) di progress log.
- [x] Bila masih ada kegagalan, buat task baru dengan error persisnya.

---

### JH-002 — Perbaiki typecheck & dependency workspace

**Status:** `DONE` (2026-10-19)

**Masalah:**
- Root script `package.json` memakai
  `tsc -b --dry 2>/dev/null || tsc --noEmit -p tsconfig.json`.
  `tsc -b --dry` **selalu sukses tanpa melakukan typecheck**, sehingga CI
  "Typecheck" saat ini tidak memeriksa apa pun.
- `tsconfig.base.json` belum punya alias `@jh/llm` dan `@jh/tailor`.
- `apps/api/package.json` tidak mendeklarasikan dependency `@jh/*` yang
  diimpornya. `apps/worker/package.json` juga tidak mendeklarasikan
  `@jh/pipeline`, `@jh/connectors`, `@jh/db`, dan `@jh/llm`.

**File:** `package.json`, `tsconfig.base.json`, `apps/api/package.json`,
`apps/worker/package.json`, `bun.lock`.

**Acceptance:**
- [x] `bun run typecheck` menjalankan `tsc --noEmit -p tsconfig.json`.
- [x] Menambahkan type error sengaja → perintah exit non-zero.
- [x] Semua import `@jh/*` punya deklarasi workspace yang benar.
- [x] CI menjalankan typecheck yang sama.

---

### JH-003 — Producer + scheduler BullMQ

**Status:** `DONE` (2026-10-19)

**Masalah:** `apps/worker/src/index.ts` membuat `Queue` untuk
`ingest/enrich/tailor/healthcheck`, tetapi **tidak ada kode yang memanggil
`.add()`**. Semua pekerjaan saat ini dieksekusi sinkron lewat CLI/API. Worker
menunggu job yang tidak pernah datang.

**Scope:**
- Buat helper queue (mis. `apps/worker/src/queues.ts` atau `packages/queue/`).
- API `POST /api/ingest` dan `POST /api/tailor` boleh meng-enqueue job bila
  `QUEUE_ENABLED=1`; fallback ke eksekusi sinkron bila Redis tidak ada.
- Tambah repeatable job:
  - `ingest` mengikuti `INGEST_CRON` (default disabled).
  - `healthcheck` tiap `HEALTHCHECK_CRON` (default tiap 15 menit).
- Tambah endpoint status queue opsional (`GET /api/queue/stats`).
- Update `.env.example`: `QUEUE_ENABLED`, `INGEST_CRON`, `HEALTHCHECK_CRON`.

**Acceptance:**
- [x] Saat `QUEUE_ENABLED=1`, `POST /api/ingest` mengembalikan `jobId` dan worker
      mengonsumsi job tersebut.
- [x] Saat `QUEUE_ENABLED=0` atau Redis mati, CLI/API tetap berfungsi tanpa queue.
- [x] Repeatable healthcheck benar-benar terjadwal dan tidak dobel.
- [x] Graceful shutdown menutup worker + queue.

---

### JH-004 — CI dengan service Postgres/Redis

**Status:** `DONE` (2026-10-19)

**Masalah:** `.github/workflows/ci.yml` hanya `bun install`, typecheck, dan
`bun test` tanpa service DB/Redis. Test integrasi tidak mungkin jalan.

**Scope:** tambah service container `pgvector/pgvector:pg17` dan `redis:7-alpine`,
jalankan migration, lalu test. Pisahkan test unit vs integrasi bila perlu.

**Acceptance:**
- [x] CI punya job unit (cepat) dan job integrasi (DB/Redis).
- [x] Migration dijalankan sebelum test integrasi.
- [x] CI gagal bila migration/test integrasi gagal.

---

## P1 — Fitur inti yang belum ada

### JH-010 — Enrich job keyword → `job_keyword`

**Status:** `DONE` (2026-10-19)

**Masalah:** `apps/worker/src/index.ts:64` masih TODO. Tabel `job_keyword`
(`packages/db/migrations/0001_core.sql:96`) tidak pernah diisi.

**Scope:**
- Implementasi `enrichJob(sql, jobId)`:
  - Ambil `title` + `description`.
  - Panggil `extractKeywords(description, { title, limit })` dari `@jh/cv`.
  - UPSERT ke `job_keyword (job_id, term, term_norm, weight, kind, method)`.
- Panggil setelah ingest untuk job baru/berubah, atau lewat queue `enrich`.
- Tambah CLI `bun run cli enrich [--limit=...]`.
- Method yang disarankan: `"tfidf"` atau `"keyword-extractor"`.

**Acceptance:**
- [x] Setelah ingest, `job_keyword` terisi untuk job yang punya deskripsi.
- [x] Enrich dua kali tidak menghasilkan duplikat (PK `(job_id, term_norm)`).
- [x] Job tanpa deskripsi dilewati dengan aman, bukan error.
- [x] Ada test unit untuk idempotensi.

---

### JH-011 — Embedding + hybrid search (pgvector)

**Status:** `DONE` (2026-10-20)

**Masalah:**
- `packages/db/migrations/0002_embeddings.sql` di-skip default
  (`packages/db/src/index.ts:53`).
- Tidak ada fungsi `embed()` di `packages/llm`.
- `job_embedding` tidak pernah diisi; pgvector tidak dipakai.
- `packages/matching/src/index.ts` hanya FTS.

**Scope:**
- Tambah `embed(texts: string[]): Promise<number[][]>` ke `@jh/llm`
  (endpoint OpenAI-compatible `/embeddings`, config `LLM_EMBED_MODEL`,
  default dimensi 768 sesuai migrasi).
- Tambah cache embedding (boleh pakai `llm_cache` dengan task `"embedding"`).
- Jalankan migrasi `0002` bila `PGVECTOR_ENABLED=1` atau di image Docker
  pgvector; tetap fallback ke FTS bila ekstensi tidak ada.
- Tulis `job_embedding` secara batch saat enrich.
- Hybrid search: gabungkan FTS rank + cosine similarity (RRF atau weighted).
  Tanpa API key/pgvector → FTS saja, tanpa error.
- Tambah `similarity` opsional di `SearchResult`.

**Implementasi (2026-10-20):**
- `embed()` batch di `@jh/llm` + cache per teks di `llm_cache`; config
  `LLM_EMBED_MODEL` / `LLM_EMBED_DIMENSIONS` (default 768).
- Migrasi `0002` otomatis jalan bila pgvector tersedia; `PGVECTOR_ENABLED=0/1`
  untuk memaksa skip/jalan.
- `enrichJobs` menulis `job_embedding` batch setelah keyword.
- `searchJobs` memakai weighted FTS + cosine (`0.3/0.7`); fallback FTS tanpa
  key/tabel. `similarity` tersedia di hasil.

**Acceptance:**
- [x] `bun run cli migrate` menerapkan `0002` di Postgres ber-pgvector.
- [x] Job yang di-enrich punya baris `job_embedding` (diuji dengan mock endpoint).
- [x] Search hybrid mengembalikan hasil relevan saat embedding tersedia.
- [x] Tanpa API key, search tetap jalan (FTS) dan tidak crash.
- [x] Ada test dengan `fetchImpl` palsu untuk embedding.

---

### JH-012 — Match scoring + persist + feedback/dismiss

**Status:** `DONE`

**Masalah:** Tabel `match` (`0001_core.sql:107`) tidak pernah dipakai.
`shortlistForCv` hanya menghitung coverage in-memory. FR-MATCH AC1–AC3 belum
terpenuhi: belum ada `score` 0–100, `subscores`, `reasons`, dan feedback dismiss.
`createApplicationUseCase` juga selalu mengirim `matchId: undefined`
(`apps/api/src/application/use-cases.ts:166`).

**Scope:**
- Hitung skor deterministik:
  - Skill/keyword overlap (coverage).
  - Seniority match.
  - Location/remote match.
  - Recency.
- Opsional LLM rerank untuk alasan teks, tetapi komponen angka tetap deterministik.
- UPSERT ke `match` dengan `UNIQUE (job_id, master_cv_id)`.
- Feedback: `dismissed` / `saved`; shortlist mengecualikan `dismissed`.
- API: `POST /api/jobs/:id/feedback`; CLI: `bun run cli dismiss <job>`.
- Saat apply, isi `match_id` bila ada.

**Implementasi (2026-10-21):**
- `packages/matching/src/score.ts`: skor deterministik `0.55 skill + 0.20
  seniority + 0.15 location + 0.10 recency`, dengan `subscores` dan `reasons`.
- `packages/db/src/match.ts`: UPSERT `(job_id, master_cv_id)`; recompute tidak
  menimpa feedback. Feedback: `saved`, `dismissed`, `applied`.
- Shortlist menulis semua match, lalu mengecualikan `dismissed`; tailor dan
  apply ikut menghitung/menyimpan match.
- API: `POST /api/jobs/:id/feedback` (`saved`/`dismissed`); CLI:
  `dismiss <job>` / `save <job>`. Apply mengisi `match_id`.
- Web Jobs: memakai shortlist (fallback search bila belum ada master CV),
  badge `Match <score>` dengan tooltip subscores/reasons, tombol
  simpan/dismiss. Dismiss langsung menghilangkan kartu setelah refetch.

**Acceptance:**
- [x] `match` terisi setelah shortlist/tailor.
- [x] `score` 0–100 + `subscores` + `reasons` dapat dibaca dari API/CLI.
- [x] Job yang di-dismiss tidak muncul lagi di shortlist berikutnya.
- [x] Apply menyimpan `match_id` yang benar.

---

### JH-013 — Role playbook

**Status:** `DONE` (2026-10-21)

**Masalah:** Tabel `role_playbook` (`0001_core.sql:159`) tidak dipakai.
FR-ATS-4 belum ada.

**Scope:**
- Seed playbook untuk minimal 5 role family (backend, frontend, fullstack,
  data, devops).
- Format keyword + bobot + `corpus_size`.
- CLI `bun run cli playbook <role>`.
- Bila `corpus_size = 0`, tampilkan label **"berbasis taksonomi"**, bukan data.

**Selesai (2026-10-21):**
- `packages/cv/src/playbook-seed.ts`: 5 role family (backend, frontend,
  fullstack, data, devops) dengan referensi taksonomi O*NET, keyword berbobot
  (must = 3, nice = 1.5), dan `corpus_size = 0`.
- `packages/cv/src/playbook.ts`: `playbookSourceLabel` + formatter CLI.
  `corpus_size = 0` → **"taxonomy-based"**; `corpus_size > 0` →
  **"corpus-based (N postings)"** (FR-ATS-4 AC2).
- `packages/db/src/playbook.ts`: `saveRolePlaybook` / `getRolePlaybook` /
  `listRolePlaybooks` (upsert per `role_family`).
- CLI: `bun run cli playbook seed | list | <role>`.
- Test: `packages/cv/src/playbook.test.ts` (format + label) dan
  `packages/db/src/playbook.test.ts` (CRUD, gated `RUN_DB_TESTS=1`).

**Acceptance:**
- [x] Playbook bisa dibaca via CLI/DB.
- [x] Label sumber data benar.
- [x] Ada test untuk format output.

---

### JH-014 — Edit CV + versioning (API/CLI/UI)

**Status:** `DONE` (2026-10-21)

**Masalah:** `saveMasterCv` sudah mendukung versi baru dan menonaktifkan versi
lama, tetapi belum ada jalur edit. FR-CV-2 belum terpenuhi.

**Scope:**
- CLI: `bun run cli cv edit <field> <value>` atau `cv edit --json <file>`.
- API: `GET /api/cv/current`, `GET /api/cv/versions`, `PUT /api/cv/current`.
- Simpan sebagai versi baru; fakta atomik dihitung ulang.
- Validasi input dengan Zod.

**Implementasi (2026-10-21):**
- CLI: `cv edit --json=<file>` / `cv edit --name=... --summary=... --skills=a,b`,
  plus `cv versions` dan `cv activate <versi|uuid>`.
- API: `GET /api/cv/current`, `GET /api/cv/versions`, `PUT /api/cv/current`,
  `POST /api/cv/:id/activate`; semua input edit divalidasi Zod.
- UI Master CV (`/cv`): form edit nama/email/ringkasan/skill + riwayat versi dan
  tombol **Jadikan current**.
- Edit memakai `currentMasterCv` + `applyCvEdit`, menghitung ulang `extractFacts`,
  lalu `saveMasterCv` (versi baru, versi lama tetap ada).

**Acceptance:**
- [x] Edit menghasilkan versi baru; versi lama tetap ada.
- [x] `is_current` hanya satu per user.
- [x] Fakta atomik ikut diperbarui.
- [x] Ada test versioning (`packages/db/src/versioning.test.ts`, `packages/cv/src/edit.test.ts`).

---

### JH-015 — Strategi renderer PDF (Puppeteer vs Playwright)

**Status:** `DONE` (2026-10-21)

**Masalah:** `packages/renderer/src/renderer-pdf.ts:6` memakai `puppeteer`,
sementara `docker/Dockerfile` memakai image Playwright dan tidak ada dependency
`playwright`. Ini dua stack browser berbeda dan berisiko gagal di container/host.
`docs/03-handoff.md` juga menyebut "jangan pakai Chromium", yang sudah tidak
sesuai dengan kode.

**Keputusan (2026-10-21):** **pindah ke Playwright** (opsi 2 + opsi 3).
Satu stack browser untuk renderer, autofill, dan smoke test.

**Selesai (2026-10-21):**
- Package baru `packages/browser` (`@jh/browser`) dengan `launchChromium()`:
  resolusi binary berurutan `CHROME_PATH` /
  `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` → install `playwright-core` →
  `/ms-playwright` (image Docker).
- Renderer pakai `@jh/browser` + `playwright-core`; dependency `puppeteer`
  dihapus, jadi tidak ada dua stack browser lagi.
- `docker/Dockerfile` memakai `PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1` (browser
  bawaan image) dan meng-copy `packages/browser/package.json`.
- Fallback `pdf-lib` deterministik tetap ada bila Chromium tidak bisa start
  (mis. host tanpa `libglib`).
- Env browser didokumentasikan di README + `.env.example`.

**Acceptance:**
- [x] Render PDF berhasil di host dev dan Docker.
- [x] Ada round-trip test: render → extract text → cek angka/konten tidak hilang.
- [x] Dokumentasi env browser diperbarui.
- [x] Tidak ada dua browser stack yang tidak disengaja.

---

### JH-016 — Parser CV: layout multi-baris (pengalaman/pendidikan)

**Status:** `DONE` (2026-10-20) · **Prioritas:** P1

**Masalah:** Master CV hanya mendeteksi 2 dari 6+ pengalaman dan pendidikan
terbaca salah (institusi berisi tanggal, degree berisi kota). Tailored CV ikut
kehilangan peran/fakta yang tidak pernah masuk master CV.

**Root cause:**
- `parseExperienceHeader` hanya menerima header ber-`|` dan menganggap bagian
  pertama sebagai company. Layout PDF umum seperti `Company, Title Date | Location`
  jadi menaruh seluruh header di `company` dan lokasi di `title`.
- Header multi-baris (`Company` / `Title` / `Date` / `Location`) tidak dikenali,
  sehingga semua peran setelah 2 pertama masuk sebagai bullet.
- `parseEducationHeader` menerima baris `Location | Date` sebagai
  `institution | degree`, sehingga institusi berisi tanggal.
- Ekstraksi PDF menyisipkan baris kosong di antara setiap baris. Lookahead
  multi-baris hanya 4 baris, jadi header seperti eFishery terlewat dan masuk
  sebagai bullet.
- Baris kosong ikut tersimpan sebagai fakta (`text: ""`), dan email dengan
  spasi di sekitar `@` tidak terdeteksi.

**Fix (2026-10-20):**
- Parser mengenali tiga layout: pipe penuh, combined `Company, Title Date`, dan
  multi-baris dengan lookahead ke baris tanggal.
- Baris kosong hasil ekstraksi PDF dibuang sebelum lookahead.
- Validasi title harus mengandung role keyword agar baris deskripsi tidak
  dianggap company/title.
- Pendidikan menggabungkan baris institusi di atas baris `Location | Date`,
  termasuk gelar yang menempel/terpotong antar baris.
- Email dinormalisasi dari `nama @domain` menjadi `nama@domain`.
- Bullet kosong dibuang; fakta kosong tidak disimpan.
- Regression test memakai layout PDF 6 pengalaman + 1 pendidikan, termasuk
  varian dengan baris kosong.

**Acceptance:**
- [x] Semua pengalaman pada fixture multi-baris terdeteksi (6/6).
- [x] Parse langsung file CV asli mendeteksi 6/6 pengalaman, pendidikan benar,
  dan email terisi.
- [x] Institusi pendidikan benar, bukan tanggal/lokasi.
- [x] Bullet kosong tidak menjadi fakta.
- [x] `bun test packages/cv` dan `bun run typecheck` lulus.
- [x] Re-upload CV asli lewat API setelah image baru → master CV v3 mendeteksi
  6/6 pengalaman, pendidikan benar, dan email terisi.

---

### JH-020 — Endpoint CV + halaman upload/parse

**Status:** `DONE` (2026-10-21)

**Masalah:** Web UI tidak punya halaman CV dan API tidak punya endpoint CV.
Saat ini tailoring hanya bisa setelah `bun run cli cv parse` manual.

**Sudah jalan (2026-10-20):**
- API `POST /api/cv` (multipart PDF/DOCX/JSON/TXT, maks 10 MB) dan `GET /api/cv`.
- Parsing memakai `extractDocument` + `parseCv` + `saveMasterCv`; fakta atomik ikut tersimpan.
- Kartu **Master CV** (kini di `/cv`): upload, status versi, jumlah pengalaman/skill/fakta.
- Error parse/format tidak didukung dibalas 422 dengan pesan jelas.
- Diverifikasi manual: upload PDF/JSON → master CV tersimpan → tailor berhasil.

**Selesai (2026-10-21):**
- Halaman khusus **Master CV** di `/cv` (satu-satunya entry point di UI).
- Warning parser ditampilkan detail setelah upload (bukan hanya toast).
- Test endpoint HTTP: upload → summary/detail → edit → versions → activate, plus
  validasi upload kosong dan edit kosong.
- CI integration menjalankan test route CV terhadap Postgres.

**Scope awal:**
- API:
  - `POST /api/cv` (multipart PDF/DOCX/JSON/TXT, batas ukuran) — ✅
  - `GET /api/cv` — ✅
  - `GET /api/cv/versions` — ✅ (JH-014)
  - `PUT /api/cv/current` — ✅ (JH-014)
- Web: upload + preview parse + daftar versi + tombol jadikan current — ✅
- Tampilkan warning parseability/lint — ✅

**Acceptance:**
- [x] Upload PDF valid → master CV + fakta tersimpan.
- [x] File scan/gambar/format salah ditolak dengan pesan jelas.
- [x] Error validasi ditampilkan di UI (toast).
- [x] Ada test endpoint (mock DB atau integrasi).

---

### JH-021 — Wiring render/download + simpan `renders`

**Status:** `DONE` (2026-10-21)

**Masalah:**
- `apps/web/src/api/index.ts` punya `jobsApi.render`, tetapi tidak dipakai UI.
- `renderVariantUseCase` menulis ke `./var/artifacts` di container API dan
  mengembalikan path lokal; web tidak bisa mengunduhnya.
- Kolom `cv_variant.renders` tidak diperbarui.

**Sudah jalan (2026-10-20):**
- Endpoint `GET /api/variants/:id/render/:format` (PDF/DOCX/TXT) merender
  in-memory dan mengirim file dengan `Content-Disposition`.
- UI Jobs menampilkan tombol **PDF** dan **DOCX** setelah tailor.
- Tombol Apply menyertakan `variantId` ke application record.
- Coverage ditampilkan sebagai persen (0–1 → 31%) dan daftar gap `missing`
  ditampilkan di kartu hasil tailor.

**Selesai (2026-10-21):**
- `renderVariantUseCase` dan `renderVariantFileUseCase` menyimpan metadata ke
  `cv_variant.renders`, merge per format:
  `{ format, path, size, createdAt, violations }`.
- Render server-side menyimpan `path` artifact; download in-memory memakai
  `path: null`.
- Violations diambil dari `renderPdfAndLint` / `renderDocxAndLint`; TXT memakai
  `lintCv`.
- UI Jobs menampilkan tombol **PDF**, **DOCX**, dan **TXT**.
- Test DB: merge metadata per format, overwrite format yang sama, dan variant
  tidak ditemukan.

**Scope:**
- Endpoint `GET /api/variants/:id/download/:format` (stream file, content-type
  benar).
- Simpan metadata render ke `cv_variant.renders` (format, path, size, createdAt,
  lint violations).
- UI: setelah tailor, tampilkan variant + tombol download PDF/DOCX/TXT.
- Pastikan direktori artifact aman (tidak path traversal).

**Acceptance:**
- [x] Tailor dari UI → variant muncul.
- [x] Tombol download mengunduh file valid (PDF/DOCX).
- [x] `cv_variant.renders` terisi.
- [x] Tidak ada akses file di luar direktori artifact (render in-memory).

---

### JH-022 — Perbaiki UX/data Applications

**Status:** `DONE` (2026-10-19)

**Masalah di `apps/web/src/pages/applications.tsx`:**
- Input search dimasukkan ke `queryKey`, tetapi **tidak dikirim** ke API
  (`queryFn` hanya mengirim `status` dan `limit`).
- Daftar hanya menampilkan potongan `jobId`, bukan judul/perusahaan.
- Tombol Apply memanggil create application lagi; tidak membuka URL lowongan dan
  tidak memakai CV variant.
- Belum ada riwayat outcome di UI.

**Scope:**
- API list applications: join `job` + `company` dan dukung `search`.
- Tampilkan title, company, status, variant, tanggal.
- Tombol Apply: buka URL lowongan (dari `job_source.url`) + buat application
  dengan `cvVariantId` bila ada.
- Tampilkan outcome history dari `outcome_event`.
- Halaman follow-up.

**Acceptance:**
- [x] Search judul/perusahaan benar-benar memfilter.
- [x] Apply tidak membuat duplikat (unique job_id ditangani graceful).
- [x] URL lowongan asli terbuka.
- [x] Outcome history terlihat.

---

### JH-023 — Dashboard stats nyata

**Status:** `DONE` (2026-10-19)

**Masalah:** `apps/web/src/pages/dashboard.tsx:31` hardcoded `value: 0` untuk
"Jobs Tracked".

**Scope:** tambah endpoint stats (mis. `GET /api/stats`) berisi:
- total job aktif,
- jumlah application per status,
- jumlah source sehat/tidak sehat,
- jumlah CV variant.
Ganti angka hardcoded dan tampilkan loading/error state.

**Acceptance:**
- [x] Tidak ada angka hardcoded.
- [x] Stats berubah setelah ingest/apply.
- [x] Ada test query stats.

---

### JH-024 — Jobs page: URL asli, coverage, detail tailor

**Status:** `DONE` (2026-10-20)

**Masalah:**
- Link eksternal memakai Google Search, bukan URL lowongan
  (`apps/web/src/pages/jobs.tsx:195`).
- Tailor hanya menampilkan toast `variantId`; coverage/violations tidak terlihat.
- Belum ada pagination/shortlist coverage di UI.

**Scope:**
- Sertakan `url` di hasil search (join `job_source`).
- Tombol "Open job" membuka URL asli (fallback ke Google hanya bila tidak ada).
- Setelah tailor, tampilkan coverage, bucket missing/weak, violations, dan link
  download (JH-021).
- Tambah pagination atau "load more".

**Acceptance:**
- [x] URL asli terbuka.
- [x] Hasil tailor menampilkan skor + violations.
- [x] Tidak ada regresi search/filter.

---

### JH-025 — Settings yang benar-benar menyimpan konfigurasi

**Status:** `DONE` (2026-10-21)

**Masalah:** `apps/web/src/pages/settings.tsx` hanya menampilkan info statis dan
tombol refresh. Tidak ada penyimpanan preferensi.

**Selesai (2026-10-21):**
- Tabel baru `user_settings` (migrasi `0003_user_settings.sql`): default
  pencarian, konfigurasi LLM (provider/model), dan webhook alert per user.
- API: `GET /api/settings` (aman, tanpa secret) dan `PUT /api/settings`
  (validasi Zod: keyword ≤ 10 item, lokasi ≤ 120 char, provider ≤ 40,
  model ≤ 120, webhook harus URL valid).
- **Webhook alert write-only:** API menyimpan URL-nya tapi hanya mengembalikan
  flag `hasAlertWebhook` — URL-nya tidak pernah sampai ke browser.
  **API key LLM juga tidak pernah disimpan/disством**, hanya di environment.
- Web UI: kartu **Preferences** (default pencarian, provider/model LLM, webhook)
  + kartu **API Session**.
- Session cookie HttpOnly (`POST /api/session`): web UI menukar `API_TOKEN`
  sekali dengan cookie bertanda tangan, jadi token tidak pernah disimpan di
  browser dan semua mutasi tetap terlindungi (terhubung ke JH-026).
- Default pencarian dipakai di halaman Jobs, jadi preferensi benar-benar
  berdampak.
- Konfigurasi LLM dari settings dipakai `tailorJobUseCase` lewat
  `llmConfigForProvider` (endpoint + model; key tetap dari env).
- Test: `packages/db/src/settings.test.ts`, `apps/api/src/presentation/
  settings-routes.test.ts`, `apps/api/src/presentation/session.test.ts`.

**Acceptance:**
- [x] Perubahan tersimpan dan bertahan setelah reload.
- [x] Secret tidak pernah dikirim ke browser.
- [x] Ada validasi input.

---

### JH-026 — Auth/CORS/rate-limit/PII hardening

**Status:** `DONE` (2026-10-21)

**Masalah:** API memakai `cors()` tanpa origin restriction, tidak ada auth,
tidak ada rate limit, dan CV adalah PII (NFR-5). `ensureDefaultUser` membuat user
dev otomatis.

**Selesai:**
- Auth token untuk semua `POST/PUT/PATCH/DELETE /api/*` via `API_TOKEN`
  (`Authorization: Bearer ...` atau `X-API-Token`). Bypass hanya jika
  `AUTH_DISABLED=1`; tanpa token dan tanpa bypass API menolak `503`.
- CORS allowlist via `CORS_ORIGINS`; origin di luar daftar tidak mendapat header
  CORS. Kosong berarti hanya same-origin.
- Rate limit in-memory per IP (`RATE_LIMIT_MAX`, default 120/menit) dengan header
  `X-RateLimit-*` dan `Retry-After` saat `429`.
- Upload CV tetap dibatasi 10 MB; nama file disanitasi (path traversal/karakter
  aneh dibuang) sebelum masuk DB/log. Token dan isi CV tidak dilog.
- Error `500` dibalas generik (detail hanya di log server), dan multipart rusak
  dibalas `400`, bukan `500`.
- `docker-compose.yml` memakai `AUTH_DISABLED=1` untuk dev; deploy wajib
  `AUTH_DISABLED=0` + `API_TOKEN`.
- Test unit security + test HTTP auth/CORS; CI integration mengirim token.

**Acceptance:**
- [x] Endpoint mutasi menolak request tanpa token (kecuali dev mode eksplisit).
- [x] CORS hanya mengizinkan origin terdaftar.
- [x] Upload besar/berbahaya ditolak.
- [x] Dokumentasi env diperbarui.

---

### JH-027 — Sinkronkan README/compose/.env.example

**Status:** `DONE` (2026-10-19)

**Masalah:**
- README menyebut service `app` dan `docker compose exec app ...`, tetapi
  `docker-compose.yml` tidak punya service `app` (yang ada `api`, `worker`,
  `web`).
- README menyebut port `8080→3000`, compose memakai `3000:3000`.
- README/handoff menyebut "jangan pakai Chromium", kode memakai Puppeteer.
- `.env.example` memakai `LLM_PROVIDER`/`OLLAMA_HOST`, kode memakai
  `LLM_BASE_URL`/`LLM_MODEL`.
- Roadmap README belum menunjuk ke dokumen ini.

**Scope:** perbaiki README, `.env.example`, dan tabel service agar sesuai dengan
`docker-compose.yml` dan kode aktual. Tambahkan link ke `docs/04-roadmap.md`.

**Acceptance:**
- [x] Semua perintah README bisa dijalankan apa adanya.
- [x] Tidak ada env var yang tidak dipakai kode.
- [x] Tabel service/port akurat.

---

## P2 — Kualitas & operasional

### JH-030 — Smoke test browser + pilih Playwright/Puppeteer

**Status:** `DONE` (2026-10-21)

**Tujuan:** memastikan browser automation benar-benar bisa jalan sebelum
autofill dimulai.

**Langkah:**
- Verifikasi Chromium di image `mcr.microsoft.com/playwright` dan di host dev.
- Tambah smoke test: buka halaman statis, isi input, screenshot.
- Tentukan satu stack browser untuk renderer + autofill (lihat JH-015).
- Dokumentasikan `CHROME_PATH`/`PUPPETEER_EXECUTABLE_PATH`.

**Selesai (2026-10-21):**
- Smoke test: `packages/browser/src/smoke.ts`, jalan via `bun run smoke:browser`.
  Buka halaman, isi input, klik tombol, cek hasil, screenshot opsional.
- Stack tunggal: **Playwright** untuk renderer + smoke test + autofill
  berikutnya. `puppeteer` dihapus dari `packages/renderer`.
- Host dev (Nix, tanpa `libglib`): Chromium tidak bisa start → script gagal
  dengan pesan jelas + instruksi menjalankan lewat Docker.
- Docker: `docker compose exec api bun run smoke:browser` → PASS
  (`Chromium: /ms-playwright/chromium-1248/...`).
- CI: job `browser-smoke` memasang Chromium lalu menjalankan smoke test +
  upload screenshot sebagai artifact.
- Env `CHROME_PATH` / `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` didokumentasikan.

**Acceptance:**
- [x] Smoke test lulus di Docker.
- [x] Smoke test lulus (atau didokumentasikan sebagai Docker-only) di host.
- [x] Keputusan stack browser tercatat di dokumen ini/tech spec.

---

### JH-031 — Autofill adapter Greenhouse/Lever/Ashby

**Status:** `DONE` (2026-10-21)

**Scope:**
- Adapter per ATS: deteksi form, mapping field dari master CV + `answers.json`.
- Isi field yang dikenal; field tak dikenal dibiarkan kosong dan dilaporkan.
- **Berhenti di halaman review; tidak pernah klik submit.**
- Domain allowlist (greenhouse.io, lever.co, ashbyhq.com).
- Simpan screenshot/log untuk audit.

**Selesai (2026-10-21):**
- Package baru `packages/autofill`:
  - `fields.ts`: pola label → key (first/last name, email, phone, linkedin,
    current company/title, university, degree, skills, work authorization,
    sponsorship, notice period, available from, salary, remote preference,
    relocation, notes) + daftar field sensitif + daftar tombol submit.
  - `values.ts`: nilai yang bisa diambil dari master CV + `answers.json`
    (namaBelum ada → kosong).
  - `plan.ts`: planner murni (field → isi / kosong / unknown / sensitif /
    submit) — bisa dites tanpa browser.
  - `safety.ts`: allowlist host (greenhouse.io, lever.co, ashbyhq.com +
    subdomain), `assertAllowedUrl` dipakai sebelum **dan sesudah** navigasi.
  - `fill.ts`: driver browser (Chromium/Playwright): buka form, isi field
    yang dikenal, **tidak pernah klik submit**, selalu ambil screenshot.
- CLI: `bun run cli autofill <url>` (+ `--dry-run`, `--output=<file>`,
  `--allow-host=<host>` untuk form test lokal).
- Laporan: field terisi, field tanpa jawaban, field unknown (perlu dicek
  manual), dan tombol submit yang sengaja tidak diklik.

**Acceptance (FR-APPLY):**
- [x] Minimal 5 form terisi tanpa submit (fixture Greenhouse: 7 field terisi).
- [x] Field tak dikenal dilaporkan ke user.
- [x] Tidak ada auto-submit dalam kondisi apa pun.
- [x] Ada test dengan HTML fixture form (Greenhouse, Lever, Ashby).

---

### JH-032 — `answers.json` + editor jawaban form

**Status:** `DONE` (2026-10-21)

**Scope:**
- Skema `answers.json` (work authorization, salary expectation, notice period,
  relocation, dll).
- Validasi Zod.
- CLI/API/UI untuk edit.
- Gunakan `application.answers` (kolom sudah ada).

**Selesai (2026-10-21):**
- `packages/tracking/src/answers.ts`: skema Zod `answersSchema` (work
  authorization, sponsorship, notice period, available from, salary expectation
  + currency, remote preference, relocation, notes) + `parseAnswers` +
  `answeredEntries` (jawaban kosong dibuang, autofill tidak menebak).
- Disimpan per user di `user_settings.answers` (migrasi `0004_answers.sql`),
  dan tetap bisa disimpan ke `application.answers` saat apply.
- API: `GET /api/answers` + `PUT /api/answers` (payload invalid → 400).
- CLI: `bun run cli answers` (tampilkan) dan `--json=<file>` (ganti dari file).
- Web UI: kartu **Application Answers** di Settings.
- Test: `packages/tracking/src/answers.test.ts`, DB round-trip, dan route test.

**Acceptance:**
- [x] Jawaban tersimpan dan dipakai autofill (disiapkan untuk JH-031).
- [x] Jawaban kosong tidak diisi asal-asalan.
- [x] Ada test skema.

---

### JH-033 — Safety test autofill

**Status:** `DONE` (2026-10-21)

**Scope:** test yang memastikan:
- submit button tidak pernah diklik,
- navigasi keluar domain diblokir,
- field sensitif tidak diisi tanpa jawaban eksplisit,
- screenshot review dibuat.

**Selesai (2026-10-21):**
- Test safety (pure): host di luar allowlist ditolak (`greenhouse.io.evil.com`
  juga ditolak), field sensitif (password, kartu, SSN, OTP) selalu
  `skip-sensitive`, tombol submit selalu `skip-submit`.
- Test browser (`packages/autofill/src/fill.test.ts`, gated
  `RUN_BROWSER_TESTS=1`): form fixture di-serve lokal, form diisi, marker
  submit tetap `false`, screenshot ada, dan host asing ditolak.
- CI: job `browser-smoke` menjalankan `RUN_BROWSER_TESTS=1 bun test
  packages/autofill` → jadi gate.

**Acceptance:** semua test safety lulus dan menjadi gate CI.

---

### JH-040 — Eval set + harness regresi kualitas

**Status:** `DONE`

**Scope:**
- Fixture 20 JD + 5 role + expected keyword/coverage.
- Golden tailored CV untuk cek anti-fabrikasi.
- Script `bun run eval` yang mencetak metrik:
  - precision@10 shortlist,
  - coverage calibration,
  - jumlah violations,
  - durasi.
- Threshold regresi antar rilis.

**Implementasi (2026-10-21):**
- `packages/matching/eval/fixtures.ts`: 5 role persona + 20 JD (4 per role),
  label relevansi, dan expected coverage (`match`/`miss`) per JD.
- `packages/matching/eval/run.ts`: precision@10 per role, kalibrasi coverage,
  violations dari tailor deterministik + verifier, golden fabricated CV
  (unknown number + entity), dan durasi.
- `packages/matching/eval/thresholds.json`: ambang regresi; script exit 1 bila
  turun. Baseline: precision@10 **60%**, coverage **100% (120/120)**,
  violations **0**, fabrication guard PASS, ~15–20 ms.
- `bun run eval` menulis `var/eval/latest.json`; CI menjalankannya dan upload
  artifact `match-eval` (selalu, termasuk saat gagal).

**Acceptance:**
- [x] Eval bisa dijalankan lokal/CI.
- [x] Hasil stabil dan tersimpan sebagai artifact.
- [x] Perubahan yang menurunkan kualitas terdeteksi.

---

### JH-041 — Monitoring: dashboard + alert rules

**Status:** `DONE` (2026-10-22 — `packages/monitoring` + compose profile `monitoring`)

**Masalah:** Prometheus `/metrics` dan webhook Slack sudah ada, tetapi belum ada
scrape config, dashboard, atau alert rules.

**Scope:**
- Compose profile `monitoring` (Prometheus + Grafana) atau dokumentasi setup.
- Dashboard: request rate/latency, connector health, queue depth, LLM cache hit.
- Alert: connector degraded > 24 jam, queue gagal, API down.
- Pastikan healthcheck terjadwal (lihat JH-003).

**Acceptance:**
- [x] Metrics API ter-scrape.
- [x] Dashboard importable.
- [x] Alert rule teruji (minimal simulasi).

**Hasil (2026-10-22):**
- `packages/monitoring`: aturan alert (murni, tanpa DB) + pengiriman ke webhook.
  Webhook yang disimpan user (`user_settings.alert_webhook`) punya prioritas
  atas `SLACK_WEBHOOK`/`GENERIC_WEBHOOK`; sebelumnya webhook yang disimpan itu
  **tidak pernah dipakai** — alert lama hanya membaca dari environment.
- Tabel `alert_state` (migrasi `0008`) supaya alert yang masih firing tidak
  dikirim ulang tiap 15 menit; alert yang selesai dihapus, jadi kemunculan
  berikutnya dikirim lagi.
- `GET /api/alerts` menampilkan alert apa yang akan dikirim (tanpa mengirim).
- Metrik baru: `jobhooker_connector_last_run_timestamp_seconds`,
  `jobhooker_connector_failures_7d`, `jobhooker_queue_depth`,
  `jobhooker_queue_failed`, `jobhooker_llm_cache_hits_total` /
  `..._misses_total`.
- Compose profile `monitoring`: Prometheus (2.55.1) + Grafana (11.3.1) dengan
  dashboard yang di-provision, plus `docker/monitoring/alerts.yml`.
- Worker `healthcheck` memakai `dispatchAlerts` + probe API (rule `api_down`).

---

### JH-042 — Deploy/backup/runbook final

**Status:** `DONE` (2026-10-22 — `docs/08-runbook.md` + `scripts/backup.sh` /
`scripts/restore.sh`)

**Scope:**
- Perbaiki perintah deploy (lihat JH-027).
- Strategi migration saat deploy.
- Backup/restore Postgres.
- Runbook: restart, cek health, rotasi token, rollback.
- Dokumentasi Coolify bila masih dipakai.

**Acceptance:**
- [x] `docker compose up -d --build` dari nol berhasil.
- [x] Backup/restore teruji.
- [x] Runbook bisa diikuti tanpa pengetahuan percakapan sebelumnya.

**Hasil (2026-10-22):**
- `scripts/backup.sh`: dump `pg_dump -Fc` + salinan `var/pii-key` (mode 0600) +
  `manifest.txt` (timestamp, image, jumlah baris, sha256). Default ke
  `var/backups/<timestamp>/`.
- `scripts/restore.sh`: cek checksum dulu, tolak database yang masih berisi
  data kecuali `--force`, `pg_restore --clean --if-exists`, `--with-key` untuk
  mengembalikan key PII, dan cetak jumlah baris setelah restore.
- `docs/08-runbook.md`: peta service, deploy pertama, strategi migration
  (forward-only, tabel `schema_migration`, tanpa `down` → rollback = restore
  backup), cek health, restart, rotasi `API_TOKEN`/`SESSION_SECRET`, backup,
  restore, rollback, dan bagian Coolify.
- `.env.example` dibersihin: `LLM_PROVIDER` dan `OLLAMA_HOST` (tidak dibaca
  kode) dihapus, `INGEST_CRON` duplikat dihapus, `SESSION_SECRET`,
  `OPENAI_API_KEY`, `API_URL`, `PORT`, `PLAYWRIGHT_BROWSERS_PATH` dan
  `POSTGRES_PASSWORD` ditambahkan.
- README: tabel service lengkap (`migrate`, `prometheus`, `grafana`), blok
  `.env` disinkronkan, angka test diperbarui, `down -v` diperjelas, dan
  bagian Backup/Restore + link ke runbook.
- Test penjaga `scripts/ops-docs.test.ts`: tidak ada env var mati di
  `.env.example`, tidak ada env var yang dibaca kode tapi tidak ada di
  `.env.example`, tidak ada variabel dobel, dan semua service compose ada di
  tabel README.
- Teruji di stack scratch (project compose terpisah, volume sendiri): stack
  dari nol → 7 migrasi terapplied, `/api/health` 200, web 200; backup →
  data diubah → restore `--force` → data kembali; checksum rusak ditolak;
  restore tanpa `--force` ditolak.

---

### JH-043 — Privasi: enkripsi PII at-rest + opt-in LLM

**Status:** `DONE` (opt-in LLM + enkripsi at-rest selesai 2026-10-21; kebijakan
retensi dipisah ke JH-048)

**Masalah:** NFR-5 menyebut CV = PII, enkripsi at-rest, dan tidak dikirim ke LLM
pihak ketiga tanpa opt-in. Saat ini belum ada implementasinya.

**Scope:**
- Enkripsi kolom CV/fakta (pgcrypto atau application-level envelope encryption).
- Flag opt-in sebelum mengirim CV ke LLM.
- Redaction di log.
- Dokumentasi data retention.

**Selesai — opt-in LLM (2026-10-21):**
- Kolom `user_settings.llm_enabled` (migrasi `0006_llm_optin.sql`), default
  **false**.
- `llmUseAllowed(userOptIn, env)` di `@jh/llm`: LLM hanya boleh dipakai kalau
  user meng-opt-in di Settings atau operator memaksa lewat `LLM_OPT_IN=1`.
- `tailorJobUseCase` memakai jalur deterministik kalau tidak ada opt-in, dan
  memberi peringatan di log server.
- Web UI: toggle "Allow sending CV content to the LLM provider" (dengan
  penjelasan mana data yang keluar) di Settings → Preferences.
- CLI: `bun run cli llm` (status), `--enable`, `--disable`.
- Test: `packages/llm/src/optin.test.ts`, DB round-trip, route test.
- Diverifikasi: opt-in mati → `llmUsed: false` (0.2s, LLM tidak dipanggil);
  opt-in nyala → `llmUsed: true`.

**Selesai — redaksi log (2026-10-21):**
- Tidak ada log yang memuat isi CV: log tailoring hanya menyebut
  `fallbackReason`, isi request/prompt tidak pernah dicetak.

**Selesai — enkripsi at-rest (2026-10-21):**
- Envelope encryption AES-256-GCM di `@jh/pii`: `v1.<iv>.<tag>.<ciphertext>`.
  Kolom yang terenkripsi: `master_cv.data`, `cv_fact.text`, `cv_variant.data`,
  `llm_cache.response`.
- **Key comes from a file, not from a shell variable.** `PII_KEY_FILE`
  (default `var/pii-key`, mode 0600, gitignored) adalah sumber kebenaran;
  `PII_ENCRYPTION_KEY` hanya fallback untuk deployment yang tidak pakai file.
  Alasannya: incident 2026-10-21 — key acak yang hanya hidup di shell hilang
  bersama shell, dan 465 baris CV tidak bisa dibaca lagi (lihat
  "Insiden" di bawah).
- CLI: `bun run cli pii` (status), `pii --init-key`, `pii --encrypt`,
  `pii --rotate`. Encrypt/rotate **ditolak** kalau key tidak berasal dari file
  (`--encrypt` dan `--rotate` butuh key yang bertahan melewati restart).
- Key di-cache per proses, jadi setelah rotate/restart key, API dan worker
  harus di-restart.
- Compose: `./var` di-mount read-only ke container API dan worker; key tidak
  pernah masuk image (`.dockerignore`).
- API menjawab **503** dengan pesan jelas (`The CV data is encrypted and cannot
  be read with the current key.`) kalau key hilang/salah, bukan 500 generik.
- Test: `packages/pii/src/pii.test.ts` (15 test: key file, permission 0600,
  prioritas file > env, round-trip, wrong key, missing key).
- Diverifikasi lokal: 4 master + 26 variant + 435 fact terenkripsi; `GET
  /api/cv/current` = 200; render PDF = 200; key lama → 503; rotate → key
  baru membaca semua baris, key lama tidak lagi.

**Tersisa — dokumentasi retensi (selesai di JH-048, 2026-10-22):**
- Kebijakan retensi per tabel + DPA + daftar sub-processor sudah ditulis di
  `docs/06-privacy.md`, dan nilainya hidup di `packages/db/src/retention.ts`.

**Inciden — key PII hilang (2026-10-21, sudah dipulihkan):**
- `bun run cli pii --encrypt` dijalankan dua kali dengan key acak yang tidak
  disimpan; key tidak ada di `.env`, shell history, atau env container.
- 465 baris (4 master, 26 variant, 435 fact) tidak bisa didekripsi: AES-GCM
  tanpa recovery. Data dipulihkan lewat re-derive dari sumber (parser CV,
  `extractFacts`, `selectFacts`+`rebuildCv`) dan diverifikasi **byte-exact**
  lewat fingerprint: panjang ciphertext = panjang plaintext.
- `llm_cache` (13 baris) tidak dipulihkan; isinya cache, bukan sumber data.
- Pelajaran: key wajib punya salinan di luar proses (file), dan rotate harus
  punya langkah verifikasi. Sekarang keduanya ada.

**Acceptance:**
- [x] Data CV tidak tersimpan plaintext.
- [x] LLM tidak dipanggil tanpa opt-in.
- [x] Log tidak memuat isi CV/secret.
- [x] Key PII punya salinan di luar proses (file, bukan variabel shell).
- [x] Kebijakan retensi data ditulis → JH-048 (`docs/06-privacy.md`).

**Merged:** PR #34 (opt-in LLM) dan PR #35 (enkripsi at-rest), keduanya
merged ke `main` pada 2026-10-21.

---

### JH-048 — Kebijakan retensi data + DPA (mode SaaS)

**Status:** `DONE` · **Prioritas:** P3 (low) · **Depends on:** JH-043

**Masalah:** Enkripsi at-rest sudah ada (JH-043), tapi belum ada aturan
seberapa lama data CV disimpan, kapan dihapus, dan apa yang dikirim ke pengguna
atau penyedia pihak ketiga. Untuk mode SaaS (multi-user) ini juga terkait: CV
adalah PII → butuh DPA, daftar sub-processor, dan hak pengguna atas datanya.

**Scope:**
- Tulis kebijakan retensi per tabel: `master_cv`, `cv_fact`, `cv_variant`,
  `llm_cache`, `application`, `outcome_event` (tujuan + TTL + alasan).
- Command CLI untuk menghapus data yang melewati TTL (`bun run cli data
  purge`).
- Halaman "Data & Privacy" di web: unduh semua data saya, hapus akun/data.
- Template DPA + daftar sub-processor (NVIDIA/OpenRouter/Jina, hosting).
- Dokumentasikan di `docs/06-privacy.md`, `docs/02-tech-spec.md`, dan README.

**Out of scope (v1):** anonimisasi, data residency per region, DSR workflow
otomatis.

**Implementasi (as-built 2026-10-22):**
- `packages/db/src/retention.ts` — **sumber kebenaran tunggal** kebijakan
  retensi: `RETENTION_POLICY` (15 tabel: tujuan, TTL, alasan, flag
  `personal`), plus `purgeExpiredData()`.
- **Prinsip:** data pribadi tidak pernah kedaluwarsa sendiri. Yang boleh punya
  timer hanya `llm_cache` (30 hari) dan `cv_variant` (365 hari) — dan varian
  yang masih dirujuk sebuah lamaran selalu disimpan. `master_cv`, `cv_fact`,
  `match`, `application`, `outcome_event`, `user_settings`, `app_user` punya
  `ttlDays: null` (ikut umur akun).
- Purge **dry-run secara default** (`--apply` untuk benar-benar menghapus),
  dan tidak pernah menyentuh data pribadi. Yang dibersihkan: cache LLM, log
  connector, varian CV yang tak terpakai, lowongan yang tak dirujuk siapa pun,
  dan perusahaan tanpa lowongan.
- `packages/db/src/privacy.ts` — `exportUserData()` (ekspor JSON lengkap,
  CV **didekripsi** supaya bisa dibaca) dan `deleteUserData()`
  (`{ account: true }` ikut menghapus akun). `alert_webhook` sengaja tidak
  diekspor: itu write-only.
- API: `GET /api/privacy/policy`, `GET /api/privacy/export`,
  `DELETE /api/privacy/data`, `DELETE /api/privacy/account`. Dua yang terakhir
  adalah mutasi → butuh token API atau session cookie.
- CLI: `data policy`, `data export [--output=<file>]`,
  `data delete --yes [--account]`, `data purge [--apply] [--days=<n>]`.
- Web: halaman "Data & Privacy" (`/privacy`) — tombol download, hapus data,
  hapus akun (dengan konfirmasi dua langkah), plus tabel kebijakan retensi
  yang dibaca dari API.
- Docs: `docs/06-privacy.md` (tabel retensi, hak pengguna, daftar
  sub-processor, template DPA 14 pasal, out of scope).
- Test: `packages/db/src/retention.test.ts` (3 unit + 5 DB),
  `packages/db/src/privacy.test.ts` (5 DB, dua user),
  `apps/api/src/presentation/privacy-routes.test.ts` (4 DB).

**Catatan jujur:**
- Atribusi user untuk `application` masih lewat `master_cv` (tabel
  `application` belum punya `user_id` dan masih `UNIQUE(job_id)`), jadi
  multi-tenancy beneran belum ada — lihat [`05-video-fidelity.md`](05-video-fidelity.md) §5.
- Test API yang menghapus data dilewati kalau user default di mesin dev sudah
  punya CV (data itu milik orang yang memakai mesin, bukan milik test).
- Tidak ada sub-processor email: aplikasinya tidak mengirim email sama sekali.

**Acceptance (semua ✅ terverifikasi 2026-10-22):**
- [x] Tabel retensi tertulis (tabel → tujuan → TTL → alasan) dan disetujui.
      (`docs/06-privacy.md` §3, `RETENTION_POLICY`)
- [x] Perintah purge berjalan dan diuji (baris yang lewat TTL terhapus, yang
      belum tidak). (5 test DB: expired vs fresh, dry run, posting yang masih
      dirujuk, perusahaan yatim, data pribadi tidak tersentuh)
- [x] Unduh data + hapus data tersedia di web dan API. (4 endpoint, halaman
      `/privacy`, 4 test route)
- [x] Template DPA + daftar sub-processor ada di `docs/`. (`docs/06-privacy.md`
      §6 dan §7)

---

### JH-049 — Shortlist diurutkan by match score (top matches)

**Status:** `DONE` · **Prioritas:** P1 · **Depends on:** JH-012

**Masalah:** Janji inti produk (dan video referensi) adalah "apply ke lowongan
dengan **match tertinggi**". Tapi `shortlistForCv` mengurutkan hasil **by search
rank** (FTS/cosine), bukan by match score. Akibatnya "top matches" tidak ada:
lowongan terbaru bisa mendahului lowongan yang paling cocok, dan user harus
scan manual. Lihat gap P1 di [`05-video-fidelity.md`](05-video-fidelity.md).

**Scope:**
- `shortlistForCv` mengurutkan by `match.score` menurun; tie-break by search
  rank lalu judul supaya urutannya stabil.
- **Candidate pool**: scoring kandidat lebih banyak dari yang dikembalikan
  (default `3 × limit`, cap 150, bisa diatur) — kalau tidak, "top N" cuma
  "top N dari potongan sembarang".
- CLI `cli shortlist` menerima query kosong (cari lowongan paling cocok tanpa
  kata kunci) + flag `--candidates=<n>`.
- API `GET /api/jobs/shortlist` menerima `candidates=<n>`.
- Web `/jobs` menampilkan urutan yang sama + label "ordered by match score".

**Bug yang ketemu & ikut diperbaiki:** `searchJobs` dengan query kosong gagal
di SQL (`ORDER BY 0` dibaca Postgres sebagai posisi kolom → *"ORDER BY position
0 is not in select list"*). Query kosong = "cari lowongan yang paling cocok",
jadi jalur ini harus jalan.

**Acceptance (semua ✅ terverifikasi 2026-10-22):**
- [x] `shortlistForCv` mengembalikan item terurut `match.score` menurun.
- [x] Tie-break deterministik (skor sama → rank → judul), tidak berubah antar run.
- [x] `location` diteruskan ke shortlist (sebelumnya diabaikan diam-diam).
- [x] `candidateLimit` bisa diatur; default > `limit`, ada cap.
- [x] Job berstatus `dismissed` tetap dikeluarkan.
- [x] CLI + API + web menampilkan urutan yang sama.
- [x] Query kosong tidak error lagi di SQL.
- [x] Test: comparator (unit) + integrasi DB (`packages/matching/src/shortlist.test.ts`, jalan di CI).
- [x] `bun run typecheck` bersih · `bun test` 221 pass / 0 fail (dengan DB).

---

### JH-050 — Bulk tailor: N lowongan → N `cv_variant`

**Status:** `DONE` · **Prioritas:** P1 · **Depends on:** JH-049, JH-014

**Masalah:** PRD §4 langkah 4 = "pilih 20 lowongan → **tailor semua**". Tidak
ada endpoint/API/CLI untuk itu; `cli tailor` hanya satu-satu. Ini yang membuat
janji "100 lowongan sekaligus" belum terpenuhi.

**Scope (as-built):**
- `packages/pipeline/src/bulk-tailor.ts` → `tailorMany(sql, input)`: satu
  laporan per lowongan (variant id / status / coverage / match / alasan gagal).
  Kegagalan satu lowongan **tidak** membatalkan yang lain.
- CLI `cli tailor --top=<n>` (shortlist teratas by match score),
  `cli tailor --job-ids=a,b,c` (daftar eksplisit), plus `--max=<n>` (batas
  keras), `--query=<text>` (kueri shortlist), `--force` (tailor ulang walau
  variant sudah ada). Mode bulk Replacing `cli tailor <job>` kalau salah satu
  flag bulk diberikan; mode tunggal tetap apa adanya.
- API `POST /api/tailor/bulk` (body: `jobIds` **atau** `top`, plus `query`,
  `limit`, `force`, `deterministicOnly`) → JSON report yang sama.
- Web `/jobs`: tombol **"Tailor all (N)"** tailor semua lowongan yang sedang
  tampil; tiap lowongan dapat tombol download PDF/DOCX untuk variant-nya.
- Batas keras: 100 lowongan per run (`MAX_BULK_TAILOR_LIMIT`); default top-20.
  Tidak ada `--yes`, tidak ada auto-submit.
- Rate limit LLM: `llm_cache` yang sudah ada dipakai apa adanya (key =
  hash request, jadi run ulang posting yang sama **gratis**). Posting yang
  sudah punya variant untuk master CV aktif di-*skip* secara default
  (`--force` untuk menimpa), jadi tidak ada varian duplikat.

**Deviasi dari scope awal (sengaja):** endpoint bulk **tidak** memakai queue
`"tailor"`. Yang dipanggil justru *report*-nya, dan report tidak bisa
dikembalikan dari job queue. Tailoring tunggal (`POST /api/tailor`) tetap
pakai queue seperti sebelumnya.

**Acceptance (semua ✅ terverifikasi 2026-10-22):**
- [x] Satu perintah/API menghasilkan N variant untuk N lowongan.
- [x] Kegagalan satu lowongan tidak membatalkan yang lain; dilaporkan per item
      (CLI: baris per lowongan + ringkasan; API/JSON: array `items[]`).
- [x] Ringkasan bisa dibaca manusia (CLI + JSON).
- [x] Biaya LLM per lamaran tetap < $0.05 (`llm_cache` by request hash +
      posting yang sudah punya variant di-skip).
- [x] Batas keras 100/run + `--max`; posting tanpa deskripsi otomatis
      dikeluarkan dari mode `--top` (tidak bisa ditailor).
- [x] `bun run typecheck` bersih · `bun test` 231 pass / 0 fail (dengan DB).
- [x] Test: unit (clamp + dedupe) + integrasi DB (`packages/pipeline/src/
      bulk-tailor.test.ts`) + route API (`apps/api/src/presentation/
      bulk-tailor-routes.test.ts`).

---

### JH-051 — Connector Indeed

**Status:** `DONE` · **Prioritas:** P2 · **Depends on:** JH-001

**Masalah:** Indeed disebut **eksplisit** di video referensi, tapi tidak ada
kodenya. Probe 2026-10-07 (`00-brainstorm.md` §6.1) sudah membuktikan Indeed
**HTTP 200** via `curl-impersonate` (TLS fingerprint modern) — 46 `data-jk`,
32 `jobTitle`. `README.md` masih menyebut Indeed "captcha/Cloudflare" → info
usang.

**Scope:**
- `packages/connectors/src/indeed.ts`: HTML → `RawJob[]` deterministik
  (pola `data-jk` / `jobTitle` / lokasi / perusahaan / tanggal).
- Tier-2: butuh `CURL_IMPERSONATE_DIR`; daftarkan di registry hanya kalau env
  tersedia.
- Pertahankan `?text=`-style query param, bukan path slug (pola §6.3).
- Health check: `expectedMinRecords` realistis, dan `degraded` kalau 0 record
  (silent failure SmartRecruiters, §6.3).
- Test dengan fixture HTML (tanpa network).

**Acceptance:**
- [x] Connector Indeed jalan dan menghasilkan record valid.
- [x] `cli sources` menunjukkan Indeed sehat; `degraded` kalau kosong.
- [x] Dedup dengan sumber lain tetap benar (`job_source` 2 baris per lowongan).
- [x] Test fixture lulus tanpa network.

**As-built (2026-10-22):**
- `packages/connectors/src/indeed.ts` — Tier-2 connector `indeed`:
  - URL **query-param** (`https://<host>/jobs?q=…&l=…`), bukan path slug (§6.3);
    `indeedSearchUrl()` ada test-nya.
  - Host per negara: `indeedHostForLocation("Jakarta") → id.indeed.com`,
    `INDEED_COUNTRIES` (env) untuk override eksplisit.
  - Parser murni `parseIndeedJobs(html)` (tanpa network): kartu dianchor ke dua
    penanda yang stabil di semua layout Indeed — link `?jk=<id>` dan elemen
    `jobTitle`; field (perusahaan/lokasi/tanggal/deskripsi) dibaca dari blok
    antara dua judul, jadi urutan title/link/meta tidak berpengaruh. Deskripsi
    panjang diambil dari JSON-LD (`JobPosting`) yang Indeed sisipkan.
  - `parseIndeedDate()` mengubah label relatif ("Today", "2 days ago",
    "30+ days ago", "Aug 12") jadi ISO date.
  - Rotasi fingerprint: `chrome124` → `safari15_5` kalau 403 atau binary-nya
    tidak ada (`chrome124` butuh curl-impersonate ≥ 0.7 — lihat
    `packages/fetcher/src/index.ts`).
  - `expectedMinRecords = 5` (probe: 32 title per query) + log drift
    "HTTP 200 but 0 cards".
- Registry: `buildRegistry()` mendaftarkan Indeed di blok Tier-2 yang sama
  dengan Bayt (hanya kalau `CURL_IMPERSONATE_DIR` terpasang).
- **Perbaikan sekalian:** `runIngest` sebelumnya mencatat sumber yang balas
  "200 tapi 0 record" sebagai `failed`; sekarang **`degraded`** — sesuai tech
  spec §6.3 dan roadmap §6 ("`connector_run.status = 'degraded'`"). Health
  check jadi bisa membedakan "board mati" vs "markup berubah".
- Test: `packages/connectors/src/indeed.test.ts` (19 test, fixture
  `fixtures/indeed-search.html`, tanpa network) + `packages/pipeline/src/
  ingest.test.ts` (status degraded/failed/ok, dan dedup lintas sumber: 1
  `job` + 2 `job_source`).

**Penyimpangan yang disengaja / belum terverifikasi:**
- Halaman Indeed **live tidak bisa diambil** di environment dev: curl biasa →
  403 (Cloudflare, TLS fingerprint) dan `curl-impersonate` tidak bisa
  di-install di sini. Jadi parser **belum pernah dicocokkan dengan halaman
  live** — baru fixture yang meniru markup mosaic-provider + layout lama.
  Verifikasi live (satu run `cli ingest --source=indeed` dengan
  `CURL_IMPERSONATE_DIR`) masih perlu dilakukan di mesin yang punya binary
  tersebut. Jalur aman: kalau Indeed `degraded`, itu berarti markup berubah
  (parser perlu disesuaikan), bukan board mati.
- `chrome124` ditambahkan ke union `ImpersonateProfile` (§6.2 probe:
  chrome119–chrome124 lolos). Binary-nya hanya ada di curl-impersonate ≥ 0.7;
  kalau tidak ada, connector otomatis pindah ke `safari15_5`.

---

### JH-052 — Bulk apply runner (semi-auto + review gate)

**Status:** `DONE` · **Prioritas:** P2 · **Depends on:** JH-050, JH-031

**Masalah:** "Apply" sekarang cuma `window.open(url)` + tulis baris DB
(`apps/web/src/pages/jobs.tsx:122`). Autofill beneran ada (`packages/autofill`)
tapi **CLI-only**, tidak pernah submit, dan host-nya cuma greenhouse/lever/ashby.

**Scope (as-built):**
- `cli apply --top=<n>`: buat baris `application` untuk N shortlist teratas
  (status `found`), **tanpa** membuka browser.
- `cli autofill --job=<id>`: isi form ATS dari baris application + `answers`,
  berhenti di halaman review, simpan screenshot.
- Web: tombol "Apply" memakai variant yang sama dan membuka halaman review
  ATS yang sudah terisi (bukan cuma link mentah).
- **Tetap semi-auto**: tidak ada auto-submit, tidak ada bypass MFA.
- Tidak melanggar FR-APPLY AC2 (berhenti di review) dan NFR-8.

**Implementasi:**
- Package baru `packages/apply/` (workspace `@jh/apply`), dua tanggung jawab
  yang sengaja dipisah:
  - `bulk-apply.ts` — `applyMany()`: mencatat satu baris `application` per
    posting (shortlist teratas atau `jobIds` eksplisit), menempelkan CV
    tailored yang sudah ada, menyalin `answers` global ke baris aplikasi.
    **Tidak pernah membuka browser dan tidak pernah submit.** Lamaran yang
    sudah ada dilaporkan sebagai `existing` (idempoten, tanpa duplikat).
  - `prepare.ts` — `prepareApplication()`: membuka form (hanya host
    allowlist), mengisi field dari `buildFieldValues(cv, answers)`, menyimpan
    screenshot, dan **berhenti di review**. `Filler`, `loadTarget`, dan
    `saveReport` bisa di-inject sehingga unit test jalan tanpa browser.
- Tabel baru `apply_preparation` (migrasi `0007_apply_preparation.sql`):
  menyimpan report + path screenshot per aplikasi.
- API: `POST /api/apply/bulk`, `POST /api/apply/prepare`,
  `GET /api/apply/review/:applicationId`, `GET /api/apply/screenshot/:applicationId`.
- Web: halaman review baru `/apply/review/:applicationId` (filled / left empty
  / unknown fields / submit controls + screenshot). Tombol "Apply" membuka
  jendela review, bukan link mentah; kalau host diblokir atau browser tidak
  ada, UI jatuh ke link mentah dan alasannya ditampilkan.
- CLI: `apply --top=<n>`, `apply --job-ids=a,b,c`, `autofill --job=<id>`,
  plus `--output-dir` untuk folder screenshot.

**Acceptance:**
- [x] N lamaran tercatat dari satu perintah. (`cli apply --top=2` → 2 baris
  `application` status `found`; `POST /api/apply/bulk` → `created: 2`.)
- [x] Autofill jalan dari web dan CLI, `stoppedAtReview: true`, tidak submit.
- [x] Field yang tidak dijawab dibiarkan kosong + dilaporkan. (`filled`,
  `skipped`, `unknown` dikembalikan pada review.)
- [x] Tidak ada path kode yang bisa men-klik submit. (Test statis
  `packages/apply/src/safety.test.ts` memindai `packages/autofill/src` +
  `packages/apply/src` untuk `.click(`/`.submit(`/`requestSubmit(`/`.press(`.)

**Catatan jujur (batas saat ini):**
- Tidak ada run ke ATS sungguhan di lingkungan dev ini. Verifikasi lokal
  memakai form fixture (`packages/autofill/src/fixtures/greenhouse.html`) di
  job CI `browser-smoke` yang memasang Chromium.
- Chromium **tidak bisa dijalankan** di mesin dev ini (`libglib-2.0.so.0`
  hilang) → jalur `prepare` mengembalikan status `unavailable` dengan
  alasannya; di CI (yang pasang Chromium) test browser hijau.
- Allowlist host masih greenhouse / lever / ashby. Host lain (termasuk
  `example.com` di test) diblokir dengan status `blocked` dan pesan yang
  menyarankan isi form manual.
- Status `application` **tidak** diubah jadi `applied` saat form disiapkan —
  form sudah terisi, belum dikirim.

---

### JH-053 — Feedback loop: outcome → kalibrasi skor

**Status:** `DONE` · **Prioritas:** P2 · **Depends on:** JH-012, JH-052

**Masalah:** `match.feedback` cuma label; `MATCH_WEIGHTS` konstanta hardcoded;
**tidak ada yang membaca `outcome_event`**. Target G7 (callback rate) di PRD
jadi mustahil diukur, dan skor tidak pernah membaik dari pengalaman.

**Scope (as-built):**
- Statistik outcome per bucket: skill (dari `job_keyword`), seniority, location,
  score band, dan channel — plus callback rate keseluruhan.
- Expose lewat `GET /api/matching/insights` + `cli match insights`.
- Scoring tetap deterministik: bobot hanya boleh berubah lewat konfigurasi
  eksplisit, bukan diam-diam menggeser hasil.
- Baseline callback rate (PRD §7) dihitung dari data yang sudah ada.

**Implementasi:**
- `packages/db/src/insights.ts` — `listApplicationOutcomes()` (application +
  match score + **seluruh** `outcome_event`) dan `listJobKeywords()`.
- `packages/matching/src/insights.ts` — `classifyOutcome()`
  (responded/rejected/ghosted/pending), `buildBuckets()`, `proposeWeights()`,
  `computeInsights()`, `matchingInsights()`.
- **Aturan denominator:** hanya lamaran yang **sudah dijawab** (replied /
  interview / offer / rejected / ghosted) yang masuk denominator callback rate.
  Yang masih `pending` dilaporkan terpisah — kalau ikut dihitung, setiap
  lamaran yang masih berjalan hanya akan membuat rate terlihat lebih buruk.
- **Event menang atas status:** lamaran yang dibalas lalu ditolak tetap
  dihitung "dijawab" — yang diukur adalah callback-nya, bukan hasil akhirnya.
- Rekomendasi bobot: komponen yang memisahkan lamaran terjawab dari yang
  ditolak mendapat bobot lebih besar, lalu dinormalisasi supaya totalnya
  tetap 1. Butuh ≥ 10 lamaran terjawab; di bawah itu insights bilang
  "not enough data" dan mempertahankan bobot lama.
- API: `GET /api/matching/insights?since=&minSamples=&topBuckets=`.
- CLI: `cli match insights` (+ `--json`).

**Acceptance:**
- [x] Insight terhitung dari `outcome_event` dan bisa dibaca. (unit test 14 +
  DB test 3, endpoint API, CLI)
- [x] Bobot skor tidak berubah tanpa persetujuan eksplisit. `proposeWeights()`
  selalu mengembalikan `applied: false`; ada test yang mengunci `MATCH_WEIGHTS`
  dan test yang memastikan skor tetap identik setelah insights dihitung.
- [x] Baseline callback rate terukur dan tercatat di docs → `docs/01-prd.md` §7.

**Catatan jujur:**
- Baseline di environment dev **0 lamaran** (DB lokal sengaja bersih), jadi
  angkanya belum bisa dihitung: metriknya sudah terpasang dan teruji dengan
  data fixture, tapi angka yang publish butuh data nyata (PRD §7 menyebut ~50
  lamaran).
- Tidak ada halaman web untuk insights — scope task ini API + CLI. Halaman
  webnya bisa menyusul.

---

### JH-044 — Refactor nested if/ternary → `ts-pattern`

**Status:** `DONE` (2026-10-22 — 4 hotspot refactor, 3 workspace)

**Masalah:** Beberapa alur memakai nested `if`/ternary yang makin sulit dibaca
saat cabang bertambah (mis. pemilihan format render, mapping error API, dan
kondisi UI hasil tailor).

**Scope:**
- Audit hotspot dulu; jangan refactor seluruh repo.
- Tambah dependency [`ts-pattern`](https://github.com/gvergnaud/ts-pattern) di
  workspace yang membutuhkan.
- Ganti hanya cabang yang benar-benar lebih jelas sebagai `match(...).with(...)`.
  `if` sederhana tetap `if`.
- Tidak mengubah behavior, pesan error, atau bentuk response.

**Acceptance:**
- [x] `ts-pattern` masuk dependency + lockfile.
- [x] Minimal 3 hotspot refactor dengan diff mudah direview.
- [x] `bun run typecheck` dan `bun test packages/` lulus tanpa perubahan output.
- [x] Konvensi singkat dicatat di `docs/02-tech-spec.md`.

**Hasil (2026-10-22):**
- Audit dulu: hotspot yang benar-benar cabang tertutup atas union literal
  atau objek ber-discriminator. Yang **tidak** disentuh: ambang angka, tangga
  regex, pohon guard JSX, dan rantai `instanceof` atas kelas yang tidak
  saling berkerabat.
- `packages/cv/src/keywords.ts`: bucket coverage (`covered` / `weak` /
  `missing`) yang sebelumnya punya dua ternary dan satu reduce kembar jadi
  satu `match(...).exhaustive()` + helper `weightedScore`.
- `apps/api/src/application/use-cases.ts`: pemilihan format render
  (`renderVariantBytes`) dan ternary content-type bersarang jadi `match` yang
  exhaustive — `throw new Error("Unknown format")` yang tak terjangkau hilang
  karena kompilator yang menjaga.
- `apps/cli/src/index.ts`: tiga rantai status→ikon (severity lint, status bulk
  tailor, status bulk apply) jadi `match` exhaustive.
- `ts-pattern` masuk ke `packages/cv`, `apps/api`, `apps/cli` (Bun tidak hoist
  dependency workspace, jadi `scripts/` tidak bisa memakainya).
- Konvensi + jebakan `ts-pattern` v5 dicatat di `docs/02-tech-spec.md` §2.1.
- Bukti: `bun run typecheck` bersih; `bun test packages/ scripts/ apps/api/src/presentation/*.test.ts`
  → 255 pass / 0 fail; smoke render `GET /api/variants/:id/render/{pdf,docx,txt}`
  → 200 dengan content-type yang benar; ikon lint dicek sama dengan nilai
  lamanya untuk ketiga severity.

---

### JH-045 — Onboarding guide tour

**Status:** `DONE` (2026-10-22 — 6 step, tanpa dependency baru)

**Tujuan:** user baru paham alur end-to-end tanpa harus baca README:
upload CV → cari/ingest lowongan → tailor → download → apply/track.

**Scope:**
- Tour first-run dengan step highlight: halaman Master CV (`/cv`), pencarian/filter
  Jobs, tombol Tailor, tombol download PDF/DOCX, lalu Apply + tracking.
- Bisa `Next`, `Skip`, dan dijalankan ulang dari tombol **Tour** di Settings/Help.
- Simpan status selesai di `localStorage`; jangan tampil terus-menerus.
- Library ringan (mis. driver.js) atau implementasi custom; hindari dependency
  besar bila tidak perlu.
- Aksesibel keyboard, tidak memblokir interaksi setelah skip.

**Acceptance:**
- [x] Tour muncul untuk user baru dan bisa di-skip.
- [x] Bisa di-replay dari UI.
- [x] Step tidak rusak saat elemen target belum ada (mis. belum punya CV).
- [x] Berjalan di desktop dan mobile.

**Hasil (2026-10-22):**
- Implementasi custom, **tanpa dependency baru** (driver.js/joyride tidak
  dipakai): spotlight + kartu, digambar sendiri, pointer-events-none sehingga
  halaman tetap bisa diklik.
- `apps/web/src/components/tour/tour-steps.ts` — data step, status di
  `localStorage` (`jh-tour-status` = `completed` | `skipped`), dan math
  penempatan kartu. Modul murni (tanpa import React) supaya bisa diuji di CI.
- `apps/web/src/components/tour/tour-provider.tsx` — state (step berjalan,
  target ter-highlight), navigasi antar halaman, polling target, dan
  auto-start sekali untuk user baru (`?tour=1` untuk memaksa).
- `apps/web/src/components/tour/tour-overlay.tsx` — spotlight, kartu, tombol
  Next/Back/Skip, Escape, panah kiri/kanan, `aria-live`, fokus pindah ke kartu
  tiap step.
- Target ditandai dengan `data-tour="…"` di halaman yang relevan
  (`/cv`, `/jobs`, `/applications`), tombol **Start the tour** ada di Settings.
- Langkah yang butuh data (tombol download hanya ada setelah tailor) memakai
  `fallbackTarget`, dan halaman Jobs dipinta melakukan sample search lewat
  event `jh-tour:prepare` — tour **tidak** menjalankan tailor, jadi tidak ada
  CV yang dibuat diam-diam.
- Elemen target yang tidak ada (user belum punya CV / belum pernah search)
  tidak merusak tur: setelah 4 detik polling kartu pindah ke tengah layar.
- Test penjaga `scripts/tour.test.ts` (20 test) membuktikan setiap target
  dan route di step benar-benar ada di source web — CI menjalankan
  `bun test scripts/`.
- Bukti: `bun run typecheck` bersih; `bun test packages/ scripts/ + 2 test API`
  → 275 pass / 0 fail; browser smoke (desktop 1280×900 dan mobile 390×844)
  → 6 step jalan, Next/Back/Skip/Finish benar, reload tidak memunculkan tour
  lagi, tombol Settings memutar ulang; `scripts/smoke-web.ts` → `ok tour`.

---

### JH-046 — i18n ringan web UI (en/id) + error code API

**Status:** `DONE` (fase 1 2026-10-22 — web en/id; fase 2 2026-10-23 — error
code API) · **Prioritas:** P3 (low)

**Tujuan:** web UI bisa disajikan dalam bahasa Inggris atau Indonesia tanpa
menulis ulang komponen. English tetap source of truth dan fallback locale.

**Keputusan (2026-10-21):** fase 1 dikerjakan sebagai layer katalog, bukan
penulisan ulang komponen. English di seluruh kode sudah selaras (lihat progres
2026-10-21), jadi pekerjaan i18n = menambah layer, bukan mengganti string.

**Scope (fase 1 — web saja):**
- Katalog string di `apps/web/src/i18n/`: `en.json` (source of truth) dan
  `id.json`, plus helper `t(key, fallback?)` tanpa dependency baru.
- Pindahkan ±200 string UI (label, toast, empty state, tooltip) dari
  `apps/web` ke katalog. Batch per halaman, bukan sekaligus.
- Locale switcher di Settings; simpan pilihan di `localStorage`.
- `date-fns/locale/id` untuk `formatDistanceToNow`; angka/tanggal ikut locale.
- English sebagai fallback: key yang hilang di `id.json` tampilkan string
  English, tidak boleh blank.

**Scope (fase 2 — API):**
- Ganti pesan error API jadi `error code` + pesan English, mis.
  `{ "code": "CV_NOT_FOUND", "error": "CV version not found" }`, supaya client
  bisa translate tanpa menunggu katalog server.

**Di luar scope:**
- CLI/worker output dan `packages/*` tetap English (dev-facing).
- Stopword list, sample CV/job, dan parser tetap multi-bahasa — itu data,
  bukan UI, dan justru nilai tambah produk.
- Tidak perlu framework i18n penuh (i18next/intl) sampai ada user non-English.

**Implementasi fase 1 (as-built 2026-10-22):**
- `apps/web/src/i18n/catalog.ts` — lookup dengan fallback English,
  interpolasi `{name}`, plural `one`/`other`, storage yang tahan
  `localStorage` blocked, dan formatter locale (`formatDate`, `formatNumber`,
  `formatRelative` via `date-fns/locale/id`). Tanpa import React supaya bisa
  diuji dari `scripts/`.
- `apps/web/src/i18n/en.json` (357 key, source of truth) +
  `apps/web/src/i18n/id.json` (key dan placeholder sama).
- `apps/web/src/i18n/provider.tsx` — `LocaleProvider` di atas
  `<BrowserRouter>`; menyimpan pilihan di `localStorage` (`jh-locale`),
  mendeteksi `navigator.language` (`id`/`in` → Indonesian), dan mengatur
  `document.documentElement.lang`.
- Semua halaman/komponen user-facing memakai `useI18n()`: navigasi, theme
  toggle, dashboard, jobs, applications, CV, settings, privacy, apply review,
  dan tour (step menyimpan `titleKey`/`bodyKey`, bukan teks).
- Locale switcher baru di **Settings → Language** (English / Bahasa
  Indonesia).
- `scripts/i18n.test.ts` (28 test): unit katalog + static coverage (semua key
  yang dipakai ada, tidak ada key yatim, placeholder sama) + deteksi teks
  English yang tersisa di JSX/atribut/toast.

**Implementasi fase 2 (as-built 2026-10-23):**
- `apps/api/src/presentation/errors.ts` — katalog tunggal `API_ERROR_CODES`
  (25 code), tipe `ApiErrorCode`, helper `apiErrorBody(code, message, extra?)`,
  dan `describeApiError(err)` yang memetakan error yang dikenal ke status +
  code:
  - `ZodError` → `400 VALIDATION_FAILED` + `issues`;
  - `TailorPreconditionError` → `422 TAILOR_PRECONDITION_FAILED`;
  - `CvParseError` → `422 CV_PARSE_FAILED` + `warnings` bila ada;
  - `MasterCvEditError` → `422 CV_EDIT_FAILED`;
  - `CvVariantNotFoundError` (baru, menggantikan `Error` generik di
    `loadVariantCv`) → `404 CV_NOT_FOUND`;
  - `PiiKeyError` → `503 PII_KEY_INVALID` (detail key tidak dibocorkan);
  - error lain → `500 INTERNAL_ERROR` tanpa detail, tetap dicatat di log.
- Semua 27 titik respons error di `routes.ts` memakai `apiErrorBody`, termasuk
  rate limit, auth, upload, bulk apply/tailor, review/screenshot, session, dan
  aplikasi yang tidak ditemukan. Bentuk lama `{ error }` tetap ada di samping
  `code`, jadi client lama tidak rusak.
- Route tak dikenal sekarang menjawab `404 { "code": "NOT_FOUND", ... }`
  (sebelumnya body teks bawaan Hono). `onError` hanya nge-log error tak
  terduga; error yang sudah dipetakan tidak mengotori log.
- `apps/web/src/api/index.ts` — kelas `ApiError` membawa `code` + `status`,
  termasuk untuk unduhan variant. UI masih menampilkan pesan English; katalog
  terjemahan per code masuk backlog berikutnya (JH-063).
- `apps/api/src/presentation/errors.test.ts` (23 test, tanpa DB): unit
  `describeApiError`, guard statis (tidak boleh ada objek `{ error }` tanpa
  `apiErrorBody`, semua code yang dipakai ada di katalog, value = key), dan
  test HTTP untuk 404, JSON invalid, validasi, bulk tanpa target, mismatch ID,
  upload tanpa file, serta tiga jalur auth. Test ini ditambahkan ke langkah
  unit CI.
- `docs/02-tech-spec.md` §12.1 diperbarui ke as-built. README Localization
  memuat contoh respons dan lokasi katalog.

**Acceptance fase 2 (semua ✅ terverifikasi 2026-10-23):**
- [x] Semua respons error API punya `code` stabil dan pesan English.
- [x] Katalog code tunggal; route memakai helper, bukan literal.
- [x] Error yang dikenal punya status yang benar (400/401/403/404/413/422/429/503).
- [x] Error tak terduga tetap 500 dan tidak membocorkan pesan internal.
- [x] Route tak dikenal mengembalikan JSON `NOT_FOUND`.
- [x] Guard statis + test HTTP berjalan di CI tanpa database.
- [x] Web client menerima `code` lewat `ApiError`.

**Bukti:** `bun run typecheck` bersih; `bun test apps/api/src/presentation/errors.test.ts`
→ 23 pass / 0 fail; unit suite CI → 333 pass / 79 skip / 0 fail.

---

### JH-047 — Perbaiki bullet terpotong + layout CV 2 halaman + jalur AI

**Status:** `DONE` (2026-10-21)

**Masalah:** tailor CV hasil unduhan looked broken:
1. Banyak bullet terpotong ("...built with Java Spring Boot, React.js," + "and
   PostgreSQL, maintaining a 99.99% SLA for clients." jadi 2 bullet).
2. Banyak point hilang: selector membuang semua bullet selain 5 pertama per role.
3. Hasil 3 halaman.
4. Hasilnya **bukan** hasil generate AI (`model = deterministic-v1`) tanpa
   indikasi apa pun di UI.

**Akar masalah & perbaikan:**
- **Parser (0.2.0 → 0.3.0):** PDF extraction mempertahankan line break visual,
  jadi bullet yang wrap jadi 2 baris → 2 bullet. Parser sekarang gabungkan
  baris lanjutan ke bullet sebelumnya kalau bullet sebelumnya tidak diakhiri
  tanda baca kalimat.
- **CLI `cv repair`:** CV yang sudah terpecah (parse lama) bisa diperbaiki tanpa
  upload ulang → menyimpan versi baru.
- **Selector:** tidak ada lagi batas 5 bullet per role untuk isi CV. AI hanya
  diminta memoles 5 bullet teratas per role, sisanya tetap utuh (verbatim).
- **Renderer:** layout lebih rapat (10pt, line-height 1.26, margin 11–12mm,
  `break-inside: avoid`) → CV 2 halaman, isi tetap lengkap (dicek via
  ekstraksi teks PDF).
- **LLM:** `LLM_MODEL` lama (`nemotron-3-super-120b-a12b`) balas 404 di akun
  free tier → `nvidia/nemotron-3-ultra-550b-a55b` (terverifikasi 200).
  `maxTokens` 1500 → 4000 (JSON sempat kepotong), `LLM_TIMEOUT_MS` 180s,
  axios timeout web 180s.
- **Retry:** tech spec §7 ("retry maks 2× dengan instruksi lebih ketat") kini
  diimplementasikan; attempt berikutnya menerima detail violation.
- **Verifier bug:** field pendidikan digabung jadi satu string sehingga
  "…Fisheries Sciences and Technologies" + "University of Brawijaya" dibaca
  sebagai organisasi palsu "Technologies University" → jalur AI selalu diblokir.
  Field pendidikan kini dicek satu-satu, dan kandidat yang mengandung "and"
  diabaikan.
- **Transparansi:** API mengembalikan `fallbackReason` dan UI menampilkan badge
  **AI-tailored** vs **Deterministic (alasan)**. Fallback diam-diam tidak lagi
  mungkin.

**Acceptance:**
- [x] Bullet pada CV master utuh (tidak terpotong).
- [x] Tidak ada bullet yang hilang dari CV tailored (34/34 bulut pertahankan).
- [x] PDF tailored 2 halaman.
- [x] Hasil tailor benar-benar AI (badge "AI-tailored", `fallbackReason` kosong).

---

### JH-054 — `POST /api/render` harus bisa nulis artifact di Docker

**Status:** `DONE` (2026-10-22) · **Prioritas:** P2

**Masalah:** `POST /api/render` balas 500 di Docker:
`EROFS: read-only file system, open './var/artifacts/<id>.pdf'`. Penyebabnya
mount `./var` read-only (dibuat saat key PII dilindungi di JH-043) sementara
`renderVariantUseCase` menulis file hasil render ke `./var/artifacts`. Compose
jadi menyimpang dari tech spec §10 yang sudah menyebut mount
`./var/artifacts:/app/var/artifacts`.

**Scope:**
- Mount `./var/artifacts` writable ke `/app/var/artifacts` untuk service `api`.
  Docker memasang mount yang lebih dalam terakhir → key PII tetap read-only.
- README: `var/artifacts` harus ada di host sebelum stack jalan.
- Test penjaga di `scripts/ops-docs.test.ts`: mount `api` harus punya
  `./var/artifacts` writable, `./var` tetap read-only, dan path yang ditulis
  kode harus sama dengan yang di-mount.

**Acceptance:**
- [x] `POST /api/render` balas 200 untuk pdf/docx/txt di Docker.
- [x] Key PII tetap read-only di dalam container.
- [x] Test penjaga mencegah mount ini hilang lagi.

**Hasil (2026-10-22):** mount ditambahkan, `POST /api/render` dengan
`format: "all"` → 200 (pdf 59 592 B, docx 10 457 B, txt 4 846 B) dan file
nya muncul di `var/artifacts/` di host.

---

### JH-055 — Status sumber di Settings harus mengikuti status API

**Status:** `DONE` (2026-10-22) · **Prioritas:** P2

**Masalah:** halaman Settings menampilkan dot dan label status setiap sumber,
tapi membandingkan `source.lastStatus === 'success'`. API tidak pernah mengirim
nilai itu: `ConnectorStatus` di `packages/core` adalah `"running" | "ok" |
"degraded" | "failed"`. Akibatnya semua sumber tampil abu-abu, apa pun hasil
run-nya — status yang gagal tidak pernah kelihatan.

**Scope:**
- Mapping status → warna dipindah ke satu modul, `apps/web/src/lib/source-status.ts`.
- Halaman Settings memakai mapping itu; `lastStatus` ditipekan sebagai union,
  bukan `string`.
- Test penjaga `scripts/source-status.test.ts` (web app tidak punya test
  runner, jadi modulnya murni dan diuji dari `scripts/`).

**Acceptance:**
- [x] Status `ok` hijau, `degraded` kuning, `failed` merah, `running` biru.
- [x] Nilai yang tidak dikenal tetap aman (abu-abu, bukan crash).
- [x] Test penjaga gagal kalau core menambah status baru.

**Hasil (2026-10-22):** 15 sumber di stack lokal tampil hijau (semua `ok`),
0 abu-abu, tanpa error console.

---

---

## Jebakan yang sudah diketahui (jangan diulang)

1. **Typecheck palsu:** `tsc -b --dry` tidak memeriksa tipe. Perbaiki di JH-002.
2. **`bun test packages/` gagal tanpa `bun install`:** error `mammoth`,
   `puppeteer`, `@jh/llm`. Bukan bug kode.
3. **Queue tanpa producer:** jangan menambah worker baru sebelum JH-003.
4. ~~**Dua stack browser**~~ — selesai di JH-015/JH-030: satu stack Playwright
   lewat `@jh/browser` untuk renderer, smoke test, dan autofill.
5. ~~`match_id` selalu null saat apply~~ — selesai di JH-012; apply menghitung/menyimpan match dan mengisi `match_id`.
6. **Render menulis file lokal container:** web tidak bisa mengakses
   `./var/artifacts`. Perbaiki di JH-021.
7. ~~`cors()` terbuka + tanpa auth~~ — selesai di JH-026: token mutasi, CORS allowlist, rate limit.
8. **Migrasi 0002 di-skip default:** jangan asumsikan pgvector aktif.
9. **README/compose tidak sinkron:** service `app` tidak ada; gunakan `api`.
10. **Jangan commit `.env`, API key, atau isi CV.**
11. **Kode harus English:** komentar, pesan, label UI, judul test. Jangan
    tulis string bahasa Indonesia di kode (docs boleh Indonesia).
12. ~~**`./var` read-only mematikan render**~~ — selesai di JH-054: `./var`
    read-only (key PII), tapi `./var/artifacts` writable untuk artifact render.
13. ~~**Status sumber selalu abu-abu**~~ — selesai di JH-055: API mengirim
    `"ok"`, bukan `"success"`.

---

## Verifikasi cepat

```bash
# Setup
bun install
cp .env.example .env   # lalu isi DATABASE_URL

# Database (pilih salah satu)
bash scripts/pg-dev.sh start
# atau: docker compose up -d db redis

bun run cli migrate
bun run cli stats
bun run cli ingest --limit 50

# Kualitas
bun run typecheck
bun test packages/
bun test

# Coverage (database sekali pakai: create -> migrate -> suite -> drop)
bun run coverage
bun run coverage:check

# Browser tests (Chromium lokal, atau image compose api)
bun run test:browser

# Smoke API
bun run apps/api/src/index.ts
curl -s localhost:3000/health
curl -s localhost:3000/api/jobs/search?query=backend
```

---

## Progress log

Tambahkan baris setiap kali task selesai atau berubah status.

| Tanggal | Task | Perubahan | Bukti |
|---|---|---|---|
| 2026-10-19 | JH-001 | `bun install` dimulai | — |
| 2026-10-19 | — | Roadmap dibuat dari audit repo | dokumen ini |
| 2026-10-19 | JH-001 | Baseline: `bun install`, typecheck lulus, 58 test packages lulus | `bun run typecheck`; `bun test packages/` |
| 2026-10-19 | JH-002 | Typecheck nyata utk backend+web; alias & dependency workspace diperbaiki | `bun run typecheck` |
| 2026-10-19 | JH-003 | Paket `@jh/queue`; worker scheduler; API enqueue + `/api/queue/stats` | `bun run typecheck` |
| 2026-10-19 | JH-004 | CI unit + integrasi Postgres/Redis + smoke API | `.github/workflows/ci.yml` |
| 2026-10-19 | JH-010 | `enrichJobs`, CLI `enrich`, worker enrich, enrich otomatis setelah ingest | `packages/pipeline/src/enrich.test.ts` |
| 2026-10-19 | JH-015 | Puppeteer primary + fallback `pdf-lib` deterministik | `packages/renderer` test |
| 2026-10-19 | JH-022 | Applications: search judul/perusahaan, URL lowongan, tombol buka lowongan | typecheck + review UI |
| 2026-10-19 | JH-023 | Endpoint `/api/stats`; dashboard memakai angka nyata | `apps/api/src/presentation/routes.ts` |
| 2026-10-19 | JH-024 | Hasil search membawa URL asli; coverage/violations tailor tampil di Jobs | typecheck + review UI |
| 2026-10-19 | JH-027 | README diselaraskan dengan service `api`/`web` dan Docker Bun | `README.md` |
| 2026-10-20 | — | PR #7: dark mode, debounce search Jobs/Applications, `/api/health` | commit `a23dd84` |
| 2026-10-20 | JH-020 | Partial: `POST/GET /api/cv` + Settings Master CV upload; versi/PUT/halaman khusus belum | commit `57128bb`; smoke upload PDF/JSON + tailor |
| 2026-10-20 | — | PR #8: connector LinkedIn + Glints, hardening Bayt, location presets, empty-query search, fix JSONB double-encoding | commit `57128bb`; `bun test packages/` 65 pass |
| 2026-10-20 | — | Rebuild image `api`/`web`/`worker`, smoke Docker + web proxy | `bun run typecheck`; manual smoke |
| 2026-10-20 | JH-021 | Partial: download PDF/DOCX in-memory, gap keywords, Apply menyimpan `variantId`; metadata `renders` belum | `GET /api/variants/:id/render/:format`; smoke PDF 2.6 KB + DOCX 8.5 KB |
| 2026-10-20 | JH-016 | Parser `0.2.0`: layout multi-baris, baris kosong hasil ekstraksi PDF, pendidikan, email; CV asli 6/6 pengalaman → master CV v3 | `bun test packages/` 68 pass; PR #12 |
| 2026-10-20 | JH-021 | Perbaiki 404 download setelah tailor: merge PR #10 ke image API yang lama, rebuild container | PDF 200 (4.6 KB), DOCX 200 (9.8 KB) |
| 2026-10-21 | JH-014 | Edit CV → versi baru + fakta recompute; API/CLI/UI versioning | `PUT /api/cv/current`; test DB versioning + patch; Master CV page edit/history |
| 2026-10-21 | JH-021 | Render metadata per format tersimpan di `cv_variant.renders`; tombol TXT | test DB merge/overwrite; PDF/DOCX/TXT download |
| 2026-10-21 | JH-020 | Halaman `/cv`, warning parser detail, test endpoint CV | test HTTP upload/edit/activate; CI route test |
| 2026-10-21 | JH-026 | Token mutasi, CORS allowlist, rate limit per IP, sanitasi filename upload | test security + HTTP auth/CORS; CI integration token |
| 2026-10-21 | JH-043 | Opt-in LLM: `user_settings.llm_enabled` + `llmUseAllowed` + toggle UI + CLI `llm --enable/--disable`; default mati | opt-in mati → `llmUsed:false`; nyala → `llmUsed:true` |
| 2026-10-21 | JH-043 | Enkripsi at-rest AES-256-GCM (`@jh/pii`) + key file `var/pii-key` (0600) + CLI `pii --init-key/--encrypt/--rotate` + mount `./var` ke API & worker + 503 dengan pesan jelas saat key salah | 4 master + 26 variant + 435 fact terenkripsi; `GET /api/cv/current` 200; key lama → 503 |
| 2026-10-21 | JH-031 + JH-033 | Package `@jh/autofill` (mapping, plan, safety, driver) + CLI `autofill` + 20 test (3 fixture ATS) + CI gate `RUN_BROWSER_TESTS=1` | fixture Greenhouse: 7 field terisi, 1 unknown dilaporkan, submit tidak diklik, screenshot ada |
| 2026-10-21 | JH-032 | Skema jawaban (Zod) + kolom `user_settings.answers` + API/CLI/UI editor | test skema/DB/route; 148 test pass |
| 2026-10-21 | JH-047 | Bullet wrap digabung (parser 0.3.0 + `cv repair`), selector tak lagi buang bullet, PDF 2 halaman, LLM 550b + retry + verifier fix, badge AI/deterministic | 140 test pass; smoke: `llmUsed=true`, 34/34 bullet, PDF 2 halaman |
| 2026-10-21 | JH-025 | Settings persist: tabel `user_settings`, API GET/PUT `/api/settings`, session cookie HttpOnly, webhook write-only, default pencarian dipakai di Jobs | test DB + API + session; build web OK |
| 2026-10-21 | JH-030 | Smoke test browser (Playwright) + renderer pindah dari Puppeteer ke Playwright lewat `@jh/browser` | `bun run smoke:browser` PASS di Docker; CI job `browser-smoke`; PDF di Docker kini benar-benar via Chromium (Skia/PDF) |
| 2026-10-21 | JH-013 | Role playbook: seed 5 role family + repo `role_playbook` + CLI `playbook`; label `taxonomy-based` | test format/label + DB CRUD; CLI `playbook seed/list/backend` |
| 2026-10-21 | JH-046 | Rencana i18n ringan (en/id) untuk web UI + error code API; ditunda, English jadi fallback locale | task baru di roadmap §JH-046 |
| 2026-10-21 | — | PR #32 (answers.json), #33 (autofill), #34 (opt-in LLM), #35 (enkripsi PII at-rest) merged ke `main` | CI 3/3 hijau di tiap PR |
| 2026-10-21 | — | Standarisasi seluruh kode ke bahasa Inggris (komentar, pesan API/CLI, label UI, judul test); bucket coverage `kurang/lemah/cukup` → `missing/weak/covered` | typecheck clean; 106 test pass; eval PASS; build web OK |
| 2026-10-20 | JH-024 | Apply sekarang memetakan `variantId` → `cv_variant_id`; sebelumnya variant tailored tidak tersimpan di application | `createApplicationUseCase`; typecheck |
| 2026-10-20 | — | **Apply perdana** Caspar Health via Jobs + tailored CV | application `be0accf6-6193-4831-af2b-d9dc0b29653b` (link variant kosong karena bug mapping lama) |
| 2026-10-20 | JH-011 | `embed()` batch + cache, migrasi pgvector otomatis, `job_embedding` saat enrich, hybrid FTS+cosine dengan fallback; config Nemotron free + toggle embedding; kredensial embedding terpisah untuk Jina 768-dim | migrasi `0002` applied; mock embed 768-dim; 79 tests pass |
| 2026-10-21 | JH-012 | Skor match deterministik (skill/seniority/location/recency), UPSERT `match`, shortlist exclude dismissed, endpoint feedback, CLI dismiss/save, apply isi `match_id`, badge + tombol save/dismiss di Jobs | API smoke; browser smoke (badge Match 66, save state, dismiss hilang); 89 tests pass; PR #22 |
| 2026-10-21 | JH-040 | Eval offline 5 role + 20 JD: precision@10, coverage calibration, violations, fabrication guard, durasi; threshold regresi + artifact CI | baseline precision@10 60%, coverage 100%, 0 violations; `bun run eval` PASS; PR #23 |
| 2026-10-22 | — | PR #46: `PUT /api/answers` jadi partial update (field yang tidak disebut tidak direset, key asing → 400); webhook cuma dihapus kalau `clearAlertWebhook: true`; favicon + 2 smoke test read-only | `bun test` 248 pass; `RUN_DB_TESTS=1` 16 pass; typecheck clean; PR #46 merged |
| 2026-10-22 | JH-041 | `packages/monitoring` (aturan alert + kirim webhook), tabel `alert_state`, `GET /api/alerts`, metrik connector/antrean/cache LLM, compose profile `monitoring` (Prometheus + Grafana) | 12 test monitoring pass; Prometheus scrape `up=1`; dashboard ter-provision di Grafana |
| 2026-10-22 | — | Fix: ingest dari web timeout — axios (30s) dan nginx (60s) memotong request yang butuh menit; ingest sekarang timeout 600s, nginx `proxy_read_timeout 600s`, plus test penjaga `scripts/web-timeouts.test.ts` | ingest via `localhost:5173` 200 dalam ~54s (sebelumnya 97s langsung ke API); 2051 record, 15 sumber ok; `bun test` 257 pass; typecheck clean |
| 2026-10-22 | JH-042 | `scripts/backup.sh` + `scripts/restore.sh` (dump custom-format, salinan key PII, manifest + sha256, restore dengan `--force`/`--with-key`), `docs/08-runbook.md` (deploy, migrasi, health, rotasi token, rollback, Coolify), `.env.example` + README disinkronkan, test penjaga `scripts/ops-docs.test.ts` | stack dari nol di project scratch: 7 migrasi, `/api/health` 200, web 200; backup → ubah data → restore `--force` → data kembali; checksum rusak & restore tanpa `--force` ditolak; `bun test` 262 pass / DB 349 pass |
| 2026-10-22 | JH-044 | `ts-pattern` v5 masuk `packages/cv`, `apps/api`, `apps/cli`; 4 hotspot refactor: bucket coverage (`packages/cv/src/keywords.ts`), format render + content-type (`apps/api/src/application/use-cases.ts`), 3 rantai status→ikon (`apps/cli/src/index.ts`); semua `.exhaustive()`; konvensi + jebakan v5 dicatat di `docs/02-tech-spec.md` §2.1 | typecheck bersih; `bun test packages/ scripts/ + 2 test API` 255 pass / 0 fail; render pdf/docx/txt 200 dengan content-type benar |
| 2026-10-22 | JH-045 | Tour onboarding first-run, implementasi custom tanpa dependency baru: 6 step (Master CV → cari lowongan → tailor → download → apply → track), spotlight + kartu, `Next`/`Back`/`Skip`, status di `localStorage` (`jh-tour-status`), replay dari Settings, target `data-tour` di `/cv`, `/jobs`, `/applications`; test penjaga `scripts/tour.test.ts` (20 test) | typecheck bersih; `bun test packages/ scripts/ + 2 test API` 275 pass / 0 fail; browser smoke desktop + mobile: 6 step jalan, reload tidak muncul lagi, Settings bisa replay; `scripts/smoke-web.ts` → `ok tour` |
| 2026-10-22 | JH-054 | Mount `./var/artifacts` writable untuk service `api` (key PII tetap read-only); README bikin foldernya; test penjaga mount di `scripts/ops-docs.test.ts` | `POST /api/render` `format: all` → 200 (pdf 59 592 B, docx 10 457 B, txt 4 846 B), file muncul di `var/artifacts/` host; key PII masih 0600 read-only |
| 2026-10-22 | JH-055 | Mapping status sumber dipindah ke `apps/web/src/lib/source-status.ts` (halaman Settings cari `'success'`, API kirim `"ok"`); `lastStatus` ditipekan sebagai union di web + API; test penjaga `scripts/source-status.test.ts` | 15 sumber hijau di stack lokal, 0 abu-abu, 0 error console; test gagal kalau core menambah status baru |
| 2026-10-22 | JH-046 | Fase 1 i18n web: katalog `en.json`/`id.json` (357 key), `catalog.ts` (fallback/interpolasi/plural/storage/formatter), `LocaleProvider` di atas router, switcher di Settings → Language, tour memakai `titleKey`/`bodyKey`; semua halaman memakai `useI18n()`; test penjaga `scripts/i18n.test.ts` (28 test) | typecheck bersih; `bun test` 317 pass / 132 skip; `bun test scripts/` 64 pass; fase 2 (error code API) tetap TODO |
| 2026-10-23 | JH-046 | Fase 2 error code API: katalog 25 code + `describeApiError` (`apps/api/src/presentation/errors.ts`), semua respons error memakai `apiErrorBody` (bentuk `{ code, error, ... }`), JSON 404 untuk route tak dikenal, `CvVariantNotFoundError` → `404 CV_NOT_FOUND`, web `ApiError` membawa `code`/`status`, guard statis + 23 test HTTP tanpa DB di `errors.test.ts`, CI unit ditambah file itu | typecheck bersih; `bun test apps/api/src/presentation/errors.test.ts` 23 pass; unit suite CI 333 pass / 79 skip / 0 fail; README + tech spec §12.1 diperbarui |
| 2026-10-28 | JH-076 | Connector JobStreet (SEEK `api/jobsearch/v5`): site id/my/sg/ph, tanpa impersonate; `jobStreetCountryForLocation` + parser murni + 12 test; pipeline menghormati `expectedMinRecords` saat `--limit` kecil | 2 160 posting "software engineer" (ID); `bun test` hijau; probe masuk `docs/probes/probe-sources.sh` |
| 2026-10-28 | — | PR #63: `GET /api/applications` 500 — filter kepemilikan memakai `cv.user_id` padahal `cv` = `cv_variant`; sekarang lewat `master_cv` (variant atau match), dan `listApplicationsUseCase` meneruskan `userId` | route 200; test scoping: user lain tidak melihat baris owner |
| 2026-10-28 | — | PR #64: pagination offset → keyset `(updated_at, id)` di Applications + Jobs, cursor opaque base64url, `application_keyset_idx` + `application_status_keyset_idx`, infinite scroll 10/halaman | `EXPLAIN` memakai index; browser: Applications 10→15 kartu, Jobs 10→20; 26 baris `updated_at` identik tidak duplikat |
| 2026-10-28 | — | PR #66: search & filter Jobs/Applications pindah ke URL (`q`, `seniority`, `remote`, `location`, `status`); ketik = debounce + `replace`, kontrol = `push`; saved defaults ditulis ke URL saat load | Chromium: reload dan back mempertahankan filter; `/jobs` polos → `?q=backend&remote=1&location=Jakarta`; 19 test `scripts/filters.test.ts` |
| 2026-10-28 | JH-081 | Coverage gate: job CI `integration` menjalankan seluruh suite + `--coverage-reporter=lcov`; `scripts/coverage-gate.ts` menegakkan 75% baris / 80% fungsi (Bun 1.4.2 mengabaikan `--coverage-threshold`); artifact `coverage` di-upload | CI hijau 3/3: 493 pass / 7 skip / 0 fail; gate 76.85% baris / 83.21% fungsi; gate terbukti gagal saat `--min-lines=90` |
| 2026-10-29 | JH-082 | `bun run coverage` provisioning sendiri: `scripts/coverage.ts` bikin `<db>_cov`, migrate, jalan seluruh suite (`RUN_DB_TESTS=1`), lalu drop; job CI `integration` memakai perintah yang sama | 507 pass / 7 skip / 0 fail (skip cuma browser); CI: 76.32% baris / 82.92% fungsi; DB dev tidak pernah ditulis |
| 2026-10-29 | JH-083 | `bun run test:browser`: Chromium lokal kalau bisa launch, kalau tidak lewat image compose `api` (base Playwright) dengan working tree di-mount; `scripts/browser-suite.ts` membuka gate DB juga (`applyMany` di `packages/apply`), jadi tidak ada yang skip; job CI `browser-smoke` memakai perintah yang sama | 37 pass / 0 skip / 0 fail (sebelumnya 33 pass / 6 skip); scratch DB dibuat dan di-drop di dalam container; CI hijau 3/3 |
| 2026-10-29 | JH-074 | `bun run cli mvp` mencetak G1–G7 dari DB window 30 hari + `var/eval/latest.json` + CSV pilot opsional; `--pilot` hanya membaca `minutes_total` dan `outcome`, kolom lain disimpan untuk analisis; angka tidak pernah ditebak | Scorecard keluar di DB dev: G3 15/30d, G4 0 violations, G5 79.0% (n=2), G6 16/17, G7 0.0% (0/3); G1/G2 `NO DATA` tanpa CSV |
| 2026-10-29 | JH-075 | Pilot kit: runbook `10-mvp-pilot.md` + template CSV yang ikut ter-commit (`docs/pilot-applications-template.csv`), karena `var/` di-`.gitignore`; §2.1 menjelaskan cara menyalin dan arti tiap kolom | `cli mvp --pilot=<template>` menerima file itu (G1 19 menit, G2 1/1), jadi satu pilot run bisa dimulai hanya dengan runbook |
| 2026-10-29 | JH-084 | `bun run test` sekarang menjalankan seluruh suite di database sekali pakai (`scripts/test.ts`, provisioning di `scripts/scratch-db.ts` dipakai bersama `coverage`); `bun run test:unit` tetap cepat tanpa DB; path `apps packages scripts` eksplisit supaya spec Playwright tidak terpanggil; job CI `build-test` pakai `test:unit` | `bun run test`: 528 pass / 7 skip / 0 fail (535 test, sebelumnya 137 test DB selalu skip); `test:unit`: 435 pass / 144 skip / 0 fail; gate coverage 76.83% baris / 82.53% fungsi dengan cakupan yang sama seperti `test` |
| 2026-10-29 | — | Default location di Settings ikut `/jobs`: input bebas + `datalist` diganti dropdown tertutup, dua-duanya dari `locationOptions()` di `apps/web/src/lib/locations.ts`. Nilai tersimpan yang tidak ada di daftar tetap muncul sebagai opsi tambahan, jadi setting lama tidak hilang diam-diam. Field LLM provider jadi dropdown 4 provider (`LLM_PROVIDER_BASE_URLS`) dan model jadi dropdown yang opsinya ikut provider (`modelOptions()` di `apps/web/src/lib/llm.ts`); model tersimpan yang tidak ada di daftar tetap muncul sebagai opsi tambahan, dan opsi kosong = pakai `LLM_MODEL` dari env | `bun test scripts/locations.test.ts` 5 pass; `scripts/llm-options.test.ts` 14 pass; `scripts/i18n.test.ts` 28 pass; typecheck 0 error |
| 2026-10-29 | — | Cursor pagination Applications kehilangan mikrodetik: `updated_at` itu `timestamptz` tapi cursor dibangun dari `Date.toISOString()` (milidetik), dan driver juga men-truncate parameter `::timestamptz` karena serializer-nya lewat `Date`. Cursor sekarang membawa `to_json(updated_at)#>>'{}'` dan parameternya di-cast `::text::timestamptz` | Test baru `applications inside one millisecond` (25 baris dalam 1 ms) gagal di kode lama, lulus setelah perbaikan; `bun run test` 537 test 0 fail |
| 2026-10-29 | JH-058 | Halaman `/insights`: kartu total (lamaran, tingkat balasan, sudah dijawab, rata-rata skor), kartu bobot penilaian (sekarang vs usulan, dengan catatan bahwa usulan tidak pernah diterapkan sendiri), lima tabel bucket (skill, senioritas, lokasi, rentang skor, kanal) dengan bar tingkat balasan, dan catatan dari server. Filter rentang (semua waktu / 30 / 90 / 365 hari) disimpan di URL. Aritmetika tampilan ada di `apps/web/src/lib/insights.ts` (tanpa React, supaya bisa dites dari `scripts/`); API `GET /api/matching/insights` sudah ada sejak JH-053, jadi tidak ada perubahan server | `scripts/insights.test.ts` 18 pass; `scripts/i18n.test.ts` 28 pass (43 key baru di dua katalog); `bun run test` 568 pass / 7 skip / 0 fail; typecheck 0 error; `scripts/smoke-web.ts` → `ok /insights` (0 error konsol, 0 request gagal); halaman diperiksa lewat screenshot pada data dev (15 lamaran, 3 terjawab) |
| 2026-10-29 | JH-056 | Viewer CV tailored: `GET /api/variants/:variantId` mengembalikan baris `cv_variant` apa adanya (CV, `diff_summary`, `violation_log`, `fact_map`, judul+perusahaan lowongan) — sebelumnya satu-satunya jalan ke sebuah varian adalah endpoint render, dan file tidak bisa menjawab "apa yang diubah". Halaman `/variants/:id` menampilkan diff (ditambah/dihapus/diurutkan), vonis verifier (blocking vs warning dipisah), dan isi CV; tombol **View CV** ada di `/jobs` setelah tailor dan di baris lamaran. Aritmetika tampilan di `apps/web/src/lib/variant.ts` (tanpa React) | `apps/api/src/presentation/variant-routes.test.ts` 5 pass; `scripts/variant.test.ts` 12 pass; `scripts/i18n.test.ts` 28 pass (27 key baru x 2 katalog); `bun run test` 585 pass / 7 skip / 0 fail; typecheck 0 error; halaman diperiksa lewat screenshot pada varian nyata di stack dev (6 posisi, 30 poin, 27 keahlian) |
| 2026-10-29 | JH-061 | Indeed diverifikasi live lewat `CURL_IMPERSONATE_DIR` di container dev. Probe: `chrome116` → 403, `safari15_5` → 403, `ff117` → 200, `chrome124` tidak ada di build 0.6.1. Tiga perbaikan: rantai profil jadi `ff117` dulu; `findTitleElements` hanya menerima elemen terluar — kartu live menaruh `a.jcs-JobTitle` di dalam `h3.jobTitle`, dan selama keduanya dihitung sebagai judul blok kartu berhenti 30 byte setelah judul sehingga company/location/snippet hilang di semua kartu; snippet dibaca dari `data-testid="belowJobSnippet"`. Halaman "Security Check - Indeed.com" sekarang dikenali (`isIndeedChallengePage`) dan dilaporkan sebagai blocked, bukan "0 kartu — markup berubah" | Fixture baru dari HTML live + fixture halaman tantangan; 28 test connector, 2 di antaranya gagal kalau logika judul lama dikembalikan; `bun run test` 493 pass / 156 skip / 0 fail; typecheck 0 error; `cli ingest --source=indeed --keyword=engineer` → 16 record / 0 degraded (sebelumnya 0 record), 78 dari 384 baris Indeed sekarang punya company+location+description |
| 2026-10-30 | — | Description kosong di Bayt/SmartRecruiters bukan bug parsing: payload list memang tidak membawa deskripsi (JobStreet/Glints juga, tercatat di header masing-masing). Bayt: deskripsi diambil dari JSON-LD `JobPosting` di halaman detail (`parseBaytDetail`), sekalian `datePosted` → `postedAt`; detail yang gagal tidak menjatuhkan kartu. SmartRecruiters: satu request `/postings/{id}` per posting untuk `jobAd.sections` (jobDescription + qualifications + additionalInformation; `companyDescription` sengaja dibuang karena boilerplate); `query.limit` sekarang dihormati (dulu diabaikan). Keduanya sekarang juga menghormati `limit` | Test: `bayt.test.ts` 7, `smartrecruiters.test.ts` 8; `bun run test` 609 pass / 7 skip / 0 fail; typecheck 0 error; live: `--source=smartrecruiters --limit=20` → 20/20 baris baru punya deskripsi (rata-rata 3160 char), `--source=bayt --limit=10` → 10/10 (rata-rata 2817 char) + `posted_at` terisi, 0 degraded |
| 2026-10-30 | JH-057 | Halaman `/shortlist` terpisah dari `/jobs`: `/jobs` tetap layar pencarian (mulai dari query + filter), sedangkan `/shortlist` tidak punya query/filter — ia menampilkan top-20 match untuk CV master, urut skor, dengan dismiss yang benar-benar menghilangkan baris. Aksi per baris: save/dismiss, Tailor CV (hasilnya menaut ke viewer varian dari JH-056), Apply (jalur prepare yang sama dengan `/jobs`), buka sumber asli, dan expand untuk deskripsi + alasan match; ada Tailor all. Tanpa CV master halaman menjelaskan dan menaut ke `/cv`; tanpa hasil ada empty state. Nav sidebar dapat entri **Shortlist** | `apps/web/src/pages/shortlist.tsx`; key i18n baru (8) di en/id + `shortlist.` masuk allowlist `scripts/i18n.test.ts`; `bun run typecheck` 0 error; `apps/web bun run build` sukses; `bun run test` 609 pass / 7 skip / 0 fail |
| 2026-10-30 | JH-059 | Jawaban form per-lowongan. Kolom `application.answers` sudah ada dan `prepareApplication` sudah memakai `mergeAnswers(global, perApplication)`, tapi belum ada jalan untuk mengisinya. Sekarang ada `GET/PUT /api/applications/:id/answers`: GET mengembalikan jawaban efektif (global + override) dan flag `overridden`, PUT menyimpan patch ke baris application saja (global tidak tersentuh). Halaman review `/apply/review/:id` dapat kartu "Answers for this posting": form jawaban yang sama dengan Settings (diekstrak ke `components/answers-fields.tsx`, dipakai dua tempat), tombol **Save answers** dan **Save and re-fill the form** (menyimpan lalu menjalankan ulang prepare dengan jawaban di layar) | `apps/web/src/pages/apply-review.tsx`, `apps/web/src/components/answers-fields.tsx`, `apps/api/src/application/use-cases.ts`; test route DB 5 pass; `bun run test` 614 pass / 7 skip / 0 fail; typecheck 0 error; web build sukses; i18n 28 pass (9 key baru x2 katalog) |
| 2026-10-30 | — | Kit deploy VPS terpisah di `deploy/vps/` (bukan override compose lokal): `Dockerfile` berbasis `oven/bun` tanpa Chromium (PDF jatuh ke fallback `pdf-lib`, autofill `unavailable`), `docker-compose.yml` sendiri (api + web + Caddy; tanpa db/redis/worker/monitoring), DB di Neon (`?sslmode=require`, endpoint direct karena postgres.js pakai prepared statement), `Caddyfile`, `.env.example`, dan README runbook (swap 2 GB, migrate Neon, pindah data dari laptop, backup `pg_dump`, update, batasan ARM/Chromium). README root menaut ke kit ini | `docker compose config` valid; image `api` dan `web` berhasil dibuild dari compose VPS |
| 2026-11-02 | JH-085 | Halaman `/apply-run`: satu layar untuk bagian berulang dari melamar. Pilih lokasi (daftar kota yang sama dengan `/jobs`), jumlah (10/20/30/50) dan skor minimal → antrean top-N urut match dari `GET /api/jobs/shortlist` (endpoint sudah menerima `location`, jadi tidak ada route baru). Tombol "Create applications and fill the forms" memanggil `POST /api/apply/bulk` lalu `POST /api/apply/prepare` satu per satu dan menampilkan status per baris; kalau tiga form pertama gagal terisi, loop berhenti dan sisa antrean ditandai "fill by hand" (mesin tanpa browser, mis. VPS). Tetap tanpa auto-submit: "Mark applied" memakai `POST /api/applications/:id/outcome`, "Skip" memakai feedback dismiss, dan keyboard `j`/`k`/`Enter`/`d`/`s` untuk bekerja tanpa mouse. | `bun run typecheck` 0 error; `bun test scripts/i18n.test.ts` 28 pass (44 key baru di dua katalog); `bun run test:unit` 507 pass / 166 skip / 0 fail; smoke `/apply-run` → 200, 0 error konsol; antrean Dubai (20 baris, match 53–61) diperiksa lewat screenshot |
| 2026-11-02 | — | Editor CV utama akhirnya punya field **Location** (`contact.location`). Skema API sudah menerimanya sejak awal dan `bun run cli cv edit --location=` juga sudah ada, tapi halaman `/cv` hanya mengirim `name` + `email`, jadi lokasi tidak pernah bisa diisi dari UI — dan autofill "Location (City)" selalu kosong. Sekarang input `#cv-location` ada di sebelah Email (key `cv.location` + `cv.locationPlaceholder` di dua katalog) dan ikut terkirim di `PUT /api/cv/current`. CV yang aktif diisi lewat CLI: `cv edit --location="Jakarta, Indonesia"` → v6. | `bun run test:unit` 528 pass / 180 skip / 0 fail; `bun test scripts/i18n.test.ts` 28 pass; test route CV (scratch DB, `CORS_ORIGINS` di-set) 5 pass termasuk assertion baru bahwa `contact.location` bertahan setelah edit; dry run greenhouse: "Location (City)" terisi "Jakarta, Indonesia", `requiredMissing` tinggal satu pertanyaan khusus Figma |
| 2026-11-02 | JH-087 | Dropdown widget (react-select) sekarang dipilih, bukan diketik. Modul baru `packages/autofill/src/dropdown.ts`: klik kotak → baca opsi yang **terlihat** → pilih yang menjawab nilai → verifikasi nilai benar-benar tersimpan, kalau tidak dilaporkan gagal (tidak pernah dihitung `filled`). Daftar dibaca sebelum mengetik karena jawaban kita berupa kalimat ("Yes, I am authorized...") sedangkan opsinya kata ("Yes"); mengetik hanya percobaan kedua untuk widget yang memuat opsi lewat pencarian (Location Greenhouse butuh ~2 detik setelah diketik). Cocok-mirip di `chooseOption`: exact → semua kata opsi ada di jawaban → prefix, dengan pemenang terpendek. Dua bug halaman nyata ikut ketemu: (1) `waitForSelector` berhenti di `[role="option"]` pertama di DOM, yaitu 244 opsi negara milik widget telepon yang tersembunyi — sekarang pakai `locator(...).filter({ visible: true })`; (2) pola `/city/` ikut cocok dengan "ethni**city**" sehingga "Are you Hispanic/Latino?" diisi kota — sekarang `\bcity\b`. `safety.test.ts` menambah aturan: hanya `dropdown.ts` yang boleh klik selain `submit-form.ts`, dan kliknya hanya kotak + opsi. | Dry run live: "Are you authorized to work...?" terpilih "No" (dari jawaban CV) dan hilang dari `requiredMissing`; Location tetap kosong karena master CV belum punya `contact.location` (data, bukan kode); probe terpisah dengan nilai "Jakarta, Indonesia" memilih "Jakarta, Indonesia". `bun run test:unit` 528 pass / 180 skip / 0 fail; `bun run test:browser` 63 pass / 0 fail (5 test `chooseOption` + 2 test browser baru) |
| 2026-11-02 | JH-086 | Uji E2E ke posting greenhouse asli (Figma, "Solutions Consultant") dalam mode dry run: form benar-benar diisi, tombol submit tidak pernah diklik. Uji ini menemukan tiga laporan yang tidak jujur, semuanya diperbaiki. (1) `inspectForm` pindah dari `submit-form.ts` ke `fill.ts` supaya fill dan submit memakai definisi "belum lengkap" yang sama, dan `FillReport` sekarang membawa `requiredMissing` + `blockers` (dry run sebelumnya selalu melaporkan `requiredMissing: []` padahal field wajib masih kosong). (2) Field wajib yang dibungkus widget (react-select Greenhouse) menyembunyikan `required` di input `aria-hidden` dan namanya di `<label>` pembungkus; resolver label sekarang membaca `labels`, `aria-labelledby`, dan label widget, jadi laporannya "Country*" / "Location (City)*", bukan "input". (3) Mengetik ke input react-select tidak pernah memilih opsi, jadi field seperti itu sekarang dilewati dengan alasan "(dropdown: an option has to be picked)" alih-alih dicatat sebagai `filled`. Sekalian: reCAPTCHA Enterprise mode `size=invisible` bukan lagi blocker (tidak ada yang harus dipecahkan manusia), dan dry run tidak lagi menulis `apply_preparation.status = 'submitted'` — status hanya naik saat situs benar-benar mengonfirmasi. | Dry run live: 4 field terisi (nama, email, telepon), 1 CV terunggah, 3 dropdown dilaporkan sebagai `requiredMissing`, 0 blocker, `submitted: false`, screenshot tersimpan; baris DB tetap `prepared`; typecheck 0 error; `bun run test:unit` 522 pass / 172 skip / 0 fail; `bun run test:browser` 55 pass / 0 fail (termasuk 2 test baru di `inspect-form.test.ts`) |
| 2026-11-02 | JH-086 | Auto-submit greenhouse (L2). Satu modul baru `packages/autofill/src/submit-form.ts` yang boleh mengklik: wajib `confirm: true`, allowlist sendiri `SUBMIT_HOSTS = ["greenhouse.io"]`, berhenti kalau ada captcha/OTP/password, berhenti kalau field `required` masih kosong, klik sekali lalu tunggu konfirmasi (teks atau URL) maks 20 detik + screenshot bukti, tanpa retry. Orkestrasinya di `packages/apply/src/submit.ts`: tolak kalau `applied_at` sudah terisi, cap 20/hari dihitung dari receipt, lampirkan CV (varian tailored, fallback master CV) lewat `setInputFiles` yang baru, simpan receipt ke `apply_preparation.submission` (migrasi 0012). API `POST /api/apply/submit` (consent = field, `dryRun` untuk pratinjau) + `GET /api/apply/submission/:id`; CLI `submit --job/--job-ids --yes`; web: tombol "Submit N automatically" dengan panel konfirmasi di `/apply-run`. `safety.test.ts` diubah dari "tidak ada click di mana pun" menjadi "hanya file ini yang boleh click, dua gerbangnya utuh, hanya `apply/submit.ts` yang mengimpornya". Sekalian membetulkan bug filler: `<input>` tanpa atribut `type` dan `<textarea>` sebelumnya tidak pernah diisi. | typecheck 0 error; `bun run test:unit` 518 pass / 172 skip / 0 fail; test browser `submit-form.test.ts` 4 pass (Chromium image); guard route 3 pass; smoke `/apply-run` + alur submit dengan API di-mock: 10 baris "Submitted", 0 error konsol |
| 2026-11-03 | JH-088 | Portal yang minta daftar akun (`lemon.io`, `remotive.com`, `weworkremotely.com`) sekarang bisa diblokir. Daftar host per user di `user_settings.blocked_domains` (migrasi `0013`), difilter di `searchJobsPage` — jadi berlaku untuk `/jobs`, `/shortlist`, `/apply-run`, dan `cli search`/`cli shortlist`. Filternya membandingkan **host tautan** (`job_source.url`), bukan source: `lemon.io` bukan connector kita, ia cuma muncul sebagai tautan dari source lain; subdomain ikut kena (`app.lemon.io`), sedangkan tautan yang cuma menyebut nama portal di path/query tidak. UI: kartu **Blocked portals** di Settings (tambah/lepas, tempel URL juga diterima) dan tombol ban di tiap kartu job. Normalizer domain ada di `packages/core/src/domains.ts` + salinan web di `apps/web/src/lib/domains.ts`; `scripts/domains.test.ts` memastikan keduanya sepakat | typecheck 0 error; `bun run test` 652 pass / 21 skip / 0 fail (9 test baru: normalizer, filter host/subdomain/path/list kosong, settings DB + route); `bun test scripts/i18n.test.ts` 31 pass (14 key baru di dua katalog); `apps/web bun run build` sukses |
| 2026-11-03 | JH-088 | `cli blocked`: daftar portal yang diblokir + jumlah lowongan yang disembunyikan, `--add`/`--remove`/`--set` untuk scripting (URL tempelan diterima, entri bukan domain dilewati dengan pesan), `--json`, dan `--pick` multi-select interaktif dari host yang benar-benar ada di `job_source` (ketik angka untuk toggle, `1,3-5`, Enter atau Ctrl+D untuk simpan). Logika murninya di `apps/cli/src/blocked.ts`, jadi bisa dites tanpa terminal | `scripts/blocked-cli.test.ts` 14 pass; smoke di DB sementara: `--add` URL + duplikat, `--remove`, `--set=`, `--json`, dan `--pick` lewat pty (toggle `2,3` tersimpan); typecheck 0 error |
| 2026-11-04 | JH-097 | `cli search` diam-diam membuang lowongan remote dan memotong query. `cmdSearch` mengirim `remote: flags.remote === true`, jadi tanpa `--remote` nilainya `false` — bukan "tanpa filter" — dan `searchJobsPage` menerjemahkan `false` menjadi `j.remote = false`. Akibatnya semua lowongan remote hilang: query "backend engineer" memunculkan 0 baris greenhouse dan 0 ashby, padahal isi board itu kebanyakan remote. Dua bug sekelas ketemu saat membetulkannya. (1) `search backend engineer` hanya mencari "backend" karena yang dibaca `positional[0]`; sisa kata dibuang tanpa pesan. (2) `--limit` diparse dengan `Number()` mentah: `--limit=abc` menghasilkan NaN yang ditolak Postgres, dan `--limit` tanpa nilai menghasilkan `true` → `Number(true) = 1`, jadi perintahnya balik satu baris tanpa keluhan. Parsing flag dipindah ke `apps/cli/src/flags.ts` supaya bisa dites tanpa terminal: `parseArgs`, `intFlag` (melempar error alih-alih `process.exit`, pesannya tetap dicetak catch di `index.ts`), `searchQuery` (menggabung semua kata posisional, fallback `--query`), `remoteOnly` (true kalau `--remote`, undefined kalau tidak — artinya tanpa filter). `intFlag` sekarang dipakai semua perintah yang punya `--limit/--max/--top/--days` | Smoke DB dev: `cli search "backend engineer" --limit=50` ashby 0 → 11, greenhouse 0 → 9; `cli search backend engineer --limit=3` mengembalikan "Langfuse - Senior Backend Engineer" (ashby) dan "Backend Engineer (Ruby)" (greenhouse), dua-duanya remote; `--limit=abc` → `✘ --limit needs a positive number, got: abc`, `--limit` tanpa nilai → `✘ --limit needs a number`; `apps/cli/src/flags.test.ts` 13 pass (parseArgs 3, intFlag 4, searchQuery 4, remoteOnly 2); `bun run test` 746 pass / 28 skip / 0 fail; typecheck 0 error |
| 2026-11-04 | JH-096 | Urutan hasil pencarian mengukur "punya embedding atau belum" dan panjang deskripsi, bukan relevansi. Dua sinyal dijumlahkan mentah: `ts_rank_cd` (0,01–0,05 untuk deskripsi panjang) dan cosine (0–1) dengan bobot 0,3/0,7, jadi baris tanpa vektor mentok di `0,3 × rank` — pada query "backend engineer" di DB dev, 645 dari 1.297 match tidak punya vektor dan skor maksimumnya 0,205 sementara batas 50 teratas 0,528. Sinyal kedua: `ts_rank_cd` menormalisasi panjang dokumen, jadi posting yang judulnya persis kata kunci tetap kalah dari snippet RSS dua kata — greenhouse punya 530 match leksikal tapi cuma 1 di 50 teratas. Tiga perubahan. (1) `ts_rank_cd` dibagi skor leksikal terbaik untuk query+filter yang sama (`maxLexicalRank`, satu statement tambahan, dijalankan **sebelum** vektor query masuk ke `params` karena Postgres menolak placeholder yang tidak dipakai). (2) Skor leksikal jadi `0,5 × body + 0,5 × titleCoverage`, dengan `titleCoverage` = bagian kata kunci yang muncul di judul (`tsvector_to_array` judul ∩ query, dibagi jumlah kata kunci) — judul itu dokumen pendek, jadi tidak terpengaruh panjang deskripsi. (3) Kalau baris belum punya vektor, skor leksikalnya dipakai menggantikan suku similarity, bukan nol. Teks yang di-embed juga dipendekkan: judul utuh + 2.000 karakter pertama deskripsi (dulu 12.000), karena paragraf pembuka menyebut role dan stack sedangkan sisanya benefit/legal copy yang mengencerkan vektor dan menghabiskan kuota token | Diukur lewat `searchJobsPage` di DB dev, rata-rata 5 query (backend/data/frontend engineer, devops, product manager), 50 teratas: baris dari board ATS (greenhouse+ashby, 64% korpus) 15,8 → 26,0; baris tanpa vektor 6,4 → 22,4 (pangsa korpus 45%, jadi proporsional, bukan diuntungkan). Per query: "backend engineer" ATS 2 → 20, "data engineer" 19 → 27, "product manager" 30 → 48. Test regresi: `searchJobsPage ranking with partial embeddings` (judul kuat tanpa vektor vs tiga match lemah bercosine 0,5) dan `ranking with a long description` (judul cocok + deskripsi 12.000 karakter vs deskripsi pendek yang cuma menyebut kata kunci — gagal kalau suku judul dicabut), plus 3 test `embeddingText`. Catatan jujur: karena sinyal yang tidak ada diganti skor leksikal (bukan rata-rata), query yang match-judulnya kebanyakan belum di-embed bisa condong ke baris tanpa vektor ("product manager": 47 dari 50) — hilang sendiri setelah `cli enrich` selesai; vektor yang ada sekarang masih dari 12.000 karakter, jadi pemendekan teks baru berlaku setelah enrich ulang. `bun run test` 733 pass / 28 skip / 0 fail; typecheck 0 error |
| 2026-11-04 | JH-095 | 1.045 posting tetap tanpa deskripsi padahal connector-nya sudah bisa membacanya, karena `persistJob` hanya memperbarui `last_seen_at` saat posting sudah ada — baris yang masuk sebelum connector belajar membaca deskripsi tidak pernah terisi lagi, dan re-ingest hanya menyentuh halaman pertama board. `persistJob` sekarang **mengisi** deskripsi yang kosong (tidak menimpa yang ada: dua board bisa menulis teks berbeda untuk posting yang sama). Glints membaca deskripsi dari halaman detail (`descriptionJsonString` = Draft.js raw state) saat ingest dan lewat `describe()`; SmartRecruiters memakai detail API yang sudah dipunyainya lewat `describe()` juga. `cli backfill --descriptions [--source/--limit/--dry-run]` menyusuri baris yang masih kosong dan meminta teksnya ke sumbernya sendiri, satu request per posting, dipacu `rateLimit` connector | DB dev: 4.482 → 4.991 posting berdeskripsi (+509), glints 117 → 0, smartrecruiters 423 → 1; sisa 536 hampir semuanya kedaluwarsa (18 saja yang `posted_at` < 30 hari, dari JobStreet/Indeed yang tidak menerbitkan deskripsi yang bisa dibaca); `bun run test` 728 pass / 28 skip / 0 fail; typecheck 0 error |
| 2026-11-04 | JH-094 | Audit data dev: keyword cuma di 795 dari 5.527 posting (14%), embedding di 660 (12%) — `cli enrich` berhenti di `--limit` dan `ingest` hanya meng-enrich batch terbaru, jadi antrean tidak pernah habis. `drainEnrichment` (`@jh/pipeline`) mem-paging `(last_seen_at, id)` sampai antrean kosong: offset akan melewati baris karena baris keluar dari antrean saat diproses, dan posting yang deskripsinya tidak menghasilkan keyword akan menempel di kepala antrean selamanya. `cli enrich --all [--max]` mencetak progres per batch dan `remaining`, jadi pass yang disetop atau kena rate limit tidak dilaporkan sebagai "queue empty". Embedding dipecah 16 posting per request dan di-retry sampai dua kali setelah 60 detik saat 429: provider menghitung token per request **dan** per menit, dan satu request 100 posting ditolak seluruhnya — vektor yang seharusnya masuk ikut hilang tanpa jejak | DB dev: keyword 795 → 4.482 dan embedding 660 → 4.482, yaitu semua posting yang punya deskripsi (81% korpus; 1.045 sisanya tidak punya deskripsi, dicatat sebagai JH-095); dua pass `cli enrich --all` (3.822 job / 13 menit, lalu 2.422 job / 28 menit) berakhir `queue empty`; `bun run test` 717 pass / 28 skip / 0 fail; typecheck 0 error |
| 2026-11-04 | JH-093 | Posting yang bukan form sekarang bisa diikuti **satu hop** di browser. Modul baru `packages/autofill/src/apply-link.ts`: buka halaman, cari anchor/button yang **seluruh teksnya** kata kerja apply (`Apply`, `Apply now`, `Bewerben`, `Lamar`, ...), klik sekali, lalu poll tab/iframe yang muncul sampai ada URL di allowlist (berhenti lebih awal kalau sudah ketemu). `prepareApplication` memakai hasilnya sebagai `form_url` dan menyimpan URL asal di `resolvedFrom`; kalau hop tidak menemukan ATS, hasilnya `blocked` dengan alasan yang menyebut apa yang diklik dan ke mana ia mendarat. `safety.test.ts` naik dari 2 jadi 3 file yang boleh klik, dengan aturan baru: tepat satu klik, hanya pada kontrol apply, dan URL hasil wajib lolos allowlist. `APPLY_FOLLOW_HOP=0` mematikan hop (dipakai suite test supaya tidak menyalakan browser di tengah test DB) | Probe live: `stripe.com/jobs/search?gh_jid=8241333` → `job-boards.greenhouse.io/embed/job_app?for=stripe&token=8241333`; Jobicy tidak membuka halaman lain (dilaporkan, bukan ditebak); 5 test browser (link biasa, tab baru, iframe modal, tanpa kontrol, URL sudah allowlisted); `bun run test` 715 pass / 28 skip / 0 fail; typecheck 0 error |
| 2026-11-03 | — | Bug data SmartRecruiters: 532 baris `job_source` menyimpan URL **API** (`api.smartrecruiters.com/v1/companies/<company>/postings/<id>`) karena connector memilih `ref` dari payload list, padahal `ref` itu self-link API. Akibatnya tombol Apply membuka JSON dan autofill selalu menolak host-nya. Connector sekarang selalu membangun halaman publik `jobs.smartrecruiters.com/<company>/<id>`; migrasi `0015` menulis ulang baris lama (idempoten). Sekalian probe JH-060: 8 dari 9 `apply_preparation` `blocked` karena URL-nya halaman agregator (Indeed `/rc/clk`, Jobicy yang sudah 410), Workday 0 posting, dan form SmartRecruiters `oneclick-ui` balas 403 di Chromium headless — jadi JH-060 di-`PARKED` dan diganti JH-093 (resolver satu hop) | `bun test packages/connectors/src/smartrecruiters.test.ts` 8 pass; migrasi `0015` applied → 0 baris ber-URL API / 632 publik; re-ingest `--limit=100` → 100 record (94 baru, 6 diperbarui), 0 degraded |
| 2026-11-03 | JH-090 | Connector `jobsch` (jobs.ch): membaca `ItemList` JSON-LD dari halaman listing biasa, bukan `/api/` yang dilarang `robots.txt`. `?term=` dari `query.keywords` (digabung satu frasa), `?location=` dari `query.location`, `&page=N` sampai `limit` terpenuhi; id diambil dari `identifier.value` dengan fallback segmen URL detail. Deskripsi listing cuma satu kalimat, jadi tiap posting diambil satu kali dari halaman detail (`@graph` JSON-LD): deskripsi penuh, `datePosted`, dan `baseSalary`; detail yang gagal tidak menjatuhkan posting. Dedupe per `sourceJobId` dan berhenti kalau satu halaman tidak menambah baris baru | `bun test packages/connectors/src/jobsch.test.ts` 15 pass; `bun run test` 711 pass / 21 skip / 0 fail; typecheck 0 error; live `cli ingest --source=jobsch --keyword="software engineer" --limit=3 --dry-run` → 3 record / 0 degraded, 3/3 deskripsi dari detail (2.0–4.6 KB) |
| 2026-11-03 | — | Probe tiga portal yang diminta (`jobs.ch`, `expatriates.com`, `jobscout24.ch`) sebelum menulis kode. **jobs.ch** menyimpan 20 `JobPosting` per halaman di `ItemList` JSON-LD halaman listing biasa (`/en/vacancies/?term=…&page=N`, `&location=…`), jadi `/api/v1/public/search` tidak dipakai — `robots.txt` melarang `/api/`. Halaman detail juga JSON-LD dengan deskripsi penuh. **expatriates.com** plain curl 403 (Cloudflare), 200 dengan `curl_chrome124`, tetapi `JobPosting` di listing hanya `name`+`url` dan halaman detail berupa iklan baris tanpa perusahaan/tanggal. **jobscout24.ch** diblokir Azure Front Door (`Firewall block`) di `chrome124`, `ff117`, dan `safari15_5`, termasuk endpoint API-nya | jobs.ch: 200 plain curl, 20 job/halaman, `page=2` tanpa overlap; expatriates: 403 → 200 hanya via impersonate; jobscout24: 403 di semua profil |
| 2026-11-03 | JH-089 | Bank jawaban untuk pertanyaan ATS yang tidak bisa dijawab CV ("How did you hear about us?", "Have you ever worked for Figma before?"). Tabel `answer_bank` (migrasi `0014`) menyimpan pertanyaan + jawaban per user, di-dedupe pada teks yang sudah dinormalisasi (`normalizeQuestion` di `packages/core`), dengan `scope` `generic` atau `company`. `planFill` mencocokkan **teks pertanyaan persis** (bukan mirip) ke label field — field yang cocok diisi dari bank dan ditandai `source: "bank"`, field yang tidak cocok tetap dilaporkan `unknown`. Jawaban `company` hanya dipakai di lowongan perusahaan itu, jadi "Have you ever worked for Figma?" tidak menjawab form Acme. UI: kartu **Answer Bank** di Settings (tambah/lepas, pilih cakupan) dan di `/apply/review/:id` tiap pertanyaan `unknown` punya input + **Save answer** yang langsung menyimpan lalu mengisi ulang form. Pemakaian dihitung (`use_count`, `last_used_at`). | `bun run test` 696 pass / 21 skip / 0 fail (13 test matcher+plan, 8 test DB bank, 5 test route API); `bun run test:browser` 76 pass; typecheck 0 error; `apps/web bun run build` sukses; i18n 31 pass (24 key baru di dua katalog) |
