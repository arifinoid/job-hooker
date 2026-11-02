# 01 — PRD: Job Hooker

> Status: **draft untuk review**. Bergantung pada keputusan final `docs/00-brainstorm.md` §12.
> Aturan dokumen ini: **tidak ada fitur tanpa acceptance criteria yang bisa diuji.** Kalau tidak bisa ditulis sebagai Given/When/Then, itu bukan requirement — itu keinginan.

## 1. Problem Statement

Mencari kerja secara efektif hari ini adalah pekerjaan penuh waktu yang tidak dibayar:

1. **Volume.** Kandidat serius perlu 50–100 lamaran untuk dapat beberapa interview. Tiap lamaran butuh 20–60 menit (cari, baca JD, sesuaikan CV, isi form).
2. **Tailoring per posisi.** Satu CV generik kalah dari CV yang disesuaikan. Tapi bikin 100 versi CV secara manual tidak realistis.
3. **Black box ATS.** Kandidat tidak tahu keyword apa yang dicari sistem, dan tidak tahu CV-nya terbaca bersih atau hancur di parser.
4. **Sumber terfragmentasi.** LinkedIn, Indeed, Bayt, Naukrigulf, ATS perusahaan — semua terpisah, tanpa dedupe, banyak duplikat.
5. **Tidak ada umpan balik.** Setelah kirim lamaran, tidak ada jejak sistematis: versi CV mana yang dipakai, berapa lama, mana yang di-ghost.

**Yang salah dari solusi yang ada:** tool "AI apply" biasanya (a) mengarang isi CV sehingga berisiko etis/hukum, (b) mengambil jalan pintas auto-submit massal yang bikin akun diblokir, atau (c) cuma wrapper prompt tanpa data — tidak tahu keyword per role, tidak melacak hasil.

## 2. Goals & Metrik Keberhasilan

| # | Goal | Metrik | Target v1 |
|---|---|---|---|
| G1 | Hilangkan kerja manual pengisian lamaran | Waktu per lamaran (cari → submit) | **< 5 menit** (dari ~45 menit manual) |
| G2 | Naikkan rasio lamaran relevan | % shortlist yang di-apply tanpa dibuang user | **> 60%** |
| G3 | Jangkauan skala | Lamaran terkirim per bulan | **≥ 100** |
| G4 | CV tailored tanpa fabrikasi | Pelanggaran verifier yang lolos ke output | **0** |
| G5 | Cakupan keyword ATS | Coverage score CV tailored vs keyword JD | **≥ 85%** untuk must-have |
| G6 | Pipeline tidak rapuh | Connector hidup / total connector per hari | **100%**, atau alert < 24 jam |
| G7 | Hasil terukur | Callback rate (interview / lamaran) | Baseline v1 (diukur, belum ada target — lihat §7) |

**Metrik yang SENGAJA tidak dipakai:** jumlah lamaran mentah tanpa filter relevansi. Mengirim 1.000 lamaran sampah merusak tujuan, bukan mencapai.

## 3. Non-Goals v1

Ditegaskan supaya tidak bocor scope:

- ❌ Auth, billing, multi-tenant onboarding (arsitektur siap, fitur belum)
- ❌ Mobile app native
- ❌ Auto-submit ke Workday / Taleo / iCIMS (multi-step + akun per tenant + MFA)
- ❌ Interview prep, salary negotiation, visa matcher
- ❌ Cover letter "kreatif" per industri — v1 cover letter faktual & pendek
- ❌ Integrasi GulfTalent (belum diverifikasi, lihat §9)
- ❌ Embedding-based semantic ranking (diblokir `pgvector` belum ada — lihat §9)

## 4. Persona & User Journey

### Persona utama (v1): "Kamu" — job seeker teknis, target pasar global
- Butuh volume tinggi, nyaman CLI/semi-teknis, sensitif terhadap kualitas output.
- Punya 1 CV master, ingin menyesuaikan untuk banyak posisi tanpa menulis ulang.

### Journey inti (happy path)

```
1. Upload CV (PDF/DOCX)
2. Lihat hasil parse → koreksi kalau ada yang salah
3. Lihat dashboard: lowongan ter-ranking + skor + alasan
4. Pilih 20 lowongan → "tailor semua"
5. Review 1 per 1: diff CV (apa yang berubah), gap keyword, lampiran
6. Klik "open & fill" → form terisi sampai halaman review
7. Submit manual (manusia)
8. Tracking otomatis: status, versi CV, tanggal
9. Follow-up ditagih otomatis H+7
```

**Titik kegagalan yang harus ditangani desain:**
- Parse CV salah → user harus bisa koreksi tanpa upload ulang.
- Skor match tinggi tapi lowongan sebenarnya tidak relevan → user bisa menandai, dan itu jadi feedback.
- Form autofill salah isi → tidak boleh ada submit otomatis; halaman review wajib.

