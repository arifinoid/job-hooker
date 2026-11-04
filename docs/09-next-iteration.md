# 09 — Next Iteration & Improvement Ledger

> **Status:** Active feedback loop for continuous improvement.
> **Goal:** Transform "feature-driven" development into "data-driven" improvement.
> **Method:** Observation (from Verify/Test) $\rightarrow$ Root Cause $\rightarrow$ Proposed Improvement $\rightarrow$ Verification.

---

## 1. Improvement Ledger (Data-Driven)

This table tracks systematic improvements derived from E2E tests, user feedback, and performance logs. 

| ID | Source | Observation | Analysis | Proposed Action | Status | Verification |
|:---|:---|:---|:---|:---|:---:|:---|
| **IMP-001** | E2E Test | Playwright failed to launch in local env (libglib-2.0.so.0 missing) | Local environment lacks browser system dependencies; project relies on Docker for parity. | Ensure E2E tests only run in `mcr.microsoft.com/playwright` container via CI or local Docker. | `VERIFIED` | CI pipeline passes |
| **IMP-002** | E2E Test | Need for consistent browser state during tests | Tests currently use file:// fixtures but lack a standardized way to mock user PII data. | Implement a `test-user-data.json` fixture for consistent E2E assertions. | `BACKLOG` | `autofill.spec.ts` uses consistent data |
| **IMP-003** | Review | Local temp files (`resume.txt`, `t`) accidentally committed | `.gitignore` was insufficient for local workspace artifacts. | Update `.gitignore` to cover common temp files and workspace-specific artifacts. | `VERIFIED` | `git status` clean |
| **IMP-006** | User feedback | Pertanyaan custom ATS ("How did you hear about us?", "Have you ever worked for Figma before?") selalu kosong, jadi jawaban yang sama diketik ulang di tiap posting | Skema jawaban yang ada cuma 9 field tetap, dan pertanyaan bebas tidak punya tempat. Mencocokkan "mirip" berbahaya: "authorized to work in the US" vs "Canada" beda satu kata tapi beda jawaban | Tabel `answer_bank` + `matchBankAnswer` yang hanya menerima teks pertanyaan **persis** (setelah normalisasi), `scope` company untuk pertanyaan yang menyebut perusahaan, dan loop simpan-jawaban di `/apply/review/:id` | `VERIFIED` | 13 test matcher+plan, 8 test DB, 5 test route; jawaban company tidak dipakai di form perusahaan lain; browser suite 76 pass |
| **IMP-005** | User feedback | Tiga portal (`lemon.io`, `remotive.com`, `weworkremotely.com`) baru menampilkan lowongan setelah daftar akun atau langganan, jadi klik Apply berakhir di halaman register | Blokir per **source** tidak cukup: `lemon.io` bukan connector, ia cuma muncul sebagai tautan dari source lain. Yang perlu difilter adalah **host tautan** lowongan, dan itu harus berlaku surut untuk baris yang sudah kecrawl | Daftar `blocked_domains` per user di `user_settings` (migrasi 0013), difilter di `searchJobsPage` (dipakai `/jobs`, `/shortlist`, `/apply-run`); kartu Settings + tombol ban di kartu job | `VERIFIED` | 4 test DB filter (host, subdomain, path yang cuma menyebut nama, list kosong) + test route settings; tombol blokir menghilangkan baris tanpa re-ingest |
| **IMP-004** | Audit coverage | 144 test di-skip tanpa `RUN_DB_TESTS`, jadi angka coverage lokal (59%) menyesatkan; `loadMvpScorecard` dan test CORS `cv-routes` cuma lulus kalau data pilot / `CORS_ORIGINS` tersedia | Coverage cuma berarti kalau suite integrasi ikut jalan; `apps/cli` bergantung data pilot, test CORS butuh env | Job CI `integration` menjalankan seluruh suite + lcov, ambang ditegakkan `scripts/coverage-gate.ts`; `apps/cli` dikeluarkan dari job | `VERIFIED` | CI: 493 pass / 7 skip / 0 fail; gate 76.85% baris / 83.21% fungsi |
| **IMP-009** | User request | Halaman posting sering bukan form, dan resolver HTTP-only tidak bisa menemukannya | Probe 2026-11-03: Jobicy menaut ke situs employer, himalayas.app/indeed.com 403, Stripe memuat form lewat JavaScript. Yang bekerja: klik satu kali di browser lalu periksa semua tab/iframe yang terbuka | Modul `apply-link.ts` (klik 1x, hanya teks apply, hasil wajib allowlisted) dipakai `prepareApplication`; `APPLY_FOLLOW_HOP=0` mematikan hop di environment tanpa browser | `VERIFIED` | Stripe `?gh_jid=8241333` → `job-boards.greenhouse.io/embed/job_app?for=stripe&token=8241333`; 5 test browser; suite 715 pass / 0 fail |
| **IMP-008** | Apply run (DB) | 8 dari 9 percobaan prepare berakhir `blocked`; semuanya menunjuk `indeed.com` (6, `/rc/clk?jk=`) dan `jobicy.com` (2, postings sudah 410) — bukan form ATS | Allowlist bukan akar masalahnya: URL yang disimpan adalah halaman agregator, dan form sebenarnya satu hop di belakangnya. Menambah host ATS baru tidak menolong karena host-nya memang bukan ATS | `JH-093` resolver satu hop; probe mencatat Workday/Indeed/LinkedIn/SmartRecruiters sebagai tidak layak | `BACKLOG` | 9 baris `apply_preparation` di DB dev (8 `blocked`); SmartRecruiters `oneclick-ui` 403 di Chromium headless |
| **IMP-011** | Audit data dev (lanjutan IMP-010) | 1.045 posting tetap tanpa deskripsi walau connector-nya sudah bisa membacanya. Akarnya bukan parsing: `persistJob` hanya memperbarui `last_seen_at` saat posting sudah ada, jadi baris yang masuk sebelum connector belajar membaca deskripsi tidak pernah terisi lagi — seberapa sering pun ia terlihat. Re-ingest juga tidak menolong: halaman pertama board yang di-ingest ulang bukan baris-baris lama itu | Tiga perubahan: (1) `persistJob` **mengisi** deskripsi yang kosong (tidak pernah menimpa yang sudah ada, karena dua board bisa menulis teks berbeda untuk posting yang sama); (2) Glints kini membaca deskripsi dari halaman detail (`descriptionJsonString` berupa Draft.js raw state, bukan HTML) saat ingest **dan** lewat `describe()`; (3) `cli backfill --descriptions` menyusuri baris yang masih kosong dan meminta teksnya ke sumbernya sendiri, satu request per posting, dipacu `rateLimit` connector, dengan `--source/--limit/--dry-run` | `VERIFIED` | DB dev: 4.482 → 4.991 posting berdeskripsi (+509); glints 117 → 0 dan smartrecruiters 423 → 1; sisa 536 hampir semuanya posting kedaluwarsa (hanya 18 yang `posted_at` < 30 hari, sumbernya JobStreet/Indeed yang tidak menerbitkan deskripsi di tempat yang bisa dibaca); `bun run test` 728 pass / 0 fail |
| **IMP-010** | Audit data dev | Keyword cuma ada di 795 dari 5.527 posting (14%) dan embedding di 660 (12%). Bukan karena ekstraksinya gagal: `cli enrich` berhenti di `--limit` (default 100) dan `ingest` hanya meng-enrich batch terbaru, jadi antrean tidak pernah habis. Dampaknya bukan di shortlist (matching mengekstrak ulang kalau `job_keyword` kosong), tapi di `searchJobs`: relevance dihitung `1 - (e.vector <=> query)` lewat `LEFT JOIN job_embedding`, jadi posting tanpa vektor dapat NULL dan tidak pernah ikut ranking semantik — 88% korpus. Gap analysis (`listJobKeywords`) dan skor coverage `cli mvp` juga membaca tabel langsung tanpa fallback | `drainEnrichment` di `@jh/pipeline` mem-paging `(last_seen_at, id)` sampai antrean kosong: offset akan melewati baris karena baris keluar dari antrean saat diproses, dan posting yang deskripsinya tidak menghasilkan keyword akan menempel di kepala antrean selamanya. `cli enrich --all [--max]` mencetak progres per batch dan sisa antrean (`remaining`), bukan mengklaim "queue empty" padahal provider menolak. Embedding dipecah 16 posting per request dan di-retry sampai dua kali setelah 60 detik saat 429 — provider menghitung token per request **dan** per menit, sehingga satu request 100 posting ditolak seluruhnya dan vektor yang seharusnya masuk ikut hilang | `VERIFIED` | DB dev: keyword 795 → 4.482, embedding 660 → 4.482 (semua posting yang punya deskripsi); dua pass `cli enrich --all` (3.822 job 13 menit, lalu 2.422 job 28 menit karena rate limit) berakhir `queue empty`; `bun run test` 717 pass / 0 fail |
| **IMP-007** | User request | Tiga portal baru diminta (`jobs.ch`, `expatriates.com`, `jobscout24.ch`); ternyata hanya satu yang bisa dipakai | jobs.ch menaruh `ItemList` JSON-LD di halaman listing biasa (20 `JobPosting`/halaman, `?page=`, `?location=`), jadi tidak perlu `/api/` yang dilarang `robots.txt`. expatriates.com butuh TLS impersonation dan JSON-LD-nya cuma berisi judul + URL (tanpa perusahaan, tanggal, deskripsi). jobscout24.ch diblokir Azure Front Door di semua profil | Connector `jobsch` (Tier-1); expatriates `PARKED`; jobscout24 `BLOCKED` | `VERIFIED` | probe 2026-11-03: jobs.ch 200 plain curl + 20 `JobPosting`/halaman, expatriates 403 plain / 200 impersonate, jobscout24 403 di `chrome124`/`ff117`/`safari15_5` |

