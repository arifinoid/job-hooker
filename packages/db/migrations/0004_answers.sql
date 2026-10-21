-- 0004_answers.sql — per-user application answers ("answers.json").
-- The answers are the questions ATS forms ask that the CV cannot answer:
-- work authorization, notice period, salary expectation, relocation, ...

ALTER TABLE user_settings
  ADD COLUMN IF NOT EXISTS answers jsonb NOT NULL DEFAULT '{}'::jsonb;
