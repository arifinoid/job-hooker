import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import type { Sql } from "postgres";
import { connectDb, getRolePlaybook, listRolePlaybooks, saveRolePlaybook } from "./index";

const dbDescribe = process.env.RUN_DB_TESTS === "1" ? describe : describe.skip;

dbDescribe("role playbook repository", () => {
  let sql: Sql;

  beforeAll(async () => {
    sql = await connectDb();
  });

  afterAll(async () => {
    await sql`DELETE FROM role_playbook WHERE role_family LIKE 'test-%'`;
    await sql.end({ timeout: 5 });
  });

  it("stores a playbook and reads it back by role family", async () => {
    await saveRolePlaybook(sql, {
      roleFamily: "test-playbook",
      taxonomyRef: "O*NET SOC 15-1252.00",
      keywords: [
        { term: "api design", weight: 3, kind: "must" },
        { term: "redis", weight: 1.5, kind: "nice" },
      ],
      corpusSize: 0,
    });

    const stored = await getRolePlaybook(sql, "test-playbook");
    expect(stored).toMatchObject({ roleFamily: "test-playbook", corpusSize: 0 });
    expect(stored?.keywords).toEqual([
      { term: "api design", weight: 3, kind: "must" },
      { term: "redis", weight: 1.5, kind: "nice" },
    ]);
    expect(stored?.taxonomyRef).toBe("O*NET SOC 15-1252.00");
  });

  it("updates the keywords of an existing role family", async () => {
    await saveRolePlaybook(sql, {
      roleFamily: "test-playbook",
      taxonomyRef: null,
      keywords: [{ term: "sql", weight: 3, kind: "must" }],
      corpusSize: 12,
    });

    const stored = await getRolePlaybook(sql, "test-playbook");
    expect(stored?.keywords).toHaveLength(1);
    expect(stored?.corpusSize).toBe(12);
  });

  it("lists stored playbooks and returns null for an unknown family", async () => {
    const all = await listRolePlaybooks(sql);
    expect(all.some((p) => p.roleFamily === "test-playbook")).toBe(true);
    expect(await getRolePlaybook(sql, "test-unknown-role")).toBeNull();
  });
});