---

## 2. P0 MVP Sprint (Product-Driven) — SELESAI

Tiga kartu ini yang paling cepat mengubah "MVP teknis" menjadi "MVP produk yang bisa dibuktikan". Urutan kerja: **JH-066 $\rightarrow$ JH-074 $\rightarrow$ JH-075**. Ketiganya sudah `DONE`.

| ID | Fokus | Output | Gate | Status |
|---|---|---|---|---|
| **JH-066** | Keamanan PII | GET yang memuat CV tidak terbuka saat `AUTH_DISABLED=1` + token kosong | Test HTTP menolak akses PII tanpa auth/localhost | `DONE` |
| **JH-074** | Scorecard MVP | `bun run cli mvp` membaca DB + eval + CSV pilot dan mencetak G1–G7 | Angka yang sama dengan PRD §2, read-only | `DONE` |
| **JH-075** | Pilot kit | Runbook 50 lamaran + template CSV timing/outcome + import `--pilot` | Satu pilot run bisa dimulai hanya dengan runbook | `DONE` |

**Definisi selesai sprint:** auth PII tertutup, `cli mvp` mengeluarkan angka, dan pilot 50 lamaran punya prosedur yang bisa diikuti. Ketiganya sudah terpenuhi.

**Sisa kerja sprint ini bukan lagi kode:** jalankan pilot 50 lamaran menurut [`10-mvp-pilot.md`](10-mvp-pilot.md). Angka G1/G2/G7 baru keluar setelah `var/pilot/applications.csv` terisi; scorecard sengaja tidak menebak.

