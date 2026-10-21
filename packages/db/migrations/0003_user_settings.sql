-- 0003_user_settings.sql — per-user settings for the web UI.
-- Secrets are NOT stored here: the LLM API key stays in the environment, and the
-- alert webhook is write-only (the API never returns the URL, only a hint).

CREATE TABLE IF NOT EXISTS user_settings (
  user_id        uuid PRIMARY KEY REFERENCES app_user(id) ON DELETE CASCADE,
  search_defaults jsonb NOT NULL DEFAULT '{"keywords":[],"location":"","remote":false}'::jsonb,
  llm            jsonb NOT NULL DEFAULT '{"provider":"nvidia","model":""}'::jsonb,
  alert_webhook  text,
  updated_at     timestamptz NOT NULL DEFAULT now()
);
