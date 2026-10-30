import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DegradedSourceError } from "@jh/fetcher";
import type { FetchRequest } from "@jh/fetcher";
import type { ConnectorContext } from "./types.ts";
import {
  indeed,
  indeedHostForLocation,
  indeedJobId,
  indeedSearchUrl,
  isIndeedChallengePage,
  parseIndeedDate,
  parseIndeedJobs,
  resolveIndeedHosts,
} from "./indeed.ts";

const FIXTURES = join(import.meta.dir, "fixtures");
const fixture = readFileSync(join(FIXTURES, "indeed-search.html"), "utf8");
/** The layout served live on 2026-10-29 — see the file header for the probe. */
const liveFixture = readFileSync(join(FIXTURES, "indeed-search-live.html"), "utf8");
/** What Indeed serves instead of results when it rejects the fingerprint. */
const challengeFixture = readFileSync(join(FIXTURES, "indeed-challenge.html"), "utf8");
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

describe("parseIndeedJobs — layout served live on 2026-10-29", () => {
  const jobs = parseIndeedJobs(liveFixture, { host: "id.indeed.com", now: NOW });

  // JH-061: the live card nests the title link inside the title block
  // (h3.jobTitle > a.jcs-JobTitle). Treating the inner anchor as a second title
  // ended the card block 30 bytes in, so company, location and snippet were
  // lost on every card — 321 stored rows ended up with none of them.
  test("reads one posting per card", () => {
    expect(jobs.map((job) => job.title)).toEqual([
      "Junior Software Engineer (Backend) - Core",
      "Backend Engineer",
      "Data Analyst",
    ]);
    expect(jobs.map((job) => job.sourceJobId)).toEqual([
      "65c061f4e599b430",
      "06190381cb8e9444",
      "8cffbaeef5e18e85",
    ]);
  });

  test("reads company and location from their data-testid", () => {
    expect(jobs[0]).toMatchObject({
      company: "PT Fliptech Lentera Inspirasi Pertiwi",
      location: "Jakarta",
    });
    expect(jobs[1]).toMatchObject({ company: "Globex", location: "Jakarta Raya" });
  });

  test("reads the snippet from belowJobSnippet", () => {
    expect(jobs[0]!.description).toContain("build and maintain backend services");
    expect(jobs[2]!.description).toContain("keep the reporting pipeline honest");
  });

  test("leaves the fields a card does not have empty", () => {
    // Card 2 has no snippet, card 3 has no company. Neither may inherit the
    // neighbour's values: the block of a card ends where the next card starts.
    expect(jobs[1]!.description).toBeUndefined();
    expect(jobs[2]!.company).toBeUndefined();
  });

  test("keeps the older cardOutline layout working", () => {
    // Same parser, two layouts: the fixture above must not fix one by breaking
    // the other.
    expect(parseIndeedJobs(fixture, { host: "id.indeed.com", now: NOW })).toHaveLength(3);
  });
});

describe("isIndeedChallengePage", () => {
  test("recognises the page Indeed serves instead of results", () => {
    expect(isIndeedChallengePage(challengeFixture)).toBe(true);
  });

  test("does not flag a real results page", () => {
    expect(isIndeedChallengePage(fixture)).toBe(false);
    expect(isIndeedChallengePage(liveFixture)).toBe(false);
    expect(isIndeedChallengePage("<html><body>Just a moment...</body></html>")).toBe(false);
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
    // The profile measured to pass on 2026-10-29; chrome124 is not even in the
    // shipped curl-impersonate build.
    expect(requests[0]!.profile).toBe("ff117");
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
        if (req.profile === "ff117") throw new Error("HTTP 403 (Cloudflare)");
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
    expect(requests.map((req) => req.profile)).toEqual(["ff117", "safari15_5"]);
  });

  test("reports a challenge page served with HTTP 200 as blocked, not as a structure change", async () => {
    const { ctx, logs } = fakeContext(challengeFixture);
    const connector = indeed();

    // The interstitial arrives with a 200 often enough that "0 cards" would be
    // read as "the parser broke". It has to surface as the fingerprint instead.
    await expect(collect(connector, ctx)).rejects.toThrow(DegradedSourceError);
    await expect(collect(connector, ctx)).rejects.toThrow(/Cloudflare security check/);
    expect(logs.some((line) => line.includes("fingerprint was rejected"))).toBe(true);
    expect(logs.some((line) => line.includes("0 cards"))).toBe(false);
  });

  test("refuses to fetch without a keyword or a location", async () => {
    const { ctx } = fakeContext(fixture);
    const connector = indeed();

    // /jobs with no q and no l returns 0 cards (measured 2026-10-29); the
    // connector must not spend a rate-limited request on it. The pipeline's
    // resolveIngestQuery fills this in from the saved search defaults, so
    // reaching this throw means the defaults are empty too.
    await expect(
      collectQuery(connector, ctx, { keywords: [] }),
    ).rejects.toThrow(DegradedSourceError);
    await expect(
      collectQuery(connector, ctx, { keywords: [] }),
    ).rejects.toThrow(/no keyword or location/);
  });

  test("fetches when only a location is given", async () => {
    // /jobs?l=Jakarta returns cards (measured 2026-10-29); the guard must
    // not block a location-only query.
    const { ctx, requests } = fakeContext(fixture);
    const connector = indeed();
    const jobs = await collectLocation(connector, ctx);

    expect(jobs).toHaveLength(3);
    expect(requests).toHaveLength(1);
  });

  test("reports a run where every profile is rejected as blocked", async () => {
    const logs: string[] = [];
    const ctx: ConnectorContext = {
      fetch: async () => {
        throw new Error("HTTP 403 (Cloudflare)");
      },
      log: (message) => {
        logs.push(message);
      },
      config: {},
    };
    const connector = indeed();

    await expect(collect(connector, ctx)).rejects.toThrow(
      /blocked by the Cloudflare security check on all 1 request\(s\)/,
    );
    expect(logs.some((line) => line.includes("every impersonate profile failed"))).toBe(true);
  });
});

/** Drains a connector's generator so a throw inside it reaches the assertion. */
async function collect(connector: ReturnType<typeof indeed>, ctx: ConnectorContext) {
  const jobs = [];
  for await (const job of connector.fetchJobs(ctx, { keywords: ["engineer"] })) jobs.push(job);
  return jobs;
}

async function collectQuery(
  connector: ReturnType<typeof indeed>,
  ctx: ConnectorContext,
  query: { keywords?: string[]; location?: string },
) {
  const jobs = [];
  for await (const job of connector.fetchJobs(ctx, query)) jobs.push(job);
  return jobs;
}

async function collectLocation(connector: ReturnType<typeof indeed>, ctx: ConnectorContext) {
  const jobs = [];
  for await (const job of connector.fetchJobs(ctx, { location: "Jakarta" })) jobs.push(job);
  return jobs;
}