---

## 3. Feature Board

| ID | Task | Prioritas | Status | Depends on | Sumber |
|---|---|---|---|---|---|
| JH-056 | Viewer tailored CV di web (isi + diff) | P2 | `DONE` | JH-050 | `05-video-fidelity.md` §6 |
| JH-057 | Halaman shortlist khusus (bukan `/jobs`) | P2 | `DONE` | JH-049 | `05-video-fidelity.md` §6 |
| JH-058 | Halaman web Matching Insights | P2 | `DONE` | JH-053 | `05-video-fidelity.md` §6 |
| JH-059 | Jawaban form per-lowongan (bukan global) | P2 | `DONE` | JH-032, JH-052 | `05-video-fidelity.md` §3 (8b) |
| JH-060 | Perluas allowlist autofill (Workday/Indeed/LinkedIn) | P2 | `PARKED` | JH-031, JH-033 | probe 2026-11-03: Workday 0 posting di DB, Indeed/LinkedIn apply wajib login, SmartRecruiters `oneclick-ui` 403 challenge di Chromium headless — pindah ke JH-093 |
| JH-093 | Apply-URL hop: buka posting yang bukan ATS, klik **satu** kontrol "Apply", lalu isi form hanya kalau browser mendarat di ATS yang allowlisted; URL asal disimpan sebagai `resolvedFrom` | P2 | `DONE` | JH-060 | probe 2026-11-03: 8 dari 9 `apply_preparation` `blocked` karena URL-nya halaman agregator |
| JH-094 | Backfill enrichment: `cli enrich --all` memproses seluruh antrean (bukan 100 posting terbaru), dengan paging `(last_seen_at, id)` | P2 | `DONE` | JH-046 | audit DB dev 2026-11-04: keyword 14%, embedding 12% |
| JH-095 | Backfill deskripsi untuk posting yang connector-nya tidak membawa deskripsi (1.045 baris) supaya ikut ter-enrich | P3 | `DONE` | JH-094 | audit DB dev 2026-11-04 |
| JH-061 | Verifikasi Indeed live dengan `CURL_IMPERSONATE_DIR` | P2 | `DONE` | JH-051 | `05-video-fidelity.md` §6 |
| JH-062 | **Epic:** multi-user (auth + isolasi data) | P1 | `TODO` | JH-074, JH-075 | [`11-multi-user.md`](11-multi-user.md) |
| JH-063 | Terjemahkan API error code di web | P3 | `TODO` | JH-046 fase 2 | `apps/api/src/presentation/errors.ts` |
| JH-064 | DOCX text extraction round-trip | P3 | `TODO` | JH-021 | TODO di `packages/renderer/src/renderer-docx.ts:257` |
| JH-065 | Implementasi `FetchMode "browser"` + selaraskan profil default | P3 | `TODO` | JH-001 | TODO + drift `packages/fetcher/src/index.ts` |
| JH-066 | Tutup gap auth GET (P0, keamanan) | **P0** | `DONE` | JH-026 | `05-video-fidelity.md` §8 |
| JH-067 | Hapus 4 method client mati | P3 | `TODO` | — | `apps/web/src/api/index.ts` |
| JH-068 | Sinkronkan README | P3 | `TODO` | — | `05-video-fidelity.md` §8 |
| JH-069 | Test komponen web | P3 | `TODO` | — | `05-video-fidelity.md` §8 |
| JH-070 | Segarkan checklist fidelity + tabel drift | P3 | `TODO` | JH-056..JH-061 | audit 2026-10-22 |
| JH-071 | Anonimisasi / pseudonymisasi data | — | `PARKED` | keputusan produk | `06-privacy.md` §8 |
| JH-072 | Data residency per wilayah | — | `PARKED` | mode SaaS | `06-privacy.md` §8 |
| JH-073 | Workflow DSR otomatis (tiket, SLA, verifikasi identitas) | — | `PARKED` | mode SaaS | `06-privacy.md` §8 |
| JH-074 | MVP scorecard (`cli mvp`: G1–G7) | **P0** | `DONE` | JH-040, JH-053 | PRD §2, §7 |
| JH-075 | Pilot kit 50 lamaran (runbook + CSV template + `--pilot` import) | **P0** | `DONE` | JH-074 | PRD §7 |
| JH-076 | Connector JobStreet (SEEK search API: id/my/sg/ph) | P2 | `DONE` | JH-001 | probe 2026-10-28 |
| JH-077 | Multi-user fase 0: `application.user_id` + `UNIQUE (job_id, user_id)`, `alert_state` per user, backfill | P1 | `TODO` | JH-062 | [`11-multi-user.md`](11-multi-user.md) §6 |
| JH-078 | Multi-user fase 1: register/login/logout/me, `currentUser()`, CLI `--user` | P1 | `TODO` | JH-077 | [`11-multi-user.md`](11-multi-user.md) §6 |
| JH-079 | Multi-user fase 2: isolasi + test lintas-user + rate limit per user | P1 | `TODO` | JH-078 | [`11-multi-user.md`](11-multi-user.md) §6 |
| JH-080 | Multi-user fase 3: export/erase/retention per user (+ envelope encryption opsional) | P2 | `TODO` | JH-079 | [`11-multi-user.md`](11-multi-user.md) §6 |
| JH-081 | Coverage gate di CI (lcov + `scripts/coverage-gate.ts`, ambang 75% baris / 80% fungsi) | P2 | `DONE` | — | audit coverage 2026-10-28 |
| JH-082 | `bun run coverage` tanpa skip: `scripts/coverage.ts` bikin database sekali pakai, migrate, jalan seluruh suite, lalu drop; dipakai juga oleh job CI `integration` | P2 | `DONE` | — | JH-081 (144 test DB di-skip di lokal) |
| JH-083 | `bun run test:browser`: jalanin paket browser (`packages/autofill`, `packages/apply`) dengan Chromium lokal kalau bisa launch, kalau tidak lewat image compose `api` (base Playwright) dengan working tree di-mount; suite-nya (`scripts/browser-suite.ts`) membuka gate DB juga, jadi `applyMany` tidak lagi skip; dipakai job CI `browser-smoke` | P2 | `DONE` | — | JH-082 (7 skip sisa) |
| JH-084 | `bun run test` menjalankan seluruh suite di database sekali pakai (`scripts/test.ts` + `scripts/scratch-db.ts`), `bun run test:unit` untuk loop tanpa DB; path eksplisit supaya spec Playwright tidak terpanggil | P3 | `DONE` | — | audit 2026-10-29 (144 test DB selalu skip) |
| JH-085 | Halaman `/apply-run`: antrean top-N per lokasi + isi form + submit manual berkunci keyboard | P2 | `DONE` | JH-052, JH-057, JH-059 | `04-roadmap.md` (changelog 2026-11-02) |
| JH-086 | Auto-submit greenhouse (consent + allowlist + cap harian + receipt) | P2 | `DONE` | JH-052, JH-085 | `01-prd.md` FR-APPLY AC4 |
| JH-087 | Isi dropdown widget (react-select Greenhouse: Location, pertanyaan pilihan) supaya form wajib benar-benar lengkap | P2 | `DONE` | JH-086 | changelog 2026-11-02 (dry run live) |
| JH-088 | Blacklist portal yang minta daftar akun (`lemon.io`, `remotive`, `weworkremotely`): daftar host per user, difilter saat search/shortlist, tombol blokir di kartu job, dan `cli blocked` (`--pick` multi-select) | P2 | `DONE` | JH-057, JH-085 | feedback 2026-11-03 (portal minta register/subscribe saat Apply diklik) |
| JH-089 | Bank jawaban untuk pertanyaan custom ATS + autofill-nya (scope `generic`/`company`, simpan langsung dari halaman review) | P2 | `DONE` | JH-059, JH-087 | brainstorming 2026-11-03 |
| JH-090 | Connector jobs.ch (JSON-LD `ItemList` di halaman listing, tanpa impersonate; deskripsi diambil dari JSON-LD halaman detail) | P2 | `DONE` | JH-001 | probe 2026-11-03 |
| JH-091 | Connector expatriates.com (Tier-2): JSON-LD listing hanya `name` + `url`, detail berupa iklan baris tanpa perusahaan | P3 | `PARKED` | `CURL_IMPERSONATE_DIR` | probe 2026-11-03 (butuh impersonate, data tidak cukup untuk matching) |
| JH-092 | Connector jobscout24.ch | — | `BLOCKED` | — | probe 2026-11-03: Azure Front Door WAF menolak semua profil impersonate |

