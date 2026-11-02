# 05 — Peta Kesesuaian vs Ide Asli (Video Referensi)

> **Status:** dokumen acuan. Dibuat 2026-10-22.
> **Tujuan:** merekam apa yang sudah, belum, dan sengaja tidak dibangun dari
> **ide asli** project ini, supaya bisa di-*lookup* ulang nanti — khususnya
> setelah semua fitur selesai — untuk memastikan produknya masih sesuai janji
> awal dan tidak ada yang diam-diam kemunti.
>
> Dokumen ini **bukan** backlog. Backlog tetap di [`04-roadmap.md`](04-roadmap.md).

---

## 1. Sumber ide

Job Hooker dimulai dari satu YouTube Short:

| Field | Nilai |
|---|---|
| Judul | **"Claude Bisa Bantu Lu Apply ke 100 Lowongan Sekaligus"** |
| Channel | Garry Audie |
| Durasi | 45 detik |
| URL | <https://www.youtube.com/shorts/myNbVCEGfrE> |
| Video ID | `myNbVCEGfrE` |

**Deskripsi resmi (verbatim, creators sendiri):**

> Upload CV lu ke Claude, minta dia cari posisi yang paling cocok, bikin master
> CV, lalu pakai agent mode buat mengumpulkan lowongan dari LinkedIn dan Indeed
> lengkap dengan match score dan CV yang sudah disesuaikan.
>
> Dari situ, Claude bisa lanjut apply ke lowongan dengan match tertinggi sambil
> menyesuaikan setiap aplikasi ke job description-nya. Follow gw buat workflow
> AI praktis lainnya.

**Alur yang dijanjikan video (9 langkah):**

1. Upload CV ke Claude
2. Minta dia cari posisi yang paling cocok
3. Bikin master CV
4. **Agent mode** kumpulkan lowongan dari **LinkedIn** dan **Indeed**
5. Lengkap dengan **match score** + **CV yang sudah disesuaikan**
6. Lanjut **apply ke lowongan dengan match tertinggi**
7. **Menyesuaikan setiap aplikasi ke job description**-nya
8. Tracking / jejak hasil
9. Skala: **100 lowongan sekaligus**

**Cara mengambil metadata video (2026-10-22):** `curl` ke
`https://www.youtube.com/shorts/myNbVCEGfrE` → parse `ytInitialPlayerResponse`
(`videoDetails.title`, `.shortDescription`, `.lengthSeconds`). Transkrip ASR
**tidak bisa diambil** — endpoint `timedtext` mengembalikan body kosong
(baik tanpa `&fmt=`, maupun dengan signed `baseUrl` + `fmt=json3`). Karena itu
analisis di dokumen ini berdasarkan **deskripsi resmi + judul**, bukan
transkrip kata-per-kata. Kalau nanti ada transkrip atau versi video yang
berbeda, cek ulang lewat deskripsi di atas.

---

## 2. Konteks penting: project ini dibangun di atas ASUMSI

[`00-brainstorm.md`](00-brainstorm.md) §0 (semula) berisi:

> Referensi awal: YouTube Short (pakai Claude). **Isi video belum berhasil
> diambil** (yt-dlp gagal, browser daemon down) → tidak ada klaim soal isi
> video dalam dokumen ini.

Artinya keputusan produk, PRD, dan tech spec **tidak pernah diverifikasi
terhadap isi video aslinya** — hanya terhadap tebakan pola produk
(`CV → analisa → cari lowongan cocok → tailor CV → apply → tracking`).

**Hasil audit 2026-10-22:** tebakan itu ternyata **~90% benar** — 9 langkah
video dan garis besar produk project ini **match**. Yang meleset cuma detail
nama sumber (LinkedIn + Indeed) dan proposisi "agent mode" yang ternyata tidak
diadopsi sebagai arsitektur.

§0 di `00-brainstorm.md` sudah dikoreksi pada 2026-10-22 (lihat commit
branch `docs/video-fidelity-map`).

---

