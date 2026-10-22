-- JH-052: the record of one prepared (not submitted) application form.
--
-- The autofill runner fills an ATS form, screenshots the review page and stops.
-- This table keeps that report so the review page can show what was written
-- and what was left empty, even after the browser is closed.
CREATE TABLE IF NOT EXISTS apply_preparation (
  application_id  uuid PRIMARY KEY REFERENCES application(id) ON DELETE CASCADE,
  prepared_at     timestamptz NOT NULL DEFAULT now(),
  form_url        text NOT NULL,
  status          text NOT NULL DEFAULT 'prepared',
  report          jsonb NOT NULL DEFAULT '{}',
  screenshot_path text
);
