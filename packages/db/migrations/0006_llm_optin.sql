-- 0006_llm_optin.sql — explicit opt-in before CV content may leave the machine.
-- The LLM providers are third parties: the CV bullets are sent to them. The
-- user has to allow it (Settings) or the operator has to force it (LLM_OPT_IN=1).

ALTER TABLE user_settings
  ADD COLUMN IF NOT EXISTS llm_enabled boolean NOT NULL DEFAULT false;
