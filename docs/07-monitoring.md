# Monitoring — job-hooker (JH-041)

Dokumen ini menjelaskan cara menjalankan monitoring, metrik yang tersedia, dan
cara alert dikirim. Kode (komentar, pesan API, label dashboard) tetap bahasa
Inggris.

## Dua bagian

| Bagian | Yang dikerjakan | Di mana |
|---|---|---|
| **Alert** | Worker mengevaluasi kondisi, lalu mengirim ke webhook | `packages/monitoring`, `apps/worker` |
| **Metrik & dashboard** | Prometheus meng-scrape API, Grafana menampilkannya | `docker/monitoring`, compose profile `monitoring` |

Keduanya menjawab kondisi yang sama (API mati, connector rusak, antrean menumpuk),
tapi dengan cara yang berbeda: alert masuk ke chat, dashboard dilihat di browser.

## Menjalankan

```bash
docker compose --profile monitoring up -d
```

- Prometheus: <http://localhost:9090> (halaman `/alerts` berisi rule yang sedang firing)
- Grafana: <http://localhost:3001> (user `admin`, password `admin` atau `GRAFANA_PASSWORD`)

Profil `monitoring` **tidak** ikut jalan pada `docker compose up` biasa, jadi stack
utama tetap ringan. Hentikan dengan `docker compose --profile monitoring down`.

## Metrik

Semua metrik diawali `jobhooker_` dan di-scrape dari `GET /metrics`.

| Metrik | Arti |
|---|---|
| `jobhooker_http_requests_total{method,path,status}` | jumlah request per path dan status |
| `jobhooker_http_request_duration_seconds{method,path}` | latensi request (histogram) |
| `jobhooker_connector_last_run_timestamp_seconds{source}` | kapan connector terakhir jalan |
| `jobhooker_connector_failures_7d{source}` | jumlah kegagalan connector dalam 7 hari |
| `jobhooker_queue_depth{queue}` | job yang menunggu di tiap antrean |
| `jobhooker_queue_failed{queue}` | job yang gagal di tiap antrean |
| `jobhooker_llm_cache_hits_total` / `..._misses_total` | hit ratio cache LLM |

## Alert

Aturan di `packages/monitoring/src/alerts.ts`:

| Alert | Kondisi | Severity |
|---|---|---|
| `api_down` | API tidak menjawab health check | critical |
| `connector_failed:<source>` | run terakhir connector gagal | critical |
| `connector_degraded:<source>` | run terakhir connector degraded | warning |
| `connector_stale:<source>` | connector tidak jalan > 24 jam | warning |
| `queue_failed:<queue>` | ada job gagal di antrean | warning |
| `queue_backlog:<queue>` | antrean > 100 job | warning |

### Ke mana alert dikirim

Urutan prioritas:

1. **Webhook yang disimpan user** (`user_settings.alert_webhook`) — diisi dari
   halaman Settings. API tidak pernah mengembalikan URL-nya (write-only).
2. `SLACK_WEBHOOK` atau `GENERIC_WEBHOOK` dari environment.

Kalau tidak ada keduanya, alert tetap dikumpulkan (terlihat di `GET /api/alerts`)
tetapi tidak dikirim ke mana pun.

### Tidak spam

Status tiap alert disimpan di tabel `alert_state`. Alert yang masih firing
tidak dikirim ulang dalam 24 jam; alert yang sudah selesai dihapus dari tabel,
jadi kalau muncul lagi dia dikirim sebagai alert baru.

## Menguji alert

Cara paling cepat: buat satu connector gagal, lalu jalankan worker healthcheck.

```bash
# 1. Bikin satu connector terlihat gagal
psql "$DATABASE_URL" -c "UPDATE connector_run SET status = 'failed' WHERE source = 'linkedin'"

# 2. Jalankan healthcheck (butuh Redis)
docker compose exec worker bun run apps/worker/src/index.ts
```

Alternatif tanpa mengubah data: `GET /api/alerts` menampilkan alert apa yang
*akan* dikirim, tanpa mengirim apa pun.

## Dashboard

`docker/monitoring/grafana/dashboards/job-hooker.json` di-provision otomatis
saat Grafana start. Dashboardnya bisa diimpor manual juga
(*Dashboards → New → Import → JSON*). Panelnya: request rate, latensi p95,
error rate, run terakhir connector, kegagalan connector, kedalaman antrean,
job gagal, dan hit ratio cache LLM.
