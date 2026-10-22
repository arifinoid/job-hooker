/**
 * LLM client with a Postgres cache (tech spec §8).
 *
 * KEY FACT: this app must keep working WITHOUT an LLM API key.
 * Therefore `complete()` NEVER throws when the provider is unavailable —
 * it returns `{ ok: false }`, and the caller MUST have a deterministic path.
 */
import { createHash } from "node:crypto";
import type { Sql } from "@jh/db";
import { decodePiiPayload, encodePiiPayload } from "@jh/db";

/** JSONB params must go through `sql.json()` so they are not stored as a string. */
type JsonValue = Parameters<Sql["json"]>[0];

/**
 * The cache hits and misses of this process. The API exposes them as metrics,
 * so the dashboard can show how much the LLM cache actually saves.
 */
export const llmCacheStats = { hits: 0, misses: 0 };

export interface LlmMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface LlmRequest {
  messages: LlmMessage[];
  /** Task name, also part of the cache key: the same prompt for different tasks must not collide. */
  task: string;
  model?: string;
  temperature?: number;
  maxTokens?: number;
  jsonSchema?: Record<string, unknown>;
}

export interface LlmSuccess {
  ok: true;
  text: string;
  cached: boolean;
  model: string;
  usage?: { promptTokens?: number; completionTokens?: number };
}

export interface LlmFailure {
  ok: false;
  reason: "no_api_key" | "http_error" | "timeout" | "bad_response";
  detail: string;
}

export type LlmResult = LlmSuccess | LlmFailure;

/**
 * May CV content be sent to the LLM provider?
 *
 * The provider is a third party: the CV bullets leave the machine. The user
 * must opt in (Settings) or the operator must force it (`LLM_OPT_IN=1`).
 * Without an opt-in the app stays on the deterministic path (NFR-5).
 */
export function llmUseAllowed(
  userOptIn: boolean,
  env: Record<string, string | undefined> = process.env,
): boolean {
  return userOptIn || env.LLM_OPT_IN === "1";
}

export interface LlmConfig {
  apiKey?: string;
  baseUrl: string;
  model: string;
  timeoutMs: number;
}

export function llmConfigFromEnv(env: Record<string, string | undefined> = process.env): LlmConfig {
  return {
    apiKey: env.LLM_API_KEY ?? env.OPENAI_API_KEY,
    // Default to the OpenAI-compatible endpoint; good enough for Ollama/vLLM/OpenRouter.
    baseUrl: env.LLM_BASE_URL ?? "https://api.openai.com/v1",
    model: env.LLM_MODEL ?? "gpt-4o-mini",
    timeoutMs: Number(env.LLM_TIMEOUT_MS ?? 60_000),
  };
}

/** Known providers and their OpenAI-compatible base URLs. */
export const LLM_PROVIDER_BASE_URLS: Record<string, string> = {
  nvidia: "https://integrate.api.nvidia.com/v1",
  openrouter: "https://openrouter.ai/api/v1",
  openai: "https://api.openai.com/v1",
  ollama: "http://localhost:11434/v1",
};

/**
 * Builds an LLM config for a provider + model pair.
 * The API key always comes from the environment; only the endpoint and the
 * model can be chosen per user.
 */
export function llmConfigForProvider(
  provider: string,
  model: string | undefined,
  env: Record<string, string | undefined> = process.env,
): LlmConfig {
  const base = llmConfigFromEnv(env);
  const key = provider.trim().toLowerCase();
  const baseUrl = LLM_PROVIDER_BASE_URLS[key] ?? base.baseUrl;
  return {
    ...base,
    baseUrl,
    model: model?.trim() || base.model,
  };
}

export interface EmbedConfig {
  apiKey?: string;
  baseUrl: string;
  model: string;
  dimensions: number;
  timeoutMs: number;
  /** false = do not call the embeddings endpoint (provider is chat-only). */
  enabled?: boolean;
}

/** The default dimension must match `vector(768)` in migration 0002. */
export const DEFAULT_EMBED_DIMENSIONS = 768;

export function embedConfigFromEnv(env: Record<string, string | undefined> = process.env): EmbedConfig {
  const dimensions = Number(env.LLM_EMBED_DIMENSIONS ?? DEFAULT_EMBED_DIMENSIONS);
  // Embeddings may use their own provider (e.g. Nemotron for chat + Jina for embeddings).
  // An explicitly empty embedding key must NOT fall back to the chat key.
  const separateKey = env.LLM_EMBED_API_KEY?.trim();
  return {
    apiKey:
      separateKey !== undefined
        ? separateKey || undefined
        : (env.LLM_API_KEY ?? env.OPENAI_API_KEY),
    baseUrl:
      env.LLM_EMBED_BASE_URL?.trim() ||
      env.LLM_BASE_URL ||
      "https://api.openai.com/v1",
    model: env.LLM_EMBED_MODEL?.trim() || "text-embedding-3-small",
    dimensions:
      Number.isInteger(dimensions) && dimensions > 0 ? dimensions : DEFAULT_EMBED_DIMENSIONS,
    timeoutMs: Number(env.LLM_TIMEOUT_MS ?? 60_000),
    enabled: env.LLM_EMBED_ENABLED !== "0",
  };
}

