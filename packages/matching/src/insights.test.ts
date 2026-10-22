/**
 * The matching insights (JH-053): the callback rate, the buckets behind it,
 * and the weight proposal that is never applied behind your back.
 */
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import type { Sql } from "@jh/db";
import { normalizeJob } from "@jh/core";
import {
  connectDb,
  ensureDefaultUser,
  persistJob,
  saveMasterCv,
  saveMatch,
} from "@jh/db";
import { createApplication, addOutcomeEvent, updateApplication } from "@jh/tracking";
import {
  buildBuckets,
  classifyOutcome,
  computeInsights,
  matchingInsights,
  proposeWeights,
  type InsightSample,
} from "./insights.ts";
import { MATCH_WEIGHTS, scoreMatch } from "./score.ts";

function sample(overrides: Partial<InsightSample> = {}): InsightSample {
  return {
    applicationId: overrides.applicationId ?? crypto.randomUUID(),
    jobId: overrides.jobId ?? crypto.randomUUID(),
    score: overrides.score ?? 70,
    subscores: overrides.subscores ?? {
      skill: 0.8,
      seniority: 0.8,
      location: 0.8,
      recency: 0.8,
    },
    location: overrides.location ?? "Jakarta",
    remote: overrides.remote ?? true,
    seniority: overrides.seniority ?? "senior",
    channel: overrides.channel ?? "url",
    keywords: overrides.keywords ?? ["TypeScript"],
    outcome: overrides.outcome ?? "responded",
  };
}

describe("classifyOutcome", () => {
  it("counts a reply, an interview and an offer as an answer", () => {
    expect(classifyOutcome(["replied"])).toBe("responded");
    expect(classifyOutcome(["interview"])).toBe("responded");
    expect(classifyOutcome(["offer"])).toBe("responded");
  });

  it("keeps an answer that was later refused", () => {
    // The employer did answer — that is what the callback rate measures.
    expect(classifyOutcome(["replied", "rejected"])).toBe("responded");
  });

  it("separates a refusal from a silence", () => {
    expect(classifyOutcome(["rejected"])).toBe("rejected");
    expect(classifyOutcome(["ghosted"])).toBe("ghosted");
  });

  it("falls back to the status when no event was recorded", () => {
    expect(classifyOutcome([], "rejected")).toBe("rejected");
    expect(classifyOutcome([], "interview")).toBe("responded");
    expect(classifyOutcome([], "applied")).toBe("pending");
    expect(classifyOutcome([], "found")).toBe("pending");
  });
});

describe("buildBuckets", () => {
  it("leaves the pending applications out of the response rate", () => {
    const buckets = buildBuckets(
      [
        sample({ outcome: "responded" }),
        sample({ outcome: "rejected" }),
        sample({ outcome: "pending" }),
      ],
      () => "TypeScript",
    );
    const bucket = buckets[0]!;
    expect(bucket.applications).toBe(3);
    expect(bucket.responded).toBe(1);
    expect(bucket.pending).toBe(1);
    expect(bucket.terminal).toBe(2);
    expect(bucket.responseRate).toBe(0.5);
  });

  it("counts an application once per bucket", () => {
    const buckets = buildBuckets(
      [sample({ keywords: ["TypeScript", "TypeScript", "Node.js"] })],
      (s) => s.keywords,
    );
    expect(buckets.find((b) => b.key === "TypeScript")?.applications).toBe(1);
    expect(buckets.find((b) => b.key === "Node.js")?.applications).toBe(1);
  });

  it("has no rate while nothing was answered", () => {
    const buckets = buildBuckets([sample({ outcome: "pending" })], () => "Jakarta");
    expect(buckets[0]!.responseRate).toBeNull();
  });
});

