# 10 — MVP Pilot Runbook

Dokumen ini adalah panduan operasional untuk menjalankan pilot 50 lamaran guna memvalidasi klaim MVP Job Hooker (G1, G2, dan G7).

## 1. Tujuan Pilot
Mengumpulkan data nyata untuk menjawab:
- **G1 (Efisiensi):** Apakah waktu rata-rata per lamaran benar-benar < 5 menit?
- **G2 (Kualitas Shortlist):** Apakah > 60% lowongan yang masuk shortlist benar-benar di-apply?
- **G7 (Outcome):** Berapa callback rate nyata dari sistem matching saat ini?

## 2. Persiapan
Sebelum memulai, pastikan:
- [ ] **Auth PII Tertutup:** Jalankan `bun run cli pii` untuk memastikan key terpasang.
- [ ] **Indeed Terverifikasi:** Jalankan `bun run cli ingest --source=indeed` dan pastikan status `ok`.
- [ ] **Scorecard Ready:** Jalankan `bun run cli mvp` (harus keluar output, meskipun "no pilot data").
- [ ] **Target:** Siapkan list 50 lowongan target (bisa lewat `cli search` atau `cli shortlist`).

## 3. Protokol Eksekusi (Per Lamaran)

Lakukan langkah berikut untuk setiap lowongan. Catat timestamp di `var/pilot/applications.csv`.

### Langkah A: Pencarian & Seleksi
1. Mulai stopwatch. Catat waktu di `search_started_at`.
2. Cari lowongan $\rightarrow$ masukkan ke shortlist.
3. **Keputusan G2:** Apakah lowongan ini layak di-apply?
   - **YA:** Lanjut ke Langkah B. Catat `shortlisted_at`.
   - **TIDAK:** Berhenti di sini. Catat `outcome = dismissed` dan `submitted_at = null`. Stop stopwatch.

### Langkah B: Tailoring & Preparation
4. Jalankan `bun run cli tailor <job>`.
5. Jalankan `bun run cli autofill --job=<uuid>`.
6. Verifikasi hasil autofill di browser (review page).
7. Catat `tailored_at` dan `prepared_at`.

### Langkah C: Submit Manual
8. Klik tombol **Submit** di halaman ATS.
9. Stop stopwatch. Catat `submitted_at` dan `minutes_total`.
10. Catat `application_id` dari database (`cli track <job>`).

## 4. Pencatatan Outcome (G7)
Jangan tutup tracking setelah submit. Pantau email/portal lamaran secara berkala:
- Jika mendapat balasan (Interview/Offer/Rejected) $\rightarrow$ catat `outcome` dan `answered_at`.
- Jika tidak ada kabar setelah 14 hari $\rightarrow$ catat `outcome = ghosted`.

## 5. Verifikasi Akhir
Setelah 50 lamaran selesai:
1. Pastikan `var/pilot/applications.csv` terisi lengkap.
2. Jalankan scorecard dengan file tersebut:
   ```bash
   bun run cli mvp --pilot=var/pilot/applications.csv
   ```
3. Bandingkan angka G1, G2, G7 dengan target PRD.
