import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import {
  jobsChSearchUrl,
  jobsch,
  parseJobsChDetail,
  parseJobsChListing,
} from "./jobsch.ts";
import type { ConnectorContext } from "./types.ts";

const FIXTURES = join(import.meta.dir, "fixtures");

async function fixture(name: string): Promise<string> {
  return Bun.file(join(FIXTURES, name)).text();
}

function posting(overrides: Record<string, unknown> = {}) {
  return {
    "@context": "https://schema.org",
    "@type": "JobPosting",
    title: "Software Engineer",
    description: "We are looking for a Software Engineer to join our team.",
    identifier: { "@type": "PropertyValue", name: "jobs.ch", value: "id-1" },
    datePosted: "2026-10-30T17:04:47+01:00",
    hiringOrganization: { "@type": "Organization", name: "mobilezone ag" },
    jobLocation: {
      "@type": "Place",
      address: { "@type": "PostalAddress", addressLocality: "Zürich", addressCountry: "CH" },
    },
    url: "https://www.jobs.ch/en/vacancies/detail/id-1/",
    ...overrides,
  };
}

function listingHtml(postings: unknown[], extra = ""): string {
  const payload = [
    {
      "@context": "https://schema.org",
      "@type": "ItemList",
      itemListElement: postings.map((item, index) => ({
        "@type": "ListItem",
        position: index + 1,
        item,
      })),
    },
  ];
  return `<html><body><script type="application/ld+json">${JSON.stringify(payload)}</script>${extra}</body></html>`;
}

function detailHtml(posting: Record<string, unknown>): string {
  const payload = { "@context": "https://schema.org", "@graph": [{ "@type": "WebPage" }, posting] };
  return `<html><body><script type="application/ld+json">${JSON.stringify(payload)}</script></body></html>`;
}

function context(routes: Record<string, () => { status: number; body: string }>): {
  ctx: ConnectorContext;
  requested: string[];
} {
  const requested: string[] = [];
  const ctx: ConnectorContext = {
    fetch: async (req) => {
      requested.push(req.url);
      const handler = routes[req.url] ?? (() => ({ status: 404, body: "" }));
      const { status, body } = handler();
      return { status, url: req.url, body, mode: "plain", elapsedMs: 1 };
    },
    log: () => {},
    config: {},
  };
  return { ctx, requested };
}

describe("parseJobsChListing", () => {
  test("maps the ItemList JSON-LD to RawJobs", async () => {
    const jobs = parseJobsChListing(await fixture("jobsch-listing.html"));

    expect(jobs).toHaveLength(3);
    expect(jobs[0]).toMatchObject({
      source: "jobsch",
      sourceJobId: "f24c345b-49a1-4b0e-96b5-163654589aba",
      title: "Agentic Software Engineer (m/w/d) 80 - 100%",
      company: "mobilezone ag",
      postedAt: "2026-10-30T17:04:47+01:00",
      url: "https://www.jobs.ch/en/vacancies/detail/f24c345b-49a1-4b0e-96b5-163654589aba/",
    });
    // No addressLocality on this one: the country is the only location data.
    expect(jobs[0]?.location).toBe("CH");
    expect(jobs[1]?.location).toBe("Chiasso");
  });

  test("skips a malformed JSON-LD block instead of dropping the page", async () => {
    // The fixture carries a second, broken script block after the real one.
    expect(parseJobsChListing(await fixture("jobsch-listing.html"))).toHaveLength(3);
  });

  test("dedupes a posting that appears in two blocks", () => {
    const html = listingHtml([posting()]) + listingHtml([posting()]);
    expect(parseJobsChListing(html)).toHaveLength(1);
  });

  test("falls back to the detail URL for the id", () => {
    const [job] = parseJobsChListing(
      listingHtml([posting({ identifier: undefined })]),
    );
    expect(job?.sourceJobId).toBe("id-1");
  });

  test("drops entries without a title or URL", () => {
    const html = listingHtml([posting({ title: "" }), posting({ url: "" })]);
    expect(parseJobsChListing(html)).toEqual([]);
  });

  test("returns an empty list when the page has no JSON-LD", () => {
    expect(parseJobsChListing("<html><body>no data</body></html>")).toEqual([]);
  });
});

describe("parseJobsChDetail", () => {
  test("reads the description, date and salary from the @graph", async () => {
    const detail = parseJobsChDetail(await fixture("jobsch-detail.html"));

    expect(detail.description).toContain("FULLSTACK SOFTWARE ENGINEER");
    expect(detail.description).toContain("- Development and design of new solutions");
    expect(detail.description).not.toContain("<li>");
    expect(detail.postedAt).toBe("2026-10-30T16:32:33+01:00");
    expect(detail.salary).toEqual({ min: 90000, max: 110000, currency: "CHF" });
  });

  test("returns nothing when the detail page has no JobPosting", () => {
    expect(parseJobsChDetail("<html><body></body></html>")).toEqual({});
  });
});

