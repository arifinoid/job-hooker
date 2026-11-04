import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { descriptionHash, normalizeJob } from "@jh/core";
import { connectDb, persistJob, type Sql } from "@jh/db";
import { backfillDescriptions, type BackfillTarget } from "./backfill.ts";

const dbDescribe = process.env.RUN_DB_TESTS === "1" ? describe : describe.skip;

dbDescribe("backfillDescriptions", () => {
  let sql: Sql;
  const ids: string[] = [];

  const seed = async (sourceJobId: string, source: string, description?: string) => {
    await persistJob(
      sql,
      normalizeJob({
        source,
        sourceJobId,
        url: `https://example.com/${sourceJobId}`,
        title: `Backfill ${sourceJobId}`,
        company: `Backfill ${sourceJobId}`,
        location: "Remote",
        description,
      }),
    );
    const rows = await sql`
      SELECT job_id FROM job_source WHERE source = ${source} AND source_job_id = ${sourceJobId}`;
    const id = rows[0]!.job_id as string;
    ids.push(id);
    return id;
  };

  beforeAll(async () => {
    sql = await connectDb();
    await seed("b1", "backfill-test", undefined);
    await seed("b2", "backfill-test", undefined);
    await seed("b3", "backfill-test", "Already written by the source.");
  });

  afterAll(async () => {
    if (sql) {
      if (ids.length > 0) await sql`DELETE FROM job WHERE id = ANY(${ids}::uuid[])`;
      await sql`DELETE FROM company WHERE name_norm LIKE 'backfill b%'`;
      await sql.end({ timeout: 5 });
    }
  });

  it("writes the description the source finally gave, and skips the one it did not", async () => {
    const seen: BackfillTarget[] = [];
    const result = await backfillDescriptions(sql, {
      sources: ["backfill-test"],
      limit: 10,
      describe: async (target) => {
        seen.push(target);
        return target.sourceJobId === "b1" ? "Kubernetes and PostgreSQL." : undefined;
      },
    });

    // b3 already has a description, so only the two empty rows are examined.
    expect(result).toMatchObject({ examined: 2, filled: 1, missing: 1, failed: 0, remaining: 1 });
    expect(seen.map((t) => t.sourceJobId).sort()).toEqual(["b1", "b2"]);

    const [filled] = await sql`SELECT description, description_hash FROM job WHERE id = ${ids[0]!}`;
    expect(filled!.description).toBe("Kubernetes and PostgreSQL.");
    expect(filled!.description_hash).toBe(descriptionHash("Kubernetes and PostgreSQL."));
  });

  it("counts a throwing describe as failed instead of aborting the run", async () => {
    const result = await backfillDescriptions(sql, {
      sources: ["backfill-test"],
      limit: 10,
      describe: async () => {
        throw new Error("HTTP 403");
      },
    });

    expect(result).toMatchObject({ examined: 1, filled: 0, missing: 0, failed: 1, remaining: 1 });
  });

  it("writes nothing in a dry run", async () => {
    const result = await backfillDescriptions(sql, {
      sources: ["backfill-test"],
      limit: 10,
      dryRun: true,
      describe: async () => "Should not be stored.",
    });

    expect(result).toMatchObject({ examined: 1, filled: 1, remaining: 1 });
    const [row] = await sql`SELECT description FROM job WHERE id = ${ids[1]!}`;
    expect(row!.description).toBeNull();
  });
});
