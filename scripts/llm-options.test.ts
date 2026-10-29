/**
 * Guard for the LLM provider and model options in the settings form.
 *
 * The dropdown and the suggestion list live in `apps/web/src/lib/llm.ts`, a
 * module with no React in it, so CI can cover them here (the web app has no
 * DOM test environment). The two things worth guarding: every provider the
 * backend knows is offered, and an unknown provider never borrows another
 * provider's models.
 */
import { describe, expect, it } from "bun:test";
import {
  LLM_MODELS,
  LLM_PROVIDERS,
  isKnownProvider,
  modelsForProvider,
} from "../apps/web/src/lib/llm.ts";

/** Kept in sync with LLM_PROVIDER_BASE_URLS in packages/llm/src/index.ts. */
const BACKEND_PROVIDERS = ["nvidia", "openrouter", "openai", "ollama"];

describe("LLM_PROVIDERS", () => {
  it("offers every provider the backend can build a base url for", () => {
    expect(LLM_PROVIDERS.map((option) => option.value).sort()).toEqual([...BACKEND_PROVIDERS].sort());
  });

  it("gives every option a label that is not the raw value", () => {
    for (const option of LLM_PROVIDERS) {
      expect(option.label.trim().length).toBeGreaterThan(0);
      expect(option.label).not.toBe(option.value);
    }
  });
});

describe("isKnownProvider", () => {
  it("accepts the listed providers regardless of case and padding", () => {
    expect(isKnownProvider("nvidia")).toBe(true);
    expect(isKnownProvider("  NVIDIA ")).toBe(true);
  });

  it("rejects a name the dropdown does not list", () => {
    expect(isKnownProvider("nvidai")).toBe(false);
    expect(isKnownProvider("")).toBe(false);
  });
});

describe("modelsForProvider", () => {
  it("returns the nvidia catalog for nvidia", () => {
    const models = modelsForProvider("nvidia");
    expect(models.length).toBeGreaterThan(0);
    expect(models).toContain("nvidia/nemotron-3-ultra-550b-a55b");
    expect(Object.keys(LLM_MODELS)).toContain("nvidia");
  });

  it("normalises the provider name", () => {
    expect(modelsForProvider(" OLLAMA ")).toEqual(["llama3.1", "qwen2.5", "mistral"]);
  });

  it("returns nothing for a provider it does not know", () => {
    expect(modelsForProvider("nvidai")).toEqual([]);
    expect(modelsForProvider("openrouter")).toEqual([]);
  });

  it("never suggests the model that 404s on the free tier", () => {
    expect(modelsForProvider("nvidia")).not.toContain("nemotron-3-super-120b-a12b");
  });
});
