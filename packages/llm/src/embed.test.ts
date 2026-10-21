import { describe, expect, it } from "bun:test";
import { embed, type EmbedConfig } from "./index.ts";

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
});
