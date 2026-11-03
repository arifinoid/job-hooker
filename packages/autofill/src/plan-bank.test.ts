/**
 * The answer bank inside the fill plan (JH-089).
 *
 * The plan is where a field becomes a value, so this is where "the question was
 * stored before" turns into "the field gets written". It is a pure function:
 * no browser, no database.
 */
import { describe, expect, test } from "bun:test";
import type { BankAnswer } from "./bank.ts";
import { planFill, summarizePlan, type FormField } from "./plan.ts";

const NO_VALUES = {};

function field(handle: string, label: string, name = "question_1234567"): FormField {
  return {
    handle,
    // The real text is the label plus the input's name and id, which is why the
    // bank matches on the label alone.
    text: `${name} ${name} ${label}`,
    label,
    type: "text",
  };
}

const bank: BankAnswer[] = [
  {
    id: "bank-1",
    question: "How did you hear about us?",
    answer: "LinkedIn",
    scope: "generic",
    company: "",
  },
  {
    id: "bank-2",
    question: "Have you ever worked for Figma before?",
    answer: "No",
    scope: "company",
    company: "Figma",
  },
];

describe("planFill with an answer bank", () => {
  test("fills a question the field patterns do not know", () => {
    const plan = planFill([field("0", "How did you hear about us?")], {
      values: NO_VALUES,
      bank,
    });

    expect(plan.fill).toHaveLength(1);
    expect(plan.fill[0]!.value).toBe("LinkedIn");
    expect(plan.fill[0]!.source).toBe("bank");
    expect(plan.fill[0]!.bankId).toBe("bank-1");
    expect(plan.unknown).toEqual([]);
  });

  test("still reports a question nothing answers", () => {
    const plan = planFill([field("0", "What is your favourite dinosaur?")], {
      values: NO_VALUES,
      bank,
    });

    expect(plan.fill).toHaveLength(0);
    expect(plan.unknown).toEqual(["What is your favourite dinosaur?"]);
  });

  test("uses a company answer only on that company's posting", () => {
    const question = field("0", "Have you ever worked for Figma before?");

    const same = planFill([question], { values: NO_VALUES, bank, company: "Figma" });
    expect(same.fill[0]?.value).toBe("No");

    const other = planFill([question], { values: NO_VALUES, bank, company: "Acme" });
    expect(other.fill).toHaveLength(0);
    expect(other.unknown).toEqual(["Have you ever worked for Figma before?"]);
  });

  test("a structured answer wins over the bank", () => {
    const plan = planFill([field("0", "What is your notice period?")], {
      values: { noticePeriod: "30" },
      bank: [
        {
          id: "bank-3",
          question: "What is your notice period?",
          answer: "60",
          scope: "generic",
          company: "",
        },
      ],
    });

    expect(plan.fill[0]?.value).toBe("30");
    expect(plan.fill[0]?.source).toBe("field");
  });

  test("the bank answers a structured question the answers left empty", () => {
    const plan = planFill([field("0", "What is your notice period?")], {
      values: {},
      bank: [
        {
          id: "bank-3",
          question: "What is your notice period?",
          answer: "60",
          scope: "generic",
          company: "",
        },
      ],
    });

    expect(plan.fill[0]?.value).toBe("60");
    expect(plan.fill[0]?.source).toBe("bank");
  });

  test("never fills a file input, a submit control or a sensitive field from the bank", () => {
    const plan = planFill(
      [
        { handle: "0", text: "Resume", label: "Resume", type: "file", isFile: true },
        { handle: "1", text: "Submit application", label: "Submit application", type: "submit" },
        { handle: "2", text: "Password", label: "Password", type: "password" },
      ],
      {
        values: NO_VALUES,
        bank: [
          { id: "b1", question: "Resume", answer: "x", scope: "generic", company: "" },
          { id: "b2", question: "Submit application", answer: "x", scope: "generic", company: "" },
          { id: "b3", question: "Password", answer: "x", scope: "generic", company: "" },
        ],
      },
    );

    expect(plan.fill).toHaveLength(0);
  });

  test("the summary says how much of the form the bank answered", () => {
    const plan = planFill([field("0", "How did you hear about us?")], {
      values: NO_VALUES,
      bank,
    });
    expect(summarizePlan(plan)).toContain("1 from the answer bank");
  });
});
