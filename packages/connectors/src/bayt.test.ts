import { describe, expect, test } from "bun:test";
import { baytCountryForLocation, parseBaytJobs } from "./bayt.ts";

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
