import { describe, expect, test } from "bun:test";
import {
  JOBSTREET_SITES,
  jobStreetCountryForLocation,
  jobStreetSearchUrl,
  jobstreet,
  parseJobStreetSearch,
} from "./jobstreet.ts";
import type { ConnectorContext } from "./types.ts";

const HOST = "id.jobstreet.com";

function item(overrides: Record<string, unknown> = {}) {
  return {
    id: "95026621",
    title: "Software Engineer",
    companyName: "PT BANK NEO COMMERCE Tbk.",
    listingDate: "2026-10-02T07:20:34Z",
    locations: [{ label: "South Jakarta, Jakarta" }],
    workArrangements: { data: [{ label: { text: "On-site" } }] },
    workTypes: ["Full time"],
    teaser: "Design and develop robust software applications.",
    ...overrides,
  };
}

function payload(...items: unknown[]) {
  return JSON.stringify({ data: items, totalCount: items.length });
}

describe("parseJobStreetSearch", () => {
  test("maps a posting to a RawJob", () => {
    const jobs = parseJobStreetSearch(payload(item()), HOST);
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({
      source: "jobstreet",
      sourceJobId: "95026621",
      url: "https://id.jobstreet.com/job/95026621",
      title: "Software Engineer",
      company: "PT BANK NEO COMMERCE Tbk.",
      location: "South Jakarta, Jakarta",
      remote: false,
      postedAt: "2026-10-02T07:20:34Z",
    });
  });

  test("flags remote work and joins multiple locations once", () => {
    const jobs = parseJobStreetSearch(
      payload(
        item({
          workArrangements: { data: [{ label: { text: "Remote" } }] },
          locations: [{ label: "Jakarta" }, { label: "Jakarta" }, { label: "Bandung" }],
        }),
      ),
      HOST,
    );
    expect(jobs[0]?.remote).toBe(true);
    expect(jobs[0]?.location).toBe("Jakarta, Bandung");
  });

  test("falls back to the advertiser or employer name", () => {
    const withAdvertiser = parseJobStreetSearch(
      payload(item({ companyName: null, advertiser: { description: "PT Contoh" } })),
      HOST,
    );
    expect(withAdvertiser[0]?.company).toBe("PT Contoh");

    const withEmployer = parseJobStreetSearch(
      payload(item({ companyName: "", employer: { name: "Contoh Ltd" } })),
      HOST,
    );
    expect(withEmployer[0]?.company).toBe("Contoh Ltd");
  });

  test("skips items without an id or title", () => {
    const jobs = parseJobStreetSearch(
      payload(item({ id: null }), item({ title: "  " }), item({ id: 12345 })),
      HOST,
    );
    expect(jobs).toHaveLength(1);
    expect(jobs[0]?.sourceJobId).toBe("12345");
  });

  test("returns an empty list on a shape change instead of throwing", () => {
    expect(parseJobStreetSearch("<html>not json</html>", HOST)).toEqual([]);
    expect(parseJobStreetSearch(JSON.stringify({ data: null }), HOST)).toEqual([]);
    expect(parseJobStreetSearch(JSON.stringify({ results: [] }), HOST)).toEqual([]);
  });
});

describe("jobStreetCountryForLocation", () => {
  test("maps known cities and countries to a JobStreet site", () => {
    expect(jobStreetCountryForLocation("Jakarta")).toBe("id");
    expect(jobStreetCountryForLocation("Bandung, Indonesia")).toBe("id");
    expect(jobStreetCountryForLocation("Kuala Lumpur")).toBe("my");
    expect(jobStreetCountryForLocation("Singapore")).toBe("sg");
    expect(jobStreetCountryForLocation("Makati City")).toBe("ph");
  });

  test("returns undefined for locations JobStreet does not serve", () => {
    expect(jobStreetCountryForLocation("Riyadh")).toBeUndefined();
    expect(jobStreetCountryForLocation(undefined)).toBeUndefined();
  });
});

describe("jobStreetSearchUrl", () => {
  test("includes the site key, paging and filters", () => {
    const url = jobStreetSearchUrl(JOBSTREET_SITES.id!, {
      keywords: "software engineer",
      where: "Jakarta",
      page: 2,
      pageSize: 50,
    });
    const parsed = new URL(url);
    expect(parsed.origin).toBe("https://id.jobstreet.com");
    expect(parsed.pathname).toBe("/api/jobsearch/v5/search");
    expect(parsed.searchParams.get("siteKey")).toBe("ID-Main");
    expect(parsed.searchParams.get("sourcesystem")).toBe("houston");
    expect(parsed.searchParams.get("keywords")).toBe("software engineer");
    expect(parsed.searchParams.get("where")).toBe("Jakarta");
    expect(parsed.searchParams.get("page")).toBe("2");
    expect(parsed.searchParams.get("pageSize")).toBe("50");
  });

  test("omits where when the location is not JobStreet territory", () => {
    const url = jobStreetSearchUrl(JOBSTREET_SITES.id!, { keywords: "engineer" });
    expect(new URL(url).searchParams.has("where")).toBe(false);
  });
});

describe("jobstreet connector", () => {
  test("stops at the requested limit and dedupes ids across pages", async () => {
    const requested: string[] = [];
    const pages = [
      payload(item({ id: "1" }), item({ id: "2" }), item({ id: "2" }), item({ id: "3" })),
      payload(item({ id: "4" })),
    ];
    const ctx: ConnectorContext = {
      fetch: async (req) => {
        requested.push(req.url);
        return { status: 200, url: req.url, body: pages[requested.length - 1] ?? payload(), mode: "plain", elapsedMs: 1 };
      },
      log: () => {},
      config: {},
    };

    const jobs = [];
    for await (const job of jobstreet().fetchJobs(ctx, { keywords: ["engineer"], limit: 4 })) jobs.push(job);

    expect(jobs.map((job) => job.sourceJobId)).toEqual(["1", "2", "3", "4"]);
    expect(requested).toHaveLength(2);
    expect(new URL(requested[0]!).searchParams.get("siteKey")).toBe("ID-Main");
  });

  test("reports a non-200 page and yields nothing", async () => {
    const ctx: ConnectorContext = {
      fetch: async (req) => ({ status: 403, url: req.url, body: "", mode: "plain", elapsedMs: 1 }),
      log: () => {},
      config: {},
    };
    const jobs = [];
    for await (const job of jobstreet().fetchJobs(ctx, { keywords: ["engineer"], limit: 5 })) jobs.push(job);
    expect(jobs).toEqual([]);
  });

  test("uses the site derived from the location", async () => {
    const requested: string[] = [];
    const ctx: ConnectorContext = {
      fetch: async (req) => {
        requested.push(req.url);
        return { status: 200, url: req.url, body: payload(item()), mode: "plain", elapsedMs: 1 };
      },
      log: () => {},
      config: {},
    };
    for await (const _ of jobstreet(["id"]).fetchJobs(ctx, { keywords: ["engineer"], location: "Singapore", limit: 1 })) {
      // consume
    }
    const url = new URL(requested[0]!);
    expect(url.host).toBe("sg.jobstreet.com");
    expect(url.searchParams.get("siteKey")).toBe("SG-Main");
    expect(url.searchParams.get("where")).toBe("Singapore");
  });
});