## 3. Peta kesesuaian (resultan audit 2026-10-22)

Status: ✅ **terpasang** · ⚠️ **parsial / berbeda desain** · ❌ **belum ada**

| # | Langkah video | Status | Bukti di repo |
|---|---|---|---|
| 1 | Upload CV | ✅ | `apps/web/src/components/cv-manager.tsx` (upload + parse), `POST /api/cv` (`apps/api/src/presentation/routes.ts:370`), `cli cv parse` (`apps/cli/src/index.ts`) |
| 2 | Master CV | ✅ | tabel `master_cv` (versioned, `is_current`, partial unique index) — `packages/db/migrations/0001_core.sql:17`; edit/activate via `PUT /api/cv/current`, `/:id/activate`, `cli cv edit/activate/versions/repair` |
| 3 | Cari posisi paling cocok | ✅ | `packages/matching/src/index.ts` — `searchJobs()` (FTS + cosine hybrid `0.3*ts_rank_cd + 0.7*similarity`), `shortlistForCv()`; CLI `search`/`shortlist`; `GET /api/jobs/search`, `GET /api/jobs/shortlist` |
| 4 | Kumpulkan dari **LinkedIn** | ✅ | `packages/connectors/src/linkedin.ts` — guest endpoint `jobs-guest/jobs/api/seeMoreJobPostings/search` + fetch detail per card (`Bun.sleep(400)`); test `linkedin.test.ts` |
| 4b | Kumpulkan dari **Indeed** | ✅ | `packages/connectors/src/indeed.ts` — Tier-2 (TLS impersonation, `chrome124` + rotasi fingerprint), URL query-param (`/jobs?q=…&l=…`, bukan slug), parser `jobTitle`/`data-jk`/`jk=` + JSON-LD, host per negara (`id.indeed.com` dll), `expectedMinRecords = 5` → `degraded` kalau 0 record; fixture test `packages/connectors/src/indeed.test.ts` (tanpa network) — JH-051 |
| 5 | **Agent mode** | ⚠️ | **Tidak diimplementasikan, dan itu keputusan sadar.** Nol LLM di jalur ingest: `grep -rn "agent" packages apps` → nihil (kecuali `User-Agent`). Ingest = 15 connector HTTP deterministik + semaphore (`packages/pipeline/src/index.ts`) + BullMQ. Claude/agent digantikan pipeline + queue |
| 6 | Match score | ✅ | `packages/matching/src/score.ts` — `MATCH_MODEL = "deterministic-v1"`, `MATCH_WEIGHTS = {skill .55, seniority .2, location .15, recency .1}`, subscore + `reasons[]`; persist ke tabel `match` (`0001_core.sql:107`); tampil di web (`apps/web/src/pages/jobs.tsx:288`) |
| 7 | CV yang sudah disesuaikan | ✅✅ | `packages/tailor/src/index.ts` + `verify.ts` — `selectFacts()` deterministik → tulis ulang LLM opsional (opt-in) → **verifier binding**: seluruh hasil LLM dibuang kalau ada angka/entitas fabrikasi/eskalasi seniority (`MAX_LLM_ATTEMPTS = 3`, lalu fallback deterministik). Persist ke `cv_variant` (`0001_core.sql:121`) + `fact_map`/`diff_summary`/`violation_log` |
| 8 | **Apply ke match tertinggi** | ✅ | **Runner semi-auto** (`packages/apply`, JH-052): `cli apply --top=<n>` / `POST /api/apply/bulk` menulis N baris `application` untuk shortlist teratas (status `found`, tanpa membuka browser); `cli autofill --job=<id>` / `POST /api/apply/prepare` mengisi form ATS dari baris application + `answers` lalu **berhenti di review** (`stoppedAtReview: true`, marker `window.__jh_autofill_submitted`, submit control tidak pernah diklik — dibuktikan test statis `packages/apply/src/safety.test.ts`). Web: tombol "Apply" membuka **halaman review** `/apply/review/:id` (filled / left empty / unknown / submit controls + screenshot), bukan link mentah. Allowlist host masih `greenhouse.io`, `lever.co`, `ashbyhq.com` (`packages/autofill/src/safety.ts`) — host lain diblokir (`blocked`). |
| 8b | Sesuaikan tiap aplikasi ke JD | ✅ | CV: ✅ satu `cv_variant` per lowongan. **Jawaban form: ✅ per-lowongan** — `application.answers` jsonb menyimpan override per lamaran di atas `user_settings.answers` global, lewat `GET/PUT /api/applications/:id/answers`; halaman review punya editor "Answers for this posting" + "Save and re-fill the form" |
| 9 | Tracking | ✅ | `application` + `outcome_event` (`0001_core.sql:134,150`); status `found→shortlisted→tailored→applied→replied→interview→offer→rejected\|ghosted`; follow-up H+7 (`getStaleApplications(days=7)`); UI `apps/web/src/pages/applications.tsx` |
| 10 | Skala 100 sekaligus | ⚠️ | Bulk ingest ✅ (`cli ingest --limit=200 --concurrency=5`), bulk enrich ✅ (`cli enrich`), bulk tailor ✅ (`cli tailor --top=20` / `--job-ids=...`, `POST /api/tailor/bulk` — JH-050), bulk apply ✅ (`cli apply --top=20` / `--job-ids=...`, `POST /api/apply/bulk` — JH-052, catat lamaran tanpa submit), queue ✅ (`QUEUE_NAMES = ["ingest","enrich","tailor","healthcheck"]`, `packages/queue/src/index.ts:10`). **Belum ada pipeline 100 end-to-end**: auto-submit hanya untuk `greenhouse.io` dan bergerbang (JH-086, cap 20/hari), jadi 100 lamaran = 100 baris + form yang sebagian dikirim otomatis, sisanya manual |

