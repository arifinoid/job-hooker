/**
 * Greenhouse board API.
 * Skema terverifikasi: `jobs[]` dengan `id`, `title`, `absolute_url`, `location.name`,
 * `updated_at`, `company_name`, `content` (HTML).
 */
import type { JobQuery, RawJob } from "@jh/core";
import { htmlToText } from "@jh/core";
import type { Connector, ConnectorContext } from "./types.ts";

interface GhJob {
  id: number;
  title?: string;
  absolute_url?: string;
  updated_at?: string;
  company_name?: string;
  content?: string;
  location?: { name?: string };
}

export function greenhouse(tokens: string[]): Connector {
  return {
    id: "greenhouse",
    meta: { kind: "ats", requiresImpersonate: false, expectedMinRecords: 1, rateLimit: { rps: 3 } },
    async *fetchJobs(ctx: ConnectorContext, query: JobQuery): AsyncIterable<RawJob> {
      for (const token of tokens) {
        const url = `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(token)}/jobs?content=true`;
        const res = await ctx.fetch({ url, headers: { accept: "application/json" } });
        if (res.status !== 200) {
          ctx.log(`greenhouse/${token}: HTTP ${res.status} — dilewati`, { status: res.status });
          continue;
        }
        let payload: { jobs?: GhJob[] };
        try {
          payload = JSON.parse(res.body) as { jobs?: GhJob[] };
        } catch {
          ctx.log(`greenhouse/${token}: respons bukan JSON — dilewati`);
          continue;
        }
        for (const job of payload.jobs ?? []) {
          if (!job.absolute_url || !job.title) continue;
          yield {
            source: "greenhouse",
            sourceJobId: `${token}:${job.id}`,
            url: job.absolute_url,
            title: job.title,
            company: job.company_name ?? token,
            location: job.location?.name?.replace(/•/g, ","),
            description: htmlToText(job.content),
            postedAt: job.updated_at,
            raw: job,
          } satisfies RawJob;
        }
      }
    },
  };
}