## 5. Functional Requirements

### FR-CV — Ingestion & Master CV

**FR-CV-1** — Ingest CV dari file.
- **AC1:** Given PDF/DOCX teks-based, when diupload, then dihasilkan master CV JSON dengan section: `contact`, `summary`, `experience[]`, `education[]`, `skills[]`, `projects[]`, `certifications[]`.
- **AC2:** Given PDF hasil scan (tanpa text layer), when diupload, then sistem menolak dengan pesan jelas ("butuh OCR, tidak didukung") — bukan mengembalikan JSON kosong.
- **AC3:** Given CV yang sama diupload dua kali, when dibandingkan, then JSON identik (idempoten).

**FR-CV-2** — Koreksi hasil parse.
- **AC1:** Given master CV, when user mengedit field apa pun, then versi baru tersimpan dan versi lama tetap ada (audit).
- **AC2:** Given CV dengan layout 2 kolom, when di-parse, then tidak ada teks yang tercampur antar kolom (uji dengan fixture 2 kolom).

**FR-CV-3** — Fakta atomik.
- **AC1:** Given master CV, when dipecah, then setiap bullet pengalaman menjadi `cv_fact` dengan `id`, `text`, `entities[]`, `numbers[]`.
- **AC2:** Given fakta "Mengurangi latency API 40% dengan Redis", then `numbers[]` berisi `40%` dan `entities[]` berisi `Redis`.

### FR-ATS — Analisa Keyword & Parseability

**FR-ATS-1** — Ekstraksi keyword dari JD.
- **AC1:** Given deskripsi lowongan, when dianalisa, then dihasilkan daftar term dengan `kind = must | nice` dan bobot.
- **AC2:** Given JD yang menyebut "React" 5× dan "Vue" 1×, then bobot React > Vue.
- **AC3:** Given JD kosong/null, then sistem mengembalikan error eksplisit, bukan daftar kosong.

**FR-ATS-2** — Coverage & gap report.
- **AC1:** Given CV + JD, when dibandingkan, then dihasilkan tiga kategori: `missing` (tidak ada), `weak` (ada tapi tersembunyi), `covered`.
- **AC2:** Given skill yang ada di CV tapi berada di dalam tabel/footer, then dikategorikan `weak`, bukan `covered`.

**FR-ATS-3** — Parseability linter.
- **AC1:** Given CV dengan skill di dalam tabel 2 kolom, when di-lint, then muncul peringatan spesifik menyebut lokasi masalah.
- **AC2:** Given CV dengan header/footer berisi kontak, then muncul peringatan bahwa banyak ATS mengabaikan header/footer.
- **AC3:** Given CV bersih (semua teks di paragraf/bullet linear), then linter melaporkan 0 masalah.

**FR-ATS-4** — Role playbook.
- **AC1:** Given role family (mis. "backend engineer"), when diminta, then dihasilkan daftar keyword umum dengan bobot dan referensi jumlah JD sumber.
- **AC2:** Playbook dengan `corpus_size = 0` harus ditandai "berbasis taksonomi", bukan disajikan sebagai hasil data.

### FR-JOB — Aggregasi Lowongan

**FR-JOB-1** — Connector framework.
- **AC1:** Given `Connector` baru, when didaftarkan, then otomatis ikut terjadwal tanpa mengubah kode inti.
- **AC2:** Given satu connector gagal, then connector lain tetap berjalan (isolasi kegagalan).

**FR-JOB-2** — Sumber wajib v1 (semua sudah diverifikasi hidup, §6 brainstorm):
- `greenhouse`, `ashby`, `lever`, `smartrecruiters` (ATS API)
- `remotive`, `remoteok`, `arbeitnow`, `himalayas`, `jobicy`, `weworkremotely`, `hn-hiring`
- `bayt` (via `curl-impersonate`)
- **AC1:** Given masing-masing connector, when dijalankan, then menghasilkan ≥ 1 record valid dengan field wajib (`title`, `company`, `url`, `source`).
- **AC2:** Given connector yang mengembalikan 0 record padahal biasanya ada data, then tercatat sebagai `degraded` dan memicu alert (mencegah silent failure — §6.3 brainstorm).

**FR-JOB-3** — Dedupe.
- **AC1:** Given lowongan sama dari Greenhouse dan Indeed (title+company+lokasi identik, selisih < 7 hari), then disimpan sebagai 1 `job` dengan 2 `job_source`.
- **AC2:** Given dua lowongan title mirip tapi perusahaan berbeda, then TIDAK di-dedupe (presisi lebih penting dari recall).

**FR-JOB-4** — Query fan-out.
- **AC1:** Given query luas, when dijalankan, then dipecah ke kombinasi keyword × lokasi, karena setiap board membatasi ~1.000 hasil/query.

