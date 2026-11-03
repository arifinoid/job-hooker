import { describe, expect, it } from "bun:test";
import { normalizeQuestion } from "./questions.ts";

describe("normalizeQuestion", () => {
  it("makes the same question out of the ways an ATS writes it", () => {
    const wanted = "do you require sponsorship";
    expect(normalizeQuestion("Do you require sponsorship?")).toBe(wanted);
    expect(normalizeQuestion("Do you require sponsorship? *")).toBe(wanted);
    expect(normalizeQuestion("  DO YOU REQUIRE SPONSORSHIP  ")).toBe(wanted);
    expect(normalizeQuestion("Do you require sponsorship?*")).toBe(wanted);
  });

  it("keeps digits, which often carry the meaning", () => {
    expect(normalizeQuestion("Do you have 3+ years of Go?")).toBe("do you have 3 years of go");
  });

  it("folds curly quotes and keeps apostrophes", () => {
    expect(normalizeQuestion("What\u2019s your notice period?")).toBe("what's your notice period");
  });

  it("returns an empty key for text with no words", () => {
    expect(normalizeQuestion("   ")).toBe("");
    expect(normalizeQuestion("??!")).toBe("");
  });
});
