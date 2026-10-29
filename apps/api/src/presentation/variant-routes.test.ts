/**
 * `GET /api/variants/:variantId` (JH-056).
 *
 * The route exists because the render endpoint was the only way to reach a
 * variant, and a rendered file cannot answer "what did the tailor change?".
 * The tests seed a row directly instead of tailoring: the tailor is covered
 * elsewhere, and what matters here is that the row comes back whole — the CV,
 * the diff, the violations, and the posting it was written for.
 */
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import type { Sql } from "@jh/db";
import { normalizeJob } from "@jh/core";
import { ensureDefaultUser, persistJob } from "@jh/db";
import app from "./routes";
import { closeSql, getSql } from "../infrastructure/db";

const dbDescribe = process.env.RUN_DB_TESTS === "1" ? describe : describe.skip;

/**
 * A variant carries the CV, so the route is a PII read and needs a token.
 * `scripts/scratch-db.ts` guarantees API_TOKEN is set for the suite (it
 * falls back to "test-token"); reading it here keeps the test working
 * whether the developer runs it with AUTH_DISABLED=1 or not.
 */
const auth = { Authorization: "Bearer " + (process.env.API_TOKEN ?? "test-token") };

/** The smallest CV the viewer has to render. */
const tailoredCv = {
  contact: { name: "Variant Route", email: "variant@example.com", links: [] },
  summary: "Backend engineer with a focus on Postgres.",
  experience: [
    {
      company: "Acme",
      title: "Engineer",
      start: "2020-01",
      end: null,
      bullets: ["Cut p99 latency 40%"],
    },
  ],
  education: [],
  skills: ["TypeScript", "Postgres"],
  projects: [],
  certifications: [],
  meta: { parsedAt: "2026-01-01T00:00:00.000Z", parserVersion: "test", sourceKind: "json_resume" },
};

dbDescribe("Variant API routes", () => {
  let sql: Sql;
  let userId: string;
  let masterCvId: string;
  let jobId: string;
  let variantId: string;
  /** A row written before the tailor recorded a diff. */
  let bareVariantId: string;
  const runId = crypto.randomUUID();

  beforeAll(async () => {
    sql = getSql();
    userId = await ensureDefaultUser(sql, "variant-" + runId + "@local");

    const cvs = await sql`
      INSERT INTO master_cv (user_id, source_kind, data)
      VALUES (${userId}, 'json_resume', ${sql.json({ contact: { name: 'Variant Route', links: [] } })})
      RETURNING id`;
    masterCvId = cvs[0]!.id as string;

    await persistJob(
      sql,
      normalizeJob({
        source: "test-variant-" + runId,
        sourceJobId: "1",
        url: "https://example.com/variant",
        title: "Senior Backend Engineer",
        company: "Variant Co",
        location: "Jakarta",
        remote: true,
        description: "TypeScript PostgreSQL",
      }),
    );
    const jobs = await sql`
      SELECT js.job_id FROM job_source js
      WHERE js.source = ${"test-variant-" + runId} LIMIT 1`;
    jobId = jobs[0]!.job_id as string;
    const variants = await sql`
      INSERT INTO cv_variant (master_cv_id, job_id, template, data, fact_map, diff_summary, violation_log)
      VALUES (
        ${masterCvId}, ${jobId}, 'ats-classic',
        ${sql.json(tailoredCv)},
        ${sql.json({ 'experience[0].bullets[0]': 'fact-1', skills: 'fact-2' })},
        ${sql.json({ added: ['Cut p99 latency 40%'], removed: ['Maintained the legacy importer'], reordered: true })},
        ${sql.json([
          {
            kind: 'unknown_number',
            detail: '40% does not appear in the master CV',
            rejectedText: 'Cut p99 latency 40%',
            blocking: false,
          },
        ])}
      )
      RETURNING id`;
    variantId = variants[0]!.id as string;

    const bare = await sql`
      INSERT INTO cv_variant (master_cv_id, job_id, template, data)
      VALUES (${masterCvId}, NULL, 'ats-classic', ${sql.json(tailoredCv)})
      RETURNING id`;
    bareVariantId = bare[0]!.id as string;
  });
  afterAll(async () => {
    if (!sql) return;
    await sql`DELETE FROM cv_variant WHERE master_cv_id = ${masterCvId}`;
    await sql`DELETE FROM master_cv WHERE id = ${masterCvId}`;
    await sql`DELETE FROM job WHERE id = ${jobId}`;
    await sql`DELETE FROM app_user WHERE id = ${userId}`;
    await closeSql();
  });

  it("returns the stored CV with its diff and its violations", async () => {
    const res = await app.request('/api/variants/' + variantId, { headers: auth });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      data: {
        id: string;
        cv: typeof tailoredCv;
        diffSummary: { added: string[]; removed: string[]; reordered: boolean };
        violations: { kind: string; blocking: boolean }[];
        facts: number;
        template: string;
      };
    };
    expect(body.data.id).toBe(variantId);
    expect(body.data.cv.skills).toEqual(['TypeScript', 'Postgres']);
    expect(body.data.cv.experience[0]?.bullets).toEqual(['Cut p99 latency 40%']);
    expect(body.data.diffSummary.added).toEqual(['Cut p99 latency 40%']);
    expect(body.data.diffSummary.removed).toEqual(['Maintained the legacy importer']);
    expect(body.data.diffSummary.reordered).toBe(true);
    expect(body.data.violations).toHaveLength(1);
    expect(body.data.violations[0]?.blocking).toBe(false);
    expect(body.data.facts).toBe(2);
    expect(body.data.template).toBe('ats-classic');
  });

  it("names the posting the variant was written for", async () => {
    const res = await app.request('/api/variants/' + variantId, { headers: auth });
    const body = (await res.json()) as {
      data: { jobId: string | null; jobTitle: string | null; jobCompany: string | null };
    };
    expect(body.data.jobId).toBe(jobId);
    expect(body.data.jobTitle).toBe('Senior Backend Engineer');
    expect(body.data.jobCompany).toBe('Variant Co');
  });
  it("fills in an empty diff instead of leaving the fields undefined", async () => {
    const res = await app.request('/api/variants/' + bareVariantId, { headers: auth });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      data: {
        diffSummary: { added: string[]; removed: string[]; reordered: boolean };
        violations: unknown[];
        jobId: string | null;
      };
    };
    expect(body.data.diffSummary).toEqual({ added: [], removed: [], reordered: false });
    expect(body.data.violations).toEqual([]);
    expect(body.data.jobId).toBeNull();
  });

  it("reports a missing variant as CV_NOT_FOUND", async () => {
    const res = await app.request('/api/variants/' + crypto.randomUUID(), { headers: auth });
    expect(res.status).toBe(404);
    const body = (await res.json()) as { code: string };
    expect(body.code).toBe('CV_NOT_FOUND');
  });

  it("rejects an id that is not a uuid", async () => {
    const res = await app.request('/api/variants/not-a-uuid', { headers: auth });
    expect(res.status).toBe(400);
  });
});
