-- 0002_embeddings.sql — OPTIONAL. Skipped when pgvector is unavailable.
-- Requires Postgres with the `vector` extension (image pgvector/pgvector, or the
-- postgresql + pgvector packages on the system). This migration is NOT run by
-- default by the runner — run it manually once you are ready:
--   psql "$DATABASE_URL" -f packages/db/migrations/0002_embeddings.sql

CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE IF NOT EXISTS job_embedding (
  job_id uuid PRIMARY KEY REFERENCES job(id) ON DELETE CASCADE,
  model  text NOT NULL,
  vector vector(768) NOT NULL
);
CREATE INDEX IF NOT EXISTS job_embedding_hnsw_idx
  ON job_embedding USING hnsw (vector vector_cosine_ops);
