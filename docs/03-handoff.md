# Handoff — job-hooker (per 2026-10-07)

> **Catatan (2026-10-21):** status di dokumen ini sudah stale. Backlog aktif dan
> status terkini ada di [`docs/04-roadmap.md`](04-roadmap.md). Gunakan dokumen ini
> untuk konteks historis dan daftar jebakan.
>
> **Yang sudah selesai per 2026-10-21:** privasi (opt-in LLM + enkripsi PII
> at-rest dengan key file), answers.json, autofill adapter, settings persisten,
> role playbook, perbaikan bullet + PDF 2 halaman.

Dokumen ini untuk **resume sesi besok**. Isi: apa yang sudah jadi & TERBUKTI jalan,
apa yang setengah jalan, dan perintah persis untuk melanjutkan.

## Sesi 2026-10-21 (ringkas) — apa yang sudah selesai

Semua PR sudah merged ke `main` (`87bfc1a`):

| PR | Isi | Status |
|---|---|---|
| #32 | `answers.json` + editor jawaban form (JH-032) | merged |
| #33 | Adapter autofill ATS + safety test (JH-031, JH-033) | merged |
| #34 | Opt-in LLM per pengguna (JH-043a) | merged |
| #35 | Enkripsi PII at-rest + key file (JH-043b) | merged |
| #36 | Update kanban + handoff + README | merged |

**Insiden PII (penting):** `bun run cli pii --encrypt` sempat dijalankan dengan
key acak yang hanya hidup di shell → key hilang → 465 baris CV (4 master, 26
variant, 435 fact) tidak bisa didekripsi (AES-256-GCM tidak punya recovery).
Data dipulihkan dengan **re-derive dari sumber** (`packages/cv` parser,
`extractFacts`, `selectFacts`+`rebuildCv` dengan facts urut `ORDER BY id` UUID)
dan diverifikasi **byte-exact** lewat fingerprint: panjang ciphertext = panjang
plaintext. `llm_cache` (13 baris) tidak dipulihkan (cache, bukan sumber data).
Pelajarannya sudah dijadikan aturan: key wajib dari file (`var/pii-key`).

**State lokal sekarang (sudah diuji):**
- Container: `api` (3000), `web` (5173), `db` (5433), `redis` (6379), `worker` — semua up.
- `GET /api/cv/current` → 200; `GET /api/variants/:id/render/pdf` → 200.
- DB: 4 master + 26 variant + 435 fact **terenkripsi**; `llm_cache` kosong.
- `bun run typecheck` bersih, `bun test` 184 pass / 0 fail.
- Key ada di `var/pii-key` (0600, gitignored). **Salinan lokal:**
  `/tmp/opencode/backup/pii-key-CURRENT-20261021` (backup DB: `pgdata-20261021-121039.tar.gz`).

**Langkah pertama besok:**
1. Cek `git log --oneline -5` + `bun run typecheck && bun test` (baseline).
2. Ambil task dari kanban `docs/04-roadmap.md` yang statusnya `READY`
   (JH-048 kebijakan retensi data + DPA sudah **DONE** — lihat
   `docs/06-privacy.md`).
3. Kalau mau lanjut privasi: `bun run cli pii` untuk cek status key.

## Status

Fase roadmap: **9/9** (Discovery, PRD, Tech Spec, Vertical Slice, CV Engine, Tailoring, Renderer, FTS/Shortlist, Tracking selesai;
Autofill ready in container).

| Todo | Status |
|---|---|
| Brainstorm + probe sumber | ✅ |
| Keputusan scope v1 | ✅ |
| PRD | ✅ |
| Tech spec | ✅ |
| Monorepo + fetcher curl-impersonate | ✅ |
| Connector → Postgres | ✅ |
| Parse CV → master CV + fakta atomik | ✅ |
| ATS keyword engine + gap + linter | ✅ |
| **Selector fakta + LLM + verifier** | 🔶 kode+test lulus, **CLI command belum** |
| Renderer PDF + DOCX + TXT | ✅ |
| FTS + rerank LLM + shortlist | ✅ |
| Tracking CRM (apply/track/followup/outcome) | ✅ |
| Tracking CRM | ✅ |
| Web UI | ⬜ |
| Deploy docker-compose | ⬜ |
| Monitoring + health connector | ⬜ |
| QA / eval set | ⬜ |

## Cara resume

```bash
cd /home/arifinoid/Documents/repos/joob-hooker
omp  # lalu: resume session
```

Kalau Postgres sudah mati (WSL restart):
```bash
bash scripts/pg-dev.sh start        # port 55432, db=jobhooker
```

Verifikasi cepat bahwa dunia masih utuh:
```bash
bunx tsc --noEmit -p tsconfig.json && bun test packages/     # harus 49 pass
set -a && . ./.env && set +a && bun run cli stats             # harus 1.885 job
```

## Kondisi runtime (penting)

- **Postgres**: sekarang lewat Docker Compose (`job-hooker-db-1`), bukan
  `scripts/pg-dev.sh` lagi. Data di volume `pgdata`, port host **5433**
  (`postgres://postgres:postgres@localhost:5433/jobhooker`).
  - `scripts/pg-dev.sh` (native, port 55432) masih ada untuk mesin yang tidak
    pakai Docker.
  - API `localhost:3000`, web `localhost:5173`, Redis `6379`.
