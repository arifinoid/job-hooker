-- The submit runner (JH-086).
--
-- A prepared form and a sent application are different facts, so they get
-- different columns: the preparation report stays readable after a submit, and
-- the submission keeps its own receipt (what the site said, and a screenshot).
ALTER TABLE apply_preparation
  ADD COLUMN IF NOT EXISTS submitted_at      timestamptz,
  ADD COLUMN IF NOT EXISTS submission        jsonb NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS confirmation_path text;

-- The daily cap counts the submissions of today; the index keeps that cheap.
CREATE INDEX IF NOT EXISTS apply_preparation_submitted_idx
  ON apply_preparation (submitted_at DESC);
