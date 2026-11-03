-- 0013_blocked_domains.sql — portals that hide the job behind a sign-up.
--
-- The list is per user and applied at search time, so a portal blocked today
-- disappears from postings that were fetched months ago, whichever source
-- brought them in.
--
-- Rows that already exist start with the three portals that ask for an account
-- (or a subscription) before they show the posting. A user who clears the list
-- keeps it cleared: from then on the API writes the column explicitly.

ALTER TABLE user_settings
  ADD COLUMN IF NOT EXISTS blocked_domains text[] NOT NULL DEFAULT '{}'::text[];

UPDATE user_settings
SET blocked_domains = ARRAY['lemon.io', 'remotive.com', 'weworkremotely.com']::text[]
WHERE blocked_domains = '{}'::text[];
