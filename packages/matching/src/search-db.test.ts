import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import type { Sql } from "@jh/db";
import { connectDb } from "@jh/db";
import { decodeSearchCursor, searchJobsPage } from "./index.ts";

const dbDescribe = process.env.RUN_DB_TESTS === "1" ? describe : describe.skip;

/** A job row plus the source row that carries its link. */
async function insertJob(
  sql: Sql,
  companyId: string,
  title: string,
  url: string,
  source: string,
): Promise<string> {
  const rows = await sql`
    INSERT INTO job (company_id, title, title_norm, description, description_hash, dedupe_key, is_active)
    VALUES (
      ${companyId}, ${title}, ${title.toLowerCase()}, ${`${title} description`},
      ${crypto.randomUUID()}, ${crypto.randomUUID()}, true
    )
    RETURNING id`;
  const jobId = rows[0]!.id as string;
  await sql`
    INSERT INTO job_source (job_id, source, source_job_id, url)
    VALUES (${jobId}, ${source}, ${crypto.randomUUID()}, ${url})`;
  return jobId;
}

dbDescribe("searchJobsPage blocked portals", () => {
  let sql: Sql;
  let companyId: string;
  let token: string;
  const jobIds: string[] = [];

  beforeAll(async () => {
    sql = await connectDb();
    // A token nothing else in the database contains, so the search only sees
    // the rows this test inserts.
    token = `zq${crypto.randomUUID().replace(/-/g, "").slice(0, 10)}`;
    const companies = await sql`
      INSERT INTO company (name, name_norm)
      VALUES (${`Blocklist ${token}`}, ${`blocklist-${token}`})
      RETURNING id`;
    companyId = companies[0]!.id as string;

    jobIds.push(
      await insertJob(
        sql,
        companyId,
        `Remotive role ${token}`,
        "https://remotive.com/remote-jobs/engineering/1",
        "remotive",
      ),
      await insertJob(
        sql,
        companyId,
        `Greenhouse role ${token}`,
        "https://boards.greenhouse.io/acme/jobs/1?ref=remotive.com",
        "greenhouse",
      ),
      await insertJob(
        sql,
        companyId,
        `Lemon role ${token}`,
        "https://app.lemon.io/jobs/2",
        "remoteok",
      ),
    );
  });

  afterAll(async () => {
    for (const id of jobIds) await sql`DELETE FROM job WHERE id = ${id}`;
    if (companyId) await sql`DELETE FROM company WHERE id = ${companyId}`;
    if (sql) await sql.end({ timeout: 5 });
  });

  it("hides the postings that link to a blocked portal", async () => {
    const all = await searchJobsPage(sql, { query: token, limit: 20, queryEmbedding: null });
    expect(all.items.length).toBe(3);

    const blocked = await searchJobsPage(sql, {
      query: token,
      limit: 20,
      queryEmbedding: null,
      blockedDomains: ["remotive.com"],
    });
    expect(blocked.items.length).toBe(2);
    expect(blocked.items.some((item) => item.url?.includes("remotive.com/remote-jobs"))).toBe(
      false,
    );
  });

  it("blocks a subdomain of a blocked portal", async () => {
    const blocked = await searchJobsPage(sql, {
      query: token,
      limit: 20,
      queryEmbedding: null,
      blockedDomains: ["lemon.io"],
    });
    expect(blocked.items.map((item) => item.title)).not.toContain(`Lemon role ${token}`);
  });

  it("does not block a link that only mentions the portal in its query", async () => {
    const blocked = await searchJobsPage(sql, {
      query: token,
      limit: 20,
      queryEmbedding: null,
      blockedDomains: ["remotive.com"],
    });
    expect(blocked.items.map((item) => item.title)).toContain(`Greenhouse role ${token}`);
  });

  it("blocks nothing when the list is empty", async () => {
    const all = await searchJobsPage(sql, {
      query: token,
      limit: 20,
      queryEmbedding: null,
      blockedDomains: [],
    });
    expect(all.items.length).toBe(3);
  });
});

dbDescribe("searchJobsPage keyset", () => {
  let sql: Sql;

  beforeAll(async () => {
    sql = await connectDb();
  });

  afterAll(async () => {
    if (sql) await sql.end({ timeout: 5 });
  });

  it("walks the result set without repeating a row", async () => {
    const first = await searchJobsPage(sql, { query: "engineer", limit: 5, queryEmbedding: null });
    if (first.items.length === 0) return; // empty database: nothing to page through

    const second = first.nextCursor
      ? await searchJobsPage(sql, {
          query: "engineer",
          limit: 5,
          queryEmbedding: null,
          cursor: decodeSearchCursor(first.nextCursor) ?? undefined,
        })
      : { items: [], nextCursor: null };

    const firstIds = first.items.map((item) => item.jobId);
    const secondIds = second.items.map((item) => item.jobId);
    expect(firstIds.filter((id) => secondIds.includes(id))).toEqual([]);
    expect(new Set(firstIds).size).toBe(firstIds.length);
  });

  it("returns the same first page for the same query", async () => {
    const a = await searchJobsPage(sql, { query: "engineer", limit: 5, queryEmbedding: null });
    const b = await searchJobsPage(sql, { query: "engineer", limit: 5, queryEmbedding: null });
    expect(b.items.map((i) => i.jobId)).toEqual(a.items.map((i) => i.jobId));
  });
});