### FR-MATCH — Ranking

**FR-MATCH-1**
- **AC1:** Given master CV, when dijalankan, then dihasilkan daftar lowongan terurut dengan `score` 0–100 + `subscores` + alasan teks.
- **AC2:** Given skor match, then komponen yang bisa dihitung kode (skill overlap, seniority, lokasi) dihitung deterministik — bukan oleh LLM.
- **AC3:** Given lowongan yang di-dismiss user, then tidak muncul lagi di shortlist berikutnya.

### FR-TAILOR — Rewrite CV

**FR-TAILOR-1** — Tailoring anti-fabrikasi.
- **AC1:** Given master CV + JD, when di-tailor, then output hanya memakai fakta yang ada di master CV, dengan `fact_id` terlacak per bullet.
- **AC2:** Given LLM menghasilkan teks yang menyebut tool yang tidak ada di fakta sumber, then **verifier menolak**, retry maks 2×, lalu fallback ke teks fakta verbatim.
- **AC3:** Given LLM menghasilkan angka yang tidak ada di `numbers[]` fakta sumber, then ditolak.
- **AC4:** Given tailoring selesai, then tersedia `diff_summary`: apa yang ditambah/dihapus/diubah dari master CV.
- **AC5:** **Uji negatif wajib:** fixture master CV tanpa "Kubernetes" + JD yang menuntut Kubernetes → output **tidak boleh** memuat "Kubernetes".

**FR-RENDER** — Output
- **AC1:** Given CV variant, when dirender, then dihasilkan PDF, DOCX, dan TXT.
- **AC2:** Given hasil rendering, when diekstrak teksnya, then urutan baca benar (kontrol: tidak ada teks kolom tercampur).
- **AC3:** Given TXT yang dihasilkan, then bebas dari artefak layout (garis, bullet karakter aneh, kolom).

### FR-APPLY — Autofill (semi-auto)
- **AC1:** Given lowongan Greenhouse/Lever/Ashby, when user klik "open & fill", then form terisi dengan data dari master CV + `answers.json`.
- **AC2:** Given proses selesai, then sistem **berhenti di halaman review** dan TIDAK klik submit.
- **AC3:** Given field yang tidak dikenal, then dibiarkan kosong dan dilaporkan ke user — tidak dikira-kira.
- **AC4 (JH-086):** Given user menekan "submit otomatis" dan menyetujuinya, when form ada di host `greenhouse.io` dan tidak ada field wajib yang kosong, then sistem mengirim **sekali** lalu menyimpan bukti konfirmasi; captcha/OTP dan host lain tetap berhenti di review.

### FR-TRACK — Tracking CRM
- **AC1:** Given lamaran, then status mengikuti: `found → shortlisted → tailored → applied → replied → interview → offer → rejected|ghosted`.
- **AC2:** Given lamaran terkirim, then versi CV yang dipakai terarsip dan bisa dilihat ulang.
- **AC3:** Given lamaran `applied` lebih dari 7 hari tanpa perubahan, then muncul reminder follow-up.
- **AC4:** Given lowongan yang sudah pernah di-apply, then tidak bisa di-apply lagi (dedupe aplikasi).

## 6. Non-Functional Requirements

| # | Kategori | Requirement |
|---|---|---|
| NFR-1 | Performa | Ingest 5.000 lowongan < 10 menit; tailoring 1 CV < 30 detik |
| NFR-2 | Biaya | Rata-rata biaya LLM per lamaran < $0.05 (cache by `description_hash`) |
| NFR-3 | Ketahanan | Kegagalan 1 connector tidak menghentikan pipeline |
| NFR-4 | Observability | Setiap run connector mencatat: sumber, jumlah record, durasi, error |
| NFR-5 | Privasi | CV = PII. Enkripsi at-rest, tidak dikirim ke LLM pihak ketiga tanpa opt-in eksplisit · **Status (2026-10-22):** enkripsi + opt-in selesai (JH-043), kebijakan retensi + hak pengguna (ekspor/hapus) + DPA selesai (JH-048, `docs/06-privacy.md`) |
| NFR-6 | Idempotensi | Ingest berulang tidak menghasilkan duplikat |
| NFR-7 | Portabilitas | Berjalan penuh via `docker-compose up` tanpa dependensi cloud proprietary |
| NFR-8 | Etika | Auto-submit hanya lewat gerbang eksplisit (consent per run, allowlist `greenhouse.io`, tolak captcha/OTP, cap 20/hari, tanpa retry otomatis); tidak ada fabrikasi konten CV |

## 7. Baseline Pengukuran

