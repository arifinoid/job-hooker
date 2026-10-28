/**
 * Public aggregators (no key, no anti-bot). All verified live
 * in docs/probes/probe-sources.sh.
 *
 * Notes on data shapes that are easy to get wrong:
 * - RemoteOK returns an array whose FIRST element is a legal notice, not a job.
 * - WeWorkRemotely is RSS: its title is "Company: Position", which needs splitting.
 */
import type { JobQuery, RawJob } from "@jh/core";
import { htmlToText } from "@jh/core";
import type { Connector, ConnectorContext } from "./types.ts";
import { clampLimit } from "./types.ts";

const JSON_HEADERS = { accept: "application/json" };

// ---------- Remotive ----------
export function remotive(): Connector {
  return {
    id: "remotive",
    meta: { kind: "aggregator", requiresImpersonate: false, expectedMinRecords: 1, rateLimit: { rps: 1 } },
    async *fetchJobs(ctx: ConnectorContext, query: JobQuery): AsyncIterable<RawJob> {
      const search = query.keywords?.[0] ? `&search=${encodeURIComponent(query.keywords[0])}` : "";
      const res = await ctx.fetch({
        url: `https://remotive.com/api/remote-jobs?limit=${clampLimit(query.limit, 50)}${search}`,
        headers: JSON_HEADERS,
      });
      if (res.status !== 200) {
        ctx.log(`remotive: HTTP ${res.status}`);
        return;
      }
      let payload: { jobs?: { id: number; url: string; title: string; company_name?: string;
                 candidate_required_location?: string; publication_date?: string; description?: string }[] };
      try {
        payload = JSON.parse(res.body);
      } catch {
        ctx.log("remotive: malformed JSON response");
        return;
      }
      for (const j of payload.jobs ?? []) {
        yield {
          source: "remotive", sourceJobId: String(j.id), url: j.url, title: j.title,
          company: j.company_name, location: j.candidate_required_location, remote: true,
          description: htmlToText(j.description), postedAt: j.publication_date,
        } satisfies RawJob;
      }
    },
  };
}

// ---------- RemoteOK ----------
interface RemoteOkItem {
  id?: string; position?: string; company?: string; location?: string;
  url?: string; description?: string; date?: string; legal?: string;
}

export function remoteok(): Connector {
  return {
    id: "remoteok",
    meta: { kind: "aggregator", requiresImpersonate: false, expectedMinRecords: 1, rateLimit: { rps: 1 } },
    async *fetchJobs(ctx: ConnectorContext, _query: JobQuery): AsyncIterable<RawJob> {
      const res = await ctx.fetch({ url: "https://remoteok.com/api", headers: JSON_HEADERS });
      if (res.status !== 200) {
        ctx.log(`remoteok: HTTP ${res.status}`);
        return;
      }
      let items: RemoteOkItem[];
      try {
        items = JSON.parse(res.body);
      } catch {
        ctx.log("remoteok: malformed JSON response");
        return;
      }
      for (const j of items) {
        // The first element is { legal: "..." } — it has no id/position.
        if (!j.id || !j.position) continue;
        yield {
          source: "remoteok", sourceJobId: j.id, url: j.url ?? `https://remoteok.com/remote-jobs/${j.id}`,
          title: j.position, company: j.company, location: j.location, remote: true,
          description: htmlToText(j.description), postedAt: j.date,
        } satisfies RawJob;
      }
    },
  };
}

// ---------- Himalayas ----------
export function himalayas(): Connector {
  return {
    id: "himalayas",
    meta: { kind: "aggregator", requiresImpersonate: false, expectedMinRecords: 1, rateLimit: { rps: 1 } },
    async *fetchJobs(ctx: ConnectorContext, query: JobQuery): AsyncIterable<RawJob> {
      const res = await ctx.fetch({
        url: `https://himalayas.app/jobs/api?limit=${clampLimit(query.limit, 50)}`,
        headers: JSON_HEADERS,
      });
      if (res.status !== 200) {
        ctx.log(`himalayas: HTTP ${res.status}`);
        return;
      }
      let payload: { jobs?: { title: string; companyName?: string; applicationLink?: string; guid?: string;
                 locationRestrictions?: string[]; pubDate?: number; description?: string; pubDateISO?: string }[] };
      try {
        payload = JSON.parse(res.body);
      } catch {
        ctx.log("himalayas: malformed JSON response");
        return;
      }
      for (const j of payload.jobs ?? []) {
        const url = j.applicationLink ?? j.guid;
        if (!url || !j.title) continue;
        yield {
          source: "himalayas", sourceJobId: j.guid ?? url, url, title: j.title,
          company: j.companyName, location: j.locationRestrictions?.join(", "), remote: true,
          description: htmlToText(j.description),
          postedAt: j.pubDateISO ?? (j.pubDate ? new Date(j.pubDate * 1000).toISOString() : undefined),
        } satisfies RawJob;
      }
    },
  };
}

