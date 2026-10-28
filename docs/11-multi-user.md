# 11 — Multi-user: Authentication & Authorization

> **Status:** rencana (belum dieksekusi). Kanban: **JH-062** (epic) + **JH-077..JH-080**
> di [`09-next-iteration.md`](09-next-iteration.md) §3.
> **Konteks:** aplikasi saat ini satu pengguna. Semua request jatuh ke akun
> `dev@local`, jadi siapa pun yang bisa membuka API akan melihat master CV,
> lamaran, dan jawaban form milik pemilik instance.
> **Keputusan:** dikerjakan **sebelum** instance dibuka ke pengguna lain, dan
> **setelah** pilot 50 lamaran (JH-074/JH-075) selesai — lihat §2.

---

## 1. Ringkasan

Skema database **sudah** dirancang multi-user (`app_user`, `master_cv.user_id`,
`user_settings.user_id`), dan lapisan privasi sudah per-user
(`exportUserData`/`deleteUserData`). Yang belum ada ada tiga:

1. **Identitas**: belum ada login. `API_TOKEN` adalah shared secret, dan session
   cookie hanya menukar token itu dengan `userId` milik user default.
2. **Scoping**: 52 titik pemanggilan `ensureDefaultUser()` membuat setiap request
   dilayani sebagai user yang sama.
3. **Skema untuk data lamaran**: `application` tidak punya `user_id` dan punya
   `UNIQUE (job_id)` — satu lowongan hanya boleh dilamar **satu user di seluruh
   database**.

Poin 3 adalah blocker keras: tanpa perbaikan skema, pengguna kedua akan
menabrak data pengguna pertama, bukan sekadar "melihat" data itu.

---

## 2. Kenapa sekarang (dan kenapa belum dieksekusi)

**Kenapa sekarang:** biaya migrasi naik seiring data. Sekarang isinya satu CV +
beberapa lamaran; setelah pilot 50 lamaran dan pemakaian nyata, backfill dan
penjagaan integritas jadi jauh lebih mahal.

**Kenapa belum dieksekusi:** tidak ada pengguna kedua hari ini. Pilot JH-075
justru mengukur alur satu orang (waktu per lamaran, callback rate). Menambah
auth di tengah pilot akan mengaburkan angka G1/G2/G7.

**Aturan pemicu:** kerjakan JH-077 minimal **sebelum** instance dapat diakses
dari luar loopback, atau sebelum ada orang kedua yang memakai database yang
sama — mana yang lebih dulu.

---

## 3. Kondisi saat ini (bukti)

| Layer | Fakta | Lokasi |
|---|---|---|
| Identitas | `app_user(id, email UNIQUE, locale)` sudah ada | `packages/db/migrations/0001_core.sql:9` |
| CV | `master_cv.user_id` FK + satu CV aktif per user | `0001_core.sql:17-28` |
| Settings | `user_settings.user_id` sebagai PK | `0003_user_settings.sql:5` |
| Session | Cookie `jh_session` = `userId.expiresAt.HMAC` | `apps/api/src/presentation/session.ts` |
| Auth API | `API_TOKEN` tunggal (`Authorization: Bearer` / `X-API-Token`) | `apps/api/src/presentation/security.ts:43-56` |
| Resolusi user | `ensureDefaultUser(sql, "dev@local")` | `packages/db/src/repo.ts:234` |
| Pemakaian | 25× di `routes.ts`, 26× di CLI, 1× di use-cases | grep `ensureDefaultUser` |
| Privasi | export/erase per `userId` | `packages/db/src/privacy.ts:116,331` |
| PII | satu key `var/pii-key` untuk semua baris | `packages/db/src/pii.ts` |

Tabel yang **sudah** aman secara scoping:

- `match` → lewat `master_cv_id` (per user)
- `cv_variant` → lewat `master_cv_id` (per user)
- `outcome_event` → lewat `application_id`

Tabel yang **global dan memang seharusnya global** (data publik, dipakai bersama):
`job`, `job_source`, `job_keyword`, `job_embedding`, `company`,
`role_playbook`, `llm_cache`, `connector_run`.

---

## 4. Blocker

### B1 — `application` mengasumsikan satu tenant

```sql
-- 0001_core.sql:134-146
CREATE TABLE application (...);
UNIQUE (job_id)
```

Konsekuensi: user B tidak bisa mencatat lamaran ke lowongan yang sudah dilamar
user A (konflik unik), dan `ON CONFLICT (job_id)` yang dipakai saat ini akan
**menimpa** baris milik A. `apply_preparation` (PK `application_id`) ikut
terdampak.