describe("jobsChSearchUrl", () => {
  test("joins keywords into one term and keeps the page out of page 1", () => {
    const url = new URL(jobsChSearchUrl({ keywords: ["software", "engineer"] }));
    expect(url.pathname).toBe("/en/vacancies/");
    expect(url.searchParams.get("term")).toBe("software engineer");
    expect(url.searchParams.get("page")).toBeNull();
  });

  test("passes the location and the page number", () => {
    const url = new URL(jobsChSearchUrl({ keywords: ["engineer"], location: "Zürich" }, 3));
    expect(url.searchParams.get("location")).toBe("Zürich");
    expect(url.searchParams.get("page")).toBe("3");
  });
});

describe("jobsch connector", () => {
  test("stops at the limit and enriches each posting from its detail page", async () => {
    const page1 = listingHtml([posting(), posting({ identifier: { value: "id-2" }, url: "https://www.jobs.ch/en/vacancies/detail/id-2/" })]);
    const { ctx, requested } = context({
      "https://www.jobs.ch/en/vacancies/?term=engineer": () => ({ status: 200, body: page1 }),
      "https://www.jobs.ch/en/vacancies/detail/id-1/": () => ({ status: 200, body: detailHtml(posting({ description: "<p>Full description one</p>" })) }),
      "https://www.jobs.ch/en/vacancies/detail/id-2/": () => ({ status: 200, body: detailHtml(posting({ description: "<p>Full description two</p>" })) }),
    });

    const jobs = [];
    for await (const job of jobsch().fetchJobs(ctx, { keywords: ["engineer"], limit: 2 })) jobs.push(job);

    expect(jobs).toHaveLength(2);
    expect(jobs.map((job) => job.description)).toEqual(["Full description one", "Full description two"]);
    expect(requested).toHaveLength(3); // one listing + two details
  });

  test("keeps the job when the detail page fails", async () => {
    const { ctx } = context({
      "https://www.jobs.ch/en/vacancies/?term=engineer": () => ({ status: 200, body: listingHtml([posting()]) }),
      "https://www.jobs.ch/en/vacancies/detail/id-1/": () => ({ status: 500, body: "" }),
    });

    const jobs = [];
    for await (const job of jobsch().fetchJobs(ctx, { keywords: ["engineer"], limit: 5 })) jobs.push(job);

    expect(jobs).toHaveLength(1);
    expect(jobs[0]?.description).toBe("We are looking for a Software Engineer to join our team.");
  });

  test("reports an empty first page instead of pretending it worked", async () => {
    const logs: string[] = [];
    const ctx: ConnectorContext = {
      fetch: async (req) => ({ status: 200, url: req.url, body: "<html></html>", mode: "plain", elapsedMs: 1 }),
      log: (message) => logs.push(message),
      config: {},
    };

    const jobs = [];
    for await (const job of jobsch().fetchJobs(ctx, { keywords: ["engineer"], limit: 5 })) jobs.push(job);

    expect(jobs).toEqual([]);
    expect(logs.some((line) => line.includes("0 postings"))).toBe(true);
  });

  test("stops paging when the next page repeats the same postings", async () => {
    const page = listingHtml([posting()]);
    const { ctx, requested } = context({
      "https://www.jobs.ch/en/vacancies/?term=engineer": () => ({ status: 200, body: page }),
      "https://www.jobs.ch/en/vacancies/?term=engineer&page=2": () => ({ status: 200, body: page }),
      "https://www.jobs.ch/en/vacancies/detail/id-1/": () => ({ status: 200, body: detailHtml(posting()) }),
    });

    const jobs = [];
    for await (const job of jobsch().fetchJobs(ctx, { keywords: ["engineer"], limit: 10 })) jobs.push(job);

    expect(jobs).toHaveLength(1);
    expect(requested.filter((url) => url.includes("page=2"))).toHaveLength(1);
  });

  test("reports an HTTP error without emitting anything", async () => {
    const { ctx } = context({
      "https://www.jobs.ch/en/vacancies/?term=engineer": () => ({ status: 403, body: "" }),
    });

    const jobs = [];
    for await (const job of jobsch().fetchJobs(ctx, { keywords: ["engineer"], limit: 5 })) jobs.push(job);

    expect(jobs).toEqual([]);
  });
});
