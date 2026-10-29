import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { FetchRequest } from "@jh/fetcher";
import type { ConnectorContext } from "./types.ts";
import {
  indeed,
  indeedHostForLocation,
  indeedJobId,
  indeedSearchUrl,
  parseIndeedDate,
  parseIndeedJobs,
  resolveIndeedHosts,
} from "./indeed.ts";

const FIXTURES = join(import.meta.dir, "fixtures");
const fixture = readFileSync(join(FIXTURES, "indeed-search.html"), "utf8");
const NOW = new Date("2026-10-22T08:00:00.000Z");

describe("indeedHostForLocation", () => {
  test("maps a location to the Indeed country host", () => {
    expect(indeedHostForLocation("Jakarta")).toBe("id.indeed.com");
    expect(indeedHostForLocation("Singapore")).toBe("sg.indeed.com");
    expect(indeedHostForLocation("Riyadh, Saudi Arabia")).toBe("sa.indeed.com");
    expect(indeedHostForLocation("Kuala Lumpur")).toBe("my.indeed.com");
  });

  test("falls back to the global host for an unknown location", () => {
    expect(indeedHostForLocation("Atlantis")).toBe("www.indeed.com");
    expect(indeedHostForLocation()).toBe("www.indeed.com");
  });
});

describe("resolveIndeedHosts", () => {
  test("uses the configured countries", () => {
    expect(resolveIndeedHosts(["id", "sg"])).toEqual(["id.indeed.com", "sg.indeed.com"]);
  });

  test("falls back to the location when no country is configured", () => {
    expect(resolveIndeedHosts(undefined, "Jakarta")).toEqual(["id.indeed.com"]);
    expect(resolveIndeedHosts([], "Jakarta")).toEqual(["id.indeed.com"]);
  });
});

describe("indeedSearchUrl", () => {
  test("uses query params, never a slug path", () => {
    const url = indeedSearchUrl({
      host: "id.indeed.com",
      keyword: "backend engineer",
      location: "Jakarta",
    });
    expect(url).toBe("https://id.indeed.com/jobs?q=backend+engineer&l=Jakarta");
    expect(url).not.toContain("/jobs/backend-engineer");
  });
});

describe("parseIndeedDate", () => {
  test("turns relative labels into dates", () => {
    expect(parseIndeedDate("Today", NOW)).toBe("2026-10-22T00:00:00.000Z");
    expect(parseIndeedDate("Just posted", NOW)).toBe("2026-10-22T00:00:00.000Z");
    expect(parseIndeedDate("2 days ago", NOW)).toBe("2026-10-20T00:00:00.000Z");
    expect(parseIndeedDate("30+ days ago", NOW)).toBe("2026-09-22T00:00:00.000Z");
    expect(parseIndeedDate("1 hour ago", NOW)).toBe("2026-10-22T00:00:00.000Z");
  });

  test("parses a month and day", () => {
    expect(parseIndeedDate("Aug 12", NOW)).toBe("2026-08-12T00:00:00.000Z");
    expect(parseIndeedDate("12 Aug 2025", NOW)).toBe("2025-08-12T00:00:00.000Z");
  });

  test("returns undefined for an unknown label", () => {
    expect(parseIndeedDate("sometime", NOW)).toBeUndefined();
    expect(parseIndeedDate(undefined, NOW)).toBeUndefined();
  });
});