### B2 — Tidak ada "current user"

Semua route memanggil `ensureDefaultUser()`. Tidak ada jalur untuk membawa
identitas dari request ke query. Cookie sudah membawa `userId`, tetapi nilainya
diisi user default.

### B3 — `alert_state` global

`0008_alert_state.sql`: PK `key` (contoh `connector_failed:glints`). Kalau
webhook jadi per user, alert milik A akan menekan alert milik B.

### B4 — Satu key PII

Satu `var/pii-key` mendekripsi semua baris semua user. Bocornya satu file =
bocornya seluruh tenant. Untuk mode SaaS ini perlu envelope encryption; untuk
single-tenant multi-akun di satu mesin masih bisa diterima (didokumentasikan).

### B5 — Rate limit per IP, bukan per user

`security.ts` memakai bucket in-memory per alamat. Setelah multi-user, satu
pengguna di belakang NAT bisa memakan kuota pengguna lain.

---

## 5. Model target

### 5.1 Skema

```sql
-- 0011_multi_user.sql
ALTER TABLE application ADD COLUMN user_id uuid REFERENCES app_user(id) ON DELETE CASCADE;
UPDATE application SET user_id = (SELECT id FROM app_user WHERE email = 'dev@local');
ALTER TABLE application ALTER COLUMN user_id SET NOT NULL;
ALTER TABLE application DROP CONSTRAINT application_job_id_key;
ALTER TABLE application ADD CONSTRAINT application_job_user_uniq UNIQUE (job_id, user_id);
CREATE INDEX application_user_idx ON application (user_id, status, updated_at DESC);

ALTER TABLE alert_state ADD COLUMN user_id uuid REFERENCES app_user(id) ON DELETE CASCADE;
-- PK baru: (user_id, key); baris lama di-backfill ke user default.

ALTER TABLE app_user ADD COLUMN password_hash text;      -- argon2id
ALTER TABLE app_user ADD COLUMN email_verified_at timestamptz;
```

`apply_preparation` tidak perlu kolom baru: scoping lewat `application_id`.
`match` dan `cv_variant` tetap lewat `master_cv_id`.

### 5.2 Identitas

- Registrasi + login email/password, hash **argon2id** (bukan bcrypt).
- Session: pakai `session.ts` apa adanya (HMAC, HttpOnly, SameSite=Strict,
  7 hari), tapi `userId` berasal dari hasil login, bukan konstanta.
- `API_TOKEN` tetap ada untuk **CLI dan otomasi**, tidak lagi menjadi jalur web.
  Token itu dipetakan ke satu `app_user` (`JOBHOOKER_USER` / `--user`).
- `AUTH_DISABLED=1` hanya untuk dev lokal dan wajib menolak kalau
  `NODE_ENV=production`.

### 5.3 Otorisasi

- Satu helper `currentUser(req)` menggantikan `ensureDefaultUser()` di semua
  route.
- Semua query data user menerima `userId` sebagai argumen wajib (bukan opsional).
- Objek milik user lain → **404**, bukan 403 (jangan membocorkan keberadaan data).
- Ingest/worker tetap single-tenant: job board itu data publik.

### 5.4 PII (opsional, fase terakhir)

Envelope encryption: KEK di `var/pii-key`, DEK per user di `app_user`
(dibungkus KEK). Memungkinkan erase = hapus DEK. Ditunda sampai mode SaaS nyata.

---

## 6. Fase

### Fase 0 — Skema & backfill (JH-077)

**Scope:** migration `0011_multi_user.sql`, backfill ke `dev@local`,
`ON CONFLICT (job_id, user_id)` di repo, test migration idempotent.

**Acceptance:**

- [ ] Dua user bisa mencatat lamaran ke `job_id` yang sama; keduanya utuh.
- [ ] `apply_preparation` tetap 1:1 dengan `application`.
- [ ] `alert_state` per user; alert A tidak menekan alert B.
- [ ] Migration jalan dua kali tanpa error, dan baris lama tetap terbaca.
- [ ] `bun test packages/` lulus dengan `RUN_DB_TESTS=1`.

### Fase 1 — Auth (JH-078)

**Scope:** kolom password, endpoint `POST /api/auth/register`,
`POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/auth/me`;
`currentUser()`; CLI `--user`.

**Acceptance:**

- [ ] Login menghasilkan cookie yang lolos `verifySessionCookie` dengan
  `userId` yang benar.
