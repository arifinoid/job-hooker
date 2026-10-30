import { describe, expect, test } from "bun:test";
import { bayt, baytCountryForLocation, parseBaytDetail, parseBaytJobs } from "./bayt.ts";
import type { ConnectorContext } from "./types.ts";

describe("baytCountryForLocation", () => {
  test("maps popular Middle East and Asia locations", () => {
    expect(baytCountryForLocation("Riyadh, Saudi Arabia")).toBe("saudi-arabia");
    expect(baytCountryForLocation("Mecca")).toBe("saudi-arabia");
    expect(baytCountryForLocation("Madinah")).toBe("saudi-arabia");
    expect(baytCountryForLocation("Abu Dhabi")).toBe("uae");
    expect(baytCountryForLocation("Doha, Qatar")).toBe("qatar");
    expect(baytCountryForLocation("Kuwait City")).toBe("kuwait");
    expect(baytCountryForLocation("Jakarta")).toBe("indonesia");
  });

  test("returns undefined for unknown locations", () => {
    expect(baytCountryForLocation("Sydney")).toBeUndefined();
    expect(baytCountryForLocation()).toBeUndefined();
  });
});

describe("parseBaytJobs", () => {
  test("parses a job card", () => {
    const html = `
      <li data-js-job data-job-id="5497026">
        <img class="jb-logo b" title="ALXXAAN GENERAL TRADING logo">
        <a data-js-link href="/en/uae/jobs/e-commerce-executive-5497026/" title="E-commerce Executive">E-commerce Executive</a>
        <dt class="p0 jb-label-location"><a><span>Sharjah</span></a>, <a><span>UAE</span></a></dt>
        <dt class="p0 jb-label-careerlevel">Management</dt>
      </li>
    `;
    const jobs = parseBaytJobs(html);
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({
      source: "bayt",
      sourceJobId: "5497026",
      title: "E-commerce Executive",
      company: "ALXXAAN GENERAL TRADING",
      location: "Sharjah, UAE",
      seniority: "lead",
    });
    expect(jobs[0]!.url).toBe("https://www.bayt.com/en/uae/jobs/e-commerce-executive-5497026/");
  });
});

function detailHtml(description: string, datePosted?: string) {
  const posting = {
    "@context": "https://schema.org",
    "@type": "JobPosting",
    title: "E-commerce Executive",
    description,
    ...(datePosted ? { datePosted } : {}),
    hiringOrganization: { "@type": "Organization", name: "ACME" },
  };
  return `<!doctype html><html><head><script type="application/ld+json">${JSON.stringify(posting)}</script></head><body></body></html>`;
}

describe("parseBaytDetail", () => {
  test("reads the description and posting date from the JobPosting JSON-LD", () => {
    const html = detailHtml("<p>Own the <strong>storefront</strong></p><ul><li>Run ads</li></ul>", "2026-10-29");
    const detail = parseBaytDetail(html);
    expect(detail.description).toContain("Own the storefront");
    expect(detail.description).toContain("Run ads");
    expect(detail.postedAt).toBe("2026-10-29");
  });

  test("returns nothing when the page has no JobPosting block", () => {
    expect(parseBaytDetail("<html><body>no schema</body></html>")).toEqual({});
    expect(parseBaytDetail(`<script type="application/ld+json">{ not json }</script>`)).toEqual({});
    expect(
      parseBaytDetail(`<script type="application/ld+json">{"@type":"Organization"}</script>`),
    ).toEqual({});
  });
});

describe("bayt connector", () => {
  test("fetches each card's detail page and attaches its description", async () => {
    const search = `
      <li data-js-job data-job-id="111">
        <img class="jb-logo b" title="ACME logo">
        <a data-js-link href="/en/uae/jobs/first-111/" title="First Role">First Role</a>
      </li>
      <li data-js-job data-job-id="222">
        <img class="jb-logo b" title="ACME logo">
        <a data-js-link href="/en/uae/jobs/second-222/" title="Second Role">Second Role</a>
      </li>
    `;
    const requested: string[] = [];
    const ctx: ConnectorContext = {
      fetch: async (req) => {
        requested.push(req.url);
        const body = req.url.includes("/jobs/?")
          ? search
          : detailHtml("<p>Real description</p>", "2026-10-28");
        return { status: 200, url: req.url, body, mode: "impersonate", elapsedMs: 1 };
      },
      log: () => {},
      config: {},
    };

    const jobs = [];
    for await (const job of bayt(["uae"]).fetchJobs(ctx, { keywords: ["engineer"], limit: 5 })) jobs.push(job);

    expect(jobs).toHaveLength(2);
    expect(jobs[0]).toMatchObject({ sourceJobId: "111", description: "Real description", postedAt: "2026-10-28" });
    // One search request + one detail request per card.
    expect(requested).toHaveLength(3);
    expect(requested[1]).toBe("https://www.bayt.com/en/uae/jobs/first-111/");
  });

  test("still emits a card when its detail request fails", async () => {
    const search = `
      <li data-js-job data-job-id="111">
        <a data-js-link href="/en/uae/jobs/first-111/" title="First Role">First Role</a>
      </li>
    `;
    const ctx: ConnectorContext = {
      fetch: async (req) =>
        req.url.includes("/jobs/?")
          ? { status: 200, url: req.url, body: search, mode: "impersonate", elapsedMs: 1 }
          : { status: 403, url: req.url, body: "", mode: "impersonate", elapsedMs: 1 },
      log: () => {},
      config: {},
    };

    const jobs = [];
    for await (const job of bayt(["uae"]).fetchJobs(ctx, { keywords: ["engineer"], limit: 5 })) jobs.push(job);

    expect(jobs).toHaveLength(1);
    expect(jobs[0]?.description).toBeUndefined();
  });
});

