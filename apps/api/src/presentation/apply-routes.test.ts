import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import type { Sql } from "@jh/db";
import { normalizeJob } from "@jh/core";
import { ensureDefaultUser, persistJob } from "@jh/db";
import app from "./routes";
import { closeSql, getSql } from "../infrastructure/db";

const dbDescribe = process.env.RUN_DB_TESTS === "1" ? describe : describe.skip;
const auth = { Authorization: "Bearer test-token" };

dbDescribe("Apply API routes", () => {
  let sql: Sql;
  let userId: string;
  const runId = crypto.randomUUID();
  const createdJobIds: string[] = [];

  async function createJob(key: string, title: string) {
    await persistJob(
      sql,
      normalizeJob({
        source: `test-apply-${runId}`,
        sourceJobId: key,
        url: `https://example.com/${key}`,
        title,
        company: "Apply Route Co",
        location: "Jakarta",
        remote: true,
        description: "TypeScript Node.js PostgreSQL",
      }),
    );
    const rows = (await sql`
      SELECT js.job_id FROM job_source js
      WHERE js.source = ${`test-apply-${runId}`} AND js.source_job_id = ${key}`) as {
      job_id: string;
    }[];
    const jobId = rows[0]?.job_id ?? "";
    if (jobId) createdJobIds.push(jobId);
    return jobId;
  }

  beforeAll(async () => {
    sql = getSql();
    userId = await ensureDefaultUser(sql);
    await createJob("one", "Backend Engineer");
    await createJob("two", "Platform Engineer");
  });

  afterAll(async () => {
    if (sql) {
      for (const jobId of createdJobIds) {
        await sql`DELETE FROM job WHERE id = ${jobId}`;
      }
    }
    await closeSql();
  });

  it("rejects a bulk run without postings", async () => {
    const res = await app.request("/api/apply/bulk", {
      method: "POST",
      headers: { ...auth, "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(400);
  });

  it("records one application per posting and reports each of them", async () => {
    const res = await app.request("/api/apply/bulk", {
      method: "POST",
      headers: { ...auth, "Content-Type": "application/json" },
      body: JSON.stringify({ jobIds: createdJobIds }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      data: {
        attempted: number;
        created: number;
        failed: number;
        items: { jobId: string; applicationId: string | null; status: string }[];
      };
    };
    expect(body.data.attempted).toBe(2);
    expect(body.data.created).toBe(2);
    expect(body.data.failed).toBe(0);
    for (const item of body.data.items) {
      expect(item.status).toBe("created");
      expect(item.applicationId).toBeTruthy();
    }

    const rows = await sql`
      SELECT id FROM application WHERE job_id = ANY(${createdJobIds}::uuid[])`;
    expect(rows).toHaveLength(2);
  });

  it("rejects a prepare request without a posting or an application", async () => {
    const res = await app.request("/api/apply/prepare", {
      method: "POST",
      headers: { ...auth, "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(400);
  });

  it("never opens a form on a host outside the allowlist", async () => {
    const res = await app.request("/api/apply/prepare", {
      method: "POST",
      headers: { ...auth, "Content-Type": "application/json" },
      body: JSON.stringify({ jobId: createdJobIds[0] }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      data: {
        status: string;
        stoppedAtReview: boolean;
        formUrl: string | null;
        reason: string | null;
      };
    };
    expect(body.data.status).toBe("blocked");
    expect(body.data.stoppedAtReview).toBe(true);
    expect(body.data.formUrl).toContain("example.com");
    expect(body.data.reason).toBeTruthy();
  });

  it("serves the stored review of a prepared application", async () => {
    const res = await app.request("/api/apply/prepare", {
      method: "POST",
      headers: { ...auth, "Content-Type": "application/json" },
      body: JSON.stringify({ jobId: createdJobIds[0] }),
    });
    const body = (await res.json()) as { data: { applicationId: string } };

    const review = await app.request(`/api/apply/review/${body.data.applicationId}`, {
      headers: auth,
    });
    expect(review.status).toBe(200);
    const reviewBody = (await review.json()) as {
      data: { applicationId: string; status: string; report: Record<string, unknown> };
    };
    expect(reviewBody.data.applicationId).toBe(body.data.applicationId);
    expect(reviewBody.data.status).toBe("blocked");
    expect(reviewBody.data.report).toBeTruthy();
  });

  it("has no screenshot for an application that was never filled", async () => {
    const res = await app.request("/api/apply/screenshot/00000000-0000-0000-0000-000000000000", {
      headers: auth,
    });
    expect(res.status).toBe(404);
  });
});
