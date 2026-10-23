# 09 — Next Iteration (Kanban)

> **Status:** backlog kerja untuk iterasi berikutnya. Dibuat 2026-10-23,
> setelah JH-046 fase 2 selesai dan semua task di
> [`04-roadmap.md`](04-roadmap.md) berstatus `DONE`.
>
> **Cara pakai:** pindahkan satu kartu ke `DOING` sebelum dikerjakan, dan ke
> `DONE` hanya setelah acceptance-nya terverifikasi. ID dimulai dari JH-056
> supaya tidak bentrok dengan roadmap sebelumnya. Backlog resmi tetap
> `04-roadmap.md`; dokumen ini hanya memecah sisa pekerjaan yang belum masuk
> board sana.

Kolom status: `TODO` (belum), `DOING` (satu saja), `DONE`, `PARKED` (sengaja
ditunda; butuh keputusan produk dulu).

---

## 1. Board

| ID | Task | Prioritas | Status | Depends on | Sumber |
|---|---|---|---|---|---|
| JH-056 | Viewer tailored CV di web (isi + diff) | P2 | `TODO` | JH-050 | `05-video-fidelity.md` §6 |
| JH-057 | Halaman shortlist khusus (bukan `/jobs`) | P2 | `TODO` | JH-049 | `05-video-fidelity.md` §6 |
| JH-058 | Halaman web Matching Insights | P2 | `TODO` | JH-053 | `05-video-fidelity.md` §6 |
| JH-059 | Jawaban form per-lowongan (bukan global) | P2 | `TODO` | JH-032, JH-052 | `05-video-fidelity.md` §3 (8b) |
| JH-060 | Perluas allowlist autofill (Workday/Indeed/LinkedIn bila perlu) | P2 | `TODO` | JH-031, JH-033 | `05-video-fidelity.md` §6 |
| JH-061 | Verifikasi Indeed live dengan `CURL_IMPERSONATE_DIR` | P2 | `TODO` | JH-051 | `05-video-fidelity.md` §6 |
| JH-062 | Multi-tenancy nyata (`user_id` + scoping) | P1 | `PARKED` | keputusan produk | `05-video-fidelity.md` §5, `06-privacy.md` §8 |
| JH-063 | Terjemahkan API error code di web | P3 | `TODO` | JH-046 fase 2 | `apps/api/src/presentation/errors.ts` |
| JH-064 | DOCX text extraction round-trip | P3 | `TODO` | JH-021 | TODO di `packages/renderer/src/renderer-docx.ts:257` |
| JH-065 | Implementasi `FetchMode "browser"` + selaraskan profil default | P3 | `TODO` | JH-001 | TODO + drift `packages/fetcher/src/index.ts` |
| JH-066 | Tutup gap auth GET saat `AUTH_DISABLED=1` + token kosong | P1 | `TODO` | JH-026 | `05-video-fidelity.md` §8 |
| JH-067 | Hapus 4 method client mati | P3 | `TODO` | — | `apps/web/src/api/index.ts` |
| JH-068 | Sinkronkan README (CLI yang hilang, jumlah test) | P3 | `TODO` | — | `05-video-fidelity.md` §8 |
| JH-069 | Test komponen web | P3 | `TODO` | — | `05-video-fidelity.md` §8 |
| JH-070 | Segarkan checklist + drift `05-video-fidelity.md` §7–§8 | P3 | `TODO` | JH-056..JH-061 | audit 2026-10-22 |
| JH-071 | Anonimisasi / pseudonymisasi data | — | `PARKED` | keputusan produk | `06-privacy.md` §8 |
| JH-072 | Data residency per wilayah | — | `PARKED` | mode SaaS | `06-privacy.md` §8 |
| JH-073 | Workflow DSR otomatis (tiket, SLA, verifikasi identitas) | — | `PARKED` | mode SaaS | `06-privacy.md` §8 |

---

## 2. Detail tugas

### JH-056 — Viewer tailored CV di web
**Masalah:** setelah tailor, user hanya mendapat tombol download. Isi variant
dan perubahannya tidak pernah terlihat di UI, padahal PRD §4 langkah 5 meminta
"review 1 per 1: diff CV".
**Kerja:** endpoint baca variant (`GET /api/variants/:id` atau perluas render
metadata) + halaman/modal di `/jobs` yang menampilkan ringkasan
`diff_summary`, coverage, violations, dan preview teks/PDF.
**Acceptance:** dari satu job tailored, user bisa membuka isi variant tanpa
mengunduh; diff (tambah/hapus/ubah) tampil; variant yang tidak ada → `404
CV_NOT_FOUND` dengan code.

### JH-057 — Halaman shortlist khusus
**Masalah:** shortlist masih berupa daftar yang sama dengan `/jobs`, jadi
"top matches" tidak punya ruang kerja sendiri.
**Kerja:** route `/shortlist`, panggil `GET /api/jobs/shortlist`, tampilkan
match score + coverage, aksi bulk tailor/apply dari halaman itu.
**Acceptance:** halaman memuat shortlist terurut skor, filter seniority/remote/
lokasi bekerja, dan bulk tailor/apply bisa dimulai dari sini.

