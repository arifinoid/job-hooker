import { describe, expect, it } from "bun:test";
import type { Sql } from "@jh/db";
import type { FillOptions, FillPlan, FillReport } from "@jh/autofill";
import { mergeAnswers, prepareApplication, type PrepareTarget } from "./prepare.ts";

/** The runner never touches the database in these tests. */
const noDb = undefined as unknown as Sql;

const emptyPlan: FillPlan = { entries: [], fill: [], uploads: [], skipped: [], unknown: [] };

function fakeReport(overrides: Partial<FillReport> = {}): FillReport {
  return {
    url: "https://jobs.lever.co/acme/123",
    plan: emptyPlan,
    summary: "2 filled, 1 without an answer",
    screenshotPath: "/tmp/autofill/app.png",
    filled: ["First name", "Email"],
    uploaded: [],
    bankUsed: [],
    skipped: ["Salary expectation"],
    unknown: ["How did you hear about us?"],
    submitControls: ["Submit application"],
    stoppedAtReview: true,
    requiredMissing: [],
    blockers: [],
    ...overrides,
  };
}

function target(overrides: Partial<PrepareTarget> = {}): PrepareTarget {
  return {
    applicationId: "app-1",
    jobId: "job-1",
    title: "Backend Engineer",
    company: "Acme",
    url: "https://jobs.lever.co/acme/123",
    values: { firstName: "Dev", email: "dev@example.com" },
    bank: [],
    ...overrides,
  };
}

