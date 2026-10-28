import { describe, expect, it } from "bun:test";
import { cvPatchSchema, outcomeSchema, searchSchema, trackListSchema } from "./routes";

describe("outcomeSchema", () => {
  it("accepts an outcome without applicationId because the ID comes from the path", () => {
    const parsed = outcomeSchema.safeParse({ kind: "rejected" });
    expect(parsed.success).toBe(true);
  });

  it("still accepts applicationId for backward-compatible bodies", () => {
    const parsed = outcomeSchema.safeParse({
      applicationId: "be0accf6-6193-4831-af2b-d9dc0b29653b",
      kind: "rejected",
    });
    expect(parsed.success).toBe(true);
  });

  it("rejects an unknown kind", () => {
    const parsed = outcomeSchema.safeParse({ kind: "nope" });
    expect(parsed.success).toBe(false);
  });

  it("rejects an applicationId that is not a UUID", () => {
    const parsed = outcomeSchema.safeParse({ applicationId: "abc", kind: "rejected" });
    expect(parsed.success).toBe(false);
  });
});

describe("trackListSchema", () => {
  it("accepts a keyset cursor", () => {
    const parsed = trackListSchema.parse({ limit: "10", cursor: "eyJ1IjoieCJ9" });
    expect(parsed.limit).toBe(10);
    expect(parsed.cursor).toBe("eyJ1IjoieCJ9");
  });

  it("rejects an empty cursor instead of paging from the start silently", () => {
    expect(trackListSchema.safeParse({ cursor: "" }).success).toBe(false);
  });

  it("rejects a page size above the cap", () => {
    expect(trackListSchema.safeParse({ limit: "500" }).success).toBe(false);
  });
});

describe("searchSchema", () => {
  it("accepts a keyset cursor", () => {
    const parsed = searchSchema.parse({ query: "engineer", limit: "10", cursor: "abc123" });
    expect(parsed.cursor).toBe("abc123");
    expect(parsed.limit).toBe(10);
  });

  it("rejects an empty cursor instead of paging from the start silently", () => {
    expect(searchSchema.safeParse({ cursor: "" }).success).toBe(false);
  });
});

describe("cvPatchSchema", () => {
  it("accepts a partial contact and summary patch", () => {
    const parsed = cvPatchSchema.safeParse({
      contact: { name: "Budi Santoso" },
      summary: "Senior backend engineer",
    });
    expect(parsed.success).toBe(true);
  });

  it("rejects an empty patch", () => {
    expect(cvPatchSchema.safeParse({}).success).toBe(false);
  });

  it("rejects an invalid email", () => {
    expect(cvPatchSchema.safeParse({ contact: { email: "bukan-email" } }).success).toBe(false);
  });

  it("rejects an unknown CV field", () => {
    expect(cvPatchSchema.safeParse({ salary: 1000 }).success).toBe(false);
  });
});
