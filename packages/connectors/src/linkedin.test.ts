import { describe, expect, test } from "bun:test";
import { extractLinkedInDescription, parseLinkedInJobs } from "./linkedin.ts";

const SEARCH_HTML = `
<li>
  <div class="base-card job-search-card" data-entity-urn="urn:li:jobPosting:4467759115">
    <a class="base-card__full-link" href="https://www.linkedin.com/jobs/view/senior-backend-engineer-at-traveloka-4467759115?position=1&amp;refId=abc">
      <span class="sr-only">Senior Backend Engineer</span>
    </a>
    <div class="base-search-card__info">
      <h3 class="base-search-card__title">Senior Backend Engineer</h3>
      <h4 class="base-search-card__subtitle">
        <a class="hidden-nested-link" href="https://www.linkedin.com/company/traveloka">Traveloka</a>
      </h4>
      <span class="job-search-card__location">Jakarta Metropolitan Area</span>
      <time class="job-search-card__listdate" datetime="2026-10-18">1 day ago</time>
    </div>
  </div>
</li>
<li>
  <div class="base-card job-search-card" data-entity-urn="urn:li:jobPosting:4408724499">
    <a class="base-card__full-link" href="https://www.linkedin.com/jobs/view/123">
      <span class="sr-only">Remote Data Engineer</span>
    </a>
    <div class="base-search-card__info">
      <h3 class="base-search-card__title">Remote Data Engineer</h3>
      <h4 class="base-search-card__subtitle"><a>Acme</a></h4>
      <span class="job-search-card__location">Remote</span>
    </div>
  </div>
</li>
`;

describe("parseLinkedInJobs", () => {
  test("extracts cards, company, location, and datetime", () => {
    const jobs = parseLinkedInJobs(SEARCH_HTML);
    expect(jobs).toHaveLength(2);
    expect(jobs[0]).toMatchObject({
      source: "linkedin",
      sourceJobId: "4467759115",
      title: "Senior Backend Engineer",
      company: "Traveloka",
      location: "Jakarta Metropolitan Area",
      postedAt: "2026-10-18",
      remote: false,
    });
    expect(jobs[0]!.url).toBe(
      "https://www.linkedin.com/jobs/view/senior-backend-engineer-at-traveloka-4467759115?position=1&refId=abc",
    );
    expect(jobs[1]!.remote).toBe(true);
  });

  test("extracts the description block", () => {
    const html = `<div class="show-more-less-html__markup"><strong>About</strong><br>Build APIs &amp; data pipelines.</div>`;
    expect(extractLinkedInDescription(html)).toContain("Build APIs & data pipelines.");
  });
});
