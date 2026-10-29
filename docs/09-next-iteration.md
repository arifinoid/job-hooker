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
| **IMP-004** | Audit coverage | 144 test di-skip tanpa `RUN_DB_TESTS`, jadi angka coverage lokal (59%) menyesatkan; `loadMvpScorecard` dan test CORS `cv-routes` cuma lulus kalau data pilot / `CORS_ORIGINS` tersedia | Coverage cuma berarti kalau suite integrasi ikut jalan; `apps/cli` bergantung data pilot, test CORS butuh env | Job CI `integration` menjalankan seluruh suite + lcov, ambang ditegakkan `scripts/coverage-gate.ts`; `apps/cli` dikeluarkan dari job | `VERIFIED` | CI: 493 pass / 7 skip / 0 fail; gate 76.85% baris / 83.21% fungsi |

---

## 2. P0 MVP Sprint (Product-Driven)

Tiga kartu ini yang paling cepat mengubah "MVP teknis" menjadi "MVP produk yang bisa dibuktikan". Urutan kerja: **JH-066 $\rightarrow$ JH-074 $\rightarrow$ JH-075**.

| ID | Fokus | Output | Gate |
|---|---|---|---|
| **JH-066** | Keamanan PII | GET yang memuat CV tidak terbuka saat `AUTH_DISABLED=1` + token kosong | Test HTTP menolak akses PII tanpa auth/localhost |
| **JH-074** | Scorecard MVP | `bun run cli mvp` membaca DB + eval dan mencetak G3/G4/G5/G6/G7 | Angka yang sama dengan PRD §2, read-only |
| **JH-075** | Pilot kit | Runbook 50 lamaran + template CSV timing/outcome + import | Satu pilot run bisa dimulai hanya dengan runbook |

**Definisi selesai sprint:** auth PII tertutup, `cli mvp` mengeluarkan angka, dan pilot 50 lamaran punya prosedur yang bisa diikuti.

---

## 3. Feature Board

| ID | Task | Prioritas | Status | Depends on | Sumber |
|---|---|---|---|---|---|
| JH-056 | Viewer tailored CV di web (isi + diff) | P2 | `TODO` | JH-050 | `05-video-fidelity.md` §6 |
| JH-057 | Halaman shortlist khusus (bukan `/jobs`) | P2 | `TODO` | JH-049 | `05-video-fidelity.md` §6 |
| JH-058 | Halaman web Matching Insights | P2 | `TODO` | JH-053 | `05-video-fidelity.md` §6 |
| JH-059 | Jawaban form per-lowongan (bukan global) | P2 | `TODO` | JH-032, JH-052 | `05-video-fidelity.md` §3 (8b) |
| JH-060 | Perluas allowlist autofill (Workday/Indeed/LinkedIn bila perlu) | P2 | `TODO` | JH-031, JH-033 | `05-video-fidelity.md` §6 |
| JH-061 | Verifikasi Indeed live dengan `CURL_IMPERSONATE_DIR` | P2 | `TODO` | JH-051 | `05-video-fidelity.md` §6 |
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
| JH-074 | MVP scorecard (`cli mvp`: G3/G4/G5/G6/G7) | **P0** | `TODO` | JH-040, JH-053 | PRD §2, §7 |
| JH-075 | Pilot kit 50 lamaran (runbook + CSV + import) | **P0** | `TODO` | JH-074 | PRD §7 |
| JH-076 | Connector JobStreet (SEEK search API: id/my/sg/ph) | P2 | `DONE` | JH-001 | probe 2026-10-28 |
| JH-077 | Multi-user fase 0: `application.user_id` + `UNIQUE (job_id, user_id)`, `alert_state` per user, backfill | P1 | `TODO` | JH-062 | [`11-multi-user.md`](11-multi-user.md) §6 |
| JH-078 | Multi-user fase 1: register/login/logout/me, `currentUser()`, CLI `--user` | P1 | `TODO` | JH-077 | [`11-multi-user.md`](11-multi-user.md) §6 |
| JH-079 | Multi-user fase 2: isolasi + test lintas-user + rate limit per user | P1 | `TODO` | JH-078 | [`11-multi-user.md`](11-multi-user.md) §6 |
| JH-080 | Multi-user fase 3: export/erase/retention per user (+ envelope encryption opsional) | P2 | `TODO` | JH-079 | [`11-multi-user.md`](11-multi-user.md) §6 |
| JH-081 | Coverage gate di CI (lcov + `scripts/coverage-gate.ts`, ambang 75% baris / 80% fungsi) | P2 | `DONE` | — | audit coverage 2026-10-28 |
| JH-082 | `bun run coverage` tanpa skip: `scripts/coverage.ts` bikin database sekali pakai, migrate, jalan seluruh suite, lalu drop; dipakai juga oleh job CI `integration` | P2 | `DONE` | — | JH-081 (144 test DB di-skip di lokal) |
| JH-083 | `bun run test:browser`: jalanin 3 test browser dengan Chromium lokal kalau bisa launch, kalau tidak lewat image compose `api` (base Playwright) dengan working tree di-mount; dipakai job CI `browser-smoke` | P2 | `DONE` | — | JH-082 (7 skip sisa) |

---

## 4. MVP Verdict (per 2026-10-23)

| Goal | Target v1 | Status | Bukti / alasan |
|---|---|---|---|
| G1 | < 5 menit per lamaran | ⚠️ Belum terukur | Alur search $\rightarrow$ shortlist $\rightarrow$ tailor $\rightarrow$ apply-prepare ada; submit tetap manual dan host autofill terbatas. |
| G2 | > 60% shortlist di-apply | ⚠️ Belum ada data | Butbut pilot; insights sudah siap menghitung |
| G3 | $\ge$ 100 lamaran/bulan | ⚠️ Belum dijalankan | Bulk runner mendukung 100 baris, tetapi belum ada run nyata |
| G4 | 0 pelanggaran verifier | ✅ Di kode + eval | Verifier binding + eval 0 violations; belum diuji pada CV/JD nyata dalam jumlah besar |
| G5 | $\ge$ 85% must-have coverage | ⚠️ Belum terukur | Coverage dihitung per variant, tidak ada agregat terhadap JD nyata |
| G6 | 100% connector hidup / alert < 24 jam | ⚠️ Parsial | Monitoring + alert + health ada; Indeed belum diverifikasi live, sumber Tier-2 rapuh |
| G7 | Callback rate baseline | ⚠️ Instrumentasi ada, baseline kosong | `outcome_event` + insights siap; database dev sengaja kosong |

---

## 5. Related
- Backlog resmi: [`04-roadmap.md`](04-roadmap.md)
- Peta fidelity + checklist: [`05-video-fidelity.md`](05-video-fidelity.md)
- Privasi + out of scope: [`06-privacy.md`](06-privacy.md)
- Katalog error code: `apps/api/src/presentation/errors.ts`