// ---------- Jobicy ----------
export function jobicy(): Connector {
  return {
    id: "jobicy",
    meta: { kind: "aggregator", requiresImpersonate: false, expectedMinRecords: 1, rateLimit: { rps: 1 } },
    async *fetchJobs(ctx: ConnectorContext, query: JobQuery): AsyncIterable<RawJob> {
      const res = await ctx.fetch({
        url: `https://jobicy.com/api/v2/remote-jobs?count=${clampLimit(query.limit, 50, 50)}`,
        headers: JSON_HEADERS,
      });
      if (res.status !== 200) {
        ctx.log(`jobicy: HTTP ${res.status}`);
        return;
      }
      let payload: { jobs?: { id: number; url: string; jobTitle: string; companyName?: string; jobGeo?: string;
                 jobDescription?: string; pubDate?: string; annualSalaryMin?: number; annualSalaryMax?: number;
                 salaryCurrency?: string }[] };
      try {
        payload = JSON.parse(res.body);
      } catch {
        ctx.log("jobicy: malformed JSON response");
        return;
      }
      for (const j of payload.jobs ?? []) {
        yield {
          source: "jobicy", sourceJobId: String(j.id), url: j.url, title: j.jobTitle,
          company: j.companyName, location: j.jobGeo, remote: true,
          description: htmlToText(j.jobDescription), postedAt: j.pubDate,
          salary: j.annualSalaryMin
            ? { min: j.annualSalaryMin, max: j.annualSalaryMax, currency: j.salaryCurrency }
            : undefined,
        } satisfies RawJob;
      }
    },
  };
}

// ---------- Arbeitnow ----------
export function arbeitnow(): Connector {
  return {
    id: "arbeitnow",
    meta: { kind: "aggregator", requiresImpersonate: false, expectedMinRecords: 1, rateLimit: { rps: 1 } },
    async *fetchJobs(ctx: ConnectorContext, _query: JobQuery): AsyncIterable<RawJob> {
      const res = await ctx.fetch({ url: "https://www.arbeitnow.com/api/job-board-api", headers: JSON_HEADERS });
      if (res.status !== 200) {
        ctx.log(`arbeitnow: HTTP ${res.status}`);
        return;
      }
      let payload: { data?: { slug: string; title: string; company_name?: string; location?: string; remote?: boolean;
                 url?: string; description?: string; created_at?: number }[] };
      try {
        payload = JSON.parse(res.body);
      } catch {
        ctx.log("arbeitnow: malformed JSON response");
        return;
      }
      for (const j of payload.data ?? []) {
        if (!j.title || !j.slug) continue;
        yield {
          source: "arbeitnow", sourceJobId: j.slug,
          url: j.url ?? `https://www.arbeitnow.com/view/${j.slug}`,
          title: j.title, company: j.company_name, location: j.location, remote: j.remote,
          description: htmlToText(j.description),
          postedAt: j.created_at ? new Date(j.created_at * 1000).toISOString() : undefined,
        } satisfies RawJob;
      }
    },
  };
}

// ---------- WeWorkRemotely (RSS) ----------
export function weworkremotely(): Connector {
  return {
    id: "weworkremotely",
    meta: { kind: "aggregator", requiresImpersonate: false, expectedMinRecords: 1, rateLimit: { rps: 1 } },
    async *fetchJobs(ctx: ConnectorContext, _query: JobQuery): AsyncIterable<RawJob> {
      const feed = "https://weworkremotely.com/categories/remote-programming-jobs.rss";
      const res = await ctx.fetch({ url: feed, headers: { accept: "application/rss+xml" } });
      if (res.status !== 200) {
        ctx.log(`weworkremotely: HTTP ${res.status}`);
        return;
      }
      for (const item of parseRssItems(res.body)) {
        const title = decodeXml(item.title ?? "");
        const link = decodeXml(item.link ?? "");
        if (!title || !link) continue;
        // WWR uses the format "Company Name: Position".
        const sep = title.indexOf(":");
        const company = item.company ? decodeXml(item.company) : sep > 0 ? title.slice(0, sep).trim() : undefined;
        const position = sep > 0 ? title.slice(sep + 1).trim() : title;
        yield {
          source: "weworkremotely",
          sourceJobId: decodeXml(item.guid ?? link),
          url: link,
          title: position || title,
          company,
          location: item.region ? decodeXml(item.region) : undefined,
          remote: true,
          description: htmlToText(decodeXml(item.description ?? "")),
          postedAt: item.pubDate ? new Date(item.pubDate).toISOString() : undefined,
        } satisfies RawJob;
      }
    },
  };
}

interface RssItem {
  title?: string; link?: string; description?: string; guid?: string;
  pubDate?: string; region?: string; company?: string;
}

/** Minimal RSS parser: enough for job board feeds, with no XML dependency. */
export function parseRssItems(xml: string): RssItem[] {
  const items: RssItem[] = [];
  for (const match of xml.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const block = match[1] ?? "";
    const pick = (tag: string): string | undefined => {
      const m = block.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`));
      return m?.[1]?.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").trim();
    };
    items.push({
      title: pick("title"), link: pick("link"), description: pick("description"),
      guid: pick("guid"), pubDate: pick("pubDate"), region: pick("region"), company: pick("company"),
    });
  }
  return items;
}

function decodeXml(text: string): string {
  return text
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, "&");
}
