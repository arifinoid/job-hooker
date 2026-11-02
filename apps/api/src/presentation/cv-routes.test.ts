import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import type { Sql } from "@jh/db";
import { ensureDefaultUser, listMasterCvVersions } from "@jh/db";
import app from "./routes";
import { closeSql, getSql } from "../infrastructure/db";

const dbDescribe = process.env.RUN_DB_TESTS === "1" ? describe : describe.skip;
const auth = { Authorization: "Bearer test-token" };

const resume = {
  basics: {
    name: "Route Test",
    email: "route.test@example.com",
    summary: "Backend engineer",
    profiles: [{ url: "https://github.com/route-test" }],
  },
  work: [
    {
      name: "Acme",
      position: "Engineer",
      startDate: "2020-01",
      highlights: ["Built API", "Cut latency 40%"],
    },
  ],
  skills: [{ name: "TypeScript", keywords: ["TypeScript", "Postgres"] }],
};

dbDescribe("CV API routes", () => {
  let sql: Sql;
  let userId: string;
  let beforeIds: Set<string>;
  let beforeCurrent: string | null;

  beforeAll(async () => {
    sql = getSql();
    userId = await ensureDefaultUser(sql);
    const versions = await listMasterCvVersions(sql, userId);
    beforeIds = new Set(versions.map((version) => version.id));
    beforeCurrent = versions.find((version) => version.isCurrent)?.id ?? null;
  });

  afterAll(async () => {
    if (sql) {
      const versions = await listMasterCvVersions(sql, userId);
      for (const version of versions) {
        if (!beforeIds.has(version.id)) {
          await sql`DELETE FROM master_cv WHERE id = ${version.id}`;
        }
      }
      if (beforeCurrent) {
        await sql`UPDATE master_cv SET is_current = true WHERE id = ${beforeCurrent}`;
      }
    }
    await closeSql();
  });

  it("upload, read, edit, and activate versions over HTTP", async () => {
    const form = new FormData();
    form.append(
      "file",
      new File([JSON.stringify(resume)], "resume.json", { type: "application/json" })
    );
    const uploadRes = await app.request("/api/cv", {
      method: "POST",
      headers: auth,
      body: form,
    });
    expect(uploadRes.status).toBe(201);
    const upload = (await uploadRes.json()) as {
      data: { id: string; version: number; warnings: string[] };
    };
    expect(upload.data.version).toBeGreaterThan(0);
    expect(upload.data.warnings).toEqual([]);

    const summaryRes = await app.request("/api/cv", { headers: auth });
    expect(summaryRes.status).toBe(200);
    const summary = (await summaryRes.json()) as {
      data: { version: number; name: string; facts: number };
    };
    expect(summary.data).toMatchObject({ version: upload.data.version, name: "Route Test" });
    expect(summary.data.facts).toBeGreaterThan(0);

    const detailRes = await app.request("/api/cv/current", { headers: auth });
    expect(detailRes.status).toBe(200);
    const detail = (await detailRes.json()) as {
      data: { data: { contact: { name: string }; skills: string[] } };
    };
    expect(detail.data.data.contact.name).toBe("Route Test");
    expect(detail.data.data.skills).toContain("TypeScript");

    const editRes = await app.request("/api/cv/current", {
      method: "PUT",
      headers: { ...auth, "Content-Type": "application/json" },
      body: JSON.stringify({
        contact: { name: "Route Test Edited", location: "Jakarta, Indonesia" },
        summary: "Senior backend engineer",
      }),
    });
    expect(editRes.status).toBe(201);
    const edited = (await editRes.json()) as {
      data: { version: number; data: { contact: { name: string; location?: string } }; facts: number };
    };
    expect(edited.data.version).toBe(upload.data.version + 1);
    expect(edited.data.data.contact.name).toBe("Route Test Edited");
    // The autofill reads this for "Location (City)", so the edit has to keep it.
    expect(edited.data.data.contact.location).toBe("Jakarta, Indonesia");

    const versionsRes = await app.request("/api/cv/versions", { headers: auth });
    expect(versionsRes.status).toBe(200);
    const versions = (await versionsRes.json()) as {
      data: { id: string; version: number; isCurrent: boolean; facts: number }[];
    };
    const current = versions.data.filter((version) => version.isCurrent);
    expect(current).toHaveLength(1);
    expect(current[0]!.version).toBe(edited.data.version);
    expect(current[0]!.facts).toBe(edited.data.facts);

    const activateRes = await app.request(`/api/cv/${upload.data.id}/activate`, {
      method: "POST",
      headers: auth,
    });
    expect(activateRes.status).toBe(200);
    const afterActivate = (await (await app.request("/api/cv/versions", { headers: auth })).json()) as {
      data: { id: string; isCurrent: boolean }[];
    };
    expect(afterActivate.data.filter((version) => version.isCurrent)).toHaveLength(1);
    expect(afterActivate.data.find((version) => version.isCurrent)?.id).toBe(upload.data.id);
  });

  it("rejects upload without a file and empty edits", async () => {
    const emptyUpload = await app.request("/api/cv", {
      method: "POST",
      headers: auth,
      body: new FormData(),
    });
    expect(emptyUpload.status).toBe(400);

    const emptyEdit = await app.request("/api/cv/current", {
      method: "PUT",
      headers: { ...auth, "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(emptyEdit.status).toBe(400);

    const malformed = await app.request("/api/cv", {
      method: "POST",
      headers: { ...auth, "Content-Type": "multipart/form-data" },
      body: "bukan-form",
    });
    expect(malformed.status).toBe(400);
  });

  it("rejects mutations without a token or with a wrong token", async () => {
    const previousDisabled = process.env.AUTH_DISABLED;
    const previousToken = process.env.API_TOKEN;
    process.env.AUTH_DISABLED = "0";
    process.env.API_TOKEN = "test-token";

    try {
      const missing = await app.request("/api/cv", {
        method: "POST",
        body: new FormData(),
      });
      expect(missing.status).toBe(401);

      const invalid = await app.request("/api/cv", {
        method: "POST",
        headers: { Authorization: "Bearer wrong-token" },
        body: new FormData(),
      });
      expect(invalid.status).toBe(403);
    } finally {
      process.env.AUTH_DISABLED = previousDisabled;
      process.env.API_TOKEN = previousToken;
    }
  });

  it("rejects mutations when the API is not configured", async () => {
    const previousDisabled = process.env.AUTH_DISABLED;
    const previousToken = process.env.API_TOKEN;
    process.env.AUTH_DISABLED = "0";
    delete process.env.API_TOKEN;

    try {
      const response = await app.request("/api/cv", {
        method: "POST",
        body: new FormData(),
      });
      expect(response.status).toBe(503);
    } finally {
      process.env.AUTH_DISABLED = previousDisabled;
      if (previousToken === undefined) delete process.env.API_TOKEN;
      else process.env.API_TOKEN = previousToken;
    }
  });

  it("only sends CORS headers for registered origins", async () => {
    const allowed = await app.request("/api/health", {
      headers: { Origin: "https://allowed.example" },
    });
    expect(allowed.headers.get("access-control-allow-origin")).toBe(
      "https://allowed.example"
    );

    const denied = await app.request("/api/health", {
      headers: { Origin: "https://evil.example" },
    });
    expect(denied.headers.get("access-control-allow-origin")).toBeNull();
  });
});
