# 06 — Privasi, Retensi Data & DPA

> Status: **JH-048 `DONE` (2026-10-22)**. Dokumen ini adalah sumber policy
> yang dilihat pengguna. Nilai TTL-nya sendiri hidup di kode
> (`packages/db/src/retention.ts`) supaya tabel di bawah, halaman web
> "Data & Privacy", dan perintah purge tidak bisa berbeda isi.

## 1. Ringkasan

Job Hooker memproses dua jenis data yang sifatnya sangat berbeda:

| Jenis | Contoh | Siapa pemilik | Kapan dihapus |
|---|---|---|---|
| **Data pribadi** | CV, fakta atomik, CV yang sudah di-tailor, skor kecocokan, lamaran, jawaban ATS, hasil interview | **Pengguna** | Hanya atas permintaan pengguna (hapus data / hapus akun) |
| **Data operasional** | Cache LLM, log kesehatan connector, lowongan yang ditemukan, nama perusahaan | **Operator** | Otomatis, sesuai TTL di §3 |

Aturan besarnya satu kalimat: **data pribadi tidak pernah kedaluwarsa sendiri.**
Kalau sistem mau membuang CV atau riwayat lamaran, itu harus atas permintaan
pengguna. Data operasional boleh kedaluwarsa karena tidak ada yang "milik"
pengguna di sana.

---

## 2. Data yang disimpan

| Tabel | Isi | Data pribadi? |
|---|---|---|
| `app_user` | email, locale, tanggal dibuat | ya |
| `user_settings` | preferensi pencarian, provider+model LLM, opt-in LLM, jawaban ATS (work authorization, notice period, ...) | ya |
| `master_cv` | CV yang diunggah + semua versinya | ya |
| `cv_fact` | fakta atomik hasil ekstraksi CV | ya |
| `cv_variant` | CV yang sudah di-tailor untuk satu lowongan | ya |
| `match` | skor kecocokan + subscores + alasan | ya |
| `application` | status lamaran, channel, catatan, jawaban | ya |
| `outcome_event` | replied / interview / offer / rejected / ghosted | ya |
| `llm_cache` | jawaban LLM yang di-cache (bisa berisi isi CV) | ya |
| `job`, `job_source`, `job_keyword`, `company` | lowongan yang ditemukan dari sumber publik | tidak |
| `connector_run` | log kesehatan connector | tidak |
| `role_playbook` | kamus keyword per role family | tidak |

Yang **tidak** disimpan: isi form ATS yang diisi otomatis tidak pernah dikirim
ke server kita (form diisi di browser user, hasilnya hanya screenshot lokal),
tidak ada auto-submit, dan isi CV hanya keluar ke penyedia LLM kalau user
sudah meng-opt-in eksplisit.

---

## 3. Kebijakan retensi

TTL = berapa lama data disimpan sebelum dibersihkan. "—" berarti **tidak ada
timer**: datanya ikut umur akun dan hilang saat akun/data dihapus.

| Tabel | TTL | Jenis | Alasan |
|---|---|---|---|
| `app_user` | — | pribadi | Akun harus ada supaya produk bisa dipakai. Dihapus saat user menghapus akun. |
| `user_settings` | — | pribadi | Preferensi milik akun; jawaban ATS adalah data pribadi, jadi ikut terhapus. |
| `master_cv` | — | pribadi | CV adalah aset inti produk. Versi lama tetap tersedia sampai akun dihapus. |
| `cv_fact` | — | pribadi | Faktanya adalah CV dalam bentuk lain, jadi umurnya sama. |
| `cv_variant` | 365 hari | pribadi | Bisa dibuat ulang dari master CV; setahun cukup untuk revisiting lamaran lama. Varian yang masih dipakai sebuah lamaran **tidak pernah** dipurge. |
| `match` | — | pribadi | Feedback loop (JH-053) membaca skor masa lalu, jadi disimpan selama CV-nya. |
| `application` | — | pribadi | Riwayat lamaran adalah catatan job-seeker milik user sendiri. |
| `outcome_event` | — | pribadi | Outcome adalah riwayat yang jadi dasar insights, dan milik lamaran yang terkait. |
| `llm_cache` | 30 hari | pribadi | Cache bukan sumber kebenaran; request yang sama bisa diulang. Isinya bisa berisi teks CV, jadi diperlakukan sebagai data pribadi. |
| `job` | 365 hari | operasional | Lowongan yang tidak terlihat dari sumber mana pun selama setahun tidak akan kembali. Lowongan yang masih dirujuk lamaran/match/variant **tidak pernah** dipurge. |
| `job_source` | 365 hari | operasional | Asal lowongan; dihapus bersama lowongannya. |
| `job_keyword` | 365 hari | operasional | Keyword milik lowongan, dihapus bersamanya. |
| `company` | — | operasional | Nama perusahaan dipakai bersama banyak lowongan, jadi tidak ada timer sendiri. Perusahaan yang tidak dirujuk lowongan mana pun dibersihkan sebagai sampah. |
| `connector_run` | 90 hari | operasional | Log cuma berguna sementara sebuah connector bermasalah. |
| `role_playbook` | — | operasional | Data referensi yang dikurasi, diganti versi baru — bukan kedaluwarsa. |

