-- JH-074: the scorecard needs the time an application was recorded.
-- updated_at is not a safe substitute: changing an outcome moves an old
-- application into a later window. Existing rows are backfilled from the
-- best evidence available (application date, first outcome, then updated_at).
ALTER TABLE application ADD COLUMN IF NOT EXISTS created_at timestamptz;

UPDATE application a
SET created_at = COALESCE(
  a.applied_at,
  (SELECT min(oe.at) FROM outcome_event oe WHERE oe.application_id = a.id),
  a.updated_at
)
WHERE a.created_at IS NULL;

ALTER TABLE application ALTER COLUMN created_at SET DEFAULT now();
ALTER TABLE application ALTER COLUMN created_at SET NOT NULL;

CREATE INDEX IF NOT EXISTS application_created_at_idx ON application (created_at DESC);
