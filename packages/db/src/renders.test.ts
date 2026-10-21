import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import type { Sql } from "postgres";
import {
  connectDb,
  ensureDefaultUser,
  getCvVariantRenders,
  saveCvVariant,
  saveCvVariantRender,
  saveMasterCv,
} from "./index";

const dbDescribe = process.env.RUN_DB_TESTS === "1" ? describe : describe.skip;

dbDescribe("cv_variant render metadata", () => {
  let sql: Sql;
  let userId: string;
  let variantId: string;

  beforeAll(async () => {
    sql = await connectDb();
    userId = await ensureDefaultUser(sql, `renders-${crypto.randomUUID()}@local`);
    const master = await saveMasterCv(
      sql,
      userId,
      {
        contact: { name: "Render Test", links: [] },
        experience: [],
        education: [],
        skills: [],
        projects: [],
        certifications: [],
        meta: { parsedAt: new Date().toISOString(), parserVersion: "test", sourceKind: "json_resume" },
      },
      "json_resume",
    );
    variantId = await saveCvVariant(sql, {
      masterCvId: master.id,
      jobId: null,
      data: { contact: { name: "Render Test", links: [] } },
      factMap: {},
      diffSummary: {},
      violationLog: [],
    });
  });

  afterAll(async () => {
    if (userId) await sql`DELETE FROM app_user WHERE id = ${userId}`;
    await sql.end({ timeout: 5 });
  });

  it("stores metadata per format and keeps the other formats", async () => {
    await saveCvVariantRender(sql, variantId, "pdf", {
      format: "pdf",
      path: "./var/artifacts/test.pdf",
      size: 1234,
      createdAt: "2026-10-21T00:00:00.000Z",
      violations: [],
    });
    await saveCvVariantRender(sql, variantId, "docx", {
      format: "docx",
      path: null,
      size: 567,
      createdAt: "2026-10-21T00:01:00.000Z",
      violations: ["example violation"],
    });

    const renders = await getCvVariantRenders(sql, variantId);
    expect(renders?.pdf).toMatchObject({ format: "pdf", size: 1234, violations: [] });
    expect(renders?.docx).toMatchObject({
      format: "docx",
      path: null,
      size: 567,
      violations: ["example violation"],
    });
  });

  it("replaces metadata for the same format without deleting the other formats", async () => {
    await saveCvVariantRender(sql, variantId, "pdf", {
      format: "pdf",
      path: null,
      size: 999,
      createdAt: "2026-10-21T00:02:00.000Z",
      violations: ["new"],
    });

    const renders = await getCvVariantRenders(sql, variantId);
    expect(renders?.pdf).toMatchObject({ size: 999, path: null, violations: ["new"] });
    expect(renders?.docx).toBeDefined();
  });

  it("returns null for a variant that does not exist", async () => {
    expect(await getCvVariantRenders(sql, crypto.randomUUID())).toBeNull();
  });

  it("rejects metadata for a variant that does not exist", async () => {
    await expect(
      saveCvVariantRender(sql, crypto.randomUUID(), "txt", {
        format: "txt",
        path: null,
        size: 1,
        createdAt: new Date().toISOString(),
        violations: [],
      }),
    ).rejects.toThrow("cv_variant not found");
  });
});