### JH-058 — Halaman web Matching Insights
**Masalah:** callback rate dan bucket insights hanya ada di API/CLI.
**Kerja:** halaman `/insights` dengan total, callback rate, bucket per skill/
seniority/location/score band/channel, dan rekomendasi bobot (dengan label
"advisory").
**Acceptance:** angka sama dengan `cli match insights`; saat sampel kurang,
halaman menampilkan "belum ada lamaran yang dijawab", bukan angka menyesatkan.

### JH-059 — Jawaban form per-lowongan
**Masalah:** `user_settings.answers` global untuk semua lowongan; PRD meminta
penyesuaian per-JD (video langkah 8b).
**Kerja:** simpan override jawaban per `application` (kolom jsonb atau tabel),
gabungkan dengan default saat `prepareApplication`; UI edit di halaman review.
**Acceptance:** dua lamaran bisa punya jawaban berbeda; tanpa override,
default global tetap dipakai; API memvalidasi skema yang sama.

### JH-060 — Perluas allowlist autofill
**Masalah:** hanya `greenhouse.io`, `lever.co`, `ashbyhq.com` yang boleh dibuka.
**Kerja:** tambah adapter/host satu per satu **hanya setelah** form-nya diuji;
setiap host butuh fixture + test safety. Workday/Taleo/iCIMS tetap non-goal v1
kalau butuh akun/MFA.
**Acceptance:** host baru punya fixture test, submit tetap tidak pernah diklik,
dan host di luar allowlist tetap `blocked`.

### JH-061 — Verifikasi Indeed live
**Masalah:** parser Indeed ditulis dari fixture, belum pernah dicocokkan dengan
halaman live.
**Kerja:** jalankan `cli ingest --source=indeed` di host dengan
`CURL_IMPERSONATE_DIR`, cek `cli sources`; perbaiki selector bila markup beda,
tambahkan fixture hasil live (tanpa data pribadi).
**Acceptance:** satu run live menghasilkan ≥ 5 record valid; status bukan
`degraded`; temuan markup dicatat di `05-video-fidelity.md` §3.

### JH-062 — Multi-tenancy nyata (`PARKED`)
**Masalah:** `application` tanpa `user_id` + `UNIQUE(job_id)`; `match` dan
`cv_variant` hanya terhubung lewat `master_cv`. Dua user tidak bisa melacak
lowongan yang sama.
**Kerja (bila diputuskan):** migrasi `user_id`, backfill dari `master_cv`,
ubah unique constraint, scope semua query, dan audit export/erasure.
**Acceptance:** dua user bisa punya application untuk job yang sama; semua
endpoint memfilter user; test isolasi lintas user.
**Kenapa parked:** mode personal belum butuh; ini perubahan skema besar dan
harus disetujui sebagai arah produk (SaaS) lebih dulu.

### JH-063 — Terjemahkan API error code di web
**Masalah:** `ApiError.code` sudah tersedia, tetapi layar masih menampilkan
pesan English dari server.
**Kerja:** tambah namespace `error.<CODE>` di `en.json`/`id.json`, map di satu
tempat (`ApiError` → `t('error.' + code, fallback ke message)`), dan guard yang
memastikan setiap code di `API_ERROR_CODES` punya terjemahan.
**Acceptance:** dalam mode Indonesia, error yang punya code tampil dalam
Indonesia; code tak dikenal jatuh ke pesan server; guard gagal kalau katalog
code dan katalog terjemahan berbeda.

### JH-064 — DOCX text extraction round-trip
**Masalah:** TODO di `packages/renderer/src/renderer-docx.ts:257`; verifikasi
urutan baca DOCX belum lengkap.
**Kerja:** ekstrak teks DOCX hasil render (mis. lewat `mammoth`/unzip XML yang
sudah dipakai), bandingkan dengan teks sumber.
**Acceptance:** test round-trip memeriksa urutan baca dan tidak ada teks hilang.

### JH-065 — `FetchMode "browser"` + profil default
**Masalah:** mode `browser` belum diimplementasikan; default `chrome116`
bertentangan dengan probe yang menunjukkan 403 (connector memilih profil lain).
**Kerja:** implementasikan mode browser lewat `@jh/browser`, atau hapus dari
tipe bila tidak akan dipakai; jadikan profil default yang benar-benar lolos.
**Acceptance:** `createFetcher` tidak lagi menerima mode yang tidak jalan;
profil default teruji terhadap satu sumber Tier-2.

### JH-066 — Gap auth GET (P1, keamanan)
**Masalah:** `AUTH_DISABLED=1` + `API_TOKEN` kosong membuat **semua GET**,
termasuk `GET /api/cv/current` yang berisi PII, terbuka tanpa auth.
**Kerja:** batasi `AUTH_DISABLED` ke lingkungan non-production, atau wajibkan
token untuk endpoint yang memuat PII; dokumentasikan posture default.
**Acceptance:** dengan `AUTH_DISABLED=1` + token kosong, endpoint PII menolak
atau hanya bisa diakses dari localhost; test HTTP menutup regresi ini.

