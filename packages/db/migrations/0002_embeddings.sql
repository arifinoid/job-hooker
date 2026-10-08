-- 0002_embeddings.sql — OPSIONAL. Dilewati bila pgvector tidak tersedia.
-- Butuh Postgres dengan ekstensi `vector` (image pgvector/pgvector, atau paket
-- postgresql + pgvector di sistem). Migrasi ini TIDAK dijalankan default oleh
-- runner — jalankan manual bila sudah siap:
--   psql "$DATABASE_URL" -f packages/db/migrations/0002_embeddings.sql

CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE IF NOT EXISTS job_embedding (
  job_id uuid PRIMARY KEY REFERENCES job(id) ON DELETE CASCADE,
  model  text NOT NULL,
  vector vector(768) NOT NULL
);
CREATE INDEX IF NOT EXISTS job_embedding_hnsw_idx
  ON job_embedding USING hnsw (vector vector_cosine_ops);
