import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { unlink } from "node:fs/promises";
import type { Sql } from "@jh/db";
import {
  connectDb,
  ensureDefaultUser,
  persistJob,
  saveCvVariant,
  saveMasterCv,
} from "@jh/db";
import { normalizeJob } from "@jh/core";
import { addOutcomeEvent, createApplication } from "@jh/tracking";
import {
  buildMvpScorecard,
  formatMvpScorecard,
  loadEvalArtifact,
  loadMvpScorecard,
  median,
  parsePilotCsv,
  projectApplications,
  resolveWindow,
  summarizeCoverage,
  summarizePilot,
  type MvpEvidence,
} from "./mvp.ts";

const NOW = new Date("2026-10-23T12:00:00.000Z");

function evidence(overrides: Partial<MvpEvidence> = {}): MvpEvidence {
  return {
    applications: { inWindow: 10, projected30: 100, basis: "application.created_at" },
    eval: {
      path: "var/eval/latest.json",
      status: "ok",
      violations: 0,
      pass: true,
      model: "test",
    },
    coverage: summarizeCoverage([0.8, 0.92]),
    sources: {
      total: 2,
      healthy: 1,
      lastFailure: {
        source: "example",
        status: "failed",
        at: "2026-10-23T10:00:00.000Z",
        error: "timeout",
      },
    },
    insights: {
      applications: 8,
      responded: 2,
      rejected: 2,
      ghosted: 1,
      pending: 3,
      terminal: 5,
      callbackRate: 0.4,
    },
    pilot: summarizePilot("pilot.csv", [
      { minutes: 4, outcomeClass: "applied" },
      { minutes: 7, outcomeClass: "applied" },
      { minutes: 9, outcomeClass: "dismissed" },
    ]),
    ...overrides,
  };
}

describe("resolveWindow", () => {
  it("defaults to the last 30 days", () => {
    const window = resolveWindow(undefined, NOW);
    expect(window.since).toBe("2026-09-23T12:00:00.000Z");
    expect(window.until).toBe(NOW.toISOString());
    expect(window.days).toBe(30);
  });

  it("starts an explicit date at UTC midnight", () => {
    const window = resolveWindow("2026-10-01", NOW);
    expect(window.since).toBe("2026-10-01T00:00:00.000Z");
    expect(window.days).toBe(23);
  });

  it("rejects invalid and future dates", () => {
    expect(() => resolveWindow("2026-13-40", NOW)).toThrow("not a valid date");
    expect(() => resolveWindow("2026-10-24", NOW)).toThrow("must not be in the future");
    expect(() => resolveWindow("23-10-2026", NOW)).toThrow("YYYY-MM-DD");
  });
});

describe("pilot CSV", () => {
  it("parses quoted fields, blank minutes and the outcome classes", () => {
    const rows = parsePilotCsv(
      [
        "minutes_total,outcome,note",
        '4,applied,"fast, quoted"',
        ",pending,not started",
        "8,dismissed,",
        "12,replied,",
      ].join("\n"),
    );
    expect(rows).toEqual([
      { minutes: 4, outcomeClass: "applied" },
      { minutes: null, outcomeClass: "pending" },
      { minutes: 8, outcomeClass: "dismissed" },
      { minutes: 12, outcomeClass: "applied" },
    ]);
    const summary = summarizePilot("pilot.csv", rows);
    expect(summary.medianMinutes).toBe(8);
    expect(summary.applied).toBe(2);
    expect(summary.dismissed).toBe(1);
  });

  it("rejects bad rows instead of guessing", () => {
    expect(() => parsePilotCsv("minutes_total,outcome\nabc,dismissed")).toThrow(
      "minutes_total must be a non-negative number",
    );
    expect(() => parsePilotCsv("minutes_total,outcome\n4,maybe")).toThrow(
      'unknown outcome "maybe"',
    );
    expect(() => parsePilotCsv("minutes_total\n4")).toThrow(
      "the header needs minutes_total and outcome",
    );
  });
});