- **`packages/cv/fixtures/sample-cv.pdf`** — fixture CV, dibangun manual (valid, hermetic).
  Ia JUSTRU ikut ter-commit (di `packages/cv/fixtures/`, bukan `/var/` yang gitignored) karena test bergantung padanya.
- **LLM**: TIDAK ada API key di `.env`. Semua jalur LLM diuji dengan `fetchImpl` palsu.
  Aplikasi dirancang tetap berguna tanpa LLM (fallback deterministik).
- `.env` berisi `DATABASE_URL` + `GREENHOUSE_TOKENS`/`ASHBY_ORGS`/`LEVER_SLUGS`/
  `SMARTRECRUITERS_IDS`/`BAYT_COUNTRIES` + `CURL_IMPERSONATE_DIR`.
- **Key PII ada di `var/pii-key`** (mode 0600, gitignored, tidak ada di `.env`).
  API/worker membacanya lewat mount read-only `./var`. Kalau key hilang, baris CV
  yang terenkripsi tidak bisa dibaca — salin file ini ke tempat aman.

## Yang TERBUKTI jalan (bukan sekadar compile)

- 12 connector hidup: `bun run cli ingest --limit 200` → **1.910 record, 1.885 job baru**.
- **Idempotensi (NFR-6)**: ingest kedua → `1.910 record, 0 baru, 1.910 diperbarui`,
  total tetap 1.885.
- **Deteksi degradasi (FR-JOB-2 AC2)**: token SmartRecruiters palsu →
  `FAILED smartrecruiters ... 0 sumber degraded=1`, **exit code 2**.
- **CV parse (PDF)**: 2 pengalaman, 3 bullet, 9 skill, 16 fakta atomik, lint bersih,
  tersimpan sebagai master CV v1.
- **Gap report**: dicocokkan dengan lowongan asli dari DB, skor + bucket covered/weak/missing.
- **Verifier anti-fabrikasi**: memblokir `95%`/`$2M` karangan, entitas organisasi palsu
  (`Google Inc`), dan inflasi senioritas. Hasil LLM yang diblokir → **dibuang total**.

## Bug yang ketemu & dibetulkan hari ini (jangan kambuh)

1. `unpdf extractText(..., { mergePages: true })` **meratakan seluruh halaman jadi 1 baris**
   → semua heading CV hilang. Diganti rekonstruksi baris dari koordinat Y + `hasEOL`
   (`extractPdf` di `packages/cv/src/extract.ts`). Ada test penjaga.
2. Parser CLI hanya dukung `--key value`, bukan `--key=value` → filter `--source=` diam-diam
   mengabaikan filter dan menjalankan SEMUA connector.
3. Normalisasi angka verifier tidak konsisten (`65%` vs `65`) → false-positive.
   Sekarang pakai `canonicalNumber` (satuan dipertahankan, pemisah ribuan dibuang).
4. Respons LLM tak terparse dianggap **sukses** → sekarang `unparseable_llm_response` = fallback.
5. `data-aria-level` dari HTML sisa bocor jadi "keyword" → `sanitizeDescription`.
6. `@jh/db` tidak mengekspor `repo.ts`; tipe transaksi salah (`Sql` vs `TransactionSql`);
   `jsonb` perlu `::jsonb` eksplisit. Semua sudah dibetulkan.

## Langkah berikutnya (urutan yang gw sarankan)

### 1. Selesaikan todo "Selector fakta + LLM + verifier" 🔶
Yang kurang cuma **CLI command** (paket `@jh/tailor` sudah lulus 15 test):

- `packages/pipeline/src/index.ts` perlu fungsi `tailorForJob(sql, userId, jobId, deps)`
  yang: ambil master CV aktif + fakta dari DB → `extractKeywords(job.description)` →
  `buildCoverageReport` → `tailorCv` → simpan `cv_variant` + `cv_variant_bullet`.
- Cek dulu tabelnya ada: `cv_variant` (lihat `packages/db/migrations/0001_core.sql`).
- Tambah CLI: `bun run cli tailor <jobId>` yang mencetak diff + violations.
- Sesudah itu: panggil `complete()` dengan `deps.sql` supaya `llm_cache` benar-benar dipakai.

Verifikasi yang diharapkan: `bun run cli tailor <jobId>` mencetak skor, bullet terpilih,
dan `violations: 0` saat tanpa API key (fallback deterministik).

### 2. Renderer PDF + DOCX + TXT ✅
- Tabel tujuan: `cv_variant` (punya kolom file PDF/DOCX/TXT?)
- PDF: Chromium **boleh** dipakai lewat `@jh/browser` (stack Playwright).
  Di host dev tanpa library browser, fallback deterministik `pdf-lib` dipakai.
- DOCX: `docx` npm, TXT: trivial.
- Wajib: renderer harus menghasilkan teks yang **lolos `lintCv`** dan tetap mengandung
  semua angka yang diverifikasi (round-trip test: render → extract → parse → bandingkan angka).