> **Perkembangan 2026-10-22 (JH-049 `DONE`):** shortlist sekarang **diurutkan by
> match score**, bukan by search rank — "top matches" akhirnya ada. Kandidat
> yang discoring lebih banyak dari yang dikembalikan (default 3× limit, cap
> 150). Sekalian ketemu & diperbaiki bug SQL: query kosong gagal
> (`ORDER BY 0` → *"ORDER BY position 0 is not in select list"*).
>
> **Perkembangan 2026-10-22 (JH-050 `DONE`):** bulk tailor ada — satu perintah
> (`cli tailor --top=20` / `--job-ids=a,b,c`, tombol "Tailor all" di web) atau
> `POST /api/tailor/bulk` menghasilkan N `cv_variant` untuk N lowongan, dengan
> laporan per lowongan (status + variant id + coverage + alasan gagal).
> Kegagalan satu lowongan tidak membatalkan yang lain; batas keras 100/run.
>
> **Perkembangan 2026-10-22 (JH-051 `DONE`):** connector Indeed ada —
> `packages/connectors/src/indeed.ts`. Tier-2 (butuh `CURL_IMPERSONATE_DIR`),
> URL **query-param** (`/jobs?q=…&l=…`) sesuai pola §6.3, host per negara
> (`id.indeed.com`, `sg.indeed.com`, …) dari lokasi, rotasi fingerprint
> (`ff117` → `safari15_5` → `chrome116`) kalau 403, dan `expectedMinRecords = 5`
> → status **`degraded`** (bukan `failed`) kalau 0 record — §6.3. Sekalian
> dibenerin: `runIngest` sebelumnya mencatat sumber kosong sebagai `failed`;
> sekarang `degraded`, sesuai tech spec §6.3.
>
> **Perkembangan 2026-10-29 (JH-061 `DONE`):** halaman Indeed live akhirnya
> diambil lewat `CURL_IMPERSONATE_DIR` di container dev. Hasil probe:
> `chrome116` → 403, `safari15_5` → 403, `ff117` → 200 (16 kartu), dan
> `chrome124` tidak ada di build 0.6.1. Tiga temuan langsung diperbaiki:
> (1) rantai profil jadi `ff117` dulu; (2) kartu live menaruh
> `a.jcs-JobTitle` **di dalam** `h3.jobTitle`, dan parser menghitung keduanya
> sebagai judul sehingga blok kartu berhenti 30 byte setelah judul — company,
> location dan snippet hilang di semua kartu; sekarang hanya elemen terluar
> yang dianggap judul; (3) snippet live hanya ada di
> `data-testid="belowJobSnippet"`. Halaman tantangan Cloudflare
> ("Security Check - Indeed.com") sekarang dikenali dan dilaporkan sebagai
> **blocked**, bukan "0 kartu — markup berubah".
> Bukti: `cli ingest --source=indeed --keyword=engineer` → 16 record, 0
> degraded (sebelumnya 0 record); 78 baris lama ikut tersembuhkan. Tanggal
> posting **tidak ada** di SERP live, jadi `posted_at` memang kosong untuk
> sumber ini. Test fixture: `packages/connectors/src/indeed.test.ts` (28 test,
> tanpa network, termasuk layout live).

