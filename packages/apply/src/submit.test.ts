import { describe, expect, it } from "bun:test";
import type { Sql } from "@jh/db";
import type { SubmitFormReport } from "@jh/autofill";
import {
  DAILY_SUBMIT_CAP,
  submitApplication,
  SubmitConsentError,
  type SubmitDeps,
  type SubmitResult,
} from "./submit.ts";
import type { PrepareTarget } from "./prepare.ts";

/** The guards are pure logic; nothing here touches a database or a browser. */
const noDb = undefined as unknown as Sql;

const TARGET: PrepareTarget = {
  applicationId: "app-1",
  jobId: "job-1",
  title: "Backend Engineer",
  company: "Acme",
  url: "https://boards.greenhouse.io/acme/jobs/6008343004",
  values: { firstName: "Rohmad", email: "rohmad@example.com" },
  bank: [],
};

function report(overrides: Partial<SubmitFormReport> = {}): SubmitFormReport {
  return {
    url: TARGET.url,
    plan: { entries: [], fill: [], uploads: [], skipped: [], unknown: [] },
    summary: "2 filled",
    filled: ["First name", "Email"],
    uploaded: ["Resume"],
    bankUsed: [],
    skipped: [],
    unknown: [],
    submitControls: ["Submit application"],
    stoppedAtReview: true,
    status: "submitted",
    submitted: true,
    confirmationText: "Thank you for applying to Acme",
    confirmationScreenshotPath: "/tmp/confirmation/app-1.png",
    requiredMissing: [],
    blockers: [],
    reason: null,
    ...overrides,
  };
}

function harness(overrides: Partial<SubmitDeps> = {}) {
  const saved: SubmitResult[] = [];
  const marked: string[] = [];
  const submitted: string[] = [];
  const deps: SubmitDeps = {
    loadTarget: async () => TARGET,
    application: async () => ({ appliedAt: null }),
    countToday: async () => 0,
    resume: async () => "/tmp/submit/app-1.pdf",
    dryRunFiller: async () => ({
      url: TARGET.url,
      plan: { entries: [], fill: [], uploads: [], skipped: [], unknown: [] },
      summary: "0 filled",
      filled: [],
      uploaded: [],
      bankUsed: [],
      skipped: [],
      unknown: [],
      submitControls: ["Submit application"],
      stoppedAtReview: true,
      requiredMissing: [],
      blockers: [],
    }),
    save: async (_sql, result) => {
      saved.push(result);
    },
    markApplied: async (_sql, _applicationId, _at) => {
      marked.push(_applicationId);
    },
    submitter: async (options) => {
      submitted.push(options.url);
      return report();
    },
    ...overrides,
  };
  return { deps, saved, marked, submitted };
}

describe("the submit runner", () => {
  it("refuses to run without an explicit confirmation", async () => {
    const { deps } = harness();
    await expect(
      submitApplication(noDb, { userId: "user-1", applicationId: "app-1", confirm: false, deps }),
    ).rejects.toBeInstanceOf(SubmitConsentError);
  });

  it("refuses a host that is not enabled for auto-submit", async () => {
    const { deps, saved } = harness({
      loadTarget: async () => ({ ...TARGET, url: "https://jobs.lever.co/acme/123" }),
    });
    const result = await submitApplication(noDb, {
      userId: "user-1",
      applicationId: "app-1",
      confirm: true,
      deps,
    });

    expect(result.status).toBe("blocked");
    expect(result.reason).toContain("greenhouse.io");
    expect(result.submitted).toBe(false);
    expect(saved).toHaveLength(1);
  });

  it("never sends an application twice", async () => {
    const { deps, submitted } = harness({
      application: async () => ({ appliedAt: "2026-10-30T10:00:00.000Z" }),
    });
    const result = await submitApplication(noDb, {
      userId: "user-1",
      applicationId: "app-1",
      confirm: true,
      deps,
    });

    expect(result.status).toBe("blocked");
    expect(result.reason).toContain("already submitted");
    expect(submitted).toEqual([]);
  });

  it("stops at the daily cap", async () => {
    const { deps, submitted } = harness({ countToday: async () => DAILY_SUBMIT_CAP });
    const result = await submitApplication(noDb, {
      userId: "user-1",
      applicationId: "app-1",
      confirm: true,
      deps,
    });

    expect(result.status).toBe("blocked");
    expect(result.reason).toContain(String(DAILY_SUBMIT_CAP));
    expect(submitted).toEqual([]);
  });

  it("refuses to send a form without a CV", async () => {
    const { deps, submitted } = harness({ resume: async () => null });
    const result = await submitApplication(noDb, {
      userId: "user-1",
      applicationId: "app-1",
      confirm: true,
      deps,
    });

    expect(result.status).toBe("incomplete");
    expect(submitted).toEqual([]);
  });

  it("reports a dry run without pressing anything", async () => {
    const { deps, submitted, marked } = harness();
    const result = await submitApplication(noDb, {
      userId: "user-1",
      applicationId: "app-1",
      confirm: false,
      dryRun: true,
      deps,
    });

    expect(result.status).toBe("dry-run");
    expect(result.dryRun).toBe(true);
    expect(submitted).toEqual([]);
    expect(marked).toEqual([]);
  });

  it("tells the truth about the required fields a dry run could not fill", async () => {
    const { deps } = harness({
      dryRunFiller: async () => ({
        url: TARGET.url,
        plan: { entries: [], fill: [], uploads: [], skipped: [], unknown: [] },
        summary: "2 filled, 2 required without an answer",
        filled: ["First name", "Email"],
        uploaded: ["Resume"],
        bankUsed: [],
        skipped: [],
        unknown: [],
        submitControls: ["Submit application"],
        stoppedAtReview: true,
        requiredMissing: ["Why do you want to join Acme?", "Country"],
        blockers: [],
      }),
    });
    const result = await submitApplication(noDb, {
      userId: "user-1",
      applicationId: "app-1",
      confirm: false,
      dryRun: true,
      deps,
    });

    expect(result.requiredMissing).toEqual(["Why do you want to join Acme?", "Country"]);
  });

  it("marks the application applied when the site confirms", async () => {
    const { deps, saved, marked } = harness();
    const result = await submitApplication(noDb, {
      userId: "user-1",
      applicationId: "app-1",
      confirm: true,
      deps,
    });

    expect(result.status).toBe("submitted");
    expect(result.submitted).toBe(true);
    expect(marked).toEqual(["app-1"]);
    expect(saved[0]?.submitted).toBe(true);
  });

  it("does not record an unconfirmed attempt as applied", async () => {
    const { deps, saved, marked } = harness({
      submitter: async () =>
        report({
          status: "unconfirmed",
          submitted: false,
          confirmationText: null,
          confirmationScreenshotPath: null,
          reason: "No confirmation appeared",
        }),
    });
    const result = await submitApplication(noDb, {
      userId: "user-1",
      applicationId: "app-1",
      confirm: true,
      deps,
    });

    expect(result.status).toBe("unconfirmed");
    expect(result.submitted).toBe(false);
    expect(marked).toEqual([]);
    expect(saved[0]?.submitted).toBe(false);
  });

  it("turns a missing browser into an unavailable result, not a crash", async () => {
    const { deps } = harness({
      submitter: async () => {
        throw new Error("Chromium is not installed on this machine");
      },
    });
    const result = await submitApplication(noDb, {
      userId: "user-1",
      applicationId: "app-1",
      confirm: true,
      deps,
    });

    expect(result.status).toBe("unavailable");
    expect(result.reason).toContain("Chromium");
  });
});