### Cara menjalankan purge

```bash
bun run cli data purge            # dry run: hanya melaporkan, tidak menghapus
bun run cli data purge --apply    # benar-benar menghapus
bun run cli data purge --days=7   # uji dengan TTL lain (mis. QA)
```

Purge **tidak pernah** menyentuh data pribadi. Yang dibersihkan hanya: cache
LLM yang sudah tua, log connector, varian CV yang sudah tidak terpakai, lowongan
yang sudah tidak terlihat siapa pun, dan perusahaan tanpa lowongan.

---

## 4. Hak pengguna

| Hak | Cara | Endpoint |
|---|---|---|
| **Akses** (unduh semua data) | `bun run cli data export --output=data.json`, tombol "Download my data" di web | `GET /api/privacy/export` |
| **Portabilitas** | JSON standar, berisi seluruh isi CV dalam bentuk terbaca (didekripsi) | idem |
| **Erasure** (hapus data) | `bun run cli data delete --yes`, tombol "Delete my data" di web | `DELETE /api/privacy/data` |
| **Erasure** (hapus akun) | `bun run cli data delete --yes --account`, tombol "Delete my account" | `DELETE /api/privacy/account` |
| **Melihat kebijakan** | `bun run cli data policy`, halaman "Data & Privacy" | `GET /api/privacy/policy` |

Catatan:

- Export berisi **CV dalam bentuk terbaca**. Mengembalikan ciphertext tidak
  berarti apa-apa.
- Satu hal **tidak** ikut dalam export: `alert_webhook`. Itu rahasia yang
  diketik user (URL berisi token), API memang tidak pernah mengembalikannya,
  dan file export berpindah antar mesin.
- Menghapus data **tidak** menghapus lowongan. Lowongan itu data publik yang
  dipakai bersama banyak pengguna.
- Menghapus akun tidak menghapus posting yang pernah dibuat user (belum ada
  fitur posting user di v1).

---

## 5. Pengamanan yang sudah ada

| Tindakan | Detail |
|---|---|
| Enkripsi at-rest | AES-256-GCM untuk `master_cv.data`, `cv_fact.text`, `cv_variant.data`, `llm_cache.response` (JH-043) |
| Sumber kunci | File `var/pii-key` (mode 0600, gitignored, mount read-only ke container). Env hanya fallback, bukan sumber kebenaran |
| Opt-in LLM | `user_settings.llm_enabled` default **false**. Tanpa opt-in, jalur deterministik yang dipakai dan LLM tidak dipanggil |
| Redaksi log | Log tailoring hanya menyebut `fallbackReason`; isi CV dan prompt tidak pernah dicetak |
| Autofill semi-auto | Tidak ada auto-submit di mana pun; form berhenti di halaman review, screenshot lokal |
| Autentikasi | Token API (Bearer / X-API-Token) atau session cookie HttpOnly untuk semua mutasi **dan** PII read (CV, lamaran, jawaban, export). `AUTH_DISABLED=1` hanya membebaskan peer loopback; header proxy tidak dipercaya untuk menentukan lokal |
| Rate limit | Batas permintaan per IP pada seluruh `/api/*` |

---

## 6. Sub-processor

Data pribadi **hanya** keluar ke pihak ketiga dalam satu kondisi: user
meng-opt-in LLM. Dari situ, pengiriman bersifat teknis dan terbatas pada isi
CV plus deskripsi lowongan.