describe("proposeWeights", () => {
  it("makes no proposal while there is not enough data", () => {
    const proposal = proposeWeights([sample({ outcome: "responded" })]);
    expect(proposal.proposed).toBeNull();
    expect(proposal.samples).toBe(1);
    expect(proposal.note).toContain("Not enough answered applications");
  });

  it("proposes weights that still add up to one", () => {
    const samples = Array.from({ length: 12 }, (_, index) =>
      index % 2 === 0
        ? sample({
            outcome: "responded",
            subscores: { skill: 0.9, seniority: 0.5, location: 0.5, recency: 0.5 },
          })
        : sample({
            outcome: "rejected",
            subscores: { skill: 0.3, seniority: 0.5, location: 0.5, recency: 0.5 },
          }),
    );
    const proposal = proposeWeights(samples);
    expect(proposal.proposed).not.toBeNull();
    const proposed = proposal.proposed!;
    const sum = proposed.skill + proposed.seniority + proposed.location + proposed.recency;
    expect(Math.round(sum * 100) / 100).toBe(1);
    // The component that separates the two groups gets more weight.
    expect(proposed.skill).toBeGreaterThan(MATCH_WEIGHTS.skill);
  });

  it("never changes the weights itself", () => {
    const samples = Array.from({ length: 20 }, (_, index) =>
      index % 2 === 0
        ? sample({ outcome: "responded", subscores: { skill: 1, seniority: 1, location: 1, recency: 1 } })
        : sample({ outcome: "rejected", subscores: { skill: 0, seniority: 0, location: 0, recency: 0 } }),
    );
    const proposal = proposeWeights(samples);
    expect(proposal.applied).toBe(false);
    expect(proposal.current).toEqual({ ...MATCH_WEIGHTS });
    expect(MATCH_WEIGHTS).toEqual({ skill: 0.55, seniority: 0.2, location: 0.15, recency: 0.1 });
  });
});

describe("computeInsights", () => {
  it("computes the callback rate over the answered applications only", () => {
    const insights = computeInsights([
      sample({ outcome: "responded", score: 80 }),
      sample({ outcome: "responded", score: 60 }),
      sample({ outcome: "rejected", score: 40 }),
      sample({ outcome: "ghosted", score: 30 }),
      sample({ outcome: "pending", score: 90 }),
    ]);
    expect(insights.totals.applications).toBe(5);
    expect(insights.totals.terminal).toBe(4);
    expect(insights.totals.pending).toBe(1);
    expect(insights.totals.callbackRate).toBe(0.5);
    expect(insights.totals.avgScore).toBe(60);
  });

  it("groups the applications by score band", () => {
    const insights = computeInsights([
      sample({ score: 85, outcome: "responded" }),
      sample({ score: 90, outcome: "responded" }),
      sample({ score: 45, outcome: "rejected" }),
    ]);
    const band = insights.byScoreBand.find((b) => b.key === "80-100");
    expect(band?.applications).toBe(2);
    expect(band?.responseRate).toBe(1);
    expect(insights.byScoreBand.find((b) => b.key === "40-59")?.responseRate).toBe(0);
  });

  it("says what to do when nothing has been answered yet", () => {
    const insights = computeInsights([sample({ outcome: "pending" })]);
    expect(insights.totals.callbackRate).toBeNull();
    expect(insights.notes.join(" ")).toContain("No application has an answer yet");
  });
});

describe("the insights do not change the scoring", () => {
  it("keeps the deterministic score identical", async () => {
    const masterCv = {
      contact: { name: "Dev Example", email: "dev@example.com", links: [] },
      summary: "Backend engineer with TypeScript and PostgreSQL experience.",
      experience: [
        {
          company: "Acme",
          title: "Senior Engineer",
          bullets: ["Built services with TypeScript, Node.js and PostgreSQL."],
        },
      ],
      education: [{ institution: "Univ" }],
      skills: ["TypeScript", "Node.js", "PostgreSQL"],
      projects: [],
      certifications: [],
      meta: {
        parsedAt: new Date().toISOString(),
        parserVersion: "test",
        sourceKind: "json_resume",
      },
    };
    const job = {
      id: "job-1",
      title: "Senior Backend Engineer",
      description: "TypeScript Node.js PostgreSQL",
      location: "Jakarta",
      remote: true,
    };
    const keywords = [
      { term: "TypeScript", termNorm: "typescript", weight: 1, kind: "must" as const },
      { term: "Node.js", termNorm: "node.js", weight: 0.8, kind: "must" as const },
    ];

    const before = scoreMatch({ masterCv: masterCv as never, job, keywords });
    computeInsights([sample({ outcome: "responded" })]);
    proposeWeights([sample({ outcome: "responded" })]);
    const after = scoreMatch({ masterCv: masterCv as never, job, keywords });

    expect(after.score).toBe(before.score);
    expect(after.subscores).toEqual(before.subscores);
  });
});

