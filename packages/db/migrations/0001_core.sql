-- 0001_core.sql — core schema. Source: docs/02-tech-spec.md §3.
-- Deliberately does NOT use pgvector here: the `vector` extension is not available in
-- the system Postgres install, and F3 (job ingest) does not need it.
-- Embeddings live in a separate migration (0002) that can be skipped.

CREATE EXTENSION IF NOT EXISTS "pgcrypto";  -- gen_random_uuid()

-- ============ IDENTITY ============
CREATE TABLE IF NOT EXISTS app_user (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email      text UNIQUE,
  locale     text NOT NULL DEFAULT 'en',
  created_at timestamptz NOT NULL DEFAULT now()
);

-- ============ CV ============
CREATE TABLE IF NOT EXISTS master_cv (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  version     int NOT NULL DEFAULT 1,
  is_current  boolean NOT NULL DEFAULT true,
  source_path text,
  source_kind text NOT NULL,
  data        jsonb NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, version)
);
CREATE UNIQUE INDEX IF NOT EXISTS master_cv_current_uniq ON master_cv (user_id) WHERE is_current;

CREATE TABLE IF NOT EXISTS cv_fact (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  master_cv_id uuid NOT NULL REFERENCES master_cv(id) ON DELETE CASCADE,
  kind         text NOT NULL,
  text         text NOT NULL,
  entities     text[] NOT NULL DEFAULT '{}',
  numbers      text[] NOT NULL DEFAULT '{}',
  start_date   date,
  end_date     date,
  provenance   jsonb NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS cv_fact_entities_idx ON cv_fact USING gin (entities);
CREATE INDEX IF NOT EXISTS cv_fact_master_idx ON cv_fact (master_cv_id);

-- ============ JOBS ============
CREATE TABLE IF NOT EXISTS company (
  id        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name      text NOT NULL,
  name_norm text NOT NULL,
  domain    text,
  UNIQUE (name_norm)
);

CREATE TABLE IF NOT EXISTS job (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id       uuid REFERENCES company(id) ON DELETE SET NULL,
  title            text NOT NULL,
  title_norm       text NOT NULL,
  location         text,
  location_norm    text NOT NULL DEFAULT '',
  remote           boolean,
  seniority        text,
  salary_min       numeric,
  salary_max       numeric,
  currency         text,
  description      text,
  description_hash text NOT NULL,
  -- Cross-source dedupe key (FR-JOB-3); computed in the application layer (core).
  dedupe_key       text NOT NULL,
  posted_at        timestamptz,
  first_seen_at    timestamptz NOT NULL DEFAULT now(),
  last_seen_at     timestamptz NOT NULL DEFAULT now(),
  is_active        boolean NOT NULL DEFAULT true,
  search           tsvector GENERATED ALWAYS AS (
                     to_tsvector('english', coalesce(title, '') || ' ' || coalesce(description, ''))
                   ) STORED
);
CREATE INDEX IF NOT EXISTS job_search_idx ON job USING gin (search);
CREATE INDEX IF NOT EXISTS job_description_hash_idx ON job (description_hash);
-- UNIQUE: guarantees ingest idempotency at the database level (NFR-6), not just in code.
CREATE UNIQUE INDEX IF NOT EXISTS job_dedupe_key_idx ON job (dedupe_key);
CREATE INDEX IF NOT EXISTS job_posted_idx ON job (posted_at DESC NULLS LAST);
CREATE INDEX IF NOT EXISTS job_seniority_idx ON job (seniority);

CREATE TABLE IF NOT EXISTS job_source (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id        uuid NOT NULL REFERENCES job(id) ON DELETE CASCADE,
  source        text NOT NULL,
  source_job_id text NOT NULL,
  url           text NOT NULL,
  raw           jsonb,
  first_seen_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (source, source_job_id)
);
CREATE INDEX IF NOT EXISTS job_source_job_idx ON job_source (job_id);

CREATE TABLE IF NOT EXISTS job_keyword (
  job_id    uuid NOT NULL REFERENCES job(id) ON DELETE CASCADE,
  term      text NOT NULL,
  term_norm text NOT NULL,
  weight    real NOT NULL,
  kind      text NOT NULL,
  method    text NOT NULL,
  PRIMARY KEY (job_id, term_norm)
);

-- ============ MATCHING ============
CREATE TABLE IF NOT EXISTS match (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id       uuid NOT NULL REFERENCES job(id) ON DELETE CASCADE,
  master_cv_id uuid NOT NULL REFERENCES master_cv(id) ON DELETE CASCADE,
  score        real NOT NULL,
  subscores    jsonb NOT NULL DEFAULT '{}',
  reasons      jsonb NOT NULL DEFAULT '[]',
  model        text,
  computed_at  timestamptz NOT NULL DEFAULT now(),
  feedback     text,
  UNIQUE (job_id, master_cv_id)
);

-- ============ TAILORING & APPLICATIONS ============
CREATE TABLE IF NOT EXISTS cv_variant (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  master_cv_id  uuid NOT NULL REFERENCES master_cv(id) ON DELETE CASCADE,
  job_id        uuid REFERENCES job(id) ON DELETE SET NULL,
  template      text NOT NULL DEFAULT 'ats-classic',
  data          jsonb NOT NULL,
  fact_map      jsonb NOT NULL DEFAULT '{}',
  diff_summary  jsonb NOT NULL DEFAULT '{}',
  violation_log jsonb NOT NULL DEFAULT '[]',
  renders       jsonb NOT NULL DEFAULT '{}',
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS application (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id        uuid NOT NULL REFERENCES job(id) ON DELETE CASCADE,
  match_id      uuid REFERENCES match(id) ON DELETE SET NULL,
  cv_variant_id uuid REFERENCES cv_variant(id) ON DELETE SET NULL,
  status        text NOT NULL DEFAULT 'found',
  applied_at    timestamptz,
  channel       text,
  answers       jsonb NOT NULL DEFAULT '{}',
  notes         text,
  updated_at    timestamptz NOT NULL DEFAULT now(),
  -- FR-TRACK-4 enforced at the database level, not just in code.
  UNIQUE (job_id)
);
CREATE INDEX IF NOT EXISTS application_status_idx ON application (status, updated_at DESC);

CREATE TABLE IF NOT EXISTS outcome_event (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id uuid NOT NULL REFERENCES application(id) ON DELETE CASCADE,
  kind           text NOT NULL,
  at             timestamptz NOT NULL DEFAULT now(),
  raw            jsonb NOT NULL DEFAULT '{}'
);

-- ============ PLAYBOOK ============
CREATE TABLE IF NOT EXISTS role_playbook (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  role_family  text NOT NULL,
  taxonomy_ref text,
  keywords     jsonb NOT NULL DEFAULT '[]',
  corpus_size  int NOT NULL DEFAULT 0,
  updated_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (role_family)
);

-- ============ OPERATIONS ============
CREATE TABLE IF NOT EXISTS connector_run (
  id          bigserial PRIMARY KEY,
  source      text NOT NULL,
  started_at  timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  records     int NOT NULL DEFAULT 0,
  inserted    int NOT NULL DEFAULT 0,
  updated     int NOT NULL DEFAULT 0,
  status      text NOT NULL DEFAULT 'running',
  error       text,
  duration_ms int
);
CREATE INDEX IF NOT EXISTS connector_run_source_idx ON connector_run (source, started_at DESC);
CREATE INDEX IF NOT EXISTS connector_run_status_idx ON connector_run (status, started_at DESC);

-- LLM cache (tech spec §8) — key column hashes prompt+model+task.
CREATE TABLE IF NOT EXISTS llm_cache (
  key        text PRIMARY KEY,
  response   jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