### JH-067 — Hapus method client mati
`jobsApi.render`, `applicationsApi.getByJob`, `applicationsApi.followup`,
`applicationsApi.stats` tidak dipakai UI. Hapus atau pakai; jangan biarkan
client dan API drift.
**Acceptance:** `rg` tidak menemukan pemanggil; typecheck bersih.

### JH-068 — Sinkronkan README
`cli enrich` dan `cli list` tidak terdokumentasi; jumlah test di README berubah
lagi setelah JH-046 fase 2. Perbarui bagian CLI + Testing dengan angka aktual.
**Acceptance:** README menyebut semua perintah CLI yang ada dan angka test
terakhir; tidak ada klaim usang.

### JH-069 — Test komponen web
**Masalah:** nol test di `apps/web`; perubahan UI hanya diverifikasi manual.
**Kerja:** pilih runner ringan yang cocok dengan Bun/Vite (mis. Vitest +
Testing Library) dan mulai dari komponen berisiko: CV editor, apply review,
locale switcher.
**Acceptance:** minimal 3 komponen kritis punya test render + interaksi, dan
test berjalan di CI.

### JH-070 — Segarkan checklist fidelity + tabel drift
Checklist `05-video-fidelity.md` §7 masih menandai beberapa item sebagai belum
padahal sudah selesai (upload, edit/versi, tracking, render). Tabel drift §8
juga perlu dicek ulang. Verifikasi satu per satu, centang yang benar, dan
tautkan buktinya.
**Acceptance:** setiap centang punya rujukan file/test; item yang benar-benar
belum menjadi kartu di board ini.

### JH-071..JH-073 — Parked (out of scope v1)
- **JH-071 Anonimisasi/pseudonymisasi:** tidak ada kebutuhan v1; CV asli justru
  inti produk.
- **JH-072 Data residency:** hanya relevan saat ada deployment SaaS multi-region.
- **JH-073 DSR otomatis:** v1 memakai jalur manual `GET /api/privacy/export` +
  `DELETE /api/privacy/{data,account}` yang sudah teruji; tiket/SLA/verifikasi
  identitas baru perlu saat ada tim support.

---

## 3. MVP verdict (per 2026-10-23)

Jawaban singkat: **MVP teknis/internal sudah, MVP produk belum.** Semua
komponen inti ada dan bisa dipakai, tetapi klaim MVP terhadap PRD §2 belum
terbukti karena belum ada pilot dengan data nyata.

| Goal | Target v1 | Status | Bukti / alasan |
|---|---|---|---|
| G1 | < 5 menit per lamaran | ⚠️ Belum terukur | Alur search → shortlist → tailor → apply-prepare ada; submit tetap manual dan host autofill terbatas. Tidak ada stopwatch end-to-end |
| G2 | > 60% shortlist di-apply | ⚠️ Belum ada data | Butuh pilot; insights sudah siap menghitung |
| G3 | ≥ 100 lamaran/bulan | ⚠️ Belum dijalankan | Bulk runner mendukung 100 baris, tetapi belum ada run nyata |
| G4 | 0 pelanggaran verifier | ✅ Di kode + eval | Verifier binding + eval 0 violations; belum diuji pada CV/JD nyata dalam jumlah besar |
| G5 | ≥ 85% must-have coverage | ⚠️ Belum terukur | Coverage dihitung per variant, tidak ada agregat terhadap JD nyata |
| G6 | 100% connector hidup / alert < 24 jam | ⚠️ Parsial | Monitoring + alert + health ada; Indeed belum diverifikasi live, sumber Tier-2 rapuh |
| G7 | Callback rate baseline | ⚠️ Instrumentasi ada, baseline kosong | `outcome_event` + insights siap; database dev sengaja kosong |

**Syarat sebelum menyebutnya MVP produk:**
1. Pilot nyata minimal ~50 lamaran (PRD §7) untuk mengisi G2, G3, G7.
2. Ukur G1 pada 5 lamaran pertama di ATS yang didukung.
3. Verifikasi Indeed live (JH-061) dan pastikan alert G6 benar-benar terkirim.
4. Tutup gap auth PII (JH-066) sebelum deploy yang bisa diakses publik.
5. Kumpulkan coverage must-have dari JD nyata untuk menilai G5; kalau di bawah
   85%, perbaiki selector sebelum menambah fitur baru.

Multi-tenancy (JH-062), viewer CV, shortlist page, dan insights page **tidak
wajib** untuk MVP personal — itu kenyamanan dan arah SaaS, bukan syarat
kelayakan pakai.

---

## 4. Related

- Backlog resmi: [`04-roadmap.md`](04-roadmap.md)
- Peta fidelity + checklist: [`05-video-fidelity.md`](05-video-fidelity.md)
- Privasi + out of scope: [`06-privacy.md`](06-privacy.md)
- Katalog error code: `apps/api/src/presentation/errors.ts`
