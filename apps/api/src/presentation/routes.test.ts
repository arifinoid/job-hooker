import { describe, expect, it } from "bun:test";
import { outcomeSchema } from "./routes";

describe("outcomeSchema", () => {
  it("menerima outcome tanpa applicationId karena ID diambil dari path", () => {
    const parsed = outcomeSchema.safeParse({ kind: "rejected" });
    expect(parsed.success).toBe(true);
  });

  it("tetap menerima applicationId untuk kompatibilitas body lama", () => {
    const parsed = outcomeSchema.safeParse({
      applicationId: "be0accf6-6193-4831-af2b-d9dc0b29653b",
      kind: "rejected",
    });
    expect(parsed.success).toBe(true);
  });

  it("menolak kind yang tidak dikenal", () => {
    const parsed = outcomeSchema.safeParse({ kind: "nope" });
    expect(parsed.success).toBe(false);
  });

  it("menolak applicationId yang bukan UUID", () => {
    const parsed = outcomeSchema.safeParse({ applicationId: "abc", kind: "rejected" });
    expect(parsed.success).toBe(false);
  });
});