describe("parseIndeedJobs", () => {
  const jobs = parseIndeedJobs(fixture, { host: "id.indeed.com", now: NOW });

  test("parses every posting of the page", () => {
    expect(jobs).toHaveLength(3);
    expect(jobs.map((job) => job.title)).toEqual([
      "Backend Engineer",
      "Senior Platform Engineer",
      "Data Analyst",
    ]);
  });

  test("reads company, location and date of a posting", () => {
    expect(jobs[0]).toMatchObject({
      source: "indeed",
      sourceJobId: "1a2b3c4d5e6f7g8h9i0j1k2l3m4n5o6p7q8",
      company: "Acme Corp",
      location: "Jakarta",
      postedAt: "2026-10-20T00:00:00.000Z",
    });
    expect(jobs[0]!.url).toBe(
      "https://id.indeed.com/viewjob?jk=1a2b3c4d5e6f7g8h9i0j1k2l3m4n5o6p7q8&vjs=1",
    );
  });

  test("does not mistake the company container for the company", () => {
    expect(jobs[1]).toMatchObject({
      company: "Globex",
      location: "Singapore",
      postedAt: "2026-09-22T00:00:00.000Z",
    });
  });

  test("parses a card whose title comes before the job link", () => {
    expect(jobs[2]).toMatchObject({
      title: "Data Analyst",
      company: "Initech",
      location: "Remote",
      postedAt: "2026-10-22T00:00:00.000Z",
    });
    expect(jobs[2]!.remote).toBe(true);
  });

  test("takes the description from the JSON-LD when the card has none", () => {
    expect(jobs[0]!.description).toContain("backend services with TypeScript");
  });

  test("keeps the description of the card when it has one", () => {
    expect(jobs[1]!.description).toContain("Kubernetes clusters");
  });

  test("returns nothing for a page without postings", () => {
    expect(parseIndeedJobs("<html><body>Just a moment...</body></html>")).toEqual([]);
  });

  test("reads the job id out of a job URL", () => {
    expect(indeedJobId("/viewjob?jk=abc123&vjs=1")).toBe("abc123");
    expect(indeedJobId("/viewjob?vjs=1")).toBeUndefined();
  });
});

describe("indeed connector", () => {
  function fakeContext(body: string, status = 200) {
    const requests: FetchRequest[] = [];
    const logs: string[] = [];
    const ctx: ConnectorContext = {
      fetch: async (req) => {
        requests.push(req);
        return { status, url: req.url, body, mode: "impersonate", elapsedMs: 1 };
      },
      log: (message) => {
        logs.push(message);
      },
      config: {},
    };
    return { ctx, requests, logs };
  }

  test("fetches with impersonation and yields the postings of the page", async () => {
    const { ctx, requests } = fakeContext(fixture);
    const connector = indeed();
    const jobs = [];
    for await (const job of connector.fetchJobs(ctx, {
      keywords: ["backend engineer"],
      location: "Jakarta",
    })) {
      jobs.push(job);
    }

    expect(jobs).toHaveLength(3);
    expect(requests).toHaveLength(1);
    expect(requests[0]!.mode).toBe("impersonate");
    expect(requests[0]!.profile).toBe("chrome124");
    expect(requests[0]!.url).toBe("https://id.indeed.com/jobs?q=backend+engineer&l=Jakarta");
  });

  test("reports a structure change when the page has no postings", async () => {
    const { ctx, logs } = fakeContext("<html><body>Just a moment...</body></html>");
    const connector = indeed();
    const jobs = [];
    for await (const job of connector.fetchJobs(ctx, { keywords: ["engineer"] })) {
      jobs.push(job);
    }

    expect(jobs).toHaveLength(0);
    expect(logs.some((line) => line.includes("0 cards"))).toBe(true);
  });

  test("rotates the fingerprint when a profile is rejected", async () => {
    const requests: FetchRequest[] = [];
    const ctx: ConnectorContext = {
      fetch: async (req) => {
        requests.push(req);
        if (req.profile === "chrome124") throw new Error("HTTP 403 (Cloudflare)");
        return { status: 200, url: req.url, body: fixture, mode: "impersonate", elapsedMs: 1 };
      },
      log: () => {},
      config: {},
    };
    const connector = indeed();
    const jobs = [];
    for await (const job of connector.fetchJobs(ctx, { keywords: ["engineer"] })) {
      jobs.push(job);
    }

    expect(jobs).toHaveLength(3);
    expect(requests.map((req) => req.profile)).toEqual(["chrome124", "safari15_5"]);
  });
});
