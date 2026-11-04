/**
 * jobs.ch — HTML + embedded JSON-LD (Tier-1: plain HTTP, no impersonation).
 *
 * Verified 2026-11-03:
 *   GET /en/vacancies/?term=engineer&page=2 → 200, 20 postings, no overlap with page 1
 *   GET /en/vacancies/?term=engineer&location=Zurich → narrower result set
 *   GET /en/vacancies/detail/<uuid>/ → 200, full JobPosting JSON-LD (~1.7 KB description)
 *
 * The listing page ships the results as an `ItemList` of `JobPosting` entries in a
 * <script type="application/ld+json"> block, so the private
 * /api/v1/public/search endpoint is NOT used — robots.txt disallows /api/.
 * Unknown query params are ignored by the site (only term, location, page work).
 *
 * The listing description is one sentence ("We are looking for ... to join our
 * team."), so every posting is enriched from its detail page. A failed detail is
 * not fatal: the job is still emitted, just without the longer description.
 */
import type { JobQuery, RawJob } from "@jh/core";
import { htmlToText } from "@jh/core";
import type { Connector, ConnectorContext, ConnectorMeta } from "./types.ts";
import { clampLimit } from "./types.ts";

const BASE = "https://www.jobs.ch";
/** Verified 2026-11-03: the listing always renders 20 postings per page. */
const PAGE_SIZE = 20;

interface PostalAddress {
  addressLocality?: string;
  addressRegion?: string;
  addressCountry?: string;
}

interface JsonLdJobPosting {
  "@type"?: string;
  title?: string;
  description?: string;
  datePosted?: string;
  identifier?: { value?: unknown } | string;
  url?: string;
  hiringOrganization?: { name?: string };
  jobLocation?: { address?: PostalAddress };
  baseSalary?: { currency?: string; value?: { minValue?: unknown; maxValue?: unknown } | unknown };
}

export interface JobsChDetail {
  description?: string;
  postedAt?: string;
  salary?: { min?: number; max?: number; currency?: string };
}

const META: ConnectorMeta = {
  kind: "html",
  requiresImpersonate: false,
  // Verified 2026-11-03: one "engineer" query returns dozens of pages of 20.
  // 5 catches a silent structure change without failing narrow queries.
  expectedMinRecords: 5,
  rateLimit: { rps: 1 },
};

function text(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const plain = htmlToText(value);
  return plain || undefined;
}