describe("scorecard calculation", () => {
  it("computes the G1–G7 statuses from the evidence", () => {
    const card = buildMvpScorecard(evidence(), resolveWindow(undefined, NOW), NOW);
    const goals = Object.fromEntries(card.goals.map((goal) => [goal.id, goal]));

    expect(goals.G1?.value).toBe(7);
    expect(goals.G1?.status).toBe("below");
    expect(goals.G2?.value).toBeCloseTo(2 / 3);
    expect(goals.G2?.status).toBe("pass");
    expect(goals.G3?.status).toBe("pass");
    expect(goals.G4?.status).toBe("pass");
    expect(goals.G5?.value).toBe(0.86);
    expect(goals.G5?.status).toBe("pass");
    expect(goals.G6?.status).toBe("below");
    expect(goals.G7?.status).toBe("baseline");
    expect(card.readOnly).toBe(true);
    expect(card.generatedAt).toBe(NOW.toISOString());
  });

  it("says no pilot data instead of inventing a number", () => {
    const card = buildMvpScorecard(
      evidence({
        applications: { inWindow: 0, projected30: 0, basis: "application.created_at" },
        eval: {
          path: "var/eval/latest.json",
          status: "no_artifact",
          violations: null,
          pass: null,
          model: null,
        },
        coverage: summarizeCoverage([]),
        sources: { total: 0, healthy: 0, lastFailure: null },
        insights: {
          applications: 0,
          responded: 0,
          rejected: 0,
          ghosted: 0,
          pending: 0,
          terminal: 0,
          callbackRate: null,
        },
        pilot: summarizePilot(null, []),
      }),
      resolveWindow(undefined, NOW),
      NOW,
    );
    const text = formatMvpScorecard(card);

    expect(text).toContain("no pilot data");
    expect(text).toContain("no eval artifact");
    expect(text).toContain("NO DATA");
    expect(text).toContain("BELOW");
    expect(text).not.toContain("NaN");
  });

  it("projects a short window to 30 days", () => {
    expect(projectApplications(10, 3)).toBe(100);
    expect(projectApplications(0, 30)).toBe(0);
    expect(median([5, 1, 3])).toBe(3);
    expect(median([1, 2, 3, 4])).toBe(2.5);
    expect(median([])).toBeNull();
  });
});

describe("eval artifact", () => {
  it("distinguishes missing, invalid and valid artifacts", async () => {
    const base = `/tmp/opencode/mvp-eval-${crypto.randomUUID()}`;
    const missing = await loadEvalArtifact(`${base}-missing.json`);
    expect(missing.status).toBe("no_artifact");

    const invalidPath = `${base}-invalid.json`;
    await Bun.write(invalidPath, JSON.stringify({ pass: true }));
    const invalid = await loadEvalArtifact(invalidPath);
    expect(invalid.status).toBe("invalid");
    expect(invalid.error).toContain("metrics.violations");

    const validPath = `${base}-valid.json`;
    await Bun.write(
      validPath,
      JSON.stringify({ model: "deterministic-v1", pass: true, metrics: { violations: 0 } }),
    );
    const valid = await loadEvalArtifact(validPath);
    expect(valid).toMatchObject({
      status: "ok",
      violations: 0,
      pass: true,
      model: "deterministic-v1",
    });

    await Promise.all([
      unlink(invalidPath),
      unlink(validPath),
    ]);
  });
});

const dbDescribe = process.env.RUN_DB_TESTS === "1" ? describe : describe.skip;

