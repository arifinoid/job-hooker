# 00 — Brainstorm: Job Hooker

> Status: draft, fase brainstorming. Semua angka ber-tag `[EST]` = estimasi kasar, bukan hasil ukur.
> Next: `01-prd.md` setelah keputusan di §13 diambil.

## 0. Konteks & Batasan Awal

- Referensi awal: YouTube Short (pakai Claude) — *"Claude Bisa Bantu Lu Apply ke 100 Lowongan Sekaligus"* (Garry Audie, 45 dtk, <https://www.youtube.com/shorts/myNbVCEGfrE>).
  - **Koreksi 2026-10-22:** waktu dokumen ini ditulis, isi video **belum berhasil diambil** (yt-dlp gagal, browser daemon down), sehingga keputusan produk di bawah dibuat dari **asumsi** pola produk, bukan dari isi video. Isi videonya (deskripsi resmi) sekarang sudah diketahui dan **tebakan awal itu ~90% benar** — 9 langkah video cocok dengan garis besar produk ini. Yang berbeda: sumber yang disebut video (LinkedIn + Indeed) dan proposisi "agent mode", yang tidak diadopsi (penggantinya: pipeline deterministik + BullMQ).
  - **Peta kesesuaian lengkap + checklist verifikasi akhir ada di [`05-video-fidelity.md`](05-video-fidelity.md).** Dokumen itu yang dipakai untuk lookup ulang setelah semua fitur selesai.
- Asumsi pola produk yang dituju: `CV → analisa → cari lowongan cocok → tailor CV → apply → tracking`.
- Repo masih kosong. Belum ada keputusan stack. Keputusan yang dibutuhkan ada di §13.

## 1. Product Thesis

**Satu kalimat:** Job Hooker = *job search engine pribadi* yang mengubah CV jadi data terstruktur, mencocokkannya ke lowongan dari banyak board, dan menghasilkan CV tailored yang lolos ATS — plus jejak aplikasi yang bisa diukur.

**Kenapa ini bukan sekadar "wrapper LLM":**

1. **CV jadi data, bukan file.** Sekali parse ke schema terstruktur → bisa di-render ke N template, N bahasa, N versi. Ini fondasi semua fitur lain.
2. **Aset data yang compounding.** Tiap aplikasi + outcome (callback/reject/ghost) = label. Skor match jadi bisa dikalibrasi. Model lain gak punya data ini.
3. **Corpus JD → role playbook.** Kumpulkan puluhan ribu JD → ekstrak keyword penting per role family. Ini yang bikin "keyword ATS" bukan tebakan LLM.
4. **Integritas CV.** Tailoring wajib anti-fabrikasi (semua klaim terlacak ke fakta di master CV). Ini batasan engineering keras, bukan sekadar prompt.

**Core loop:**

```
CV (master) → parse → fakta atomik
                         │
Lowongan (multi-source) → dedupe → match score ← fakta + playbook role
                         │              │
                         │              └→ gap report (keyword kurang)
                         └→ tailored CV + cover letter + field answers
                                          │
                                     apply (semi/auto) → tracking → outcome → kalibrasi
```

## 2. Persona & JTBD

| Persona | Job to be done | Pain utama |
|---|---|---|
| Job seeker aktif (v1: kamu sendiri) | Apply 50–100 lowongan relevan/minggu tanpa buang waktu | Volume + tiap lowongan butuh CV beda |
| Career switcher | Tahu gap skill dirinya vs role target | Gak tahu keyword yang dicari ATS |
| Gulf/remote seeker (Bayt, Naukrigulf, GulfTalent) | Akses lowongan lintas region | Board terpisah-pisah, filter jelek |

**Non-goals v1** (kunci: jangan bocor scope):
- Multi-tenant billing / org / team seat
- Mobile app native
- Interview prep, salary negotiation, visa sponsorship matcher
- Auto-apply penuh ke Workday/Taleo/iCIMS (lihat §7)
- Cover letter per-industri yang "artistik" (v1: faktual & singkat)

## 3. Modul Fitur

### M1 — CV Ingestion & Parsing
- Input: PDF, DOCX, TXT, JSON Resume.
- Output: schema terstruktur kita sendiri (lihat §5).
- Bagian susah:
  - PDF dari desain kolumnar → urutan baca rusak (dua kolom kebaca interleaved). Solusi: ekstraksi dengan koordinat (`pdfplumber`/`pdfjs` bounding box) → rekonstruksi blok → baru LLM menyusun struktur.
  - Heading section non-standar ("Pengalaman Profesional" vs "Work History" vs "Riwayat Karir"). Solusi: classifier kecil + kamus sinonim, LLM hanya untuk yang ambigu.
  - Tanggal parsial ("2021–present", "Mar '19"), overlap, gap → normalisasi ke interval.
- **Anti-overfit:** parser harus idempoten; re-parse CV yang sama harus keluarkan JSON identik.

### M2 — Master CV (CV-as-Data) + Template Engine
- Master CV = satu JSON kanonik. Semua variasi = *view*.
- Renderer minimal 3 target: PDF (HTML/CSS → Chromium), DOCX (library `docx`), TXT bersih (untuk paste ke form).
- Kenapa DOCX penting: banyak ATS parse `.docx` lebih bersih dari PDF, dan beberapa form hanya terima DOCX.
- Fitur turunan: multi-bahasa (ID/EN/AR), multi-panjang (1 halaman vs 2 halaman), toggle section (mis. sembunyikan proyek pribadi untuk role enterprise).

### M3 — ATS Keyword Engine (diferensiasi inti)
Dua lapis:

| Lapis | Sumber | Isi |
|---|---|---|
| **Role playbook** | Corpus JD yang kita kumpulkan sendiri + taksonomi ESCO/O*NET | Keyword/skill/verb yang sering muncul untuk role family, dengan bobot |
| **Job-specific** | JD individual | Must-have vs nice-to-have, frasa persis, konteks |

- **Coverage score:** `Σ(bobot_term × ada_di_CV) / Σ(bobot_term)`, dengan penalti untuk term yang cuma muncul 1× atau berada di section yang jarang diparse (footer, tabel).
- **Playbook v0 tanpa corpus:** bootstrap dari ESCO (skill/occupation taxonomy, gratis, multibahasa) + O*NET. Corpus JD dibangun bertahap dari connector kita sendiri.
- **Parseability linter** (fitur pembunuh, murah dibuat): simulasi parser "bodoh" (ekstrak teks linear, buang tabel/kolom/header-footer/gambar/ligature) → tampilkan apa yang hilang. Contoh output: *"Nama skill kamu ada di dalam tabel 2 kolom — 60% ATS akan hilang. Pindahkan ke bullet list."*
- Gap report: `missing` (belum ada) vs `weak` (ada tapi tersembunyi) vs `covered`.

### M4 — Job Aggregation (multi-source)
Detail di §7. Inti arsitektur: interface `Connector` seragam.

```ts
interface Connector {
  id: string;                       // "greenhouse", "lever", "adzuna", ...
  fetch(query: Query): AsyncIterable<RawJob>;
  normalize(raw: RawJob): Job;      // → canonical schema
  rateLimit: RateLimitPolicy;
}
```

### M5 — Matching & Ranking
- Retrieval hybrid: BM25/FTS (`tsvector`) ∪ embedding (`pgvector`) → kandidat top-200.
- Rerank LLM: skor terstruktur (skill fit, seniority fit, domain fit, lokasi/visa, bahasa) + alasan 1–2 kalimat. Skor deterministik untuk komponen yang bisa dihitung kode; LLM hanya untuk yang kualitatif.
- Feedback loop: label dari outcome → kalibrasi bobot (v2, bukan v1).

### M6 — CV Tailoring (anti-fabrikasi)
Detail di §9. Ringkas: LLM hanya boleh **memilih, mengurutkan ulang, dan mem-parafrase** fakta yang sudah ada.

### M7 — Application Packet & Autofill
- Packet = tailored PDF + DOCX + TXT + cover letter + `answers.json` (jawaban pertanyaan umum: notice period, expected salary, work authorization, "why this company").
- Autofill via Playwright untuk ATS yang form-nya simpel (Greenhouse, Lever, Ashby, Workable, SmartRecruiters).
- v1 = **semi-auto**: isi form sampai halaman review, manusia klik submit. Alasan di §11.
- Adapter per-ATS dengan field mapping tersimpan (belajar sekali per tenant).

### M8 — Tracking CRM
- Pipeline: `found → shortlisted → tailored → applied → replied → interview → offer → rejected/ghosted`.
- Dedupe aplikasi (jangan apply 2× ke requisition sama).
- Reminder follow-up (H+7), arsip versi CV yang dipakai per aplikasi (audit: "CV versi mana yang aku kirim ke sini?").
- Metrik: apply rate, callback rate, score calibration.

## 4. Data Model (sketch)

```
user(id, email, locale, ...)
master_cv(id, user_id, version, jsonb, created_at)
cv_fact(id, master_cv_id, kind[role|bullet|skill|edu|cert], text, metrics jsonb,
        entities text[], start_date, end_date, provenance jsonb)
template(id, name, engine, config jsonb)
cv_variant(id, master_cv_id, template_id, job_id, jsonb, render_paths jsonb,
           diff_summary jsonb, created_at)
company(id, name, domain, ats_kind, ats_token)
job(id, company_id, source, source_job_id, url, title, title_norm, location,
    remote bool, seniority, salary_min, salary_max, currency, posted_at,
    description, description_hash, first_seen_at, last_seen_at)
job_keyword(job_id, term, weight, kind[must|nice], method[extract|jdpf])
job_embedding(job_id, vector)
match(id, job_id, master_cv_id, score, subscores jsonb, reasons jsonb, model, created_at)
application(id, job_id, match_id, cv_variant_id, status, applied_at, source_channel,
            packet_paths jsonb, notes)
outcome_event(id, application_id, kind, at, raw jsonb)
role_playbook(id, role_family, taxonomy_ref, keywords jsonb, corpus_size, updated_at)
```

Dedupe job lintas board → `job_source(job_id, source, source_job_id, url)` bila satu `job` bisa punya banyak listing.

## 5. Arsitektur Pipeline

```mermaid
flowchart LR
  subgraph Ingest
    A[CV file] --> B[Extractor] --> C[Parser LLM] --> D[(master_cv jsonb)]
    E[Connectors] --> F[Dedupe] --> G[(job)]
  end
  subgraph Analyze
    D --> H[Fact indexer]
    G --> I[Keyword extractor]
    K[(role_playbook)] --> J[Scorer]
    H --> J
    I --> J
  end
  subgraph Produce
    J --> L[Shortlist]
    L --> M[Tailor + verifier]
    M --> N[Renderer PDF/DOCX/TXT]
  end
  subgraph Apply
    N --> O[Packet builder] --> P[Autofill Playwright] --> Q[Human submit]
    Q --> R[(application)]
  end
  R --> S[Outcome tracker] -.feedback.-> J
```

## 6. Realita Sumber Lowongan — **HASIL PROBE NYATA**

> Semua baris di bawah diuji dengan `curl` dari workstation ini. Status = hasil observasi, bukan asumsi.
> Tanggal probe dicatat di `docs/probes/` (lihat juga §6.5 untuk script reproduksi).

### 6.1 Tabel hasil uji

| Sumber | Metode | Hasil uji | Kualitas data |
|---|---|---|---|
| Greenhouse board API | `boards-api.greenhouse.io/v1/boards/{token}/jobs` | ✅ 200 (figma 98KB, stripe 5.5MB) | JSON penuh + `content` HTML |
| Ashby posting API | `api.ashbyhq.com/posting-api/job-board/{org}` | ✅ 200 (ramp 2.7MB) | JSON penuh |
| SmartRecruiters | `api.smartrecruiters.com/v1/companies/{id}/postings` | ✅ 200 (BoschGroup **4.872 postings**) | JSON, ada detail per posting |
| Lever | `api.lever.co/v0/postings/{slug}?mode=json` | ✅ 200 (outreach, matchgroup, tonic) | JSON penuh + `descriptionPlain` |
| Remotive | `remotive.com/api/remote-jobs` | ✅ 200 (187KB) | JSON |
| RemoteOK | `remoteok.com/api` | ✅ 200 (568KB) | JSON |
| Himalayas | `himalayas.app/jobs/api` | ✅ 200 | JSON (cursor pagination) |
| Arbeitnow | `arbeitnow.com/api/job-board-api` | ✅ 200 (2.5MB) | JSON, kuat untuk Jerman |
| Jobicy | `jobicy.com/api/v2/remote-jobs` | ✅ 200 | JSON |
| HN Who's Hiring | Algolia `search_by_date?query="Ask HN: Who is hiring"` | ✅ 200 — Oct 2026 thread ID `49922569`, **344 komentar** | Komentar = 1 posting lowongan, teks bebas |
| WeWorkRemotely | RSS | ✅ 200 | XML |
| **LinkedIn guest** | `/jobs-guest/jobs/api/seeMoreJobPostings/search` | ✅ 200 — **10 kartu nyata** (Grab, Traveloka, ByteDance, Qoala di Jakarta) | HTML dengan title/company/location/link, regex-parseable |
| **Bayt** | HTML + **TLS fingerprint modern** | ✅ 200 (45KB, **120 `data-js-job`**) | HTML, butuh impersonasi TLS |
| **Naukrigulf** | HTML + TLS impersonation | ⚠️ 200 tapi **JS shell** (tanpa data lowongan) | Perlu render browser atau API internal |
| **Indeed** | HTML + TLS impersonation | ✅ 200 (1.7MB, **46 `data-jk`**, 32 `jobTitle`) | HTML kaya data |
| Glassdoor | HTML + TLS impersonation | ❌ 403 | Butuh proxy/browser |
| Adzuna API | REST | ❌ 400 tanpa `app_id`/`app_key` | API berkey (gratis terbatas) |
| Jooble API | REST | ❌ 403 Cloudflare tanpa key | API berkey |

### 6.2 Temuan kritis: Cloudflare = **TLS fingerprint**, bukan sekadar header

Ini temuan paling penting dari probe, dan menentukan arsitektur:

```
Bayt /en/uae/jobs/  →  curl biasa:              403 "Just a moment..."
                    →  curl_chrome116:          403
                    →  curl_chrome119/120/123:  200 ✅
                    →  curl_chrome124:          200 ✅
                    →  curl_ff91…ff117:         200 ✅
                    →  curl_safari17+:          200 ✅
                    →  curl_edge99/101:         403
```

**Interpretasi:** Cloudflare memblokir berdasarkan **JA3/JA4 TLS fingerprint**, bukan User-Agent. Fingerprint browser modern (Chrome ≥119, Firefox modern, Safari 17+) lolos; fingerprint lama tidak.

**Konsekuensi arsitektur (bukan opsional):**
- Client HTTP biasa (`fetch`, `axios`, Python `requests`, `curl`) **tidak akan pernah** bisa akses Bayt/Indeed/Naukrigulf.
- Butuh salah satu: **`curl-impersonate`** (binary ini, sudah tersedia via `nix run nixpkgs#curl-impersonate`), **`curl_cffi`** (binding Python, yang dipakai JobSpy), atau **real browser** (Chromium).
- Rekomendasi: bungkus `curl-impersonate` sebagai "fetcher" default untuk Tier-2. Deterministik, ringan, tanpa overhead browser.

Catatan penting: **chromium versi Nix sempat gagal jalan** (exit 127 = 26 shared library hilang — `libglib`, `libnss3`, dll). Workstation ini Nix-based dan Chrome bundled Puppeteer tidak melihat lib sistem. Ini masalah environment, bukan masalah kode, tapi wajib diselesaikan sebelum fitur autofill Playwright digarap. Fallback: `nix run nixpkgs#chromium` (Chromium 137 berhasil di-build).

### 6.3 Dua jebakan yang sudah ketemu (dan harus masuk desain connector)

1. **SmartRecruiters silent failure.** Token salah → `HTTP 200` dengan `{"totalFound":0,"content":[]}`. Tidak ada error. Connector **wajib** memvalidasi token lewat sinyal lain (mis. halaman publik `jobs.smartrecruiters.com/{token}` → 301/200 vs 404), karena HTTP status tidak bisa dipercaya. Ini pola umum di board API — anggap semua 200 sebagai "belum tentu ada data".
2. **Bayt: path index ≠ path search.** `/en/uae/jobs/` → 200; `/en/uae/jobs/software-engineer-jobs/` → **403**; `/en/uae/jobs/?text=software+engineer` → **200**. Path slug statis lebih agresif di-filter. Pakai **query param**, bukan path slug.

### 6.4 Strategi sumber (menggantikan asumsi awal)

**Insight: jangan lawan LinkedIn. Index lapisan di bawahnya.** Mayoritas lowongan yang muncul di LinkedIn/Indeed adalah mirror dari requisition di ATS perusahaan, dan ATS board API memberi data lebih bersih + sumber kebenaran + tanpa anti-bot.

Urutan pengerjaan:

1. **Tier-1 ATS APIs** (Greenhouse, Ashby, Lever, SmartRecruiters) — nol risiko anti-bot, data terstruktur penuh, volume besar per token.
   - Masalah bootstrap: **peta `company → token`**. Cara isi: harvest dari URL listing di aggregator + daftar komunitas, validasi token, cache hasil.
2. **Tier-1 aggregator publik** (Remotive, RemoteOK, Arbeitnow, Himalayas, Jobicy, WWR, HN) — cepat diimplementasi, coverage remote/regional, tanpa key.
3. **Tier-2 board dengan TLS impersonation** (Bayt ✅, Indeed ✅) — via `curl-impersonate`. Rate limit ketat + rotasi fingerprint.
4. **Naukrigulf / Glassdoor** — butuh browser render atau proxy berbayar. Tunda ke fase akhir.
5. **LinkedIn guest endpoint** — bekerja, tapi rapuh dan ToS-abu-abu. Posisi paling aman: **browser extension sisi user** (baca DOM lowongan yang user buka, kirim JSON ternormalisasi). Server-side scraping = plan B dengan proxy.

**Batasan volume yang wajib didesain sejak awal:** semua board membatasi ~1.000 hasil per query. Untuk coverage luas → **query fan-out** (kombinasi keyword × lokasi × seniority), bukan satu query besar.

**Verifikasi berkelanjutan:** tiap connector butuh health check harian (request nyata + assert ada data) supaya tidak ada connector yang "mati diam-diam" — persis pola kegagalan SmartRecruiters di §6.3.

## 7. Kenapa v1 Semi-Auto Apply

- Workday/Taleo/iCIMS: multi-step, bikin akun per tenant, MFA, pertanyaan custom per perusahaan. Full auto = biaya engineering besar + rapuh.
- Auto-submit massal = ban risk akun job board, dan bisa jadi pelanggaran ToS board + ATS.
- Semi-auto tetap menghapus 90% kerja manual (mengisi form) dengan 20% risikonya.
- Workday: realistisnya semi-auto permanen, bukan "nanti di-hardcode".

## 8. Tailoring Anti-Fabrikasi (desain teknis)

Masalah: LLM cenderung menambah skill/tool/angka supaya cocok.

Desain:
1. Master CV dipecah ke **fakta atomik** dengan ID. Tiap fakta punya `entities[]` (tool, nama, perusahaan, sertifikasi) dan `numbers[]` (metrik).
2. LLM hanya diberi **subset fakta** (selected per JD) dan diminta: pilih, urutkan, parafrase. Output = referensi `fact_id` + teks baru.
3. **Verifier pass** (deterministik, bukan LLM):
   - Ekstrak entity dari teks baru (NER + kamus skill) → harus subset dari gabungan entity fakta yang dirujuk.
   - Ekstrak angka → harus subset dari `numbers[]` fakta sumber.
   - Tool/teknologi baru yang tidak ada di fakta sumber → **reject**, retry dengan instruksi lebih ketat; maks 2 retry lalu fallback ke teks fakta verbatim.
4. Simpan `diff_summary` (apa yang diubah dari versi sebelumnya) → transparansi + audit.
5. Yang **tidak boleh** dilakukan: mengarang angka baru, mempromosikan "familiar" jadi "expert", menambah tool yang tidak ada, mengubah tanggal.

Ini yang membedakan tool serius dari "AI wrapper": constraint-nya engineering, bukan cuma prompt.

## 9. Stack — Opsi

**Fakta environment (terverifikasi di workstation ini):**

| Tool | Status |
|---|---|
| Node 22.23, Bun 1.4.2, pnpm 10.11 | ✅ ada |
| PostgreSQL 17.5, Redis 7.2 | ✅ binary native (server belum jalan) |
| Docker 27.5 + compose v2 | ✅ ada |
| Python 3.14 | ⚠️ **tanpa pip** (Nix env) — instalasi paket Python perlu `%pip`/venv, bukan `pip` global |
| Chromium | ⚠️ bundled Puppeteer **gagal** (26 lib hilang); `nix run nixpkgs#chromium` → Chromium 137 ✅ |
| `curl-impersonate` | ✅ via `nix run nixpkgs#curl-impersonate` (0.8.0, semua fingerprint chrome/ff/safari) |
| **`pgvector`** | ❌ **tidak ada** di instalasi Postgres ini — perlu setup terpisah (Docker image `pgvector/pgvector`, atau `nix` dengan extension). Ini memblokir rencana embedding di §M5. |

| Layer | Opsi A (rekomendasi) | Opsi B | Catatan |
|---|---|---|---|
| Bahasa | TypeScript semua | TS + Python | TS-only = 1 toolchain, Playwright native, type sharing FE/BE. Python unggul untuk PDF — tapi env ini Python tanpa pip, jadi TS lebih mulus |
| Monorepo | Bun workspaces (+ `pnpm` bila perlu) | Turborepo | Bun sudah ada (1.4.2) |
| Web | Next.js (App Router) | Remix/SvelteKit | Next.js paling matang untuk SSR + auth |
| Worker | BullMQ + Redis (Redis 7 native ✓) | Trigger.dev | Redis lokal udah ada |
| DB | Postgres 17 + `tsvector` FTS | + `pgvector` | ⚠️ `pgvector` **belum terpasang**; embedding butuh Docker image `pgvector/pgvector`. Sampai itu beres, ranking pakai FTS + LLM saja |
| **HTTP Tier-2** | **`curl-impersonate`** | `curl_cffi` (Python) | *Terbukti*: chrome124/ff117/safari17 → 200; curl biasa → 403. Wajib, bukan opsional (§6.2) |
| Parsing PDF | `pdfjs-dist` | `pdfplumber` (Python) | Butuh akses koordinat, bukan cuma teks |
| Render CV | HTML/CSS → Chromium (Playwright) + `docx` lib | LaTeX | ⚠️ Chromium perlu fix dulu (lihat tabel atas) |
| Browser automation | Playwright | Puppeteer | Playwright sekaligus untuk scraping browser-based |
| Storage file | MinIO / filesystem lokal | S3 | v1 lokal cukup |
| LLM | Abstraksi provider: Anthropic/OpenAI/OpenRouter + Ollama fallback | Satu vendor | Abstraksi = bisa turunkan biaya, hindari lock-in |
| Deploy | docker-compose lokal → VPS/Fly.io | Railway | Ada Docker 27 + compose v2 |

**Biaya LLM `[EST]`:** tailoring 1 CV ≈ 10–20k token input, 2–3k output. Kelas Sonnet ≈ $0.03–0.09/CV. 100 aplikasi/bulan ≈ $5–9 + rerank (murah pakai model kecil). Angka bisa berubah; jangan dijadikan patokan budget final.

**Strategi hemat:** cache by `description_hash`, model kecil untuk klasifikasi/section-splitting, batch rerank banyak JD dalam 1 call, embedding lokal.

## 10. Risiko & Legal

| Risiko | Dampak | Mitigasi |
|---|---|---|
| Scraping melanggar ToS board | Ban akun, takedown | ATS-first, extension sisi user, rate limit, API resmi |
| Auto-submit massal | Ban, komplain perusahaan | v1 semi-auto, human submit |
| Fabrikasi CV | Etika + hukum (misrepresentation), rusak reputasi | Verifier deterministik §8 |
| PII (kalau jadi SaaS) | GDPR/UU PDP | Enkripsi at-rest, retensi, data residency, DPA |
| Anti-bot LinkedIn berubah | Connector mati | Deteksi kegagalan + alert, extension sebagai fallback |
| **Cloudflare update fingerprint check** | Bayt/Indeed/Naukrigulf mati serentak — *terbukti bergantung TLS fingerprint, §6.2* | Pin versi `curl-impersonate`, health check harian, jalur upgrade cepat; jangan hardcode 1 fingerprint |
| **Connector "hidup tapi kosong"** | Data hilang diam-diam — *terbukti di SmartRecruiters, §6.3* | Assert jumlah record > 0, bukan assert HTTP 200 |
| **Chromium bundled gagal jalan di env ini** | Blokir fitur autofill (Playwright) — *exit 127, 26 lib hilang* | Pakai `nix run nixpkgs#chromium`, atau fix lib lewat `nix-shell`; verifikasi sebelum F7 |
| Biaya LLM melonjak | Margin | Cache, model kecil, kuota per user |
| Kualitas match jelek | Produk gak dipakai | Kalibrasi dari outcome, eval set harian |

## 11. Roadmap Kasar (belum PRD)

**Prinsip urutan: de-risk lapisan data lebih dulu.** Probe §6 membuktikan sumber data adalah bagian paling rapuh dan tidak bisa diprediksi dari dokumen — jadi buktikan dengan kode jalan sebelum membangun UI/pipeline di atasnya.

| Fase | Isi | Exit criteria |
|---|---|---|
| F0 Brainstorm | Dokumen ini + **probe sumber (§6) + keputusan §12** | ✅ Probe selesai; keputusan terjawab → PRD bisa ditulis |
| F1 PRD | User story, acceptance criteria, metrik | PRD disetujui |
| F2 Tech spec | Schema DB, interface `Connector`, kontrak API, spesifikasi verifier anti-fabrikasi | Spec disetujui |
| F3 **Vertical slice data** | Monorepo + `Connector` framework + fetcher `curl-impersonate` + 4 connector (Greenhouse, Ashby, SmartRecruiters, Bayt) → persist ke Postgres | **≥5.000 lowongan ter-index dari ≥4 sumber berbeda**, dedupe dasar jalan, health check mendeteksi connector kosong |
| F4 CV ingestion | Parse PDF/DOCX → master CV JSON + fakta atomik | Re-parse CV sama → JSON identik (idempoten) |
| F5 ATS engine | Role playbook, coverage score, gap report, **parseability linter** | Gap report benar untuk 5 role berbeda; linter mendeteksi skill di dalam tabel |
| F6 Tailoring | Selector fakta + LLM + **verifier deterministik** + 1 template | 10 CV tailored, **0 fabrikasi lolos verifier** |
| F7 Ranking | FTS + rerank LLM + feedback shortlist | Top-10 relevan secara manual review pada 20 lowongan uji |
| F8 Autofill | Adapter Greenhouse/Lever/Ashby via Playwright — **blocked sampai Chromium fix (§9)** | 5 form terisi otomatis, submit manual |
| F9 Web UI | Dashboard, shortlist, editor CV, tracking | Bisa dipakai tanpa CLI |
| F10 Deploy + monitoring | Docker compose, log, alert, health check terjadwal | Uptime + alert connector mati jalan |
| F11 QA/eval | Eval set kualitas match, regression test antar rilis | Skor eval stabil antar rilis |

## 12. Keputusan (FINAL)

Diputuskan 2026-10-07. Enam keputusan ini mengikat PRD & tech spec.

| # | Keputusan | Pilihan | Konsekuensi |
|---|---|---|---|
| 1 | **Scope v1** | Personal tool dulu, arsitektur siap SaaS | Wajib ada `user_id` + tenant boundary di schema sejak awal. TIDAK ada auth/billing di v1 |
| 2 | **Mode apply** | Semi-auto + tracking | App isi form s/d halaman review; submit manual. Workday/Taleo = out of scope v1 |
| 3 | **Runtime** | TypeScript semua, monorepo Bun | Satu toolchain. Scraping Tier-2 lewat binary `curl-impersonate` (bukan Python `curl_cffi`). Playwright native |
| 4 | **LLM** | Cloud API multi-provider + Ollama fallback | Interface provider wajib. Task murah (klasifikasi, section-split, embedding) → Ollama |
| 5 | **Output CV** | PDF + DOCX + TXT | Tiga renderer wajib. DOCX diprioritaskan karena parsing ATS lebih bersih |
| 6 | **Deploy** | Local docker-compose → VPS | Compose file jadi artefak v1. Tidak ada dependency cloud proprietary |

**Implikasi keputusan #1 terhadap schema:** semua tabel utama punya `user_id`. Bahkan saat personal-only, query tetap difilter `user_id` — supaya multi-tenant nanti bukan migrasi besar.

**Implikasi keputusan #3:** `curl-impersonate` adalah *runtime dependency* biner, bukan library npm. Perlu di-vendor ke Docker image dan diverifikasi ada saat startup (fail fast kalau hilang).

**Blocker terbuka yang diwarisi ke tech spec:**
- Chromium bundled gagal jalan (26 lib hilang) → F8 autofill tidak bisa dimulai sebelum ini beres.
- `pgvector` tidak ada di Postgres lokal → keputusan: pakai Docker image `pgvector/pgvector` untuk dev, atau tunda embedding dan mulai dengan FTS saja.

## 13. Artefak F0

- `docs/00-brainstorm.md` — dokumen ini
- `docs/probes/probe-sources.sh` — script reprodusibel, dijalankan 2026-10-07: **14 ok / 3 gagal** (gagal = Adzuna, Glassdoor, Jooble — semuanya butuh key/proxy berbayar, sesuai ekspektasi)