G7 (callback rate) tidak punya target di v1 karena belum ada data. Yang dilakukan: **instrumentasi sejak hari pertama** (setiap lamaran mencatat sumber, skor, versi CV, tanggal, outcome) supaya baseline bisa dihitung setelah ~50 lamaran. Tanpa ini, tidak ada dasar untuk mengklaim tool ini lebih baik dari lamaran manual.

**Status (2026-10-22, JH-053):** metriknya sudah terpasang dan bisa dihitung
kapan saja:

```bash
bun run cli match insights     # atau: GET /api/matching/insights
```

Definisi yang dipakai:
- **Dijawab** = ada `outcome_event` `replied`, `interview`, atau `offer`.
  Lamaran yang dibalas lalu ditolak tetap dihitung dijawab — yang diukur adalah
  callback-nya, bukan hasil akhirnya.
- **Ditolak** = `rejected`. **Diheningkan** = `ghosted`.
- **Pending** = belum ada jawaban. **Tidak masuk denominator**; kalau ikut
  dihitung, setiap lamaran yang masih berjalan hanya akan membuat rate terlihat
  lebih buruk.
- **Callback rate** = dijawab ÷ (dijawab + ditolak + diheningkan).

**Baseline sekarang: belum bisa dihitung.** Database dev lokal sengaja
dibersihkan (0 lamaran), jadi tidak ada angka yang bisa diklaim. Angka baseline
yang publish harus diambil dari data nyata lewat `bun run cli match insights`,
dan PRD ini menyebut ~50 lamaran sebelum angka itu berarti. Kalau jawabannya
masih kurang dari ambang itu, output hanya melaporkan "no answered application
yet" dan **tidak** mengubah apa pun: `MATCH_WEIGHTS` tetap konstanta kode, dan
rekomendasi bobot dari insights hanya saran yang harus disalin manual oleh
manusia.

**Rencana gate MVP (P0 sprint):** scorecard `bun run cli mvp` (JH-074) akan
menggabungkan G3/G4/G5/G6/G7 dari database + eval, lalu G1/G2 dari CSV pilot
(JH-075). Perintah itu **belum ada** sampai JH-074 selesai; sampai saat itu
angka baseline tetap tidak boleh diklaim. Detail ada di
[`09-next-iteration.md`](09-next-iteration.md) §1.

## 8. Release Plan

| Rilis | Isi | Gate |
|---|---|---|
| **v0.1 CLI (F3)** | Ingest 4+ sumber ke Postgres, dedupe dasar, health check | ≥ 5.000 lowongan ter-index |
| **v0.2 CV (F4–F5)** | Parse CV, fakta atomik, gap report, linter | Gap report benar untuk 5 role |
| **v0.3 Tailor (F6)** | Tailoring + verifier + PDF/DOCX/TXT | 10 CV tailored, 0 pelanggaran verifier |
| **v0.4 Rank (F7)** | FTS + rerank + shortlist + feedback | Top-10 relevan pada 20 lowongan uji |
| **v0.5 Apply (F8–F9)** | Autofill + tracking + Web UI | 5 form terisi, tracking jalan |
| **v1.0 (F10–F11)** | Deploy + monitoring + eval set | Uptime + alert + eval stabil |

## 9. Risiko & Pertanyaan Terbuka

**Blocker terbuka (dari brainstorm, wajib diselesaikan di tech spec):**
1. Chromium bundled gagal jalan → memblokir FR-APPLY. Keputusan dibutuhkan: fix lib vs pakai Chromium Nix vs tunda F8.
2. `pgvector` tidak ada → memblokir semantic matching. Keputusan: Docker image `pgvector/pgvector` vs mulai dengan FTS-only.

**Pertanyaan terbuka:**
- Q1: Berapa banyak lowongan "cukup baik" per minggu yang tersedia untuk profil kamu? (Menentukan apakah target ≥100/bulan realistis.)
- Q2: Apakah perlu dukungan multi-bahasa CV (ID/EN/AR) di v1, atau EN saja?
- Q3: Sumber Tier-2 (Bayt/Indeed) sering berubah. Apakah user siap maintenance ad-hoc, atau perlu fallback otomatis ke aggregator?
- Q4: LinkedIn — extension sisi user vs server-side guest API. Trade-off: extension lebih aman secara ToS tapi butuh dibangun terpisah.

## 10. Traceability

| FR | Fase roadmap | Blocker |
|---|---|---|
| FR-CV-* | F4 | — |
| FR-ATS-* | F5 | — |
| FR-JOB-* | F3 | — |
| FR-MATCH-* | F7 | `pgvector` (opsional) |
| FR-TAILOR-* | F6 | butuh provider LLM |
| FR-RENDER-* | F6 | Chromium (untuk PDF) |
| FR-APPLY-* | F8 | **Chromium (blocker keras)** |
| FR-TRACK-* | F8–F9 | — |
