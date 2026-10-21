import { describe, expect, it } from "bun:test";
import {
  answeredEntries,
  answersSchema,
  EMPTY_ANSWERS,
  isAnswerEmpty,
  parseAnswers,
} from "./answers.ts";

describe("answers schema", () => {
  it("fills every field with an empty value by default", () => {
    const answers = parseAnswers({});
    expect(answers.workAuthorization).toBe("unknown");
    expect(answers.remotePreference).toBe("any");
    expect(answers.noticePeriodDays).toBeNull();
    expect(answers.salaryExpectation).toBe("");
    expect(answers.additionalNotes).toBe("");
  });

  it("keeps the values that were provided", () => {
    const answers = parseAnswers({
      workAuthorization: "sponsorship",
      willingToSponsor: true,
      noticePeriodDays: 30,
      availableFrom: "2026-11-01",
      salaryExpectation: "30-40 juta",
      salaryCurrency: "IDR",
      remotePreference: "hybrid",
      willingToRelocate: true,
      additionalNotes: "Referred by a friend",
    });
    expect(answers.workAuthorization).toBe("sponsorship");
    expect(answers.noticePeriodDays).toBe(30);
    expect(answers.availableFrom).toBe("2026-11-01");
    expect(answers.remotePreference).toBe("hybrid");
  });

  it("rejects an unknown work authorization value", () => {
    expect(() => parseAnswers({ workAuthorization: "maybe" })).toThrow();
  });

  it("rejects an invalid date and an out-of-range notice period", () => {
    expect(() => parseAnswers({ availableFrom: "01-11-2026" })).toThrow();
    expect(() => parseAnswers({ noticePeriodDays: 400 })).toThrow();
    expect(() => parseAnswers({ noticePeriodDays: -1 })).toThrow();
  });

  it("drops unknown keys instead of storing them", () => {
    const answers = parseAnswers({ salaryExpectation: "30 juta", apiKey: "secret" });
    expect(answers.salaryExpectation).toBe("30 juta");
    expect(Object.keys(answers)).not.toContain("apiKey");
  });

  it("exposes an empty answer set", () => {
    expect(EMPTY_ANSWERS).toEqual(answersSchema.parse({}));
  });
});

describe("empty answers", () => {
  it("treats blank strings and null as empty", () => {
    expect(isAnswerEmpty("salaryExpectation", "")).toBe(true);
    expect(isAnswerEmpty("salaryExpectation", "   ")).toBe(true);
    expect(isAnswerEmpty("noticePeriodDays", null)).toBe(true);
    expect(isAnswerEmpty("salaryExpectation", "30 juta")).toBe(false);
  });

  it("lists only the answers that carry a value", () => {
    const entries = answeredEntries(
      parseAnswers({
        workAuthorization: "authorized",
        salaryExpectation: "",
        noticePeriodDays: null,
        willingToRelocate: true,
      }),
    );
    const keys = entries.map(([key]) => key);
    expect(keys).toContain("workAuthorization");
    expect(keys).toContain("willingToRelocate");
    expect(keys).not.toContain("salaryExpectation");
    expect(keys).not.toContain("noticePeriodDays");
  });
});
