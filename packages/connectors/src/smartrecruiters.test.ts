import { describe, expect, test } from "bun:test";
import {
  parseSmartRecruitersDetail,
  parseSmartRecruitersList,
  smartrecruiters,
} from "./smartrecruiters.ts";
import type { ConnectorContext } from "./types.ts";

function posting(overrides: Record<string, unknown> = {}) {
  return {
    id: "744000158768601",
    name: "Senior Manager eBike Systems",
    releasedDate: "2026-10-30T14:51:56.368Z",
    // The live API returns the API resource here, not the public page.
    ref: "https://api.smartrecruiters.com/v1/companies/BoschGroup/postings/744000158768601",
    location: { city: "Braga", country: "pt", fullLocation: "Braga, , Portugal", remote: false },
    ...overrides,
  };
}

function listBody(...items: unknown[]) {
  return JSON.stringify({ offset: 0, limit: 100, totalFound: items.length, content: items });
}

function detailBody(sections: Record<string, { title?: string; text?: string }>) {
  return JSON.stringify({ id: "744000158768601", jobAd: { sections } });
}

describe("parseSmartRecruitersList", () => {
  test("returns the postings from the content array", () => {
    expect(parseSmartRecruitersList(listBody(posting(), posting({ id: "2" })))).toHaveLength(2);
  });

  test("returns an empty list on a shape change instead of throwing", () => {
    expect(parseSmartRecruitersList("<html>not json</html>")).toEqual([]);
    expect(parseSmartRecruitersList(JSON.stringify({ totalFound: 0 }))).toEqual([]);
    expect(parseSmartRecruitersList(JSON.stringify({ content: null }))).toEqual([]);
  });
});

describe("parseSmartRecruitersDetail", () => {
  test("joins the posting sections as plain text", () => {
    const description = parseSmartRecruitersDetail(
      detailBody({
        companyDescription: { title: "Company Description", text: "<p>Boilerplate about the company</p>" },
        jobDescription: { title: "Job Description", text: "<p>Build <strong>things</strong></p>" },
        qualifications: { title: "Qualifications", text: "<ul><li>Degree</li><li>Experience</li></ul>" },
        additionalInformation: { title: "Additional Information", text: "<p>Hybrid work</p>" },
        videos: { title: "Videos To Watch", text: "" },
      }),
    );
    // The company boilerplate is deliberately excluded.
    expect(description).not.toContain("Boilerplate");
    expect(description).toContain("Build things");
    expect(description).toContain("Degree");
    expect(description).toContain("Hybrid work");
    expect(description).toContain("\n\n");
  });

  test("returns undefined when no section carries text", () => {
    expect(parseSmartRecruitersDetail(detailBody({}))).toBeUndefined();
    expect(parseSmartRecruitersDetail(detailBody({ jobDescription: { text: "  " } }))).toBeUndefined();
  });

  test("returns undefined on invalid JSON", () => {
    expect(parseSmartRecruitersDetail("not json")).toBeUndefined();
  });
});

describe("smartrecruiters connector", () => {
  test("fetches each posting detail and attaches its description", async () => {
    const requested: string[] = [];
    const ctx: ConnectorContext = {
      fetch: async (req) => {
        requested.push(req.url);
        const body = req.url.includes("/postings?limit=100")
          ? listBody(posting(), posting({ id: "2", name: "Second Role" }))
          : detailBody({ jobDescription: { text: "<p>Do the work</p>" } });
        return { status: 200, url: req.url, body, mode: "plain", elapsedMs: 1 };
      },
      log: () => {},
      config: {},
    };

    const jobs = [];
    for await (const job of smartrecruiters(["BoschGroup"]).fetchJobs(ctx, {})) jobs.push(job);

    expect(jobs).toHaveLength(2);
    expect(jobs[0]).toMatchObject({
      source: "smartrecruiters",
      sourceJobId: "BoschGroup:744000158768601",
      title: "Senior Manager eBike Systems",
      company: "BoschGroup",
      location: "Braga, , Portugal",
      description: "Do the work",
    });
    // The stored URL must be the public posting page: `ref` is the API
    // resource, which opens as JSON and cannot be filled (regression 2026-11-03).
    expect(jobs[0]?.url).toBe("https://jobs.smartrecruiters.com/BoschGroup/744000158768601");
    // One list request + one detail request per posting.
    expect(requested).toHaveLength(3);
    expect(requested[1]).toContain("/postings/744000158768601");
  });

  test("still emits a posting when its detail request fails", async () => {
    const ctx: ConnectorContext = {
      fetch: async (req) => {
        if (req.url.includes("/postings?limit=100")) {
          return { status: 200, url: req.url, body: listBody(posting()), mode: "plain", elapsedMs: 1 };
        }
        return { status: 500, url: req.url, body: "", mode: "plain", elapsedMs: 1 };
      },
      log: () => {},
      config: {},
    };

    const jobs = [];
    for await (const job of smartrecruiters(["BoschGroup"]).fetchJobs(ctx, {})) jobs.push(job);

    expect(jobs).toHaveLength(1);
    expect(jobs[0]?.description).toBeUndefined();
  });

  test("stops at the requested limit", async () => {
    const ctx: ConnectorContext = {
      fetch: async (req) => {
        const body = req.url.includes("/postings?limit=100")
          ? listBody(posting({ id: "1" }), posting({ id: "2" }), posting({ id: "3" }))
          : detailBody({ jobDescription: { text: "<p>x</p>" } });
        return { status: 200, url: req.url, body, mode: "plain", elapsedMs: 1 };
      },
      log: () => {},
      config: {},
    };

    const jobs = [];
    for await (const job of smartrecruiters(["BoschGroup"]).fetchJobs(ctx, { limit: 2 })) jobs.push(job);

    expect(jobs).toHaveLength(2);
  });
});

describe("smartrecruiters describe", () => {
  test("reads one posting's detail by the id in sourceJobId", async () => {
    const requested: string[] = [];
    const ctx: ConnectorContext = {
      fetch: async (req) => {
        requested.push(req.url);
        return {
          status: 200,
          url: req.url,
          body: detailBody({ jobDescription: { text: "<p>Do the work</p>" } }),
          mode: "plain",
          elapsedMs: 1,
        };
      },
      log: () => {},
      config: {},
    };

    const description = await smartrecruiters(["BoschGroup"]).describe!(ctx, {
      url: "https://jobs.smartrecruiters.com/BoschGroup/744000158768601",
      sourceJobId: "BoschGroup:744000158768601",
    });

    expect(description).toBe("Do the work");
    expect(requested).toEqual([
      "https://api.smartrecruiters.com/v1/companies/BoschGroup/postings/744000158768601",
    ]);
  });

  test("gives up on a sourceJobId it cannot split", async () => {
    const ctx: ConnectorContext = {
      fetch: async () => {
        throw new Error("must not be called");
      },
      log: () => {},
      config: {},
    };

    const description = await smartrecruiters(["BoschGroup"]).describe!(ctx, {
      url: "https://jobs.smartrecruiters.com/BoschGroup/744000158768601",
      sourceJobId: "744000158768601",
    });

    expect(description).toBeUndefined();
  });
});
