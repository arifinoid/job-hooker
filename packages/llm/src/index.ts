/**
 * Klien LLM dengan cache di Postgres (tech spec §8).
 *
 * KENYATAAN PENTING: aplikasi ini harus tetap berfungsi TANPA API key LLM.
 * Karena itu `complete()` TIDAK pernah melempar saat provider tak tersedia —
 * ia mengembalikan `{ ok: false }`, dan pemanggil WAJIB punya jalur deterministik.
 */
import { createHash } from "node:crypto";
import type { Sql } from "@jh/db";

export interface LlmMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface LlmRequest {
  messages: LlmMessage[];
  /** Nama tugas, ikut jadi bagian kunci cache: prompt sama untuk tugas beda tidak boleh bertabrakan. */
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

export interface LlmConfig {
  apiKey?: string;
  baseUrl: string;
  model: string;
  timeoutMs: number;
}

export function llmConfigFromEnv(env: Record<string, string | undefined> = process.env): LlmConfig {
  return {
    apiKey: env.LLM_API_KEY ?? env.OPENAI_API_KEY,
    // Default ke endpoint OpenAI-compatible; cukup untuk Ollama/vLLM/OpenRouter.
    baseUrl: env.LLM_BASE_URL ?? "https://api.openai.com/v1",
    model: env.LLM_MODEL ?? "gpt-4o-mini",
    timeoutMs: Number(env.LLM_TIMEOUT_MS ?? 60_000),
  };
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
  /** Disuntik di test supaya tidak menyentuh jaringan. Sengaja bukan `typeof fetch`
   * (Bun menambahkan properti `preconnect` yang tidak relevan di sini). */
  fetchImpl?: (input: string, init: RequestInit) => Promise<Response>;
}

export async function complete(request: LlmRequest, deps: LlmDeps = {}): Promise<LlmResult> {
  const config = deps.config ?? llmConfigFromEnv();
  const model = request.model ?? config.model;
  const key = cacheKey(request, model);

  if (deps.sql) {
    const hit = await deps.sql`SELECT response FROM llm_cache WHERE key = ${key} LIMIT 1`;
    if (hit.length > 0) {
      const stored = hit[0]!.response as { text?: string };
      if (typeof stored.text === "string") {
        return { ok: true, text: stored.text, cached: true, model };
      }
    }
  }

  if (!config.apiKey) {
    return {
      ok: false,
      reason: "no_api_key",
      detail: "LLM_API_KEY/OPENAI_API_KEY tidak diset — jalur deterministik akan dipakai.",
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
      return { ok: false, reason: "bad_response", detail: "respons tidak memuat choices[0].message.content" };
    }
    if (deps.sql) {
      await deps.sql`
        INSERT INTO llm_cache (key, response) VALUES (${key}, ${JSON.stringify({ text })}::jsonb)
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

/** Ambil objek JSON dari respons LLM, toleran terhadap pagar ```json. */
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
