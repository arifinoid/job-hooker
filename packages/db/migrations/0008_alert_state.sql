-- JH-041: the state of the alerts.
--
-- The health check runs every few minutes. An alert that is still firing must
-- not be sent again on every run, so the moment it was sent is kept here. A
-- state that is deleted comes back as a new alert the next time it fires.
CREATE TABLE IF NOT EXISTS alert_state (
  key           text PRIMARY KEY,
  first_seen_at timestamptz NOT NULL DEFAULT now(),
  last_sent_at  timestamptz,
  updated_at    timestamptz NOT NULL DEFAULT now()
);