| Sub-processor | Data | Tujuan | Negara | Retensi | Dasar pemrosesan |
|---|---|---|---|---|---|
| **NVIDIA** (NIM API) | isi CV + deskripsi lowongan (hanya kalau opt-in) | menulis ulang CV, ekstraksi facts | Amerika Serikat | mengikuti kebijakan retensi NVIDIA | persetujuan eksplisit user |
| **OpenRouter** | isi CV + deskripsi lowongan (hanya kalau opt-in) | menulis ulang CV | Amerika Serikat | mengikuti kebijakan retensi OpenRouter | persetujuan eksplisit user |
| **Jina AI** | teks CV untuk embedding | pencarian semantik | Amerika Serikat | mengikuti kebijakan retensi Jina | persetujuan eksplisit user |
| **Hosting** (VPS / Coolify milik operator) | seluruh data | menjalankan aplikasi | mengikuti lokasi server operator | sesuai kebijakan retensi operator | kontrak pemrosesan |
| **Sumber lowongan** (LinkedIn, Indeed, Glints, Bayt, ...) | data publik lowongan | agregasi lowongan | bervariasi | mengikuti kebijakan masing-masing sumber | data publik |

Belum ada sub-processor email: aplikasi tidak mengirim email. Notifikasi
follow-up hanya lewat webhook yang dipakai user sendiri.

Sebelum menambah sub-processor baru, daftarkan di tabel ini dan perbarui
DPA di §7.

---

## 7. Template DPA (Data Processing Agreement)

> Dokumen ini adalah **template** untuk mode SaaS. Isi dengan data operator
> sebenarnya sebelum dipakai. Bahasa Indonesia; untuk transaksi lintas negara
> biasanya perlu versi bahasa Inggris yang sudah ditinjau penasihat hukum.

### Perjanjian Pemrosesan Data

**Antara:**
- **Pengendali Data (Data Controller):** [nama operator], alamat, email kontak
- **Pemroses Data (Data Processor):** [nama deployment], alamat

**Tanggal efektif:** [tanggal]

### Pasal 1 — Definisi
"Data Pribadi", "Data Pribadi Sensitif", "Sub-processor", "Data Pelanggan",
"Instruksi", dan "Sistem" mengikuti definisi GDPR Pasal 4. "Sistem" adalah
Job Hooker beserta API, CLI, worker, dan basis datanya.

### Pasal 2 — Ruang lingkup
Pemroses memproses Data Pribadi atas nama Pengendali **hanya** untuk
menyediakan layanan yang dijelaskan di bawah: parsing CV, penilaian kecocokan
lowongan, penulisan ulang CV, dan pelacakan lamaran. Pemroses **tidak**
menentukan tujuan pemrosesan.

### Pasal 3 — Jenis Data dan Tujuan
Pemroses memproses:
1. **Identitas dan kontak** — nama, email, telepon, lokasi (tujuan: CV dan
   pencocokan lowongan).
2. **Konten CV** — pengalaman, pendidikan, skills, sertifikat, fakta turunan
   (tujuan: penilaian kecocokan dan penulisan ulang).
3. **Data lowongan** — judul, deskripsi, lokasi, seniority, keywords
   (tujuan: pencocokan).
4. **Data lamaran** — status, channel, tanggal, jawaban, outcome
   (tujuan: tracking dan analitik callback rate).
5. **Data teknis** — IP, user-agent, log, metrik (tujuan: operasional dan
   keamanan).

**Tidak ada** data biometrik, data kesehatan, atau data opini politik yang
diproses.

### Pasal 4 — Durasi
Selama Perjanjian berlaku, dan selama 30 hari setelah Pemroses berhenti
menyediakan Sistem, untuk memindahkan Data Pelanggan ke Pemroses lain.

### Pasal 5 — Instruksi Pengendali
Pemroses memproses Data Pelanggan **hanya** sesuai instruksi terdokumentasi
dari Pengendali, termasuk konfigurasi Sistem serta instruksi yang diberikan
lewat pengujian atau dokumentasi Sistem. Pengendali bertanggung jawab atas
keputusan mengenai Data Pribadi yang diproses.

### Pasal 6 — Sub-processor
Pengendali mengizinkan Pemroses untuk melibatkan Sub-processor yang tercantum
di §6 dokumen privasi, untuk tujuan yang sama. Pemroses wajib:
(a) memberi tahu Pengendali jika ada Sub-processor baru atau penggantiannya,
dan memberikan **[30] hari** untuk menolak;
(b) memastikan Sub-processor terikat kewajiban yang tidak kurang protectif
dari Perjanjian ini;
(c) bertanggung jawab atas pelanggaran Sub-processor.

