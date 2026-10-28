-- Add missing indexes on foreign keys that are queried but not indexed.
-- These columns are used in WHERE/JOIN clauses by list/version/export queries.

CREATE INDEX IF NOT EXISTS idx_cv_variant_master_cv_id
  ON cv_variant (master_cv_id);

CREATE INDEX IF NOT EXISTS idx_cv_variant_job_id
  ON cv_variant (job_id);

CREATE INDEX IF NOT EXISTS idx_outcome_event_application_id
  ON outcome_event (application_id);
