# Deploy Job Hooker di satu VPS (Neon + tanpa Chromium)

Jalur ini untuk **satu VPS kecil** (2 GB + swap), **database di Neon**, tanpa
Redis/worker, tanpa Chromium, tanpa monitoring. Berbeda dari `docker-compose.yml`
di root yang dipakai untuk development lokal.

Yang berjalan di VPS: `api` (Bun), `web` (nginx, SPA + proxy `/api`), dan
`caddy` (TLS). Database di luar (Neon). `migrate` jalan sekali sebelum `api`.

---

## 0. Yang perlu disiapkan

- VPS **x86_64** (Hetzner CX22, dsb). **Bukan ARM**: curl-impersonate yang
  dibundel hanya x86_64, jadi Bayt/Indeed tidak jalan di ARM.
- RAM 2 GB + **swap 2 GB** (lihat langkah 1).
- Docker Engine + plugin Compose v2.
- Domain (opsional tapi disarankan) dengan A record ke IP VPS.
- Akun Neon (free tier cukup untuk satu user).

---

## 1. Swap (wajib di 2 GB)

```bash
sudo fallocate -l 2G /swapfile
sudo chmod 600 /swapfile
sudo mkswap /swapfile
sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
# opsional: kurangi agresivitas swap
echo 'vm.swappiness=10' | sudo tee /etc/sysctl.d/99-swap.conf && sudo sysctl --system
```

## 2. Database di Neon

1. Buat project di Neon, pilih region terdekat.
2. Buka **Connection Details**, salin connection string **Direct** (host tanpa
   `-pooler`). Endpoint pooled memakai PgBouncer dan bisa menolak prepared
   statement postgres.js.
3. Pastikan diakhiri `?sslmode=require`.
4. pgvector tersedia di Neon; migrasi akan `CREATE EXTENSION IF NOT EXISTS vector`.
   Kalau ditolak karena izin, jalankan baris itu sekali di SQL Editor Neon.

Free tier punya batas storage dan **autosuspend**; query pertama setelah idle
butuh ~0,5 detik. Itu normal.

## 3. Ambil kode dan konfigurasi

```bash
sudo mkdir -p /opt/job-hooker && sudo chown "$USER" /opt/job-hooker
git clone <repo-url> /opt/job-hooker
cd /opt/job-hooker

cp deploy/vps/.env.example deploy/vps/.env.vps
${EDITOR:-nano} deploy/vps/.env.vps   # isi DOMAIN, DATABASE_URL, API_TOKEN
```

`API_TOKEN` bikin panjang dan acak, misal:

```bash
openssl rand -hex 32
```

## 4. Kunci PII (`var/pii-key`)

Kalau **memindahkan data** dari laptop yang CV-nya sudah terenkripsi, **wajib**
salin `var/pii-key` yang sama. Tanpa kunci itu, baris terenkripsi tidak bisa
dibaca.

```bash
mkdir -p var/artifacts
# instance baru:
openssl rand -hex 32 > var/pii-key && chmod 600 var/pii-key
# atau salin dari laptop:
# scp var/pii-key vps:/opt/job-hooker/var/pii-key
```

## 5. Jalankan

```bash
docker compose --env-file deploy/vps/.env.vps \
  -f deploy/vps/docker-compose.yml up -d --build
```

Urutannya: `migrate` → `api` → `web` → `caddy`. Kalau `migrate` gagal, `api`
tidak start (memang disengaja).

Cek:

```bash
docker compose --env-file deploy/vps/.env.vps -f deploy/vps/docker-compose.yml ps
docker compose --env-file deploy/vps/.env.vps -f deploy/vps/docker-compose.yml logs -f api
curl -fsS https://$DOMAIN/api/health
```

## 6. Masuk ke aplikasi

Buka `https://DOMAIN`. Karena `AUTH_DISABLED=0`, halaman PII (CV, applications)
butuh sesi: buka **Settings → API session**, tempel `API_TOKEN`, lalu sign in.

---

## HTTPS: Caddy (default) atau Cloudflare Tunnel

**Caddy (default).** A record domain → IP VPS, buka port 80 dan 443. Sertifikat
diurus otomatis.

**Cloudflare Tunnel (tanpa buka port).** Hapus service `caddy` dari compose,
lalu jalankan `cloudflared` di host:

```bash
cloudflared tunnel create job-hooker
cloudflared tunnel route dns job-hooker jobhooker.example.com
cloudflared tunnel run --url http://localhost:8080 job-hooker
```

(Butuh port web diekspos ke host; tambahkan `ports: ["127.0.0.1:8080:80"]` di
service `web`.) Cloudflare Access bisa dipasang di depan untuk gerbang login
tambahan, gratis sampai 50 user.

---

## Memindahkan data dari laptop

Restore **sebelum** `up` pertama ke database Neon yang masih kosong:

```bash
# di laptop
pg_dump "$LOCAL_DATABASE_URL" -Fc -f jobhooker.dump
scp jobhooker.dump vps:/opt/job-hooker/

# di VPS (pg_dump/pg_restore 17 agar cocok dengan Neon)
docker run --rm -v /opt/job-hooker:/dump postgres:17-alpine \
  pg_restore --no-owner --no-acl \
  -d "postgres://USER:PASSWORD@ep-xxx.region.aws.neon.tech/jobhooker?sslmode=require" \
  /dump/jobhooker.dump
```

Dump sudah membawa tabel migrasi, jadi `migrate` berikutnya tidak mengulang.
Jangan lupa `var/pii-key` yang sama.

## Backup

```bash
docker run --rm postgres:17-alpine \
  pg_dump "postgres://USER:PASSWORD@ep-xxx.region.aws.neon.tech/jobhooker?sslmode=require" \
  -Fc > jobhooker-$(date +%F).dump
```

Simpan juga `var/pii-key`. Tanpa kunci, backup CV terenkripsi tidak berguna.
Jadwalkan lewat cron dan kirim hasilnya ke R2/B2.

## Update

```bash
cd /opt/job-hooker
git pull
docker compose --env-file deploy/vps/.env.vps \
  -f deploy/vps/docker-compose.yml up -d --build
```

---

## Batasan yang disengaja

- **Tanpa Chromium.** Render PDF memakai fallback `pdf-lib` (deterministik,
  fidelity lebih rendah). `POST /api/apply/prepare` mengembalikan status
  `unavailable`; user membuka form ATS dan mengisi sendiri. Tidak ada crash.
- **Tanpa Redis/worker.** `QUEUE_ENABLED` tidak diset, jadi ingest/tailor jalan
  inline di request. Request panjang bisa menit-an; Caddy dan nginx sudah
  disetel timeout panjang.
- **Satu user.** Belum ada auth per-user (multi-user ditunda). Anggap ini
  instance pribadi; jangan bagikan URL-nya.
- **x86_64 saja** untuk connector Tier-2.

## Kalau OOM

Gejala: container `api` mati dengan exit 137, `dmesg` menyebut oom-kill.

1. Pastikan swap aktif (`free -h`).
2. Turunkan ingest: `--concurrency=2` (atau 1).
3. Pindahkan beban DB sudah di Neon; kalau masih sesak, naikkan RAM VPS ke 4 GB.
