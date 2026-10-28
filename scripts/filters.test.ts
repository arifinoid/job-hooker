/**
 * Guard for the URL filter state (jobs and applications).
 *
 * The pages keep their search and filters in the query string so a refresh
 * does not lose them. The parsing and the patching live in
 * `apps/web/src/lib/filters.ts`, a module with no React and no router in it,
 * which is what lets CI cover it here (the web app has no DOM test
 * environment).
 */
import { describe, expect, it } from "bun:test";
import {
  APPLICATION_PARAMS,
  JOB_PARAMS,
  hasJobsFilters,
  patchApplicationFilters,
  patchJobsFilters,
  readApplicationFilters,
  readJobsFilters,
} from "../apps/web/src/lib/filters.ts";

const SENIORITY = ["junior", "mid", "senior"] as const;
const STATUS = ["found", "applied", "rejected"] as const;

const params = (query: string) => new URLSearchParams(query);

describe("readJobsFilters", () => {
  it("reads every key", () => {
    const filters = readJobsFilters(
      params("q=backend%20engineer&seniority=mid&remote=1&location=Jakarta"),
      SENIORITY
    );
    expect(filters).toEqual({
      query: "backend engineer",
      seniority: "mid",
      remote: true,
      location: "Jakarta",
    });
  });

  it("defaults to an empty search", () => {
    expect(readJobsFilters(params(""), SENIORITY)).toEqual({
      query: "",
      seniority: "",
      remote: false,
      location: "",
    });
  });

  it("treats remote as a flag, not as text", () => {
    expect(readJobsFilters(params("remote=0"), SENIORITY).remote).toBe(false);
    expect(readJobsFilters(params("remote=true"), SENIORITY).remote).toBe(false);
    expect(readJobsFilters(params("remote=1"), SENIORITY).remote).toBe(true);
  });

  it("drops a seniority the UI does not know", () => {
    expect(readJobsFilters(params("seniority=wizard"), SENIORITY).seniority).toBe("");
  });

  it("keeps an unknown seniority when no list is given", () => {
    expect(readJobsFilters(params("seniority=wizard")).seniority).toBe("wizard");
  });

  it("trims the text filters", () => {
    const filters = readJobsFilters(params("q=%20%20data%20%20&location=%20%20"), SENIORITY);
    expect(filters.query).toBe("data");
    expect(filters.location).toBe("");
  });
});

describe("hasJobsFilters", () => {
  const empty = { query: "", seniority: "", remote: false, location: "" };

  it("is false for the empty search", () => {
    expect(hasJobsFilters(empty)).toBe(false);
  });

  it("is true when any single filter is set", () => {
    expect(hasJobsFilters({ ...empty, query: "go" })).toBe(true);
    expect(hasJobsFilters({ ...empty, seniority: "mid" })).toBe(true);
    expect(hasJobsFilters({ ...empty, remote: true })).toBe(true);
    expect(hasJobsFilters({ ...empty, location: "Jakarta" })).toBe(true);
  });
});

describe("patchJobsFilters", () => {
  it("writes the fields it was given and leaves the rest alone", () => {
    const next = patchJobsFilters(params("q=go&location=Jakarta"), { seniority: "senior" });
    expect(next.get(JOB_PARAMS.query)).toBe("go");
    expect(next.get(JOB_PARAMS.location)).toBe("Jakarta");
    expect(next.get(JOB_PARAMS.seniority)).toBe("senior");
  });

  it("removes a key when the value is cleared", () => {
    const next = patchJobsFilters(params("q=go&location=Jakarta"), { location: "" });
    expect(next.has(JOB_PARAMS.location)).toBe(false);
    expect(next.get(JOB_PARAMS.query)).toBe("go");
  });

  it("writes remote as 1 and removes it when unchecked", () => {
    expect(patchJobsFilters(params(""), { remote: true }).get(JOB_PARAMS.remote)).toBe("1");
    expect(patchJobsFilters(params("remote=1"), { remote: false }).has(JOB_PARAMS.remote)).toBe(
      false
    );
  });

  it("trims the text it writes", () => {
    expect(patchJobsFilters(params(""), { query: "  go  " }).get(JOB_PARAMS.query)).toBe("go");
  });

  it("does not touch the params it was handed", () => {
    const before = params("q=go");
    patchJobsFilters(before, { query: "rust" });
    expect(before.get(JOB_PARAMS.query)).toBe("go");
  });

  it("keeps query params that are not filters", () => {
    expect(patchJobsFilters(params("tab=all"), { query: "go" }).get("tab")).toBe("all");
  });
});

describe("application filters", () => {
  it("reads both keys", () => {
    expect(readApplicationFilters(params("status=applied&q=acme"), STATUS)).toEqual({
      status: "applied",
      search: "acme",
    });
  });

  it("drops a status the UI does not know", () => {
    expect(readApplicationFilters(params("status=lost"), STATUS).status).toBe("");
  });

  it("keeps an unknown status when no list is given", () => {
    expect(readApplicationFilters(params("status=lost")).status).toBe("lost");
  });

  it("patches one field at a time", () => {
    const next = patchApplicationFilters(params("status=applied&q=acme"), { search: "globex" });
    expect(next.get(APPLICATION_PARAMS.status)).toBe("applied");
    expect(next.get(APPLICATION_PARAMS.search)).toBe("globex");
  });

  it("removes a cleared field", () => {
    const next = patchApplicationFilters(params("status=applied&q=acme"), { status: "" });
    expect(next.has(APPLICATION_PARAMS.status)).toBe(false);
    expect(next.get(APPLICATION_PARAMS.search)).toBe("acme");
  });
});