export interface EmbedSuccess {
  ok: true;
  vectors: number[][];
  /** Parallel to `vectors`: true when taken from `llm_cache`. */
  cached: boolean[];
  model: string;
  usage?: { promptTokens?: number };
}

export type EmbedResult =
  | EmbedSuccess
  | {
      ok: false;
      reason: "disabled" | "no_api_key" | "http_error" | "timeout" | "bad_response";
      detail: string;
    };

export interface EmbedDeps {
  sql?: Sql;
  config?: EmbedConfig;
  /** Jina distinguishes query vs passage embeddings; other providers ignore it. */
  inputType?: "query" | "passage";
  fetchImpl?: (input: string, init: RequestInit) => Promise<Response>;
}

export function embeddingCacheKey(
  text: string,
  model: string,
  dimensions: number,
  inputType?: "query" | "passage",
): string {
  const payload = JSON.stringify({ task: "embedding", model, dimensions, inputType, input: text });
  return createHash("sha256").update(payload).digest("hex");
}

function jinaTask(inputType: "query" | "passage" | undefined): string | undefined {
  if (!inputType) return undefined;
  return inputType === "query" ? "retrieval.query" : "retrieval.passage";
}

/**
 * Batch embeddings via the OpenAI-compatible `/embeddings` endpoint.
 * Like `complete()`, this function does not throw when the provider is unavailable;
 * the caller must fall back to FTS/deterministic search.
 */