/** Every JSON-LD block on the page; a block that is not JSON is skipped. */
function ldJsonBlocks(html: string): unknown[] {
  const blocks: unknown[] = [];
  for (const match of html.matchAll(
    /<script[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/g,
  )) {
    try {
      blocks.push(JSON.parse(match[1]!));
    } catch {
      // A malformed block must not hide the other blocks on the page.
    }
  }
  return blocks;
}

/**
 * Depth-first search for `JobPosting` nodes. The listing wraps them in
 * ItemList → ListItem → item, the detail page in a @graph array; walking every
 * object value handles both without a schema-specific path.
 */
function collectPostings(data: unknown, out: JsonLdJobPosting[] = []): JsonLdJobPosting[] {
  if (Array.isArray(data)) {
    for (const item of data) collectPostings(item, out);
    return out;
  }
  if (!data || typeof data !== "object") return out;
  const record = data as Record<string, unknown>;
  if (record["@type"] === "JobPosting") {
    out.push(record as JsonLdJobPosting);
    return out;
  }
  for (const value of Object.values(record)) {
    if (value && typeof value === "object") collectPostings(value, out);
  }
  return out;
}

function jobId(posting: JsonLdJobPosting, url: string): string | undefined {
  const identifier = posting.identifier;
  const value = typeof identifier === "string" ? identifier : identifier?.value;
  if (typeof value === "string" && value.trim()) return value.trim();
  return url.match(/\/detail\/([^/?#]+)/)?.[1];
}

function locationOf(posting: JsonLdJobPosting): string | undefined {
  const address = posting.jobLocation?.address;
  if (!address) return undefined;
  // The detail page sometimes reports the city as addressRegion, so both are
  // candidates; the country alone is not a location.
  const parts = [address.addressLocality, address.addressRegion]
    .map((part) => part?.trim())
    .filter((part): part is string => Boolean(part));
  if (parts.length > 0) return [...new Set(parts)].join(", ");
  return address.addressCountry?.trim() || undefined;
}

function salaryOf(posting: JsonLdJobPosting): JobsChDetail["salary"] {
  const salary = posting.baseSalary;
  if (!salary || typeof salary !== "object") return undefined;
  const value = salary.value;
  const min = typeof value === "object" && value !== null
    ? Number((value as { minValue?: unknown }).minValue)
    : Number(value);
  const max = typeof value === "object" && value !== null
    ? Number((value as { maxValue?: unknown }).maxValue)
    : Number(value);
  const currency = typeof salary.currency === "string" ? salary.currency : undefined;
  if (!Number.isFinite(min) && !Number.isFinite(max)) return undefined;
  return {
    min: Number.isFinite(min) ? min : undefined,
    max: Number.isFinite(max) ? max : undefined,
    currency,
  };
}

function toRawJob(posting: JsonLdJobPosting): RawJob | undefined {
  const url = typeof posting.url === "string" ? posting.url : undefined;
  const title = typeof posting.title === "string" ? posting.title.trim() : "";
  if (!url || !title) return undefined;
  const id = jobId(posting, url);
  if (!id) return undefined;
  return {
    source: "jobsch",
    sourceJobId: id,
    url,
    title,
    company: posting.hiringOrganization?.name?.trim() || undefined,
    location: locationOf(posting),
    description: text(posting.description),
    postedAt: typeof posting.datePosted === "string" ? posting.datePosted : undefined,
  };
}

export function parseJobsChListing(html: string): RawJob[] {
  const jobs: RawJob[] = [];
  const seen = new Set<string>();
  for (const block of ldJsonBlocks(html)) {
    for (const posting of collectPostings(block)) {
      const job = toRawJob(posting);
      if (!job || seen.has(job.sourceJobId)) continue;
      seen.add(job.sourceJobId);
      jobs.push(job);
    }
  }
  return jobs;
}

export function parseJobsChDetail(html: string): JobsChDetail {
  for (const block of ldJsonBlocks(html)) {
    const [posting] = collectPostings(block);
    if (!posting) continue;
    return {
      description: text(posting.description),
      postedAt: typeof posting.datePosted === "string" ? posting.datePosted : undefined,
      salary: salaryOf(posting),
    };
  }
  return {};
}

export function jobsChSearchUrl(query: JobQuery, page = 1): string {
  const params = new URLSearchParams();
  const term = (query.keywords ?? []).map((keyword) => keyword.trim()).filter(Boolean).join(" ");
  if (term) params.set("term", term);
  if (query.location?.trim()) params.set("location", query.location.trim());
  if (page > 1) params.set("page", String(page));
  const search = params.toString();
  return `${BASE}/en/vacancies/${search ? `?${search}` : ""}`;
}

export function jobsch(): Connector {
  return {
    id: "jobsch",
    meta: META,
    async *fetchJobs(ctx: ConnectorContext, query: JobQuery): AsyncIterable<RawJob> {
      const limit = clampLimit(query.limit, 30, 200);
      // Pages hold 20 postings; one spare page covers the rows already seen.
      const maxPages = Math.min(10, Math.ceil(limit / PAGE_SIZE) + 1);
      const seen = new Set<string>();
      let emitted = 0;
      let described = 0;

      for (let page = 1; page <= maxPages && emitted < limit; page++) {
        const res = await ctx.fetch({
          url: jobsChSearchUrl(query, page),
          headers: { accept: "text/html" },
          timeoutMs: 30_000,
        });
        if (res.status !== 200) {
          ctx.log(`jobsch: HTTP ${res.status} on page ${page}`, { status: res.status });
          return;
        }
        const parsed = parseJobsChListing(res.body);
        if (parsed.length === 0) {
          if (page === 1) {
            ctx.log("jobsch: HTTP 200 but 0 postings — the JSON-LD structure may have changed");
          }
          return;
        }

        let fresh = 0;
        for (const job of parsed) {
          if (emitted >= limit) break;
          if (seen.has(job.sourceJobId)) continue;
          seen.add(job.sourceJobId);
          fresh++;

          const detail = await ctx.fetch({
            url: job.url,
            headers: { accept: "text/html" },
            timeoutMs: 30_000,
          });
          const extra = detail.status === 200 ? parseJobsChDetail(detail.body) : {};
          if (extra.description) described++;
          emitted++;
          yield {
            ...job,
            description: extra.description ?? job.description,
            postedAt: extra.postedAt ?? job.postedAt,
            salary: extra.salary ?? job.salary,
          };
        }

        ctx.log(`jobsch: page ${page} → ${parsed.length} postings (${fresh} new)`);
        if (fresh === 0) return;
      }

      ctx.log(`jobsch: ${emitted} postings, ${described} with a detail description`);
    },
  };
}
