import { describe, expect, it } from "bun:test";
import { llmUseAllowed } from "./index.ts";

describe("llm opt-in", () => {
  it("does not allow the LLM without an opt-in", () => {
    expect(llmUseAllowed(false, {})).toBe(false);
    expect(llmUseAllowed(false, { LLM_OPT_IN: "0" })).toBe(false);
  });

  it("allows the LLM when the user opted in", () => {
    expect(llmUseAllowed(true, {})).toBe(true);
  });

  it("allows the LLM when the operator forces it", () => {
    expect(llmUseAllowed(false, { LLM_OPT_IN: "1" })).toBe(true);
  });
});