export async function embed(texts: string[], deps: EmbedDeps = {}): Promise<EmbedResult> {
  if (texts.length === 0) {
    return { ok: true, vectors: [], cached: [], model: deps.config?.model ?? embedConfigFromEnv().model };
  }

  const config = deps.config ?? embedConfigFromEnv();
  if (config.enabled === false) {
    return {
      ok: false,
      reason: "disabled",
      detail: "LLM_EMBED_ENABLED=0 — embeddings are not called.",
    };
  }
  const model = config.model;
  const keys = texts.map((text) =>
    embeddingCacheKey(text, model, config.dimensions, deps.inputType),
  );
  const cachedVectors = new Map<number, number[]>();

  if (deps.sql) {
    const rows = await deps.sql`
      SELECT key, response FROM llm_cache
      WHERE key = ANY(${keys}::text[])`;
    for (let i = 0; i < keys.length; i++) {
      const row = rows.find((r) => r.key === keys[i]);
      const stored = row?.response as { embedding?: unknown } | undefined;
      if (Array.isArray(stored?.embedding) && stored.embedding.length === config.dimensions) {
        cachedVectors.set(i, stored.embedding as number[]);
      }
    }
  }

  const missingIndices = texts.map((_, i) => i).filter((i) => !cachedVectors.has(i));
  llmCacheStats.hits += cachedVectors.size;
  llmCacheStats.misses += missingIndices.length;
  if (missingIndices.length === 0) {
    return {
      ok: true,
      vectors: texts.map((_, i) => cachedVectors.get(i)!),
      cached: texts.map(() => true),
      model,
    };
  }

  if (!config.apiKey) {
    return {
      ok: false,
      reason: "no_api_key",
      detail: "LLM_EMBED_API_KEY/LLM_API_KEY is not set — embeddings are skipped, search uses FTS.",
    };
  }

  const doFetch = deps.fetchImpl ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), config.timeoutMs);
  try {
    const res = await doFetch(`${config.baseUrl}/embeddings`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${config.apiKey}`,
      },
      body: JSON.stringify({
        model,
        input: missingIndices.map((i) => texts[i]!),
        dimensions: config.dimensions,
        // `task` is only understood by Jina; other OpenAI-compatible providers may reject unknown fields.
        ...(config.baseUrl.includes("api.jina.ai") && deps.inputType
          ? { task: jinaTask(deps.inputType) }
          : {}),
      }),
      signal: controller.signal,
    });
    if (!res.ok) {
      return {
        ok: false,
        reason: "http_error",
        detail: `HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`,
      };
    }

    const payload = (await res.json()) as {
      data?: { embedding?: unknown; index?: number }[];
      usage?: { prompt_tokens?: number };
    };
    if (!Array.isArray(payload.data) || payload.data.length !== missingIndices.length) {
      return { ok: false, reason: "bad_response", detail: "embeddings response is incomplete" };
    }

    const fresh = [...payload.data].sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
    const freshVectors: number[][] = [];
    for (const item of fresh) {
      const vector = item.embedding;
      if (!Array.isArray(vector) || vector.length !== config.dimensions || !vector.every((n) => typeof n === "number")) {
        return {
          ok: false,
          reason: "bad_response",
          detail: `vector must be an array of ${config.dimensions} numbers`,
        };
      }
      freshVectors.push(vector as number[]);
    }

    if (deps.sql) {
      for (let i = 0; i < missingIndices.length; i++) {
        await deps.sql`
          INSERT INTO llm_cache (key, response)
          VALUES (${keys[missingIndices[i]!]!}, ${deps.sql.json({ embedding: freshVectors[i]! })})
          ON CONFLICT (key) DO NOTHING`;
      }
    }

    const vectors = texts.map((_, i) => cachedVectors.get(i) ?? freshVectors[missingIndices.indexOf(i)]!);
    return {
      ok: true,
      vectors,
      cached: texts.map((_, i) => cachedVectors.has(i)),
      model,
      usage: { promptTokens: payload.usage?.prompt_tokens },
    };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === "AbortError";
    return {
      ok: false,
      reason: isAbort ? "timeout" : "http_error",
      detail: err instanceof Error ? err.message : String(err),
    };
  } finally {
    clearTimeout(timer);
  }
}

export function cacheKey(request: LlmRequest, model: string): string {
  const payload = JSON.stringify({
    task: request.task,
    model,
    temperature: request.temperature ?? 0.2,
    messages: request.messages,
  });
  return createHash("sha256").update(payload).digest("hex");
}

export interface LlmDeps {
  sql?: Sql;
  config?: LlmConfig;
  /** Injected in tests so the network is never touched. Deliberately not `typeof fetch`
   * (Bun adds a `preconnect` property that is irrelevant here). */
  fetchImpl?: (input: string, init: RequestInit) => Promise<Response>;
}

export async function complete(request: LlmRequest, deps: LlmDeps = {}): Promise<LlmResult> {
  const config = deps.config ?? llmConfigFromEnv();
  const model = request.model ?? config.model;
  const key = cacheKey(request, model);

  if (deps.sql) {
    const hit = await deps.sql`SELECT response FROM llm_cache WHERE key = ${key} LIMIT 1`;
    if (hit.length > 0) {
      // The cached response contains CV text: it is stored encrypted.
      const decoded = (await decodePiiPayload(hit[0]!.response)) as { text?: string };
      if (typeof decoded.text === "string") {
        llmCacheStats.hits += 1;
        return { ok: true, text: decoded.text, cached: true, model };
      }
    }
  }
  llmCacheStats.misses += 1;

  if (!config.apiKey) {
    return {
      ok: false,
      reason: "no_api_key",
      detail: "LLM_API_KEY/OPENAI_API_KEY is not set — the deterministic path will be used.",
    };
  }

  const doFetch = deps.fetchImpl ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), config.timeoutMs);
  try {
    const res = await doFetch(`${config.baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${config.apiKey}`,
      },
      body: JSON.stringify({
        model,
        temperature: request.temperature ?? 0.2,
        max_tokens: request.maxTokens,
        messages: request.messages,
        ...(request.jsonSchema
          ? { response_format: { type: "json_schema", json_schema: request.jsonSchema } }
          : {}),
      }),
      signal: controller.signal,
    });
    if (!res.ok) {
      return { ok: false, reason: "http_error", detail: `HTTP ${res.status}: ${(await res.text()).slice(0, 300)}` };
    }
    const payload = (await res.json()) as {
      choices?: { message?: { content?: string } }[];
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };
    const text = payload.choices?.[0]?.message?.content;
    if (typeof text !== "string" || text.length === 0) {
      return { ok: false, reason: "bad_response", detail: "response does not contain choices[0].message.content" };
    }
    if (deps.sql) {
      await deps.sql`
        INSERT INTO llm_cache (key, response)
        VALUES (${key}, ${deps.sql.json((await encodePiiPayload({ text })) as JsonValue)})
        ON CONFLICT (key) DO NOTHING`;
    }
    return {
      ok: true,
      text,
      cached: false,
      model,
      usage: {
        promptTokens: payload.usage?.prompt_tokens,
        completionTokens: payload.usage?.completion_tokens,
      },
    };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === "AbortError";
    return {
      ok: false,
      reason: isAbort ? "timeout" : "http_error",
      detail: err instanceof Error ? err.message : String(err),
    };
  } finally {
    clearTimeout(timer);
  }
}

/** Extract a JSON object from an LLM response, tolerating ```json fences. */
export function parseJsonResponse<T>(text: string): T | null {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/.exec(text);
  const body = fenced?.[1] ?? text;
  const start = body.indexOf("{");
  const end = body.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(body.slice(start, end + 1)) as T;
  } catch {
    return null;
  }
}