- **SELESAI**: CLI `render <variant-uuid> --format=all` → PDF 32KB, DOCX 8KB, TXT 216B. Test 7/7 lulus.

### 3. FTS + rerank + shortlist ✅
- Postgres FTS sudah ada di migrasi (`search_vector`?). Cek `0001_core.sql`.
- `bun run cli search "<query>"` → shortlist + feedback loop.
- **SELESAI**: CLI `search` + `shortlist` jalan, package `@jh/matching` baru, test lulus.

### 4. Autofill ⬜ BLOCKED
Diblokir keputusan stack browser (selesai di JH-015/JH-030: Playwright lewat
`@jh/browser`) + smoke test browser (`bun run smoke:browser`, PASS di Docker).
Alternatif yang lebih murah: adapter setengah-otomatis (generate jawaban form
dari fakta, user copy-paste).

### 5. Tracking CRM (apply/track/followup/outcome) ✅
- Package `@jh/tracking` baru: application lifecycle + outcome events.
- CLI: `apply <job> --variant=<uuid>`, `track <job>`, `track list`, `followup`, `outcome <job> <kind>`.
- Tables sudah ada di migrasi: `application`, `outcome_event`.
- **SELESAI**: Semua CRUD jalan, test lulus.

## Peta kode

```
packages/core      types domain (MasterCv, CvFact, TailorResult, Violation) + normalize
packages/fetcher   curl-impersonate client + assertImpersonateAvailable
packages/connectors 12 connector (greenhouse, ashby, lever, smartrecruiters, bayt, ...)
packages/db        migrations/0001_core.sql, index.ts (connect/migrate), repo.ts (upsert/save)
packages/cv        extract.ts (PDF/DOCX→teks+rekonstruksi baris), parse.ts, keywords.ts
packages/llm       complete() + llm_cache (Postgres), parseJsonResponse
packages/tailor    selectFacts, rebuildCv, tailorCv, verifyTailoredCv
packages/renderer  renderPdf, renderDocx, renderTxt + lint
packages/matching  searchJobs, shortlistForCv (FTS + coverage)
packages/tracking  createApplication, updateApplication, getApplication*, listApplications, addOutcomeEvent, getStaleApplications
packages/pipeline  runIngest (concurrency, status, dry-run)
packages/pii       AES-256-GCM envelope + key file (readKeyFile/writeKeyFile/resolveKey)
packages/autofill  mapping form fields + safety rules (never submits)
apps/cli           migrate | ingest | list | sources | stats | cv parse | cv gap | tailor | render | search | shortlist | apply | track | followup | outcome | llm | pii | autofill | answers | playbook
```

Test: `bun test` → **184 pass, 0 fail** (per 2026-10-21).

## Enkripsi PII: key file, bukan variabel shell

Data CV adalah PII (NFR-5) dan sejak 2026-10-21 disimpan terenkripsi
(AES-256-GCM, envelope `v1.<iv>.<tag>.<ciphertext>`) di `master_cv.data`,
`cv_fact.text`, `cv_variant.data`, `llm_cache.response`.

Key **wajib** datang dari file, bukan dari variabel shell:

```bash
bun run cli pii              # status: key file, jumlah baris
bun run cli pii --init-key   # membuat var/pii-key (mode 0600, gitignored)
bun run cli pii --encrypt    # mengenkripsi baris yang masih plaintext
bun run cli pii --rotate     # ganti key: semua baris ditulis ulang
```

- `PII_KEY_FILE` (default `var/pii-key`) menunjuk file key; `PII_ENCRYPTION_KEY`
  hanya fallback. `--encrypt`/`--rotate` **ditolak** kalau key tidak dari file.
- Container API & worker membaca key lewat mount read-only `./var` → `/app/var`.
  Key tidak pernah masuk image (`.dockerignore` meng-exclude `var/`).
- Key di-cache per proses: setelah `--init-key`/`--rotate`, **restart API dan
  worker**.
- Tanpa key, payload disimpan plaintext (opt-in) — jadi checkout baru tetap jalan.

**Insiden 2026-10-21:** `pii --encrypt` dijalankan dengan key acak yang hanya
hidup di shell; key hilang bersama shell dan 465 baris CV tidak bisa dibaca
lagi (AES-GCM tanpa recovery). Data dipulihkan dengan re-derive dari sumber
(parser, `extractFacts`, `selectFacts`+`rebuildCv`) dan diverifikasi byte-exact
lewat fingerprint panjang ciphertext = panjang plaintext; `llm_cache` (13 baris)
tidak dipulihkan. Pelajarannya: key harus punya salinan di luar proses.

## Jebakan yang perlu diingat

- `import { X } from "@jh/<pkg>"` dari dalam package yang sama = sirkular. Ambil tipe
  langsung dari `postgres` (lihat `repo.ts`).
- Bun pakai isolated linker; workspace di `packages/*/node_modules/@jh/`, bukan root.
- `readonly T[]` tidak assignable ke `T[]` — pakai `readonly` di signature.
- Setiap kali menambah dependency workspace, jalankan `bun install` dari root.
