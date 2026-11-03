-- 0014_answer_bank.sql — reusable answers to the questions ATS forms ask.
--
-- The structured answers in user_settings cover a fixed list (work
-- authorization, notice period, salary, relocation...). Everything else a
-- Greenhouse or Ashby form asks — "Have you ever worked here before?", "How did
-- you hear about us?" — had nowhere to live, so the same question was answered
-- by hand on every posting.
--
-- scope limits how far an answer may travel: a 'generic' answer is used on any
-- posting, a 'company' answer only on that company's postings, because the
-- question often names the company ("Have you ever worked for Figma before?").
-- company is '' for a generic answer so the UNIQUE constraint still catches
-- duplicates (NULLs would not compare equal).

CREATE TABLE IF NOT EXISTS answer_bank (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  question      text NOT NULL,
  question_norm text NOT NULL,
  answer        text NOT NULL,
  scope         text NOT NULL DEFAULT 'generic',
  company       text NOT NULL DEFAULT '',
  use_count     int NOT NULL DEFAULT 0,
  last_used_at  timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT answer_bank_scope_check CHECK (scope IN ('generic', 'company')),
  CONSTRAINT answer_bank_company_check CHECK (scope = 'generic' OR company <> ''),
  -- The same question, asked the same way, is one entry: saving it again
  -- updates the answer instead of piling up near-duplicates.
  UNIQUE (user_id, question_norm, scope, company)
);

CREATE INDEX IF NOT EXISTS answer_bank_user_idx ON answer_bank (user_id, updated_at DESC);
