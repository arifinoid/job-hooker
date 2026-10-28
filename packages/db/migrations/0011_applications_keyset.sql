-- Keyset pagination for the applications list.
--
-- The list orders by (updated_at DESC, id DESC): updated_at alone is not unique,
-- so without the id tiebreaker a page boundary could repeat or skip a row.
-- These indexes match that ordering exactly.

CREATE INDEX IF NOT EXISTS application_keyset_idx
  ON application (updated_at DESC, id DESC);

-- Same ordering behind the status filter used by the applications page.
CREATE INDEX IF NOT EXISTS application_status_keyset_idx
  ON application (status, updated_at DESC, id DESC);

-- Superseded: (status, updated_at) is a prefix of application_status_keyset_idx,
-- which also serves the "count by status" query.
DROP INDEX IF EXISTS application_status_idx;