> **Perkembangan 2026-10-22 (JH-052 `DONE`):** bulk apply runner ada, dipisah
> jadi dua tanggung jawab: **catat** (`applyMany` — N baris `application`,
> idempoten, tanpa browser) dan **siapkan** (`prepareApplication` — isi form
> ATS, simpan screenshot, **berhenti di review**). CLI + API + web wiring
> (`/apply/review/:id`). Tidak ada auto-submit, tidak ada bypass MFA, dan
> status `application` tidak pernah dirophekan jadi `applied` hanya karena
> formnya sudah terisi.

> **Perkembangan 2026-11-02 (JH-086 `DONE`):** aturan di atas berubah satu
> tingkat, bukan hilang. `submit-form.ts` boleh mengklik, tapi hanya setelah
> `confirm: true`, hanya di `greenhouse.io`, hanya kalau tidak ada field wajib
> kosong dan tidak ada captcha/OTP. Setiap percobaan (berhasil atau tidak)
> disimpan sebagai receipt di `apply_preparation.submission`.

> **Perkembangan 2026-10-22 (JH-053 `DONE`):** feedback loop-nya ada —
> `outcome_event` dibaca jadi **callback rate** + bucket (skill, seniority,
> location, score band, channel). Lamaran yang masih `pending` tidak masuk
> denominator, jadi angka tidak jadi lebih buruk dengan sendirinya. Rekomendasi bobot
> (`skill/seniority/location/recency`) keluar sebagai **saran** — `MATCH_WEIGHTS`
> tetap konstanta kode dan tidak pernah berubah diam-diam.

**Skor keseluruhan: 8 dari 9 langkah inti terpasang, 1 parsial, 0 hilang.**

---

## 4. Yang justru lebih kuat dari videonya

Feature ini **tidak ada** di video, dan justru inti nilai diferensiasi project:

1. **Verifier anti-fabrikasi deterministik** (`packages/tailor/src/verify.ts`) —
   Claude di video bebas mengarang angka/achievement. Di sini angka yang tidak
   ada di `cv_fact` sumber = **bloking**, hasil LLM dibuang seluruhnya.
   Test: `packages/tailor/src/verify.test.ts`.
2. **Parseability linter ATS** (`packages/renderer` → `lintCv`) — simulasi parser
   bodoh; memberi tahu skill yang tersembunyi di tabel/footer.
3. **Gap report** missing / weak / covered (`packages/cv` coverage report).
4. **Match score deterministik**, bukan LLM → bisa diuji, direproduksi, dikalibrasi.
5. **14 connector** (bukan 2), plus deteksi *silent failure* per connector
   (`connector_run` + `classifyConnectorStatus`, `expectedMinRecords`).
6. **Privasi**: enkripsi PII at-rest (AES-256-GCM) + **opt-in LLM per pengguna**
   (`llmUseAllowed`, `user_settings.llm_enabled`).