### Pasal 7 — Keamanan
Pemroses wajib menerapkan teknis dan organisasi yang tepat untuk melindungi
Data Pribadi, termasuk:
- enkripsi at-rest (AES-256-GCM) untuk CV dan cache LLM;
- kunci enkripsi disimpan di file dengan izin 0600, di luar image container;
- opt-in eksplisit sebelum isi CV dikirim ke penyedia LLM;
- tidak ada auto-submit ke ATS mana pun;
- pembatasan akses berbasis peran, dengan pencatatan audit;
- pembaruan dan patch keamanan secara berkala.

### Pasal 8 — Transfer internasional
Pemroses tidak memindahkan Data Pribadi keluar dari wilayah tempat Sistem
dijalankan, kecuali ke Sub-processor di §6, dan hanya dengan mekanisme
transfer yang sah.

### Pasal 9 — Hak Subjek Data
Pemroses membantu Pengendali memenuhi hak subjek data (akses, koreksi,
penghapusan, portabilitas, penolakan pemrosesan) paling lambat dalam
**[10] hari kerja** sejak menerima permintaan, melalui:
- ekspor data: `GET /api/privacy/export`;
- penghapusan data: `DELETE /api/privacy/data`;
- penghapusan akun: `DELETE /api/privacy/account`.

### Pasal 10 — Retensi dan Penghapusan
Masa retensi mengikuti tabel di §3. Saat berakhirnya Perjanjian, Pemroses
menghapus atau mengembalikan Data Pelanggan sesuai instruksi Pengendali, dan
menghapus salinan cadangan paling lambat **[90] hari**.

### Pasal 11 — Insiden Keamanan
Pemroses memberitahukan Pengendali tanpa penundaan yang tidak perlu — dan
paling lambat dalam **[72 jam]** — setelah mengetahui insiden keamanan yang
berdampak pada Data Pribadi, dengan informasi: sifat insiden, data yang
terdampak, konsekuensi, dan tindakan yang diambil.

### Pasal 12 — Audit
Pemroses menyediakan informasi yang diperlukan Pengendali untuk memenuhi
kewajiban audit, dan mengizinkan audit berkala (**[1] kali per tahun**) dengan
pemberitahuan **[30] hari**, kecuali audit yang dimotivasi oleh insiden.

### Pasal 13 — Liabilitas
Kewajiban dan tanggung jawab mengikuti [bagian liabilitas dalam kontrak
utama]; tidak ada ketentuan di sini yang mengurangi hak yang tidak dapat
dikurangi secara hukum.

### Pasal 14 — Lain-lain
Perjanjian ini tunduk pada [hukum yang disepakati], dan setiap perubahan harus
disetujui tertulis oleh kedua pihak.

---

## 8. Yang belum dikerjakan (out of scope v1)

Semua item di bawah **parked** dan dilacak di
[`09-next-iteration.md`](09-next-iteration.md):

- Anonimisasi / pseudonymisasi data — **JH-071**.
- Data residency per wilayah — **JH-072**.
- Workflow DSR (data subject request) otomatis dengan tiket, SLA, dan
  verifikasi identitas — **JH-073**. v1 memakai jalur manual yang sudah
  teruji: `GET /api/privacy/export` dan `DELETE /api/privacy/{data,account}`.
- Multi-tenancy yang sebenarnya — **JH-062**: `application` masih punya
  `UNIQUE(job_id)` dan tidak punya `user_id`, jadi dua user belum bisa
  melacak lowongan yang sama. Atribusi user sekarang lewat `master_cv`. Lihat
  [`05-video-fidelity.md`](05-video-fidelity.md) §5.

## 9. Yang harus dibaca juga

- [`02-tech-spec.md`](02-tech-spec.md) — endpoint dan struktur kode.
- [`05-video-fidelity.md`](05-video-fidelity.md) — peta kesesuaian produk.
- [`09-next-iteration.md`](09-next-iteration.md) — item privasi yang ditunda
  (JH-062, JH-071..JH-073).
- JH-043 di [`04-roadmap.md`](04-roadmap.md) — enkripsi at-rest dan opt-in LLM.
