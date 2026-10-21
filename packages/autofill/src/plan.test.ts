import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseAnswers } from "@jh/tracking";
import type { MasterCv } from "@jh/core";
import { planFill, summarizePlan, type FormField } from "./plan.ts";
import { buildFieldValues } from "./values.ts";
import { isAllowedUrl, assertAllowedUrl, AutofillSafetyError } from "./safety.ts";
import { isSubmitControl, matchFieldKey } from "./fields.ts";

const FIXTURES = join(import.meta.dir, "fixtures");

function readFixture(name: string): string {
  return readFileSync(join(FIXTURES, name), "utf8");
}

/** Minimal HTML reader for the fixtures: enough to find the form controls. */
function fieldsFromHtml(html: string): FormField[] {
  const fields: FormField[] = [];
  const inputRe = /<(input|textarea|select)\b([^>]*)>/gi;
  let match: RegExpExecArray | null;
  let index = 0;

  while ((match = inputRe.exec(html)) !== null) {
    const attrs = match[2] ?? "";
    const get = (name: string): string => {
      const found = new RegExp(`${name}\\s*=\\s*"([^"]*)"`, "i").exec(attrs);
      return found?.[1] ?? "";
    };
    const id = get("id");
    const label = id
      ? new RegExp(`<label[^>]*for\\s*=\\s*"${id}"[^>]*>([^<]*)</label>`, "i").exec(html)?.[1] ?? ""
      : "";
    fields.push({
      handle: String(index),
      text: [get("name"), id, get("placeholder"), label].filter(Boolean).join(" "),
      type: (get("type") || match[1] || "").toLowerCase(),
      isFile: get("type").toLowerCase() === "file",
    });
    index += 1;
  }

  const buttonRe = /<button\b([^>]*)>([^<]*)<\/button>/gi;
  let button: RegExpExecArray | null;
  while ((button = buttonRe.exec(html)) !== null) {
    const attrs = button[1] ?? "";
    const type = /type\s*=\s*"([^"]*)"/i.exec(attrs)?.[1] ?? "";
    fields.push({
      handle: `button-${index}`,
      text: (button[2] ?? "").trim(),
      type: type.toLowerCase() || "button",
    });
    index += 1;
  }

  return fields;
}

const CV: MasterCv = {
  contact: {
    name: "Rohmad Arifin",
    email: "rohmad.arifin@gmail.com",
    phone: "+6281318414457",
    location: "Jakarta, Indonesia",
    links: ["https://linkedin.com/in/rohmadarifin", "https://github.com/rohmadarifin"],
  },
  summary: "Seasoned software engineer.",
  experience: [
    { company: "Alto Network", title: "Fullstack Associate Manager", bullets: ["Led a team of 11 engineers."] },
  ],
  education: [{ institution: "University of Brawijaya", degree: "Bachelor" }],
  skills: ["TypeScript", "Postgres"],
  projects: [],
  certifications: [],
  meta: { parsedAt: new Date(0).toISOString(), parserVersion: "t", sourceKind: "pdf" },
};

const ANSWERS = parseAnswers({
  workAuthorization: "authorized",
  noticePeriodDays: 30,
  salaryExpectation: "30-40 juta",
  salaryCurrency: "IDR",
  remotePreference: "hybrid",
  willingToRelocate: true,
  additionalNotes: "Referred by a friend",
});

const VALUES = buildFieldValues(CV, ANSWERS);

describe("field values", () => {
  test("derives the values from the CV and the answers", () => {
    expect(VALUES.firstName).toBe("Rohmad");
    expect(VALUES.lastName).toBe("Arifin");
    expect(VALUES.email).toBe("rohmad.arifin@gmail.com");
    expect(VALUES.phone).toBe("+6281318414457");
    expect(VALUES.city).toBe("Jakarta, Indonesia");
    expect(VALUES.linkedin).toBe("https://linkedin.com/in/rohmadarifin");
    expect(VALUES.github).toBe("https://github.com/rohmadarifin");
    expect(VALUES.currentCompany).toBe("Alto Network");
    expect(VALUES.currentTitle).toBe("Fullstack Associate Manager");
    expect(VALUES.school).toBe("University of Brawijaya");
    expect(VALUES.workAuthorization).toContain("authorized");
    expect(VALUES.noticePeriod).toBe("30");
    expect(VALUES.salaryExpectation).toBe("30-40 juta IDR");
    expect(VALUES.remotePreference).toBe("Hybrid");
    expect(VALUES.willingToRelocate).toContain("willing to relocate");
  });

  test("leaves out everything that is not known", () => {
    const values = buildFieldValues(null, null);
    expect(Object.keys(values)).toHaveLength(0);
  });

  test("does not answer what the user did not answer", () => {
    const values = buildFieldValues(CV, parseAnswers({}));
    expect(values.workAuthorization).toBeUndefined();
    expect(values.salaryExpectation).toBeUndefined();
    expect(values.noticePeriod).toBeUndefined();
  });
});