7. **Audit trail**: `diff_summary` per variant, `violation_log`, `outcome_event`.

---

## 5. Deviasi yang disengaja (dokumentasi, bukan bug)

| Deviasi | Alasan | Sumber |
|---|---|---|
| ~~Tidak ada auto-submit~~ → **auto-submit bergerbang** (JH-086) | Auto-submit massal = ban akun + pelanggaran ToS board/ATS; Workday/Taleo/iCIMS butuh akun per tenant + MFA. Karena itu yang diizinkan hanya `greenhouse.io`, dengan consent per run, tolak captcha/OTP, cap harian, dan tanpa retry | `00-brainstorm.md` §7, `01-prd.md` FR-APPLY AC4, NFR-8 |
| Tidak ada "agent mode" | Agent/LLM di jalur scrape = nondeterminisme, biaya, dan tidak reproducible. Pipeline deterministik + queue lebih bisa dites | `01-prd.md` FR-JOB-1, `02-tech-spec.md` A7 |
| Tidak ada pengцемaran CV | Skill/angka baru = misrepresentasi hukum | `00-brainstorm.md` §8, `01-prd.md` FR-TAILOR |
| Auth & multi-tenant bukan v1 | "Personal tool dulu, arsitektur siap SaaS" — tapi `user_id` wajib ada di schema sejak awal | `00-brainstorm.md` §12 keputusan #1 |

> ⚠️ **Catatan kontradiksi (per 2026-10-22):** keputusan #1 — "arsitektur siap
> SaaS" **belum benar-benar terpenuhi**. `application` punya `UNIQUE(job_id)`
> dan **tanpa `user_id`**; `match`/`cv_variant` tidak punya `user_id` (hanya
> lewat `master_cv_id`); `listApplicationsUseCase` menerima `userId` lalu
> **membuangnya** (`apps/api/src/application/use-cases.ts:343`); single user
> hardcode `dev@local` (`packages/db/src/repo.ts:222`). Konsekuensi: **dua user
> tidak mungkin melacak lowongan yang sama.**
>
> **JH-048 (DPA "mode SaaS") sudah selesai (2026-10-22)** — kebijakan retensi,
> hak pengguna (ekspor/hapus), dan template DPA sekarang ada di
> [`06-privacy.md`](06-privacy.md).JH-048 sengaja **tidak** memperbaiki skema:
> export dan erasure mencari user lewat `master_cv`, jadi keduanya benar untuk
> data yang ada, tapi horde "dua user melacak lowongan yang sama" masih
> terhalang. Multi-tenancy facade masih jadi gap P3 (§6).

---

## 6. Gap yang tersisa (prioritas)

