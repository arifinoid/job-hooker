import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import type { Sql } from "@jh/db";
import { normalizeJob } from "@jh/core";
import {
  ensureDefaultUser,
  listMasterCvVersions,
  persistJob,
  saveMasterCv,
} from "@jh/db";
import app from "./routes";
import { closeSql, getSql } from "../infrastructure/db";

const dbDescribe = process.env.RUN_DB_TESTS === "1" ? describe : describe.skip;
const auth = { Authorization: "Bearer test-token" };

function masterCv() {
  return {
    contact: { name: "Bulk Route Test", email: "bulk.route@example.com", links: [] },
    summary: "Backend engineer with TypeScript and PostgreSQL experience.",
    experience: [
      {
        company: "Acme",
        title: "Engineer",
        bullets: ["Built services with TypeScript, Node.js and PostgreSQL."],
      },
    ],
    education: [{ institution: "Univ" }],
    skills: ["TypeScript", "Node.js", "PostgreSQL", "Redis"],
    projects: [],
    certifications: [],
    meta: {
      parsedAt: new Date().toISOString(),
      parserVersion: "test",
      sourceKind: "json_resume",
    },
  };
}

dbDescribe("Bulk tailor API route", () => {
  let sql: Sql;
  let userId: string;
  let masterCvId: string;
  const runId = crypto.randomUUID();
  const createdJobIds: string[] = [];
  let beforeCurrent: string | null = null;

  async function createJob(key: string, title: string, description: string | null) {
    await persistJob(
      sql,
      normalizeJob({
        source: `test-bulk-${runId}`,
        sourceJobId: key,
        url: `https://example.com/${key}`,
        title,
        company: "Bulk Co",
        location: "Jakarta",
        remote: true,
        description: description ?? undefined,
      }),
    );
    const rows = (await sql`
      SELECT js.job_id FROM job_source js
      WHERE js.source = ${`test-bulk-${runId}`} AND js.source_job_id = ${key}`) as {
      job_id: string;
    }[];
    const jobId = rows[0]?.job_id ?? "";
    if (jobId) createdJobIds.push(jobId);
    return jobId;
  }

  beforeAll(async () => {
    sql = getSql();
    userId = await ensureDefaultUser(sql);
    const versions = await listMasterCvVersions(sql, userId);
    beforeCurrent = versions.find((version) => version.isCurrent)?.id ?? null;

    const saved = await saveMasterCv(sql, userId, masterCv(), "json_resume", {
      facts: [
        {
          kind: "experience",
          text: "Built services with TypeScript, Node.js and PostgreSQL.",
          entities: ["TypeScript", "Node.js", "PostgreSQL"],
          numbers: [],
          provenance: { role: "Engineer" },
        },
      ],
    });
    masterCvId = saved.id;

    await createJob("ok-1", "Backend Engineer", "TypeScript Node.js PostgreSQL");
    await createJob("ok-2", "Platform Engineer", "TypeScript Redis PostgreSQL");
  });

  afterAll(async () => {
    if (sql) {
      await sql`DELETE FROM master_cv WHERE id = ${masterCvId}`;
      for (const jobId of createdJobIds) {
        await sql`DELETE FROM job WHERE id = ${jobId}`;
      }
      if (beforeCurrent) {
        await sql`UPDATE master_cv SET is_current = true WHERE id = ${beforeCurrent}`;
      }
    }
    await closeSql();
  });

  it("rejects a request without postings to tailor", async () => {
    const res = await app.request("/api/tailor/bulk", {
      method: "POST",
      headers: { ...auth, "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(400);
  });

  it("tailors every posting and reports the result per posting", async () => {
    const res = await app.request("/api/tailor/bulk", {
      method: "POST",
      headers: { ...auth, "Content-Type": "application/json" },
      body: JSON.stringify({
        jobIds: createdJobIds,
        deterministicOnly: true,
      }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      data: {
        requested: number;
        attempted: number;
        succeeded: number;
        failed: number;
        items: { jobId: string; status: string; variantId: string | null; reason: string | null }[];
      };
    };
    expect(body.data.attempted).toBe(2);
    expect(body.data.succeeded).toBe(2);
    expect(body.data.failed).toBe(0);
    expect(body.data.items).toHaveLength(2);
    for (const item of body.data.items) {
      expect(item.status).toBe("ok");
      expect(item.variantId).toBeTruthy();
    }
  });

  it("skips a posting that already has a variant", async () => {
    const res = await app.request("/api/tailor/bulk", {
      method: "POST",
      headers: { ...auth, "Content-Type": "application/json" },
      body: JSON.stringify({
        jobIds: [createdJobIds[0]],
        deterministicOnly: true,
      }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      data: { skipped: number; succeeded: number; items: { status: string; reason: string | null }[] };
    };
    expect(body.data.succeeded).toBe(0);
    expect(body.data.skipped).toBe(1);
    expect(body.data.items[0]?.status).toBe("skipped");
    expect(body.data.items[0]?.reason).toBeTruthy();
  });
});