describe("prepareApplication", () => {
  it("fills the form and stops at the review page", async () => {
    let seen: FillOptions | null = null;
    const result = await prepareApplication(noDb, {
      userId: "user-1",
      applicationId: "app-1",
      deps: {
        loadTarget: async () => target(),
        filler: async (options) => {
          seen = options;
          return fakeReport();
        },
        saveReport: async () => {},
      },
    });

    expect(result.status).toBe("prepared");
    expect(result.stoppedAtReview).toBe(true);
    expect(result.filled).toEqual(["First name", "Email"]);
    expect(result.skipped).toEqual(["Salary expectation"]);
    expect(result.unknown).toEqual(["How did you hear about us?"]);
    expect(result.submitControls).toEqual(["Submit application"]);

    // The filler only ever receives values to write; it is never told to
    // press a button.
    expect(seen).not.toBeNull();
    expect((seen as unknown as FillOptions).values).toEqual({
      firstName: "Dev",
      email: "dev@example.com",
    });
    expect(Object.keys(seen as unknown as FillOptions)).not.toContain("submit");
  });

  it("never fills a form on a host outside the allowlist", async () => {
    let called = false;
    const result = await prepareApplication(noDb, {
      userId: "user-1",
      applicationId: "app-1",
      deps: {
        loadTarget: async () => target({ url: "https://evil.example/apply" }),
        filler: async () => {
          called = true;
          return fakeReport();
        },
        followApply: async () => ({
          url: null,
          control: "Apply now",
          reason: '"Apply now" led to evil.example, which is not an ATS we can fill.',
        }),
        saveReport: async () => {},
      },
    });

    expect(called).toBe(false);
    expect(result.status).toBe("blocked");
    expect(result.reason).toContain("evil.example");
    expect(result.stoppedAtReview).toBe(true);
  });

  it("follows one apply hop to the form behind an aggregator page", async () => {
    const opened: string[] = [];
    const result = await prepareApplication(noDb, {
      userId: "user-1",
      applicationId: "app-1",
      deps: {
        loadTarget: async () => target({ url: "https://jobicy.com/jobs/158481-atlassian-platform-architect-2" }),
        followApply: async (url) => {
          expect(url).toBe("https://jobicy.com/jobs/158481-atlassian-platform-architect-2");
          return { url: "https://job-boards.greenhouse.io/acme/jobs/1", control: "Apply now", reason: null };
        },
        filler: async (options) => {
          opened.push(options.url);
          return fakeReport({ url: options.url });
        },
        saveReport: async () => {},
      },
    });

    expect(result.status).toBe("prepared");
    expect(opened).toEqual(["https://job-boards.greenhouse.io/acme/jobs/1"]);
    expect(result.formUrl).toBe("https://job-boards.greenhouse.io/acme/jobs/1");
    // The posting the user came from stays visible in the report.
    expect(result.resolvedFrom).toBe("https://jobicy.com/jobs/158481-atlassian-platform-architect-2");
  });

  it("refuses a hop that lands outside the allowlist", async () => {
    let called = false;
    const result = await prepareApplication(noDb, {
      userId: "user-1",
      applicationId: "app-1",
      deps: {
        loadTarget: async () => target({ url: "https://jobicy.com/jobs/1" }),
        followApply: async () => ({
          url: "https://tracker.example/apply",
          control: "Apply",
          reason: null,
        }),
        filler: async () => {
          called = true;
          return fakeReport();
        },
        saveReport: async () => {},
      },
    });

    expect(called).toBe(false);
    expect(result.status).toBe("blocked");
    expect(result.resolvedFrom).toBeNull();
  });

  it("reports a hop that could not run instead of filling something else", async () => {
    const result = await prepareApplication(noDb, {
      userId: "user-1",
      applicationId: "app-1",
      deps: {
        loadTarget: async () => target({ url: "https://jobicy.com/jobs/1" }),
        followApply: async () => {
          throw new Error("Chromium is not installed. Set CHROME_PATH, install Playwright browsers.");
        },
        saveReport: async () => {},
      },
    });

    expect(result.status).toBe("blocked");
    expect(result.formUrl).toBe("https://jobicy.com/jobs/1");
    expect(result.reason).toContain("Could not find the form");
  });

  it("reports a missing browser instead of pretending the form was filled", async () => {
    const result = await prepareApplication(noDb, {
      userId: "user-1",
      applicationId: "app-1",
      deps: {
        loadTarget: async () => target(),
        filler: async () => {
          throw new Error(
            "Chromium is not installed. Set CHROME_PATH, install Playwright browsers.",
          );
        },
        saveReport: async () => {},
      },
    });

    expect(result.status).toBe("unavailable");
    expect(result.filled).toEqual([]);
    expect(result.stoppedAtReview).toBe(true);
  });

  it("stores the report so the review page can show it", async () => {
    const saved: unknown[] = [];
    const result = await prepareApplication(noDb, {
      userId: "user-1",
      applicationId: "app-1",
      deps: {
        loadTarget: async () => target(),
        filler: async () => fakeReport(),
        saveReport: async (_sql, report) => {
          saved.push(report);
        },
      },
    });

    expect(saved).toHaveLength(1);
    expect((saved[0] as { applicationId: string }).applicationId).toBe("app-1");
    expect((saved[0] as { stoppedAtReview: boolean }).stoppedAtReview).toBe(true);
    expect((saved[0] as { status: string }).status).toBe("prepared");
    expect(result.screenshotPath).toBe("/tmp/autofill/app.png");
  });

  it("writes a screenshot next to the artifacts of the project", async () => {
    let seenPath = "";
    await prepareApplication(noDb, {
      userId: "user-1",
      applicationId: "app-1",
      outputDir: "./var/test-artifacts",
      deps: {
        loadTarget: async () => target(),
        filler: async (options) => {
          seenPath = options.screenshotPath;
          return fakeReport();
        },
        saveReport: async () => {},
      },
    });

    expect(seenPath).toContain("app-1.png");
  });
});

describe("mergeAnswers", () => {
  it("lets the per-application answers win over the global ones", () => {
    const merged = mergeAnswers(
      { workAuthorization: "authorized", noticePeriodDays: 30 },
      { noticePeriodDays: 14 },
    );
    expect(merged.workAuthorization).toBe("authorized");
    expect(merged.noticePeriodDays).toBe(14);
  });

  it("falls back to the global answers when a stored answer is broken", () => {
    const merged = mergeAnswers({ noticePeriodDays: 30 }, { noticePeriodDays: "soon" });
    expect(merged.noticePeriodDays).toBe(30);
  });

  it("keeps an unanswered question empty", () => {
    const merged = mergeAnswers({}, {});
    expect(merged.noticePeriodDays).toBeNull();
    expect(merged.salaryExpectation).toBe("");
  });
});
