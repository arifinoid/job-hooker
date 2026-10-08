/**
 * Ashby posting API.
 * Skema terverifikasi: `jobs[]` dengan `id`, `title`, `location`, `isRemote`,
 * `jobUrl`, `publishedAt`, `descriptionHtml`/`descriptionPlain`, `employmentType`.
 */
import type { JobQuery, RawJob } from "@jh/core";
import { htmlToText } from "@jh/core";
import type { Connector, ConnectorContext } from "./types.ts";

interface AshbyJob {
  id: string;
  title?: string;
  location?: string;
  isRemote?: boolean;
  jobUrl?: string;
  publishedAt?: string;
  employmentType?: string;
  descriptionHtml?: string;
  descriptionPlain?: string;
}

export function ashby(orgs: string[]): Connector {
  return {
    id: "ashby",
    meta: { kind: "ats", requiresImpersonate: false, expectedMinRecords: 1, rateLimit: { rps: 3 } },
    async *fetchJobs(ctx: ConnectorContext, _query: JobQuery): AsyncIterable<RawJob> {
      for (const org of orgs) {
        const url = `https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(org)}`;
        const res = await ctx.fetch({ url, headers: { accept: "application/json" } });
        if (res.status !== 200) {
          ctx.log(`ashby/${org}: HTTP ${res.status} — dilewati`, { status: res.status });
          continue;
        }
        let payload: { jobs?: AshbyJob[] };
        try {
          payload = JSON.parse(res.body) as { jobs?: AshbyJob[] };
        } catch {
          ctx.log(`ashby/${org}: respons bukan JSON — dilewati`);
          continue;
        }
        for (const job of payload.jobs ?? []) {
          if (!job.jobUrl || !job.title) continue;
          yield {
            source: "ashby",
            sourceJobId: `${org}:${job.id}`,
            url: job.jobUrl,
            title: job.title,
            company: org,
            location: job.location,
            remote: job.isRemote,
            description: job.descriptionPlain ?? htmlToText(job.descriptionHtml),
            postedAt: job.publishedAt,
            raw: job,
          } satisfies RawJob;
        }
      }
    },
  };
}
