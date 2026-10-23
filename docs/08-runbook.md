# Runbook — job-hooker (JH-042)

Dokumen ini untuk orang yang **tidak** ikut dalam percakapan sebelumnya: dari
clone repository sampai stack jalan, backup, dan rollback. Perintah di bawah
sudah diuji di environment lokal.

Kode (komentar, pesan CLI, label) tetap bahasa Inggris; dokumen ini bahasa
Indonesia.

## Isi

1. [Peta service](#peta-service)
2. [Deploy pertama](#deploy-pertama)
3. [Strategi migration saat deploy](#strategi-migration-saat-deploy)
4. [Cek health](#cek-health)
5. [Restart service](#restart-service)
6. [Rotasi token](#rotasi-token)
7. [Backup](#backup)
8. [Restore](#restore)
9. [Rollback](#rollback)
10. [Coolify](#coolify)
11. [Masalah yang sering muncul](#masalah-yang-sering-muncul)

---

## Peta service

| Service | Peran | Port host | Data |
|---|---|---|---|
| `db` | PostgreSQL 17 + pgvector | 5433 | volume `pgdata` |
| `redis` | Antrean BullMQ | 6379 | tanpa volume |
| `migrate` | Menjalankan migrasi, lalu selesai | — | — |
| `api` | Hono API + CLI | 3000 | — |
| `worker` | Worker BullMQ (ingest, enrich, tailor, healthcheck) | — | — |
| `web` | SPA React di nginx | 5173 | — |
| `prometheus`, `grafana` | Monitoring (opsional, profile `monitoring`) | 9090, 3001 | — |

Semua service (kecuali `migrate`) dibangun dari image yang sama, jadi satu
`--build` sudah cukup untuk semuanya.

---

## Deploy pertama

Prasyarat: Docker + Docker Compose v2, dan `curl-impersonate` kalau mau
connector Tier-2 (Bayt, Indeed) — lihat README.

```bash
git clone https://github.com/arifinoid/job-hooker.git
cd job-hooker

# 1. File environment. Salin lalu isi seperlunya.
cp .env.example .env
#    Minimal untuk lokal: POSTGRES_PASSWORD, AUTH_DISABLED=1, API_TOKEN.
#    API_TOKEN wajib untuk halaman PII di web Docker (peer-nya bukan localhost):
#    openssl rand -hex 32

# 2. Build + start. Migrasi jalan otomatis sebelum api/worker start.
docker compose up -d --build

# 3. Cek health (lihat bagian berikutnya)
docker compose ps
curl -s localhost:3000/api/health
```

Yang terjadi saat `docker compose up -d --build`:

1. Image dibangun (BuildKit, cache kalau tidak ada perubahan).
2. `db` dan `redis` start dan harus healthy.
3. `migrate` start, menjalankan semua migrasi yang belum applied, lalu exit 0.
4. `api` dan `worker` start **hanya setelah** `migrate` sukses
   (`depends_on: service_completed_successfully`).
5. `web` start setelah `api` ready.

Kalau `migrate` gagal, `api`/`worker` **tidak** start. Itu memang yang mau:
migrasi yang setengah jalan lebih berbahaya daripada stack yang belum hidup.

### Depois deploy

```bash
# Isi lowongan (butuh beberapa menit untuk 15 sumber)
docker compose exec api bun run cli ingest --limit 100

# Kalau mau enkripsi CV, buat key dulu (file, bukan env var).
# Jalankan di HOST, bukan di dalam container: ./var di-mount read-only ke
# container, jadi key tidak bisa dibuat dari sana.
bun run cli pii --init-key
DATABASE_URL=postgres://postgres:<password>@127.0.0.1:5433/jobhooker \
  bun run cli pii --encrypt
docker compose restart api worker
```

---

## Strategi migration saat deploy

- Migrasi hidup di `packages/db/migrations/NNNN_name.sql` dan dijalankan
  berurutan oleh `packages/db/src/migrate.ts`.
- Yang sudah applied dicatat di tabel `schema_migration`. Jadi migrasi jalan
  **sekali**, dan `migrate` di container yang sama bisa dijalankan ulang
  dengan aman.
- Tiap migrasi jalan dalam satu transaksi: kalau gagal, tidak ada yang
  terapply sebagian.
- **Tidak ada migrasi `down`.** Rollback berarti mengembalikan backup (lihat
  bagian [Rollback](#rollback)), bukan menjalankan SQL terbalik.
- `0002_embeddings.sql` dilewati kalau pgvector tidak tersedia; itu
  disengaja, dan `migrate` mencetak "skipped" untuk file itu.

Urutan saat deploy: **restore backup (kalau perlu) → migrate → start api/worker**.

Migrasi baru = file baru di `packages/db/migrations/` dengan nomor berikutnya.
Jangan pernah mengubah file yang sudah applied: database yang sudah ada akan
menjalankannya lagi dari awal. Tambah file baru.

---

## Cek health

```bash
# Semua service
docker compose ps

# API
curl -s localhost:3000/api/health          # {"ok":true,...}
curl -s localhost:3000/api/stats           # ringkasan angka (butuh auth kalau AUTH_DISABLED=0)

# Database
docker compose exec db pg_isready -U postgres
docker compose exec db psql -U postgres -d jobhooker -c "SELECT count(*) FROM job;"

# Redis
docker compose exec redis redis-cli ping    # PONG

# Antrean (depth + failed per antrean)
curl -s localhost:3000/api/queue/stats
curl -s localhost:3000/metrics | grep jobhooker_queue

# Health tiap connector
docker compose exec api bun run cli sources

# Log
docker compose logs --tail=50 api
docker compose logs --tail=50 worker
```

Kalau `migrate` sudah selesai tapi `api` belum jalan, cek
`docker compose logs migrate`.

---

## Restart service

```bash
docker compose restart api          # hanya API
docker compose restart worker       # hanya worker
docker compose restart              # semua

# Restart tanpa kehilangan volume database
docker compose down && docker compose up -d
```

`docker compose down` **tidak** menghapus data. `docker compose down -v`
menghapus volume `pgdata` — database hilang. Jangan pakai `-v` kecuali memang
mau memulai dari nol (dan sudah punya backup).

---

## Rotasi token

Ada dua rahasia yang dipakai:

| Env | Dipakai untuk |
|---|---|
| `API_TOKEN` | Header `Authorization: Bearer` / `X-API-Token` untuk mutasi dan PII read dari non-localhost; juga ditukar jadi session cookie web |
| `SESSION_SECRET` | Menandatangani cookie session web UI. Kalau kosong, `API_TOKEN` yang dipakai |

Cara rotasi:

```bash
# 1. Token baru (32+ karakter acak)
openssl rand -hex 32

# 2. Tulis ke .env
#    API_TOKEN=<token-lama>
#    API_TOKEN=<token-baru>   <- ganti
#    SESSION_SECRET=<secret-baru>

# 3. Restart supaya env baru terbaca
docker compose up -d --force-recreate api worker
```

Efeknya:

- Rotasi `API_TOKEN` → semua client lama langsung ditolak (`403 Invalid API
  token`). Update `.env`/CI/CD yang menyimpan token itu.
- Rotasi `SESSION_SECRET` → semua cookie session web UI jadi invalid, user
  harus login lagi. Ini yang kamu mau kalaucuriga ada session yang bocor.
- Kalau `SESSION_SECRET` tidak diset, rotasi `API_TOKEN` **tetap** killing
  semua session (cookie ditandatangani dengan `API_TOKEN`). Set
  `SESSION_SECRET` supaya dua hal ini terpisah.

Session cookie berlaku 7 hari (`SESSION_TTL_SECONDS`). Tidak ada endpoint untuk
mencabut satu session — kalau perlu cabut semua, rotasi `SESSION_SECRET`.

---

## Backup

```bash
bash scripts/backup.sh
# -> var/backups/20261022T095744Z/
#      db.dump          custom format (pg_dump -Fc)
#      db.dump.sha256   checksum
#      pii-key          salinan key PII (kalau ada)
#      manifest.txt     timestamp, image, jumlah baris, checksum
```

Backup **harus** menyertakan `var/pii-key`. Tanpa file itu, baris CV yang
terenkripsi tidak bisa dibaca lagi — backup-nya jadi tidak berguna.

Isi `manifest.txt` dipakai untuk membandingkan jumlah baris setelah restore.

Isi direktori backup berisi data pribadi (CV, jawaban, riwayat aplikasi).
Simpan di tempat yang diizinkan kebijakan data, jangan di dalam repository
(`/var/` sudah masuk `.gitignore`).

Backup otomatis (cron harian):

```bash
crontab -e
# 03:17 setiap hari, simpan 14 hari
17 3 * * * cd /path/ke/job-hooker && bash scripts/backup.sh >> /var/log/job-hooker-backup.log 2>&1
```

---

## Restore

```bash
# 1. Lihat isi backup dulu
cat var/backups/20261022T095744Z/manifest.txt

# 2. Restore (database yang masih punya data akan ditolak)
bash scripts/restore.sh var/backups/20261022T095744Z
#    "the database holds 2051 jobs. The restore replaces everything."
#    -> ulangi dengan --force kalau memang itu yang mau

bash scripts/restore.sh var/backups/20261022T095744Z --force

# 3. Kalau key PII hilang atau dirotasi, kembalikan juga key-nya
bash scripts/restore.sh var/backups/20261022T095744Z --force --with-key

# 4. Restart supaya proses membaca data yang baru
docker compose restart api worker

# 5. Bandingkan jumlah baris dengan manifest
docker compose exec db psql -U postgres -d jobhooker -t -A -c "
  SELECT 'jobs', count(*) FROM job
  UNION ALL SELECT 'applications', count(*) FROM application
  UNION ALL SELECT 'cv_variants', count(*) FROM cv_variant;"
```

Yang dijamin script ini:

- Checksum dicek dulu; dump yang rusak ditolak.
- Database yang berisi data ditolak tanpa `--force`.
- Setelah restore, jumlah baris dicetak supaya bisa dibandingkan dengan
  manifest.

---

## Rollback

Kalau deploy baru merusak sesuatu, urutannya:

```bash
# 1. Backup dulu kondisi yang sekarang (supaya bisa balik lagi kalau perlu)
bash scripts/backup.sh var/backups/pre-rollback

# 2. Restore backup dari sebelum deploy
bash scripts/restore.sh var/backups/<sebelum-deploy> --force
docker compose restart api worker

# 3. Kalau kodenya yang salah (bukan datanya), pakai image lama:
#    checkout tag/commit sebelumnya lalu build ulang
git checkout <commit-sebelum>
docker compose up -d --build api worker
```

Rollback kode saja **tidak** menyentuh database. Kalau migrasi baru sudah
jalur, migrasi itu tetap ada di database — dan itu memang tidak bisa dibalik.
Karena itu: restore backup **lebih dulu**, baru jalankan kode lama.

---

## Coolify

Project ini dikelola dengan Docker Compose; Coolify **tidak** dipakai di
environment ini. Kalau mau deploy lewat Coolify:

1. New Resource → Docker Compose, arahkan ke repository ini.
2. Compose file: `docker-compose.yml` (biarkan default).
3. Isi semua variabel dari `.env.example` di tab Environment Variables.
   Pastikan `AUTH_DISABLED=0` dan `API_TOKEN` diisi untuk yang bisa diakses
   publik.
4. Command deploy: `docker compose up -d --build` (bukan `down -v`).
5. Service `migrate` harus selesai sukses sebelum `api`/`worker` start —
   urutan itu sudah dijamin `depends_on`, jadi jangan dihapus dari compose.
6. Volume `pgdata` harus persistent. Jangan set `/var` (yang berisi
   `pii-key`) sebagai tmpfs, dan jangan samarkan `var/pii-key` dari image:
   key itu harus di-bind mount dari host.
7. Backup tetap pakai `scripts/backup.sh` (jalankan di dalam container/SSH
   host Coolify), bukan fitur snapshot Coolify — supaya formatnya sama dengan
   yang dipakai `restore.sh`.

---

## Masalah yang sering muncul

| Gejala | Penyebab | Solusi |
|---|---|---|
| `the database holds N jobs` saat restore | Restore mengganti isi database | Jalankan ulang dengan `--force` |
| `the dump does not match its checksum` | Backup korup / tidak lengkap | Ambil backup lain |
| `PII reads require API_TOKEN outside localhost` (503) | `AUTH_DISABLED=1` tapi request datang dari peer non-loopback (mis. web Docker), dan `API_TOKEN` kosong | Set `API_TOKEN` lalu login di Settings → API Session. `AUTH_DISABLED=1` hanya membebaskan peer loopback |
| `API is not configured` (503) | `API_TOKEN` kosong dan `AUTH_DISABLED` bukan 1 | Set `API_TOKEN` atau `AUTH_DISABLED=1` (lokal saja) |
| `403 Invalid API token` | Token di client berbeda dengan `API_TOKEN` | Update token di client |
| `Cannot find package '@jh/...'` | `bun install` belum jalan / path alias kurang | `bun install` di root |
| `listed in bun.lock but not on disk` | Workspace baru belum masuk `docker/Dockerfile` | Tambahkan `COPY packages/<nama>/package.json`; `scripts/docker-workspaces.test.ts` menjaganya |
| `503` dari API tapi row CV tidak terbaca | Key PII hilang / berubah | `bun run cli pii` untuk cek; restore key dari backup |
| `pg_restore: error: ...` saat restore | Restore ke DB yang tidak cocok | Cek `manifest.txt`; pakai `--with-key` bila key ikut berubah |
| API lama masih melayani | Container belum rebuild | `docker compose up -d --build --force-recreate api` |