| Prioritas | Gap | Kenapa penting | Perkiraan tempat kerja | Task |
|---|---|---|---|---|
| ~~P1~~ ✅ | ~~**Shortlist diurutkan by search rank, bukan by match score**~~ | Literal "apply ke match tertinggi" tidak ada; user harus scan manual | `packages/matching/src/index.ts` (`shortlistForCv`) + `GET /api/jobs/shortlist` | **JH-049** `DONE` |
| ~~P1~~ ✅ | ~~**Bulk tailor tidak ada**~~ | PRD §4 langkah 4 ("pilih 20 → tailor semua") sekarang punya CLI + API + tombol web | `packages/pipeline/src/bulk-tailor.ts`, `POST /api/tailor/bulk` | **JH-050** `DONE` |
| ~~P1~~ ✅ | ~~**Bulk apply tidak ada**~~ | Janji "apply ke 100 lowongan sekaligus" sekarang ada sebagai runner semi-auto: N lamaran tercatat, N form disiapkan, **tetap human-in-the-loop** | `packages/apply` (`bulk-apply.ts`, `prepare.ts`), `POST /api/apply/bulk`, `POST /api/apply/prepare` | **JH-052** `DONE` |
| ~~P2~~ ✅ | ~~**Connector Indeed hilang**~~ | Sudah ada: connector Tier-2 + parser + fixture test; `degraded` kalau markup berubah | `packages/connectors/src/indeed.ts` + registry | **JH-051** `DONE` |
| ~~P2~~ ✅ | ~~**Autofill tidak ter-wire ke web & API**~~ | Tombol "Apply" sekarang menyiapkan form dan membuka halaman review; CLI dan API punya jalur yang sama | `apps/web/src/pages/apply-review.tsx`, `apps/web/src/pages/jobs.tsx`, `POST /api/apply/prepare` | **JH-052** `DONE` |
| ~~P2~~ ✅ | ~~**Tidak ada feedback loop ke scoring**~~ | `outcome_event` sekarang dibaca: callback rate + bucket skill/seniority/location/score band, plus rekomendasi bobot (`GET /api/matching/insights`, `cli match insights`) — bobot hanya berubah lewat edit eksplisit | `packages/matching/src/insights.ts`, `packages/db/src/insights.ts` | **JH-053** `DONE` |
| P3 | **Tidak ada viewer tailored CV di web** | User cuma dapat tombol download; isi CV tidak pernah ditampilkan/dibandingkan | `apps/web/src/pages/variant.tsx` + `GET /api/variants/:id` | ✅ **JH-056** (`09-next-iteration.md`) |
| ~~P3~~ ✅ | ~~**Tidak ada halaman shortlist khusus**~~ | `/shortlist` sekarang halaman sendiri: top match untuk CV master, urut skor, tanpa search/filter; dismiss menghilangkan baris dari daftar | `apps/web/src/pages/shortlist.tsx` + `GET /api/jobs/shortlist` | ✅ **JH-057** (`09-next-iteration.md`) |
| P3 | **Matching insights belum punya halaman web** | Callback rate + bucket hanya bisa dibaca lewat CLI/API | `apps/web/src/pages/insights.tsx` + `GET /api/matching/insights` | ✅ **JH-058** (`09-next-iteration.md`) |
| ~~P3~~ ✅ | ~~**Jawaban form masih global, bukan per-lowongan**~~ | Sekarang per lamaran: editor di halaman review menyimpan override ke `application.answers`; re-fill memakai jawaban di layar | `apps/web/src/pages/apply-review.tsx` + `GET/PUT /api/applications/:id/answers` | ✅ **JH-059** (`09-next-iteration.md`) |
| ~~P2~~ ✅ | ~~**Indeed belum diverifikasi live**~~ | Sudah diverifikasi 2026-10-29 dengan `CURL_IMPERSONATE_DIR`: `ff117` → 200 dan kartu terbaca lengkap; parser diperbaiki (judul bersarang, `belowJobSnippet`) dan halaman tantangan Cloudflare dikenali | `packages/connectors/src/indeed.ts` | **JH-061** `DONE` |
| P3 | **Multi-tenancy facade** | Menghambat mode SaaS (lihat §5). JH-048 sudah selesai tanpa menyentuh skema, jadi gap ini masih ada | migrasi baru + `packages/db/src/repo.ts` | **JH-062** `PARKED` (`09-next-iteration.md`) |

Daftar lengkap + acceptance per kartu ada di
[`09-next-iteration.md`](09-next-iteration.md).

---

## 7. Checklist verifikasi akhir (untuk dipakai setelah semua fitur selesai)

Gunakan daftar ini sebagai **definition of done untuk fidelity ke ide asli**.
Setiap item harus dicek ulang di kode, bukan diasumsikan.

**Alur inti**