dbDescribe("searchJobsPage ranking with partial embeddings", () => {
  let sql: Sql;
  let companyId: string;
  let token: string;
  let strongId: string;
  const jobIds: string[] = [];
  const DIMENSIONS = 768;

  /** A unit vector whose cosine with the query below is exactly `cosine`. */
  function vectorAt(cosine: number): string {
    const values = new Array(DIMENSIONS).fill(0);
    values[0] = cosine;
    values[1] = Math.sqrt(1 - cosine * cosine);
    return `[${values.join(",")}]`;
  }

  beforeAll(async () => {
    sql = await connectDb();
    token = `zq${crypto.randomUUID().replace(/-/g, "").slice(0, 10)}`;
    const companies = await sql`
      INSERT INTO company (name, name_norm)
      VALUES (${`Ranking ${token}`}, ${`ranking-${token}`})
      RETURNING id`;
    companyId = companies[0]!.id as string;

    // The best lexical match has no embedding; the weaker ones do, with a
    // mediocre 0.5 cosine. Before the scales were normalised the weak ones won
    // on the 0.7 similarity term alone.
    strongId = await insertJob(
      sql,
      companyId,
      `${token} ${token} ${token}`,
      "https://boards.greenhouse.io/acme/jobs/2",
      "greenhouse",
    );
    jobIds.push(strongId);

    for (const index of [1, 2, 3]) {
      const weakId = await insertJob(
        sql,
        companyId,
        `Weak role ${index} ${token}`,
        `https://www.linkedin.com/jobs/view/${index}`,
        "linkedin",
      );
      jobIds.push(weakId);
      await sql`
        INSERT INTO job_embedding (job_id, model, vector)
        VALUES (${weakId}, 'test', ${vectorAt(0.5)}::vector)`;
    }
  });

  afterAll(async () => {
    for (const id of jobIds) await sql`DELETE FROM job WHERE id = ${id}`;
    if (companyId) await sql`DELETE FROM company WHERE id = ${companyId}`;
    if (sql) await sql.end({ timeout: 5 });
  });

  it("does not sink a posting just because it has no embedding yet", async () => {
    const queryEmbedding = new Array(DIMENSIONS).fill(0);
    queryEmbedding[0] = 1;

    const page = await searchJobsPage(sql, { query: token, limit: 10, queryEmbedding });

    expect(page.items).toHaveLength(4);
    expect(page.items[0]!.jobId).toBe(strongId);
  });
});

dbDescribe("searchJobsPage ranking with a long description", () => {
  let sql: Sql;
  let companyId: string;
  let token: string;
  let titleMatchId: string;
  const jobIds: string[] = [];

  /** A posting with the description the test needs, plus its link row. */
  async function insert(title: string, description: string, url: string) {
    const rows = await sql`
      INSERT INTO job (company_id, title, title_norm, description, description_hash, dedupe_key, is_active)
      VALUES (${companyId}, ${title}, ${title.toLowerCase()}, ${description},
              ${crypto.randomUUID()}, ${crypto.randomUUID()}, true)
      RETURNING id`;
    const jobId = rows[0]!.id as string;
    await sql`
      INSERT INTO job_source (job_id, source, source_job_id, url)
      VALUES (${jobId}, 'greenhouse', ${crypto.randomUUID()}, ${url})`;
    jobIds.push(jobId);
    return jobId;
  }

  beforeAll(async () => {
    sql = await connectDb();
    token = `zq${crypto.randomUUID().replace(/-/g, "").slice(0, 10)}`;
    const companies = await sql`
      INSERT INTO company (name, name_norm)
      VALUES (${`Long ${token}`}, ${`long-${token}`})
      RETURNING id`;
    companyId = companies[0]!.id as string;

    // The posting that names the role in its title carries a 12,000 character
    // description, the way an ATS board publishes one. ts_rank_cd divides by
    // document length, so on the body alone the short posting below wins.
    const filler = "we build reliable distributed systems for our customers ";
    titleMatchId = await insert(
      `${token} Engineer`,
      filler.repeat(Math.ceil(12_000 / filler.length)),
      "https://boards.greenhouse.io/acme/jobs/77",
    );

    await insert(
      "Platform Specialist",
      `${token} in one short line.`,
      "https://boards.greenhouse.io/acme/jobs/78",
    );
  });

  afterAll(async () => {
    for (const id of jobIds) await sql`DELETE FROM job WHERE id = ${id}`;
    if (companyId) await sql`DELETE FROM company WHERE id = ${companyId}`;
    if (sql) await sql.end({ timeout: 5 });
  });

  it("ranks the posting that names the role in its title above a shorter body match", async () => {
    const page = await searchJobsPage(sql, { query: token, limit: 10, queryEmbedding: null });

    expect(page.items).toHaveLength(2);
    expect(page.items[0]!.jobId).toBe(titleMatchId);
  });
});
