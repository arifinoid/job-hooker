import { describe, expect, it } from "bun:test";
import { embed, embedConfigFromEnv, type EmbedConfig } from "./index.ts";

const config: EmbedConfig = {
  apiKey: "test-key",
  baseUrl: "http://llm.test/v1",
  model: "test-embed",
  dimensions: 3,
  timeoutMs: 1_000,
};

describe("embed", () => {
  it("mengirim batch ke /embeddings dan mengurutkan hasil sesuai index", async () => {
    let request: { url: string; body: Record<string, unknown> } | null = null;
    const fetchImpl = async (url: string, init: RequestInit) => {
      request = { url, body: JSON.parse(String(init.body)) as Record<string, unknown> };
      return new Response(
        JSON.stringify({
          data: [
            { index: 1, embedding: [4, 5, 6] },
            { index: 0, embedding: [1, 2, 3] },
          ],
          usage: { prompt_tokens: 7 },
        }),
        { status: 200 },
      );
    };

    const result = await embed(["backend", "frontend"], { config, fetchImpl });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.vectors).toEqual([
      [1, 2, 3],
      [4, 5, 6],
    ]);
    expect(result.cached).toEqual([false, false]);
    expect(result.usage?.promptTokens).toBe(7);
    expect(request!.url).toBe("http://llm.test/v1/embeddings");
    expect(request!.body).toMatchObject({
      model: "test-embed",
      input: ["backend", "frontend"],
      dimensions: 3,
    });
  });

  it("bisa dimatikan untuk provider chat-only", async () => {
    let called = false;
    const result = await embed(["backend"], {
      config: { ...config, enabled: false },
      fetchImpl: async () => {
        called = true;
        return new Response("{}");
      },
    });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe("disabled");
    expect(called).toBe(false);
  });

  it("tidak memanggil provider tanpa API key", async () => {
    let called = false;
    const result = await embed(["backend"], {
      config: { ...config, apiKey: undefined },
      fetchImpl: async () => {
        called = true;
        return new Response("{}");
      },
    });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe("no_api_key");
    expect(called).toBe(false);
  });

  it("menolak vektor dengan dimensi salah", async () => {
    const result = await embed(["backend"], {
      config,
      fetchImpl: async () =>
        new Response(JSON.stringify({ data: [{ index: 0, embedding: [1, 2] }] }), {
          status: 200,
        }),
    });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe("bad_response");
  });

  it("mengirim task retrieval Jina untuk query/passage", async () => {
    const tasks: unknown[] = [];
    const fetchImpl = async (_url: string, init: RequestInit) => {
      tasks.push((JSON.parse(String(init.body)) as Record<string, unknown>).task);
      return new Response(JSON.stringify({ data: [{ index: 0, embedding: [1, 2, 3] }] }), {
        status: 200,
      });
    };
    const jina = { ...config, baseUrl: "https://api.jina.ai/v1" };

    await embed(["backend"], { config: jina, inputType: "passage", fetchImpl });
    await embed(["backend"], { config: jina, inputType: "query", fetchImpl });

    expect(tasks).toEqual(["retrieval.passage", "retrieval.query"]);
  });
});

describe("embedConfigFromEnv", () => {
  it("memakai kredensial embedding terpisah dari chat", () => {
    const cfg = embedConfigFromEnv({
      LLM_API_KEY: "nvapi-chat",
      LLM_BASE_URL: "https://integrate.api.nvidia.com/v1",
      LLM_MODEL: "nvidia/nemotron-3-super-120b-a12b",
      LLM_EMBED_API_KEY: "jina-key",
      LLM_EMBED_BASE_URL: "https://api.jina.ai/v1",
      LLM_EMBED_MODEL: "jina-embeddings-v5-text-nano",
      LLM_EMBED_DIMENSIONS: "768",
    });

    expect(cfg.apiKey).toBe("jina-key");
    expect(cfg.baseUrl).toBe("https://api.jina.ai/v1");
    expect(cfg.model).toBe("jina-embeddings-v5-text-nano");
    expect(cfg.dimensions).toBe(768);
    expect(cfg.enabled).toBe(true);
  });

  it("key embedding kosong tidak fallback ke key chat", () => {
    const cfg = embedConfigFromEnv({
      LLM_API_KEY: "nvapi-chat",
      LLM_EMBED_API_KEY: "",
    });

    expect(cfg.apiKey).toBeUndefined();
  });

  it("fallback ke kredensial chat untuk config lama", () => {
    const cfg = embedConfigFromEnv({
      LLM_API_KEY: "legacy-key",
      LLM_BASE_URL: "https://legacy.test/v1",
      LLM_EMBED_ENABLED: "0",
    });

    expect(cfg.apiKey).toBe("legacy-key");
    expect(cfg.baseUrl).toBe("https://legacy.test/v1");
    expect(cfg.enabled).toBe(false);
  });
});