- [ ] Upload CV dari web (PDF/DOCX/JSON/TXT) → master CV + fakta atomik
- [ ] Master CV bisa diedit dan berversi, versi lama bisa diaktifkan ulang
- [ ] Pencarian lowongan mengembalikan hasil ter-ranked (FTS, hybrid bila embedding aktif)
- [x] **Shortlist terurut by match score** (bukan by search rank) — ✅ JH-049 (2026-10-22)
- [x] **Connector Indeed ada** (Tier-2, parser + fixture test, `degraded` kalau 0 record) — ✅ JH-051 (2026-10-22) · **sisa**: satu run live dengan `CURL_IMPERSONATE_DIR` untuk memastikan `cli sources` hijau
- [x] **Dedup lintas sumber benar** (1 `job`, 1 `job_source` per board) — ✅ test DB `packages/pipeline/src/ingest.test.ts`
- [ ] LinkedIn + Indeed + 13 sumber lain → `job` ter-dedupe, `job_source` retains asal
- [ ] Match score deterministic 0-100 dengan subscore + alasan, persist ke `match`
- [ ] Tailoring menghasilkan `cv_variant` per lowongan, dengan `fact_map` + `diff_summary`
- [ ] **Uji negatif fabrikasi tetap lulus** (fixture tanpa "Kubernetes" + JD yang minta Kubernetes → output tidak boleh memuat "Kubernetes")
- [x] **Ada bulk tailor** (N lowongan → N variant dalam satu perintah/API) — ✅ JH-050 (2026-10-22)
- [x] **Ada bulk apply runner** dengan batas + review gate, tidak auto-submit — ✅ JH-052 (2026-10-22, `packages/apply`)
- [x] Satu layar **apply run**: pilih lokasi → antrean top-N urut match → isi form → submit manual dengan keyboard — ✅ JH-085 (2026-11-02, `apps/web/src/pages/apply-run.tsx`)
- [x] Autofill jalan dari UI **dan** API, berhenti di halaman review, `stoppedAtReview: true` — ✅ JH-052 (2026-10-22, `POST /api/apply/prepare` + `/apply/review/:id`)
- [ ] Host autofill allowlist ≥ yang dipakai user (tambah Workday/Indeed/LinkedIn bila perlu)
- [x] Form answer bisa per-lowongan (per-JD), bukan cuma global — ✅ JH-059 (2026-10-30, `application.answers` + editor di halaman review)
- [ ] Tracking: status lengkap + follow-up H+7 + outcome event
- [x] **Feedback loop:** outcome memperbaiki skor/bobot (bukan cuma label) — ✅ JH-053 (2026-10-22, `GET /api/matching/insights` + `cli match insights`; bobot hanya berubah lewat persetujuan eksplisit)
- [ ] Render PDF + DOCX + TXT untuk variant, urutan baca benar

**Privasi & kebenaran**

- [x] PII terenkripsi at-rest, key dari file (0600, gitignored), bukan env — ✅ JH-043 (2026-10-21, `@jh/pii` + `var/pii-key`)
- [x] LLM butuh opt-in eksplisit per pengguna — ✅ JH-043 (2026-10-21, `user_settings.llm_enabled` default false)
- [x] Auto-submit hanya di satu modul bergerbang — ✅ JH-086: `packages/autofill/src/submit-form.ts` satu-satunya file yang boleh `.click(`; `packages/apply/src/safety.test.ts` memastikan file lain bersih, dua gerbangnya utuh (consent + `SUBMIT_HOSTS`), dan hanya `packages/apply/src/submit.ts` yang mengimpornya
- [x] Retention policy + DPA ada dan selaras dengan data yang ada — ✅ JH-048 (2026-10-22, `docs/06-privacy.md` + `packages/db/src/retention.ts`) · **sisa**: skema multi-user yang benar belum ada (`application` belum punya `user_id`), lihat §5

**Dokumen**

- [ ] `00-brainstorm.md` §0 sudah benar (tidak lagi mengklaim video tidak diketahui)
- [ ] `01-prd.md` §4 langkah 4 & 6 (matching) nyambung dengan implementasi aktual
- [ ] `README.md` sinkron (jumlah test, daftar connector, sumber yang belum aktif)
- [ ] `04-roadmap.md` board: semua task `DONE` atau punya alasan status
- [ ] Dokumen ini di-review & di-update (tandai tiap item yang sudah ✅)

---

## 8. Drift doc/kode yang perlu dibersihkan (2026-10-22)