- [ ] Tanpa cookie/token, endpoint PII mengembalikan `AUTH_REQUIRED`.
- [ ] Cookie user A tidak bisa dipakai membaca data user B (404).
- [ ] `AUTH_DISABLED=1` + `NODE_ENV=production` → API menolak start.
- [ ] CLI tetap jalan dengan `API_TOKEN` + `--user`.

### Fase 2 — Isolasi & bukti (JH-079)

**Scope:** audit semua query data user, test lintas-user, rate limit per user,
(hanya kalau perlu) RLS Postgres sebagai lapisan kedua.

**Acceptance:**

- [ ] Test matrix 2 user × (CV, settings, lamaran, jawaban, match, variant):
  tidak ada satu pun yang tembus.
- [ ] `GET /api/cv`, `/api/applications`, `/api/settings` mengembalikan 404
  untuk id milik user lain.
- [ ] Rate limit dihitung per `user_id` setelah login.
- [ ] Tidak ada query baru yang memakai `ensureDefaultUser`.

### Fase 3 — Kepatuhan per user (JH-080)

**Scope:** sambungkan `exportUserData`/`deleteUserData`/retention ke auth baru,
halaman Settings "Export / Delete my data", opsional envelope encryption.

**Acceptance:**

- [ ] User A bisa export & erase datanya tanpa menyentuh data B.
- [ ] Retention job menghitung per user, bukan global.
- [ ] `docs/06-privacy.md` diperbarui (DPA, data residency).

---

## 7. Test plan

| Level | Isi |
|---|---|
| Migration | idempotent, backfill benar, constraint baru menolak duplikat |
| Unit | `currentUser()`, scoping helper, `ON CONFLICT` per user |
| HTTP | register → login → akses → logout; cookie invalid/expired; 404 lintas user |
| DB | dua user menulis ke `job_id` yang sama, lalu baca masing-masing |
| Regresi | `bun test packages/` + `bun run typecheck` tetap bersih |

---

## 8. Keamanan & privasi

- Password: argon2id, minimal 12 karakter, tanpa aturan komposisi artifisial.
- Session: HttpOnly + SameSite=Strict + `Secure` saat HTTPS; rotasi
  `SESSION_SECRET` = logout massal.
- Login: rate limit per IP **dan** per email, pesan error seragam
  (`INVALID_CREDENTIALS`) supaya tidak jadi user enumeration.
- PII: tetap terenkripsi; log tidak boleh memuat isi CV/jawaban.
- Erase: hapus `app_user` → cascade ke `master_cv`/`application`/`settings`;
  artefak render di `var/artifacts` perlu dibersihkan terpisah.

---

## 9. Migrasi & kompatibilitas

- Semua data yang ada menjadi milik `dev@local` (sudah menjadi default hari ini).
- Setelah Fase 1, `dev@local` diberi password untuk pemilik instance.
- `API_TOKEN` yang beredar di `.env` tetap valid untuk CLI; jangan dirotasi
  bersamaan dengan migration.
- Rollback: migration hanya menambah kolom + mengganti constraint; rollback
  manual = pulihkan `UNIQUE (job_id)` setelah kolom baru dibuang (butuh DB
  tanpa duplikat `job_id`).

---

## 10. Out of scope

- Multi-tenancy SaaS penuh (billing, org/team, kuota per paket).
- SSO/OAuth pihak ketiga (bisa menyusul di atas `app_user`).
- Sharding / database per tenant.
- Row-level security wajib (dipertimbangkan di Fase 2 sebagai opsional).

---

## 11. Pertanyaan terbuka

1. Registrasi terbuka atau undangan? (mempengaruhi rate limit + verifikasi email)
2. Satu instance melayani berapa akun? Kalau kurang dari 5, RLS dan envelope
   encryption bisa dilewati.
3. Apakah `job` yang di-ingest tetap dibagi semua user (rekomendasi: ya)?
4. Kalau dua user melamar lowongan yang sama, `outcome_event` tetap per
   application — perlu tampilan "lowongan ini juga dilamar user lain"?
   (default: tidak, privasi).

---

## 12. Related

- Kanban: [`09-next-iteration.md`](09-next-iteration.md) §3 (JH-062, JH-077..JH-080)
- Roadmap: [`04-roadmap.md`](04-roadmap.md)
- Privasi: [`06-privacy.md`](06-privacy.md)
- Auth yang sudah ada: `apps/api/src/presentation/session.ts`,
  `apps/api/src/presentation/security.ts`
