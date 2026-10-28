/**
 * HN "Who is hiring?" (Algolia API).
 * Each comment in the monthly thread = one job posting.
 * The format is free text, so parsing is heuristic and deliberately conservative:
 * better to skip a post than to produce garbage titles.
 *
 * Example comment head:
 *   "Acme | Senior Backend Engineer | Remote (US) | Full-time | https://acme.com/careers"
 *   "Acme (https://acme.com) | Backend Engineer | Onsite Dubai"
 */
import type { JobQuery, RawJob } from "@jh/core";
import { htmlToText } from "@jh/core";
import type { Connector, ConnectorContext } from "./types.ts";
import { clampLimit } from "./types.ts";

interface AlgoliaHit {
  objectID: string;
  title?: string;
  comment_text?: string | null;
  created_at_i?: number;
}

interface AlgoliaResponse {
  hits?: AlgoliaHit[];
}

const MONTHS = ["January","February","March","April","May","June","July","August","September","October","November","December"];

function currentThreadQueryDate(now = new Date()): string {
  return `${MONTHS[now.getUTCMonth()]} ${now.getUTCFullYear()}`;
}

export function hnHiring(): Connector {
  return {
    id: "hn-hiring",
    meta: { kind: "aggregator", requiresImpersonate: false, expectedMinRecords: 1, rateLimit: { rps: 1 } },
    async *fetchJobs(ctx: ConnectorContext, query: JobQuery): AsyncIterable<RawJob> {
      const limit = clampLimit(query.limit, 60, 200);
      // Find the most recent "Ask HN: Who is hiring?" thread, then read its comments.
      const searchUrl =
        "https://hn.algolia.com/api/v1/search_by_date" +
        `?query=${encodeURIComponent('"Ask HN: Who is hiring?"')}&tags=story&hitsPerPage=3`;
      const searchRes = await ctx.fetch({ url: searchUrl, headers: { accept: "application/json" } });
      if (searchRes.status !== 200) {
        ctx.log(`hn-hiring: thread search HTTP ${searchRes.status}`);
        return;
      }
      let storiesBody: AlgoliaResponse;
      try {
        storiesBody = JSON.parse(searchRes.body);
      } catch {
        ctx.log("hn-hiring: malformed JSON in thread search response");
        return;
      }
      const stories = storiesBody.hits ?? [];
      const thread = stories.find((s) => s.title?.includes("Who is hiring") && s.title.includes(currentThreadQueryDate()));
      const threadId = thread?.objectID ?? stories[0]?.objectID;
      if (!threadId) {
        ctx.log("hn-hiring: thread not found");
        return;
      }

      const commentsUrl =
        `https://hn.algolia.com/api/v1/search?tags=comment,story_${threadId}&hitsPerPage=${limit}`;
      const res = await ctx.fetch({ url: commentsUrl, headers: { accept: "application/json" } });
      if (res.status !== 200) {
        ctx.log(`hn-hiring: comments HTTP ${res.status}`);
        return;
      }
      let commentsBody: AlgoliaResponse;
      try {
        commentsBody = JSON.parse(res.body);
      } catch {
        ctx.log("hn-hiring: malformed JSON in comments response");
        return;
      }
      const hits = commentsBody.hits ?? [];
      for (const hit of hits) {
        const text = htmlToText(hit.comment_text ?? "");
        const head = text.split("\n")[0]?.trim() ?? "";
        if (head.length < 8) continue;
        const parts = head.split("|").map((p) => p.trim()).filter(Boolean);
        if (parts.length < 2) continue;

        // The first part is the company (sometimes "(url)"), the second is the position.
        const company = parts[0]!.replace(/\(([^)]*)\)/g, "").trim();
        const title = parts[1]!;
        // The remaining parts hold the location/remote flag and the URL.
        const rest = parts.slice(2);
        const url = rest.find((p) => /^https?:\/\//.test(p)) ?? head.match(/https?:\/\/\S+/)?.[0] ??
          `https://news.ycombinator.com/item?id=${hit.objectID}`;
        const location = rest.find((p) => /remote|onsite|on-site|hybrid/i.test(p)) ?? rest[0];

        yield {
          source: "hn-hiring",
          sourceJobId: hit.objectID,
          url: url.replace(/[),.]+$/, ""),
          title,
          company: company || undefined,
          location,
          remote: /remote/i.test(head),
          description: text,
          postedAt: hit.created_at_i ? new Date(hit.created_at_i * 1000).toISOString() : undefined,
        } satisfies RawJob;
      }
    },
  };
}
