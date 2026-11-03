/**
 * The pure half of `cli blocked` (apps/cli/src/blocked.ts).
 *
 * The command itself needs a database and a terminal; the numbers, the
 * toggling and the "covered by a blocked domain" rule do not, so they are
 * checked here.
 */
import { describe, expect, it } from "bun:test";
import {
  buildPickList,
  formatHostLine,
  isHostBlocked,
  parseSelection,
  toggleHosts,
} from "../apps/cli/src/blocked.ts";

describe("parseSelection", () => {
  it("reads single numbers, lists and ranges", () => {
    expect(parseSelection("1,3-5", 6)).toEqual([1, 3, 4, 5]);
    expect(parseSelection("2 4", 6)).toEqual([2, 4]);
    expect(parseSelection(" 1 , 2 ", 6)).toEqual([1, 2]);
  });

  it("accepts a range written backwards", () => {
    expect(parseSelection("5-3", 6)).toEqual([3, 4, 5]);
  });

  it("drops what is not a number in range instead of failing the line", () => {
    expect(parseSelection("0,99,abc,2", 6)).toEqual([2]);
    expect(parseSelection("", 6)).toEqual([]);
    expect(parseSelection("1.5", 6)).toEqual([]);
  });

  it("counts a repeated number once", () => {
    expect(parseSelection("2,2,2-2", 6)).toEqual([2]);
  });
});

describe("toggleHosts", () => {
  it("adds a host that was not blocked", () => {
    expect(toggleHosts([], ["lemon.io", "toptal.com"], [1])).toEqual(["lemon.io"]);
  });

  it("removes a host that was blocked", () => {
    expect(toggleHosts(["lemon.io", "toptal.com"], ["lemon.io", "toptal.com"], [1])).toEqual([
      "toptal.com",
    ]);
  });

  it("ignores a position that is not in the list", () => {
    expect(toggleHosts(["lemon.io"], ["lemon.io"], [9])).toEqual(["lemon.io"]);
  });

  it("returns the list sorted, whatever order the numbers came in", () => {
    expect(toggleHosts([], ["zeta.io", "alpha.io", "mid.io"], [3, 1, 2])).toEqual([
      "alpha.io",
      "mid.io",
      "zeta.io",
    ]);
  });
});

describe("isHostBlocked", () => {
  it("matches the domain and its subdomains", () => {
    expect(isHostBlocked("lemon.io", ["lemon.io"])).toBe(true);
    expect(isHostBlocked("app.lemon.io", ["lemon.io"])).toBe(true);
  });

  it("does not match a domain that merely ends with the same letters", () => {
    expect(isHostBlocked("notlemon.io", ["lemon.io"])).toBe(false);
    expect(isHostBlocked("lemon.io.evil.com", ["lemon.io"])).toBe(false);
  });
});

describe("buildPickList", () => {
  const rows = [
    { host: "remoteok.com", jobs: 300 },
    { host: "remotive.com", jobs: 120 },
    { host: "boards.greenhouse.io", jobs: 40 },
  ];

  it("puts the busiest hosts first and respects the limit", () => {
    expect(buildPickList(rows, [], 2).map((row) => row.host)).toEqual(["remoteok.com", "remotive.com"]);
  });

  it("keeps a blocked domain that has no posting left, so it can be unblocked", () => {
    const list = buildPickList(rows, ["lemon.io"], 3);
    expect(list.map((row) => row.host)).toContain("lemon.io");
    expect(list.find((row) => row.host === "lemon.io")?.jobs).toBe(0);
  });

  it("does not add a blocked domain that is already covered by a listed host", () => {
    const list = buildPickList(rows, ["greenhouse.io"], 3);
    expect(list.map((row) => row.host)).toEqual([
      "remoteok.com",
      "remotive.com",
      "boards.greenhouse.io",
    ]);
  });
});

describe("formatHostLine", () => {
  it("shows a checked box for a blocked host and the number to type", () => {
    expect(formatHostLine({ host: "lemon.io", jobs: 12 }, 1, true)).toContain("[x]  1. lemon.io");
    expect(formatHostLine({ host: "lemon.io", jobs: 12 }, 1, false)).toContain("[ ]  1. lemon.io");
    expect(formatHostLine({ host: "lemon.io", jobs: 12 }, 1, true)).toContain("12 postings");
  });
});
