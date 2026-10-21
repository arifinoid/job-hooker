import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import type { Sql } from "postgres";
import {
  activateMasterCv,
  connectDb,
  currentMasterCv,
  ensureDefaultUser,
  listMasterCvVersions,
  saveMasterCv,
} from "./index";

const dbDescribe = process.env.RUN_DB_TESTS === "1" ? describe : describe.skip;

function cv(name: string) {
  return {
    contact: { name, email: `${name.toLowerCase().replace(/\s+/g, ".")}@example.com`, links: [] },
    summary: `Profile ${name}`,
    experience: [{ company: "Acme", title: "Engineer", bullets: ["Built API"] }],
    education: [{ institution: "Univ" }],
    skills: ["TypeScript"],
    projects: [],
    certifications: [],
    meta: { parsedAt: new Date().toISOString(), parserVersion: "test", sourceKind: "json_resume" },
  };
}

dbDescribe("master CV versioning", () => {
  let sql: Sql;
  let userId: string;

  beforeAll(async () => {
    sql = await connectDb();
    userId = await ensureDefaultUser(sql, `versioning-${crypto.randomUUID()}@local`);
  });

  afterAll(async () => {
    if (userId) await sql`DELETE FROM app_user WHERE id = ${userId}`;
    await sql.end({ timeout: 5 });
  });

  it("stores an edit as a new version with only one current", async () => {
    const v1 = await saveMasterCv(sql, userId, cv("Version One"), "json_resume", {
      sourcePath: "v1.json",
      facts: [
        {
          kind: "skill",
          text: "TypeScript",
          entities: ["TypeScript"],
          numbers: [],
          provenance: { section: "skills", index: 0 },
        },
      ],
    });
    const v2 = await saveMasterCv(sql, userId, cv("Version Two"), "json_resume", {
      sourcePath: "manual-edit",
      facts: [
        {
          kind: "skill",
          text: "TypeScript",
          entities: ["TypeScript"],
          numbers: [],
          provenance: { section: "skills", index: 0 },
        },
        {
          kind: "bullet",
          text: "Profile Version Two",
          entities: [],
          numbers: [],
          provenance: { section: "summary", index: 0 },
        },
      ],
    });

    expect(v1.version).toBe(1);
    expect(v2.version).toBe(2);

    const versions = await listMasterCvVersions(sql, userId);
    expect(versions.map((v) => v.version)).toEqual([2, 1]);
    expect(versions.filter((v) => v.isCurrent)).toHaveLength(1);
    expect(versions.find((v) => v.version === 2)).toMatchObject({ isCurrent: true, facts: 2 });
    expect(versions.find((v) => v.version === 1)).toMatchObject({ isCurrent: false, facts: 1 });

    const current = await currentMasterCv(sql, userId);
    expect(current?.version).toBe(2);
    expect((current?.data as { contact: { name: string } }).contact.name).toBe("Version Two");
  });

  it("reads legacy data stored as a JSON string", async () => {
    const legacyUser = await ensureDefaultUser(sql, `legacy-${crypto.randomUUID()}@local`);
    try {
      const payload = JSON.stringify(cv("Legacy"));
      await sql`
        INSERT INTO master_cv (user_id, version, is_current, source_kind, data)
        VALUES (${legacyUser}, 1, true, 'json_resume', to_jsonb(${payload}::text))`;
      const current = await currentMasterCv(sql, legacyUser);
      expect(current?.data).toBeObject();
      expect(current?.data.contact.name).toBe("Legacy");
    } finally {
      await sql`DELETE FROM app_user WHERE id = ${legacyUser}`;
    }
  });

  it("activates an older version without deleting the newer one", async () => {
    const versions = await listMasterCvVersions(sql, userId);
    const old = versions.find((v) => v.version === 1)!;
    const activated = await activateMasterCv(sql, userId, old.id);

    expect(activated).toEqual({ id: old.id, version: 1 });
    const after = await listMasterCvVersions(sql, userId);
    expect(after).toHaveLength(2);
    expect(after.filter((v) => v.isCurrent)).toHaveLength(1);
    expect(after.find((v) => v.version === 1)?.isCurrent).toBe(true);
    expect((await currentMasterCv(sql, userId))?.version).toBe(1);
  });
});
