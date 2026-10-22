/**
 * The data of the user: the export and the deletion (JH-048).
 *
 * Two rights are tested here: the user gets a copy of everything the
 * database holds about them, and they can make it disappear.
 */
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import type { Sql } from "postgres";
import { connectDb, ensureDefaultUser, saveMasterCv } from "./index";
import { deleteUserData, exportUserData } from "./privacy";

const dbDescribe = process.env.RUN_DB_TESTS === "1" ? describe : describe.skip;

const CV = {
  contact: { name: "Dev Example", email: "dev@example.com", links: [] },
  summary: "Backend engineer with TypeScript experience.",
  experience: [],
  education: [],
  skills: ["TypeScript"],
  projects: [],
  certifications: [],
  meta: { parsedAt: "2026-01-01T00:00:00.000Z", parserVersion: "test", sourceKind: "json_resume" },
};

interface Fixture {
  userId: string;
  masterId: string;
  jobId: string;
  applicationId: string;
}

dbDescribe("the data of the user", () => {
  let sql: Sql;
  const runId = crypto.randomUUID();
  const fixtures: Fixture[] = [];

  beforeAll(async () => {
    sql = await connectDb();

    for (const label of ["one", "two"]) {
      const userId = await ensureDefaultUser(sql, `privacy-${label}-${runId}@local`);
      const saved = await saveMasterCv(sql, userId, CV, "json_resume", {
        facts: [
          {
            kind: "skill",
            text: `TypeScript ${label}`,
            entities: ["TypeScript"],
            numbers: [],
            provenance: { source: "test" },
          },
        ],
      });

      const job = await sql`
        INSERT INTO job (title, title_norm, description, description_hash, dedupe_key)
        VALUES (${`Privacy ${label}`}, ${`privacy ${label}`}, ${`${label} description`},
                ${`hash-privacy-${label}-${runId}`}, ${`privacy-${label}-${runId}`})
        RETURNING id`;
      const jobId = job[0]!.id as string;

      const variant = await sql`
        INSERT INTO cv_variant (master_cv_id, job_id, template, data)
        VALUES (${saved.id}, ${jobId}, 'ats-classic', ${sql.json({ skills: [label] })})
        RETURNING id`;

      const match = await sql`
        INSERT INTO match (job_id, master_cv_id, score, subscores, reasons, model)
        VALUES (${jobId}, ${saved.id}, 72, ${sql.json({ skill: 0.7 })}, ${sql.json([])},
                'deterministic-v1')
        RETURNING id`;

      const application = await sql`
        INSERT INTO application (job_id, match_id, cv_variant_id, status, channel, applied_at)
        VALUES (${jobId}, ${match[0]!.id}, ${variant[0]!.id}, 'applied', 'url', now())
        RETURNING id`;

      await sql`
        INSERT INTO outcome_event (application_id, kind, raw)
        VALUES (${application[0]!.id}, 'replied', ${sql.json({})})`;

      fixtures.push({
        userId,
        masterId: saved.id,
        jobId,
        applicationId: application[0]!.id as string,
      });
    }
  });

  afterAll(async () => {
    for (const fixture of fixtures) {
      await sql`DELETE FROM app_user WHERE id = ${fixture.userId}`;
      await sql`DELETE FROM job WHERE id = ${fixture.jobId}`;
    }
    await sql.end({ timeout: 5 });
  });

  it("exports everything the database holds about the user", async () => {
    const first = fixtures[0]!;
    const export_ = await exportUserData(sql, first.userId);

    expect(export_.user.id).toBe(first.userId);
    expect(export_.user.email).toContain("privacy-one");
    expect(export_.masterCvs.length).toBe(1);
    expect(export_.masterCvs[0]!.data).toMatchObject({
      skills: ["TypeScript"],
    });
    expect(export_.facts.length).toBe(1);
    expect(export_.facts[0]!.text).toContain("TypeScript one");
    expect(export_.variants.length).toBe(1);
    expect(export_.matches.length).toBe(1);
    expect(export_.matches[0]!.score).toBe(72);
    expect(export_.applications.length).toBe(1);
    expect(export_.applications[0]!.id).toBe(first.applicationId);
    expect(export_.applications[0]!.jobTitle).toBe("Privacy one");
    expect(export_.outcomes.length).toBe(1);
    expect(export_.outcomes[0]!.kind).toBe("replied");
  });

  it("does not export the data of somebody else", async () => {
    const first = fixtures[0]!;
    const second = fixtures[1]!;
    const export_ = await exportUserData(sql, first.userId);

    const json = JSON.stringify(export_);
    expect(json).not.toContain("Privacy two");
    expect(json).not.toContain("TypeScript two");
    expect(json).not.toContain(second.jobId);
  });

  it("deletes the personal data and keeps the account", async () => {
    const first = fixtures[0]!;
    const result = await deleteUserData(sql, first.userId);

    expect(result.accountDeleted).toBe(false);
    expect(result.tables["master_cv"]).toBe(1);
    expect(result.tables["application"]).toBe(1);
    expect(result.tables["outcome_event"]).toBe(1);

    const masters = await sql`SELECT id FROM master_cv WHERE id = ${first.masterId}`;
    expect(masters.length).toBe(0);
    const facts = await sql`SELECT id FROM cv_fact WHERE master_cv_id = ${first.masterId}`;
    expect(facts.length).toBe(0);
    const applications = await sql`SELECT id FROM application WHERE id = ${first.applicationId}`;
    expect(applications.length).toBe(0);
    const outcomes = await sql`SELECT id FROM outcome_event WHERE application_id = ${first.applicationId}`;
    expect(outcomes.length).toBe(0);

    // The account itself is still there.
    const users = await sql`SELECT id FROM app_user WHERE id = ${first.userId}`;
    expect(users.length).toBe(1);
  });

  it("leaves the data of somebody else alone", async () => {
    const second = fixtures[1]!;
    const masters = await sql`SELECT id FROM master_cv WHERE user_id = ${second.userId}`;
    expect(masters.length).toBe(1);
    const applications = await sql`SELECT id FROM application WHERE id = ${second.applicationId}`;
    expect(applications.length).toBe(1);
  });

  it("deletes the account as well when asked", async () => {
    const second = fixtures[1]!;
    const result = await deleteUserData(sql, second.userId, { account: true });

    expect(result.accountDeleted).toBe(true);
    expect(result.tables["app_user"]).toBe(1);

    const users = await sql`SELECT id FROM app_user WHERE id = ${second.userId}`;
    expect(users.length).toBe(0);
    const masters = await sql`SELECT id FROM master_cv WHERE user_id = ${second.userId}`;
    expect(masters.length).toBe(0);
    const applications = await sql`SELECT id FROM application WHERE id = ${second.applicationId}`;
    expect(applications.length).toBe(0);
  });
});
