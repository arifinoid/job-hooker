/**
 * User settings repository.
 *
 * Settings are per user and contain two kinds of data:
 * - preferences (search defaults, LLM provider/model) → safe to return
 * - the alert webhook URL → treated as a secret, write-only
 *
 * The LLM API key never lives here; it stays in the environment.
 */
import type { Sql, TransactionSql } from "postgres";
import { DEFAULT_BLOCKED_DOMAINS, normalizeDomains } from "@jh/core";
import type { LlmSettings, SearchDefaults, UserSettings } from "@jh/core";

type JsonInput = Parameters<Sql["json"]>[0];

export const DEFAULT_SEARCH_DEFAULTS: SearchDefaults = {
  keywords: [],
  location: "",
  remote: false,
};

export const DEFAULT_LLM_SETTINGS: LlmSettings = {
  provider: "nvidia",
  model: "",
};

interface Row {
  user_id: string;
  search_defaults: unknown;
  llm: unknown;
  answers: unknown;
  llm_enabled: boolean;
  blocked_domains: string[] | null;
  alert_webhook: string | null;
  updated_at: Date;
}

function parseJson<T>(value: unknown, fallback: T): T {
  if (value === null || value === undefined) return fallback;
  const parsed = typeof value === "string" ? JSON.parse(value) : value;
  return { ...fallback, ...(parsed as object) } as T;
}

/** Reads the settings of one user; missing rows fall back to the defaults. */
export async function getUserSettings(sql: Sql | TransactionSql, userId: string): Promise<UserSettings> {
  const rows = await sql`
    SELECT user_id, search_defaults, llm, answers, llm_enabled, blocked_domains,
           alert_webhook, updated_at
    FROM user_settings WHERE user_id = ${userId} LIMIT 1`;

  if (rows.length === 0) {
    return {
      searchDefaults: { ...DEFAULT_SEARCH_DEFAULTS },
      llm: { ...DEFAULT_LLM_SETTINGS },
      answers: {},
      llmEnabled: false,
      blockedDomains: [...DEFAULT_BLOCKED_DOMAINS],
      hasAlertWebhook: false,
      updatedAt: null,
    };
  }

  const row = rows[0] as Row;
  return {
    searchDefaults: parseJson<SearchDefaults>(row.search_defaults, DEFAULT_SEARCH_DEFAULTS),
    llm: parseJson<LlmSettings>(row.llm, DEFAULT_LLM_SETTINGS),
    answers: parseJson<Record<string, unknown>>(row.answers, {}),
    llmEnabled: Boolean(row.llm_enabled),
    // A stored empty list is a real answer ("nothing is blocked"); only a
    // missing column falls back to the portals that ask for an account.
    blockedDomains: row.blocked_domains
      ? normalizeDomains(row.blocked_domains)
      : [...DEFAULT_BLOCKED_DOMAINS],
    hasAlertWebhook: Boolean(row.alert_webhook),
    updatedAt: row.updated_at.toISOString(),
  };
}

export interface SaveUserSettingsInput {
  searchDefaults?: Partial<SearchDefaults>;
  llm?: Partial<LlmSettings>;
  /** Allow (or forbid) sending CV content to the LLM provider. */
  llmEnabled?: boolean;
  /** Application answers (the "answers.json"). */
  answers?: Record<string, unknown>;
  /** Hosts whose postings are hidden. An empty list means "block nothing". */
  blockedDomains?: string[];
  /** New webhook URL, or null to clear it. Never returned by the API. */
  alertWebhook?: string | null;
}

/** Upserts the settings of one user and returns the stored (sanitized) result. */
export async function saveUserSettings(
  sql: Sql,
  userId: string,
  input: SaveUserSettingsInput
): Promise<UserSettings> {
  return sql.begin(async (tx) => {
    const current = await getUserSettings(tx, userId);

    const searchDefaults: SearchDefaults = {
      keywords: input.searchDefaults?.keywords ?? current.searchDefaults.keywords,
      location: input.searchDefaults?.location ?? current.searchDefaults.location,
      remote: input.searchDefaults?.remote ?? current.searchDefaults.remote,
    };
    const llm: LlmSettings = {
      provider: input.llm?.provider ?? current.llm.provider,
      model: input.llm?.model ?? current.llm.model,
    };

    const webhook =
      input.alertWebhook === undefined ? undefined : input.alertWebhook === null ? null : input.alertWebhook;

    const answers = input.answers ?? current.answers;
    const llmEnabled = input.llmEnabled ?? current.llmEnabled;
    // Normalized on the way in, so the stored list is exactly what the search
    // filter compares against and a pasted URL never blocks nothing.
    const blockedDomains =
      input.blockedDomains === undefined
        ? current.blockedDomains
        : normalizeDomains(input.blockedDomains);

    const rows = await tx`
      INSERT INTO user_settings (user_id, search_defaults, llm, answers, llm_enabled, blocked_domains)
      VALUES (
        ${userId},
        ${tx.json(searchDefaults as unknown as JsonInput)},
        ${tx.json(llm as unknown as JsonInput)},
        ${tx.json(answers as unknown as JsonInput)},
        ${llmEnabled},
        ${blockedDomains}::text[]
      )
      ON CONFLICT (user_id) DO UPDATE SET
        search_defaults = EXCLUDED.search_defaults,
        llm = EXCLUDED.llm,
        answers = EXCLUDED.answers,
        llm_enabled = EXCLUDED.llm_enabled,
        blocked_domains = EXCLUDED.blocked_domains,
        updated_at = now()
      RETURNING user_id, search_defaults, llm, answers, llm_enabled, blocked_domains,
                alert_webhook, updated_at`;

    // The webhook is written in the same transaction so that `null` can clear it
    // and a failure rolls back the entire settings update.
    if (webhook !== undefined) {
      await tx`UPDATE user_settings SET alert_webhook = ${webhook}, updated_at = now() WHERE user_id = ${userId}`;
    }

    const row = rows[0] as Row;
    return {
      searchDefaults,
      llm,
      answers,
      llmEnabled,
      blockedDomains,
      hasAlertWebhook: webhook === null ? false : webhook ? true : Boolean(row.alert_webhook),
      updatedAt: row.updated_at.toISOString(),
    };
  });
}
