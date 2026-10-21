import { describe, expect, it } from "bun:test";
import { cvPatchSchema, outcomeSchema } from "./routes";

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
