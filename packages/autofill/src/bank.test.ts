import { describe, expect, test } from "bun:test";
import { matchBankAnswer, type BankAnswer } from "./bank.ts";

const generic: BankAnswer = {
  id: "bank-1",
  question: "Have you ever worked for a company in the same industry?",
  answer: "Yes",
  scope: "generic",
  company: "",
};

const figma: BankAnswer = {
  id: "bank-2",
  question: "Have you ever worked for Figma before?",
  answer: "No",
  scope: "company",
  company: "Figma",
};

describe("matchBankAnswer", () => {
  test("matches the same question written with different punctuation", () => {
    const hit = matchBankAnswer(
      "Have you ever worked for a company in the same industry? *",
      [generic],
    );
    expect(hit?.id).toBe("bank-1");
  });

  test("a generic answer is available to every posting", () => {
    expect(matchBankAnswer(generic.question, [generic], "Acme")?.answer).toBe("Yes");
    expect(matchBankAnswer(generic.question, [generic], null)?.answer).toBe("Yes");
  });

  test("a company answer only matches its own company", () => {
    expect(matchBankAnswer(figma.question, [figma], "Figma")?.answer).toBe("No");
    expect(matchBankAnswer(figma.question, [figma], "Acme")).toBeNull();
    expect(matchBankAnswer(figma.question, [figma], null)).toBeNull();
  });

  test("the company name is compared without case or punctuation", () => {
    expect(matchBankAnswer(figma.question, [figma], "  FIGMA, Inc. ")).toBeNull();
    expect(matchBankAnswer(figma.question, [figma], "figma")?.answer).toBe("No");
  });

  test("never matches a question that only looks similar", () => {
    expect(
      matchBankAnswer("Are you authorized to work in the United States?", [
        {
          id: "bank-3",
          question: "Are you authorized to work in Canada?",
          answer: "Yes",
          scope: "generic",
          company: "",
        },
      ]),
    ).toBeNull();
  });

  test("ignores an entry without an answer and empty text", () => {
    expect(matchBankAnswer("Anything?", [{ ...generic, answer: "   " }])).toBeNull();
    expect(matchBankAnswer("", [generic])).toBeNull();
    expect(matchBankAnswer("???", [generic])).toBeNull();
  });
});
