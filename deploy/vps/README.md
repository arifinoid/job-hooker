# Deploy Job Hooker di VPS (NixOS, tanpa Docker)

Jalur ini untuk **satu VPS kecil** (2 GB + swap), **database di Neon**, tanpa
Redis/worker, tanpa Chromium, tanpa monitoring. API berjalan sebagai **systemd
service** Bun; SPA statis dilayani nginx host. Tidak ada container.

Konfigurasi host (unit systemd, nginx, direktori, timer backup) ada di repo
terpisah: `nix/modules/nixos/vps-web.nix` dan `nix/modules/nixos/vps-backup.nix`
di [repo nixos](https://github.com/arifinoid/nixos).

---

## Bentuk deployment

```
GitHub Actions (deploy.yml, setelah CI hijau)
  ├─ build apps/web/dist
  ├─ rsync app + node_modules → /srv/jobhooker/releases/<sha>/
  ├─ scp backup.sh            → /root/bin/jobhooker-backup
  ├─ symlink /srv/jobhooker/current → release baru (atomik)
  ├─ systemctl start jobhooker-migrate   (Neon, forward-only)
  ├─ systemctl restart jobhooker
  └─ health check /api/health → gagal? rollback ke release sebelumnya

Host:
  nginx :443 ── /      → /srv/jobhooker/current/apps/web/dist
             └─ /api/  → 127.0.0.1:3000 (jobhooker.service, Bun)
  /var/lib/jobhooker/var → PII key + artifacts (di luar release tree)
  timer jobhooker-backup  → 03:15 UTC, /var/backups/job-hooker/
```

---

## 0. Yang perlu disiapkan

- VPS **x86_64** sudah terpasang konfigurasi NixOS dari repo `nixos` (host
  `vps`). Konfigurasi itu yang membuat user `jobhooker`, direktori
  `/srv/jobhooker`, `/var/lib/jobhooker`, unit systemd dan timer backup.
- Domain dengan A record ke IP VPS (TLS diurus ACME nginx host).
- Akun Neon (free tier cukup untuk satu user).
- Secret GitHub di repo ini: `VPS_HOST` dan `VPS_SSH_KEY` (private key yang
  public-nya ada di `/root/.ssh/authorized_keys` VPS).

---

## 1. Env dan PII key (sekali saja)

Environment runtime dibaca dari `/etc/jobhooker.env` (0600, root). Isinya sama
dengan `.env.example`:

```bash
scp deploy/vps/.env.vps root@VPS:/etc/jobhooker.env
ssh root@VPS 'chmod 600 /etc/jobhooker.env'
```

`DATABASE_URL` wajib memakai endpoint **Direct** Neon (host tanpa `-pooler`)
dan diakhiri `?sslmode=require`.

PII key: kalau CV sudah terenkripsi di instance lain, salin key yang sama.
Tanpa key itu baris terenkripsi tidak bisa dibaca.

```bash
ssh root@VPS 'install -d -m 750 -o jobhooker -g jobhooker /var/lib/jobhooker/var/artifacts'
scp var/pii-key root@VPS:/var/lib/jobhooker/var/pii-key
ssh root@VPS 'chown jobhooker:jobhooker /var/lib/jobhooker/var/pii-key && chmod 600 /var/lib/jobhooker/var/pii-key'
```

---

## 2. Deploy

Tidak ada langkah manual: push ke `main` → CI harus hijau → `Deploy` berjalan
otomatis (`workflow_run`) → release baru aktif.

```bash
git push origin main
```

Verifikasi:

```bash
ssh root@VPS 'systemctl status jobhooker --no-pager'
curl -fsS https://jobhooker.example.com/api/health
```

Log:

```bash
ssh root@VPS 'journalctl -u jobhooker -f'
```

### Rollback

Workflow otomatis mengembalikan symlink ke release sebelumnya kalau migrasi,
restart, atau health check gagal.

Manual:

```bash
ssh root@VPS '
  set -e
  ln -sfn /srv/jobhooker/releases/<sha-lama> /srv/jobhooker/current.new
  mv -Tf /srv/jobhooker/current.new /srv/jobhooker/current
  systemctl restart jobhooker
'
```

Tiga release terakhir disimpan; sisanya dipangkas setelah deploy sukses.

---

## 3. Backup

`deploy/vps/backup.sh` di-upload oleh workflow ke `/root/bin/jobhooker-backup`.
Timer `jobhooker-backup.timer` menjalankannya tiap hari 03:15 UTC (dengan
`RandomizedDelaySec` dan `Persistent=true`).

```bash
ssh root@VPS 'systemctl list-timers jobhooker-backup.timer'
ssh root@VPS 'systemctl start jobhooker-backup.service'   # jalankan sekarang
ls -lah /var/backups/jobhooker/
```

Isi tiap direktori: `db.dump` (custom format, terkompresi), `pii-key`,
`db.dump.sha256`, dan `manifest.txt` (row count + versi pg_dump). Retensi 14
hari (`RETAIN_DAYS`).

Restore penuh (database + key) dibahas di [`docs/08-runbook.md`](../../docs/08-runbook.md).

---

## 4. Catatan

- **Tanpa Docker**: Docker sengaja dihapus dari host. `docker-compose.yml` root
  tetap ada untuk development lokal (Postgres+pgvector, Redis, worker).
- **Tanpa Redis/worker**: `QUEUE_ENABLED`/`REDIS_URL` tidak di-set, jadi job
  panjang (ingest, tailor) jalan inline di request API. Cukup untuk satu user.
- **Tanpa Chromium**: autofill/PDF fallback memakai `pdf-lib`; connector yang
  butuh impress (Bayt/Indeed) memakai `curl-impersonate` dari host
  (`CURL_IMPERSONATE_DIR`), bukan image.