const dbDescribe = process.env.RUN_DB_TESTS === "1" ? describe : describe.skip;

dbDescribe("matchingInsights", () => {
  let sql: Sql;
  let userId: string;
  const runId = crypto.randomUUID();
  const createdJobIds: string[] = [];

  async function createApplicationFor(options: {
    key: string;
    title: string;
    company: string;
    location: string;
    seniority: "junior" | "mid" | "senior" | "lead" | "principal";
    score: number;
    keywords: string[];
    outcome: "responded" | "rejected" | "pending";
  }): Promise<string> {
    await persistJob(
      sql,
      normalizeJob({
        source: `test-insights-${runId}`,
        sourceJobId: options.key,
        url: `https://example.com/${options.key}`,
        title: options.title,
        company: options.company,
        location: options.location,
        remote: true,
        description: `${options.key} posting`,
        seniority: options.seniority,
      }),
    );
    const rows = (await sql`
      SELECT js.job_id FROM job_source js
      WHERE js.source = ${`test-insights-${runId}`} AND js.source_job_id = ${options.key}`) as {
      job_id: string;
    }[];
    const jobId = rows[0]?.job_id ?? "";
    createdJobIds.push(jobId);

    for (const term of options.keywords) {
      await sql`
        INSERT INTO job_keyword (job_id, term, term_norm, weight, kind, method)
        VALUES (${jobId}, ${term}, ${term.toLowerCase()}, 1, 'skill', 'test')
        ON CONFLICT (job_id, term_norm) DO NOTHING`;
    }

    const master = (await sql`SELECT id FROM master_cv WHERE user_id = ${userId}`)[0] as {
      id: string;
    };
    const match = await saveMatch(sql, {
      jobId,
      masterCvId: master.id,
      score: options.score,
      subscores: { skill: 0.8, seniority: 0.8, location: 0.8, recency: 0.8 },
      reasons: [],
      model: "deterministic-v1",
    });
    const application = await createApplication(sql, {
      jobId,
      matchId: match.id,
      channel: "url",
    });
    if (options.outcome !== "pending") {
      await addOutcomeEvent(sql, {
        applicationId: application.applicationId,
        kind: options.outcome === "responded" ? "replied" : "rejected",
      });
      await updateApplication(sql, application.applicationId, {
        status: options.outcome === "responded" ? "replied" : "rejected",
      });
    }
    return jobId;
  }

  beforeAll(async () => {
    sql = await connectDb();
    userId = await ensureDefaultUser(sql, `insights-${runId}@local`);
    await saveMasterCv(
      sql,
      userId,
      {
        contact: { name: "Dev Example", email: "dev@example.com", links: [] },
        summary: "Backend engineer with TypeScript and PostgreSQL experience.",
        experience: [
          {
            company: "Acme",
            title: "Senior Engineer",
            bullets: ["Built services with TypeScript, Node.js and PostgreSQL."],
          },
        ],
        education: [{ institution: "Univ" }],
        skills: ["TypeScript", "Node.js", "PostgreSQL"],
        projects: [],
        certifications: [],
        meta: {
          parsedAt: new Date().toISOString(),
          parserVersion: "test",
          sourceKind: "json_resume",
        },
      },
      "json_resume",
      { facts: [] },
    );

    await createApplicationFor({
      key: "one",
      title: "Senior Backend Engineer",
      company: "Insights Co",
      location: "Jakarta",
      seniority: "senior",
      score: 82,
      keywords: ["TypeScript", "PostgreSQL"],
      outcome: "responded",
    });
    await createApplicationFor({
      key: "two",
      title: "Backend Engineer",
      company: "Insights Co",
      location: "Jakarta",
      seniority: "mid",
      score: 61,
      keywords: ["TypeScript", "Kubernetes"],
      outcome: "responded",
    });
    await createApplicationFor({
      key: "three",
      title: "Backend Engineer",
      company: "Insights Co",
      location: "Berlin",
      seniority: "senior",
      score: 44,
      keywords: ["Kubernetes"],
      outcome: "rejected",
    });
    await createApplicationFor({
      key: "four",
      title: "Platform Engineer",
      company: "Insights Co",
      location: "Berlin",
      seniority: "senior",
      score: 30,
      keywords: ["Kubernetes"],
      outcome: "pending",
    });
  });

  afterAll(async () => {
    if (sql && userId) {
      await sql`DELETE FROM app_user WHERE id = ${userId}`;
      for (const jobId of createdJobIds) {
        await sql`DELETE FROM job WHERE id = ${jobId}`;
      }
      await sql.end({ timeout: 5 });
    }
  });

  it("counts the callback rate over the answered applications", async () => {
    const insights = await matchingInsights(sql, { userId });
    expect(insights.totals.applications).toBe(4);
    expect(insights.totals.responded).toBe(2);
    expect(insights.totals.rejected).toBe(1);
    expect(insights.totals.pending).toBe(1);
    expect(insights.totals.terminal).toBe(3);
    expect(insights.totals.callbackRate).toBeCloseTo(2 / 3, 2);
  });

  it("shows the buckets the applications fall into", async () => {
    const insights = await matchingInsights(sql, { userId });
    const typescript = insights.bySkill.find((b) => b.key === "TypeScript");
    expect(typescript?.applications).toBe(2);
    expect(typescript?.responded).toBe(2);
    expect(typescript?.responseRate).toBe(1);

    const kubernetes = insights.bySkill.find((b) => b.key === "Kubernetes");
    // Three postings asked for Kubernetes: one answered, one refused, one still
    // waiting — the waiting one is not a refusal, so it leaves the rate.
    expect(kubernetes?.applications).toBe(3);
    expect(kubernetes?.responded).toBe(1);
    expect(kubernetes?.rejected).toBe(1);
    expect(kubernetes?.pending).toBe(1);
    expect(kubernetes?.responseRate).toBe(0.5);

    expect(insights.byLocation.find((b) => b.key === "jakarta")?.applications).toBe(2);
    expect(insights.byLocation.find((b) => b.key === "berlin")?.applications).toBe(2);
    expect(insights.bySeniority.find((b) => b.key === "senior")?.applications).toBe(3);
    expect(insights.byScoreBand.find((b) => b.key === "80-100")?.responded).toBe(1);
  });

  it("keeps an application that was never scored, and says so", async () => {
    // An application recorded without a match still belongs to the user
    // through its tailored CV — it must not disappear from the numbers.
    const job = await sql`
      INSERT INTO job (title, title_norm, location, location_norm, remote, seniority,
                       description, description_hash, dedupe_key)
      VALUES ('Unscored Engineer', 'unscored engineer', 'Jakarta', 'jakarta', true, 'mid',
              'no match here', ${`hash-unscored-${runId}`}, ${`demo-unscored-${runId}`})
      RETURNING id`;
    const jobId = job[0]!.id as string;
    createdJobIds.push(jobId);
    const master = (await sql`SELECT id FROM master_cv WHERE user_id = ${userId}`)[0] as {
      id: string;
    };
    const variant = await sql`
      INSERT INTO cv_variant (master_cv_id, job_id, data)
      VALUES (${master.id}, ${jobId}, ${sql.json({})}) RETURNING id`;
    const application = await sql`
      INSERT INTO application (job_id, cv_variant_id, status, channel)
      VALUES (${jobId}, ${variant[0]!.id}, 'applied', 'email') RETURNING id`;
    await addOutcomeEvent(sql, { applicationId: application[0]!.id as string, kind: "replied" });

    const insights = await matchingInsights(sql, { userId });
    expect(insights.totals.applications).toBe(5);
    expect(insights.totals.responded).toBe(3);
    expect(insights.notes.join(" ")).toContain("no match score");

    await sql`DELETE FROM application WHERE id = ${application[0]!.id}`;
    await sql`DELETE FROM cv_variant WHERE id = ${variant[0]!.id}`;
  });

  it("leaves the scoring weights alone", async () => {
    const insights = await matchingInsights(sql, { userId });
    expect(insights.weights.applied).toBe(false);
    expect(insights.weights.current).toEqual({ ...MATCH_WEIGHTS });
    expect(MATCH_WEIGHTS).toEqual({ skill: 0.55, seniority: 0.2, location: 0.15, recency: 0.1 });
  });
});
