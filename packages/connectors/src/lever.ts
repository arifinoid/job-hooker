/**
 * Lever postings API.
 * Verified schema: array at the root. `id`, `text` (title), `hostedUrl`,
 * `createdAt` (epoch ms), `categories.{location,commitment,team}`, `descriptionPlain`.
 */
import type { JobQuery, RawJob } from "@jh/core";
import { htmlToText } from "@jh/core";
import type { Connector, ConnectorContext } from "./types.ts";

interface LeverPosting {
  id: string;
  text?: string;
  hostedUrl?: string;
  createdAt?: number;
  descriptionPlain?: string;
  description?: string;
  country?: string;
  workplaceType?: string;
  categories?: { location?: string; commitment?: string; team?: string; allLocations?: string[] };
}

export function lever(slugs: string[]): Connector {
  return {
    id: "lever",
    meta: { kind: "ats", requiresImpersonate: false, expectedMinRecords: 1, rateLimit: { rps: 3 } },
    async *fetchJobs(ctx: ConnectorContext, _query: JobQuery): AsyncIterable<RawJob> {
      for (const slug of slugs) {
        const url = `https://api.lever.co/v0/postings/${encodeURIComponent(slug)}?mode=json`;
        const res = await ctx.fetch({ url, headers: { accept: "application/json" } });
        // An invalid Lever slug returns 404 {"ok":false}. Do not treat it as a fatal error.
        if (res.status !== 200) {
          ctx.log(`lever/${slug}: HTTP ${res.status} — skipped`, { status: res.status });
          continue;
        }
        let postings: LeverPosting[];
        try {
          const parsed = JSON.parse(res.body) as LeverPosting[] | { ok: false };
          if (!Array.isArray(parsed)) {
            ctx.log(`lever/${slug}: invalid slug — skipped`);
            continue;
          }
          postings = parsed;
        } catch {
          ctx.log(`lever/${slug}: response is not JSON — skipped`);
          continue;
        }
        for (const p of postings) {
          if (!p.hostedUrl || !p.text) continue;
          const location = p.categories?.allLocations?.join(", ") ?? p.categories?.location;
          yield {
            source: "lever",
            sourceJobId: `${slug}:${p.id}`,
            url: p.hostedUrl,
            title: p.text,
            company: slug,
            location,
            remote: p.workplaceType?.toLowerCase() === "remote",
            description: p.descriptionPlain ?? htmlToText(p.description),
            postedAt: p.createdAt ? new Date(p.createdAt).toISOString() : undefined,
            raw: p,
          } satisfies RawJob;
        }
      }
    },
  };
}
