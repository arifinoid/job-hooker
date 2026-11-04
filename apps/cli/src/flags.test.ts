import { describe, expect, it } from "bun:test";
import { intFlag, parseArgs, remoteOnly, searchQuery } from "./flags.ts";

describe("parseArgs", () => {
  it("reads --key=value, --key value and a bare --flag", () => {
    const { command, flags, positional } = parseArgs([
      "search",
      "backend",
      "--limit=50",
      "--location",
      "Berlin",
      "--remote",
    ]);

    expect(command).toBe("search");
    expect(flags).toEqual({ limit: "50", location: "Berlin", remote: true });
    expect(positional).toEqual(["backend"]);
  });

  it("treats a flag followed by another flag as boolean", () => {
    expect(parseArgs(["list", "--remote", "--json"]).flags).toEqual({ remote: true, json: true });
  });

  it("defaults the command to help", () => {
    expect(parseArgs([]).command).toBe("help");
  });
});

describe("intFlag", () => {
  it("returns undefined when the flag is absent", () => {
    expect(intFlag({}, "limit")).toBeUndefined();
  });

  it("floors a decimal", () => {
    expect(intFlag({ limit: "3.9" }, "limit")).toBe(3);
  });

  it("rejects a bare flag instead of reading it as 1", () => {
    // Number(true) is 1, so the old code silently returned one row.
    expect(() => intFlag({ limit: true }, "limit")).toThrow("--limit needs a number");
  });

  it("rejects text and non-positive numbers instead of producing NaN", () => {
    expect(() => intFlag({ limit: "abc" }, "limit")).toThrow("--limit needs a positive number, got: abc");
    expect(() => intFlag({ limit: "0" }, "limit")).toThrow("positive number");
    expect(() => intFlag({ limit: "-5" }, "limit")).toThrow("positive number");
  });
});

describe("searchQuery", () => {
  it("joins every positional word into one query", () => {
    // Reading only positional[0] searched for "backend" and dropped "engineer".
    expect(searchQuery(["backend", "engineer"], {})).toBe("backend engineer");
  });

  it("falls back to --query and trims it", () => {
    expect(searchQuery([], { query: "  data engineer " })).toBe("data engineer");
  });

  it("prefers the positional words over the flag", () => {
    expect(searchQuery(["backend"], { query: "data" })).toBe("backend");
  });

  it("returns undefined when there is nothing to search for", () => {
    expect(searchQuery([], {})).toBeUndefined();
    expect(searchQuery([], { query: "   " })).toBeUndefined();
  });
});

describe("remoteOnly", () => {
  it("is undefined when --remote is absent, so nothing is filtered", () => {
    // false used to be passed through, which hid every remote posting.
    expect(remoteOnly({})).toBeUndefined();
    expect(remoteOnly({ location: "Berlin" })).toBeUndefined();
  });

  it("is true when --remote is given", () => {
    expect(remoteOnly({ remote: true })).toBe(true);
  });
});