---

## 4. MVP Verdict (per 2026-10-29)

Angka di bawah ini keluaran `bun run cli mvp` pada window 30 hari
(2026-09-29 $\rightarrow$ 2026-10-29) terhadap database dev. Kolom status
memakai label yang sama dengan scorecard. Tanpa `--pilot`, G1/G2 tetap
`NO DATA` — scorecard tidak menebak.

| Goal | Target v1 | Status | Bukti / alasan |
|---|---|---|---|
| G1 | < 5 menit per lamaran | ⚠️ `NO DATA` | Belum ada `var/pilot/applications.csv`; alur search $\rightarrow$ shortlist $\rightarrow$ tailor $\rightarrow$ apply-prepare ada, submit tetap manual |
| G2 | > 60% shortlist di-apply | ⚠️ `NO DATA` | Sama: butuh CSV pilot. Infrastruktur hitungnya sudah ada di scorecard |
| G3 | $\ge$ 100 lamaran/bulan | ⚠️ `BELOW` | **15 lamaran / 30 hari** (proyeksi 30 hari: 15) |
| G4 | 0 pelanggaran verifier | ✅ `PASS` | **0 violations** dari eval; belum diuji pada CV/JD nyata dalam jumlah besar |
| G5 | $\ge$ 85% must-have coverage | ⚠️ `BELOW` | **79.0% (n=2)** — sampel masih sangat kecil, 28 variant tanpa keyword |
| G6 | 100% connector hidup / alert < 24 jam | ⚠️ `BELOW` | **16/17 sehat (94%)**; run terdegradasi terakhir: indeed 2026-10-28. Pengiriman alert tidak diperiksa scorecard |
| G7 | Callback rate baseline | ⚠️ `BASELINE` | **0.0% (0/3)** — 2 rejected, 1 ghosted, 12 masih pending. Terlalu dini untuk baseline |

**Bacaan:** G4 lolos, G3/G5/G6 di bawah target, G1/G2/G7 menunggu pilot. Satu-
satunya jalan menutup sisanya adalah menjalankan pilot 50 lamaran; tidak ada
lagi kartu P0 yang tersisa.

---

## 5. Related
- Backlog resmi: [`04-roadmap.md`](04-roadmap.md)
- Peta fidelity + checklist: [`05-video-fidelity.md`](05-video-fidelity.md)
- Privasi + out of scope: [`06-privacy.md`](06-privacy.md)
- Katalog error code: `apps/api/src/presentation/errors.ts`