| Temuan | Lokasi |
|---|---|
| ~~Header komentar menyebut "LLM rerank", padahal nol LLM di package itu~~ — ✅ dibetulkan di JH-049 | `packages/matching/src/index.ts:2-3` |
| ~~`INGEST_CRON` dobel~~ — ✅ dicek 2026-10-23: hanya satu (`.env.example:57`) | `.env.example` |
| `cli enrich` & `cli list` tidak ada di README (JH-068) | `README.md` |
| ~~Jumlah test di README usang~~ — ✅ dibetulkan 2026-10-23 (349 pass / 132 skip tanpa DB); perlu dijaga saat test bertambah (JH-068) | `README.md` |
| 4 method client mati: `jobsApi.render`, `applicationsApi.getByJob`, `applicationsApi.followup`, `applicationsApi.stats` | `apps/web/src/api/index.ts` |
| **Nol test web** | `apps/web/**` |
| TODO DOCX text extraction | `packages/renderer/src/renderer-docx.ts:257` |
| `createFetcher` default profile `chrome116`, padahal probe bilang itu **403** (hanya `safari15_5` lolos, dipin di `packages/connectors/src/bayt.ts`) | `packages/fetcher/src/index.ts:152` |
| ~~`AUTH_DISABLED=1` + `API_TOKEN` kosong = posture default **unauthenticated**; semua GET (termasuk `/api/cv/current` yang berisi PII) tanpa auth~~ — ✅ ditutup di **JH-066** (2026-10-23): PII GET butuh token/session, `AUTH_DISABLED=1` hanya untuk peer loopback | `.env.example:12-21`, `apps/api/src/presentation/security.ts`, `auth-get.test.ts` |
| `FetchMode "browser"` belum diimplementasikan | `packages/fetcher/src/index.ts:158` |

---

## 9. Metodologi & batasan audit

**Tanggal audit:** 2026-10-22 · **Commit:** `8b90899` (merge PR #37) · **Branch:** `main`

**Metode:** baca `00-brainstorm.md`, `01-prd.md`, `02-tech-spec.md`,
`03-handoff.md`, `04-roadmap.md`, `README.md` + audit kode menyeluruh
(19 paket, 4 app, ±19.000 baris, 30 file test) lewat 2 agen Explore terpisah
(satu fokus backend/connectors/scoring/tailoring/apply/tracking/scale, satu
fokus permukaan produk: API + web + CLI + skema data + auth).

**Baseline terverifikasi saat audit:** `bun run typecheck` bersih ·
`bun test` → **184 pass / 47 skip / 0 fail** (231 test, 30 file) · 53 commit ·
14 connector · 21 perintah CLI · 5 halaman web.

**Batasan (bukanthalus)**

- **Docker daemon mati saat audit** → angka live (jumlah lowongan ter-index,
  status connector, isi DB) **tidak diverifikasi**. Semua kesimpulan di atas
  berasal dari kode + dokumen, bukan dari menjalankan aplikasi.
- **Transkrip video tidak tersedia** (lihat §1) → analisis berbasis deskripsi
  resmi, bukan speech-to-text.
- `Chromium` tidak tersedia di environment ini → renderer jatuh ke fallback
  `pdf-lib` dan autofill (Playwright) tidak bisa diuji langsung di sini.
- 2 marker `TODO`/`not implemented` ditemukan di seluruh repo
  (`packages/fetcher/src/index.ts:158`, `packages/renderer/src/renderer-docx.ts:257`).

---

## 10. Related

- Ide asli + keputusan produk: [`00-brainstorm.md`](00-brainstorm.md)
- Requirement + acceptance criteria: [`01-prd.md`](01-prd.md)
- Arsitektur + skema DB: [`02-tech-spec.md`](02-tech-spec.md)
- Konteks historis + jebakan: [`03-handoff.md`](03-handoff.md)
- Backlog kanban resmi: [`04-roadmap.md`](04-roadmap.md)
- Backlog iterasi berikutnya (JH-056+): [`09-next-iteration.md`](09-next-iteration.md)
