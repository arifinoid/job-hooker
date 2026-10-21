/**
 * LinkedIn public guest job search.
 *
 * Uses the public `/jobs-guest/jobs/api/seeMoreJobPostings/search` endpoint that
 * LinkedIn serves to logged-out visitors (10 cards per page). Detail pages are
 * fetched individually for the description because search cards do not include it.
 */
import type { JobQuery, RawJob } from "@jh/core";
import { htmlToText } from "@jh/core";
import type { Connector, ConnectorContext } from "./types.ts";
import { clampLimit } from "./types.ts";

const BASE = "https://www.linkedin.com";
const SEARCH_URL = `${BASE}/jobs-guest/jobs/api/seeMoreJobPostings/search`;

export function parseLinkedInJobs(html: string): RawJob[] {
  const jobs: RawJob[] = [];
  const marks = [...html.matchAll(/data-entity-urn="urn:li:jobPosting:(\d+)"/g)];

  for (let i = 0; i < marks.length; i++) {
    const mark = marks[i]!;
    const next = marks[i + 1];
    const segment = html.slice(mark.index ?? 0, next?.index ?? html.length);

    const title = htmlToText(
      segment.match(/base-search-card__title[^>]*>([\s\S]*?)<\/h3>/)?.[1],
    );
    const anchor = segment.match(/<a[^>]*base-card__full-link[^>]*>/)?.[0] ?? "";
    const href = anchor.match(/href="([^"]+)"/)?.[1]?.replace(/&amp;/g, "&");
    if (!title || !href) continue;

    const companyBlock = segment.match(
      /base-search-card__subtitle[^>]*>([\s\S]*?)<\/h4>/,
    )?.[1];
    const company = htmlToText(companyBlock);
    const location = htmlToText(
      segment.match(/job-search-card__location[^>]*>([\s\S]*?)<\/span>/)?.[1],
    );
    const postedAt = segment.match(/<time[^>]*datetime="([^"]+)"/)?.[1];

    jobs.push({
      source: "linkedin",
      sourceJobId: mark[1]!,
      url: href,
      title,
      company: company || undefined,
      location: location || undefined,
      remote: /remote/i.test(`${title} ${location}`),
      postedAt,
    });
  }

  return jobs;
}

export function extractLinkedInDescription(html: string): string {
  const markup = html.match(
    /show-more-less-html__markup[^>]*>([\s\S]*?)<\/div>/,
  )?.[1];
  return htmlToText(markup);
}

export function linkedin(): Connector {
  return {
    id: "linkedin",
    meta: {
      kind: "html",
      requiresImpersonate: false,
      expectedMinRecords: 1,
      rateLimit: { rps: 1 },
    },
    async *fetchJobs(ctx: ConnectorContext, query: JobQuery): AsyncIterable<RawJob> {
      const limit = clampLimit(query.limit, 25, 50);
      const keywords = query.keywords?.length ? query.keywords : [""];
      const location = query.location?.trim();
      let emitted = 0;

      for (const keyword of keywords) {
        for (let start = 0; start < limit && emitted < limit; start += 10) {
          const params = new URLSearchParams({ start: String(start) });
          if (keyword) params.set("keywords", keyword);
          if (location) params.set("location", location);

          const res = await ctx.fetch({
            url: `${SEARCH_URL}?${params.toString()}`,
            headers: { accept: "text/html" },
            timeoutMs: 30_000,
          });
          if (res.status !== 200) {
            ctx.log(`linkedin/${keyword || "*"}: HTTP ${res.status}`, { status: res.status });
            break;
          }

          const jobs = parseLinkedInJobs(res.body);
          if (jobs.length === 0) {
            ctx.log(`linkedin/${keyword || "*"}: HTTP 200 but 0 cards — the HTML structure may have changed`);
            break;
          }

          for (const job of jobs) {
            if (emitted >= limit) break;
            const detail = await ctx.fetch({
              url: `${BASE}/jobs-guest/jobs/api/jobPosting/${job.sourceJobId}`,
              headers: { accept: "text/html" },
              timeoutMs: 30_000,
            });
            if (detail.status === 200) {
              const description = extractLinkedInDescription(detail.body);
              if (description) job.description = description;
            } else {
              ctx.log(`linkedin/${job.sourceJobId}: detail HTTP ${detail.status}`);
            }
            emitted++;
            await Bun.sleep(400);
            yield job;
          }

          if (jobs.length < 10) break;
        }
      }
    },
  };
}