dbDescribe("loadMvpScorecard", () => {
  let sql: Sql;
  let userId: string;
  let masterCvId: string;
  const runId = crypto.randomUUID();
  const source = `mvp-test-${runId}`;
  const jobIds: string[] = [];
  const tempFiles: string[] = [];

  const masterCv = {
    contact: { name: "MVP Test", email: "mvp@example.com", links: [] },
    summary: "Backend engineer with TypeScript.",
    experience: [
      { company: "Acme", title: "Engineer", bullets: ["Built APIs with TypeScript."] },
    ],
    education: [{ institution: "Univ" }],
    skills: ["TypeScript"],
    projects: [],
    certifications: [],
    meta: {
      parsedAt: new Date().toISOString(),
      parserVersion: "test",
      sourceKind: "json_resume",
    },
  };

  async function createVariant(jobId: string): Promise<string> {
    return saveCvVariant(sql, {
      masterCvId,
      jobId,
      data: masterCv,
      factMap: {},
      diffSummary: {},
      violationLog: [],
    });
  }

  async function createJob(key: string, keywords: string[]): Promise<string> {
    const normalized = normalizeJob({
      source,
      sourceJobId: key,
      url: `https://example.com/${key}`,
      title: `MVP Engineer ${key}`,
      company: `MVP Co ${runId}`,
      location: "Jakarta",
      remote: true,
      description: `MVP scorecard posting ${key}`,
    });
    await persistJob(sql, normalized);
    const rows = await sql`
      SELECT id FROM job WHERE dedupe_key = ${normalized.dedupeKey} LIMIT 1`;
    const jobId = rows[0]!.id as string;
    jobIds.push(jobId);
    for (const term of keywords) {
      // weight 2, not 1: extractKeywords only labels a keyword "must" when it is
      // in the title (3) or appears 3+ times (2), and buildCoverageReport scores
      // must-haves as weight >= 2. A "must" at weight 1 is a state production
      // never produces, and G5 would read it as zero coverage.
      await sql`
        INSERT INTO job_keyword (job_id, term, term_norm, weight, kind, method)
        VALUES (${jobId}, ${term}, ${term.toLowerCase()}, 2, 'must', 'test')`;
    }
    return jobId;
  }

  beforeAll(async () => {
    sql = await connectDb();
    userId = await ensureDefaultUser(sql, `mvp-${runId}@local`);
    const saved = await saveMasterCv(sql, userId, masterCv, "json_resume", { facts: [] });
    masterCvId = saved.id;

    const covered = await createJob("covered", ["TypeScript", "Kubernetes"]);
    const full = await createJob("full", ["TypeScript"]);

    const first = await createApplication(sql, {
      jobId: covered,
      cvVariantId: await createVariant(covered),
      channel: "url",
    });
    await addOutcomeEvent(sql, { applicationId: first.applicationId, kind: "replied" });

    const second = await createApplication(sql, {
      jobId: full,
      cvVariantId: await createVariant(full),
      channel: "url",
    });
    await addOutcomeEvent(sql, { applicationId: second.applicationId, kind: "rejected" });
  });

  afterAll(async () => {
    for (const jobId of jobIds) await sql`DELETE FROM job WHERE id = ${jobId}`;
    if (userId) await sql`DELETE FROM app_user WHERE id = ${userId}`;
    await Promise.all(tempFiles.map((path) => unlink(path).catch(() => undefined)));
    await sql.end({ timeout: 5 });
  });

  it("reads G1–G7 from the DB, the pilot CSV and the eval artifact", async () => {
    const evalPath = `/tmp/opencode/mvp-eval-${runId}.json`;
    const pilotPath = `/tmp/opencode/mvp-pilot-${runId}.csv`;
    tempFiles.push(evalPath, pilotPath);
    await Bun.write(
      evalPath,
      JSON.stringify({ model: "deterministic-v1", pass: true, metrics: { violations: 0 } }),
    );
    await Bun.write(
      pilotPath,
      "minutes_total,outcome\n4,applied\n8,dismissed\n",
    );

    const since = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
    const card = await loadMvpScorecard(sql, {
      userId,
      since,
      pilotPath,
      evalPath,
    });
    const goals = Object.fromEntries(card.goals.map((goal) => [goal.id, goal]));

    expect(goals.G1?.value).toBe(6);
    expect(goals.G2?.value).toBe(0.5);
    expect(goals.G3?.value).toBe(2);
    expect(goals.G4?.value).toBe(0);
    expect(goals.G5?.value).toBe(0.75);
    expect(goals.G5?.samples).toBe(2);
    expect(goals.G7?.value).toBe(0.5);
    expect(goals.G7?.samples).toBe(2);
    expect(card.evidence.applications.basis).toBe("application.created_at");
  });
});