describe("plan", () => {
  test("fills the greenhouse fixture and reports the rest", () => {
    const plan = planFill(fieldsFromHtml(readFixture("greenhouse.html")), { values: VALUES });

    const filled = plan.fill.map((entry) => entry.key);
    expect(filled).toContain("firstName");
    expect(filled).toContain("lastName");
    expect(filled).toContain("email");
    expect(filled).toContain("phone");
    expect(filled).toContain("linkedin");
    expect(filled).toContain("currentCompany");
    expect(filled).toContain("workAuthorization");
    expect(filled).toContain("salaryExpectation");
    expect(filled.length).toBeGreaterThanOrEqual(5);
  });

  test("never touches the submit control", () => {
    const plan = planFill(fieldsFromHtml(readFixture("greenhouse.html")), { values: VALUES });
    const submit = plan.entries.find((entry) => entry.action === "skip-submit");
    expect(submit).toBeDefined();
    expect(submit?.text).toContain("Submit Application");
    expect(plan.fill.every((entry) => entry.action !== "skip-submit")).toBe(true);
  });

  test("never fills a sensitive field", () => {
    const plan = planFill(fieldsFromHtml(readFixture("greenhouse.html")), { values: VALUES });
    const password = plan.entries.find((entry) => entry.text.includes("password"));
    expect(password?.action).toBe("skip-sensitive");
  });

  test("never fills a file input", () => {
    const plan = planFill(fieldsFromHtml(readFixture("greenhouse.html")), { values: VALUES });
    const file = plan.entries.find((entry) => entry.text.includes("cv"));
    expect(file?.action).toBe("skip-no-value");
  });

  test("reports unknown fields and leaves them empty", () => {
    const plan = planFill(fieldsFromHtml(readFixture("greenhouse.html")), { values: VALUES });
    expect(plan.unknown.some((text) => text.includes("referral"))).toBe(true);
    const referral = plan.entries.find((entry) => entry.text.includes("referral"));
    expect(referral?.action).toBe("skip-unknown");
    expect(referral?.value).toBeUndefined();
  });

  test("fills the lever fixture including the select", () => {
    const plan = planFill(fieldsFromHtml(readFixture("lever.html")), { values: VALUES });
    const filled = plan.fill.map((entry) => entry.key);
    expect(filled).toContain("fullName");
    expect(filled).toContain("email");
    expect(filled).toContain("currentTitle");
    expect(filled).toContain("noticePeriod");
    expect(filled).toContain("remotePreference");
    expect(filled).toContain("additionalNotes");
    expect(plan.entries.find((entry) => entry.text.includes("card_number"))?.action).toBe("skip-sensitive");
  });

  test("fills the ashby fixture", () => {
    const plan = planFill(fieldsFromHtml(readFixture("ashby.html")), { values: VALUES });
    const filled = plan.fill.map((entry) => entry.key);
    expect(filled).toContain("firstName");
    expect(filled).toContain("lastName");
    expect(filled).toContain("email");
    expect(filled).toContain("phone");
    expect(filled).toContain("linkedin");
    expect(filled).toContain("school");
    expect(plan.entries.find((entry) => entry.text.includes("ssn"))?.action).toBe("skip-sensitive");
  });

  test("leaves a field empty when there is no answer for it", () => {
    const plan = planFill(fieldsFromHtml(readFixture("greenhouse.html")), {
      values: buildFieldValues(CV, parseAnswers({})),
    });
    const salary = plan.entries.find((entry) => entry.key === "salaryExpectation");
    expect(salary?.action).toBe("skip-no-value");
    expect(salary?.value).toBeUndefined();
  });

  test("summarizes the plan", () => {
    const plan = planFill(fieldsFromHtml(readFixture("greenhouse.html")), { values: VALUES });
    const summary = summarizePlan(plan);
    expect(summary).toContain("filled");
    expect(summary).toContain("unknown");
  });
});

describe("field matching", () => {
  test("maps the usual ATS labels", () => {
    expect(matchFieldKey("First Name")).toBe("firstName");
    expect(matchFieldKey("Legal E-mail")).toBe("email");
    expect(matchFieldKey("Mobile number")).toBe("phone");
    expect(matchFieldKey("Notice period")).toBe("noticePeriod");
    expect(matchFieldKey("Desired salary")).toBe("salaryExpectation");
    expect(matchFieldKey("Are you legally authorized to work?")).toBe("workAuthorization");
  });

  test("returns null for an unknown label", () => {
    expect(matchFieldKey("Favourite colour")).toBeNull();
  });

  test("recognises submit controls", () => {
    expect(isSubmitControl("Submit Application")).toBe(true);
    expect(isSubmitControl("Apply now")).toBe(true);
    expect(isSubmitControl("Cancel")).toBe(false);
  });
});

describe("safety", () => {
  test("allows the ATS domains and their subdomains", () => {
    expect(isAllowedUrl("https://boards.greenhouse.io/jobs/1")).toBe(true);
    expect(isAllowedUrl("https://jobs.lever.co/x")).toBe(true);
    expect(isAllowedUrl("https://jobs.ashbyhq.com/x")).toBe(true);
  });

  test("blocks every other host", () => {
    expect(isAllowedUrl("https://evil.example.com/steal")).toBe(false);
    expect(isAllowedUrl("https://greenhouse.io.evil.com/")).toBe(false);
    expect(isAllowedUrl("file:///etc/passwd")).toBe(false);
    expect(isAllowedUrl("not a url")).toBe(false);
  });

  test("throws when the url is not allowed", () => {
    expect(() => assertAllowedUrl("https://evil.example.com")).toThrow(AutofillSafetyError);
  });
});
