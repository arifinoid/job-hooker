/**
 * JobStreet (SEEK) — public search API.
 *
 * Probe 2026-10-28 (docs/probes/probe-sources.sh): the HTML listing pages are
 * Cloudflare-protected (403 with plain HTTP, 200 only through TLS
 * impersonation), but the JSON API those pages call answers plain `fetch`:
 *
 *   GET https://{host}/api/jobsearch/v5/search?siteKey=ID-Main
 *       &sourcesystem=houston&keywords=...&where=...&page=1&pageSize=100
 *
 * So this connector is Tier-1: no curl-impersonate, no browser. It is still an
 * internal (undocumented) SEEK endpoint — see README for the stability caveat.
 *
 * The payload has no description, only a one-line `teaser`; postings are stored
 * without a description. (Bayt reads one from its detail page's JSON-LD; SEEK
 * exposes no such structured block, so fetching every detail page is not worth
 * it.) The job URL is kept so the detail page can be opened by the user.
 */
import type { JobQuery, RawJob } from "@jh/core";
import type { Connector, ConnectorContext, ConnectorMeta } from "./types.ts";
import { clampLimit } from "./types.ts";

export interface JobStreetSite {
  host: string;
  siteKey: string;
}

/** Country codes JobStreet actually serves (probe 2026-10-28: hk/th do not resolve). */
export const JOBSTREET_SITES: Record<string, JobStreetSite> = {
  id: { host: "id.jobstreet.com", siteKey: "ID-Main" },
  my: { host: "my.jobstreet.com", siteKey: "MY-Main" },
  sg: { host: "sg.jobstreet.com", siteKey: "SG-Main" },
  ph: { host: "ph.jobstreet.com", siteKey: "PH-Main" },
};

const LOCATION_COUNTRIES: Record<string, string> = {
  indonesia: "id",
  jakarta: "id",
  bandung: "id",
  surabaya: "id",
  semarang: "id",
  yogyakarta: "id",
  medan: "id",
  denpasar: "id",
  bali: "id",
  tangerang: "id",
  bekasi: "id",
  malaysia: "my",
  "kuala lumpur": "my",
  selangor: "my",
  penang: "my",
  johor: "my",
  "johor bahru": "my",
  ipoh: "my",
  singapore: "sg",
  philippines: "ph",
  manila: "ph",
  makati: "ph",
  taguig: "ph",
  cebu: "ph",
  davao: "ph",
  "quezon city": "ph",
};

/** Map a free-form location to the JobStreet country code it should query. */
export function jobStreetCountryForLocation(location?: string): string | undefined {
  if (!location) return undefined;
  const normalized = location.toLowerCase().trim();
  for (const [needle, country] of Object.entries(LOCATION_COUNTRIES)) {
    if (normalized.includes(needle)) return country;
  }
  return undefined;
}

export interface JobStreetSearchParams {
  keywords?: string;
  where?: string;
  page?: number;
  pageSize?: number;
}

/** Build the search URL. `where` is the SEEK location filter (e.g. "Jakarta"). */
export function jobStreetSearchUrl(site: JobStreetSite, params: JobStreetSearchParams = {}): string {
  const search = new URLSearchParams({
    siteKey: site.siteKey,
    sourcesystem: "houston",
    page: String(params.page ?? 1),
    pageSize: String(params.pageSize ?? 30),
  });
  if (params.keywords) search.set("keywords", params.keywords);
  if (params.where) search.set("where", params.where);
  return `https://${site.host}/api/jobsearch/v5/search?${search.toString()}`;
}

interface JobStreetItem {
  id?: string | number | null;
  title?: string | null;
  companyName?: string | null;
  advertiser?: { description?: string | null } | null;
  employer?: { name?: string | null } | null;
  listingDate?: string | null;
  locations?: { label?: string | null }[] | null;
  workArrangements?: { data?: { label?: { text?: string | null } | null }[] | null } | null;
  workTypes?: string[] | null;
  teaser?: string | null;
}

/**
 * Pure parser (no I/O) — testable with a JSON fixture.
 * Returns [] on anything unexpected: a shape change must surface as "degraded"
 * upstream, never as a crash.
 */
export function parseJobStreetSearch(body: string, host: string): RawJob[] {
  let payload: { data?: unknown };
  try {
    payload = JSON.parse(body) as { data?: unknown };
  } catch {
    return [];
  }

  const items = Array.isArray(payload.data) ? (payload.data as JobStreetItem[]) : [];
  const jobs: RawJob[] = [];

  for (const item of items) {
    const id = item.id === undefined || item.id === null ? "" : String(item.id);
    const title = item.title?.trim();
    if (!id || !title) continue;

    const locations = (item.locations ?? [])
      .map((loc) => loc.label?.trim())
      .filter((label): label is string => Boolean(label));
    const arrangement = (item.workArrangements?.data ?? [])
      .map((entry) => entry.label?.text ?? "")
      .join(" ");
    const remote = /remote/i.test(arrangement);

    jobs.push({
      source: "jobstreet",
      sourceJobId: id,
      url: `https://${host}/job/${id}`,
      title,
      company: item.companyName?.trim() || item.advertiser?.description?.trim() || item.employer?.name?.trim() || undefined,
      location: locations.length ? [...new Set(locations)].join(", ") : undefined,
      remote,
      postedAt: item.listingDate ?? undefined,
      raw: item,
    });
  }

  return jobs;
}

const META: ConnectorMeta = {
  kind: "aggregator",
  requiresImpersonate: false,
  // Verified 2026-10-28: one "software engineer" query returns 2.160 postings in ID.
  // 5 catches a silent structure change without failing narrow queries.
  expectedMinRecords: 5,
  rateLimit: { rps: 1 },
};

export function jobstreet(countries: string[] = ["id"]): Connector {
  return {
    id: "jobstreet",
    meta: META,
    async *fetchJobs(ctx: ConnectorContext, query: JobQuery): AsyncIterable<RawJob> {
      const limit = clampLimit(query.limit, 30, 200);
      const pageSize = Math.min(100, limit);
      const keywords = query.keywords?.length ? query.keywords : [undefined];
      const requested = jobStreetCountryForLocation(query.location);
      const targets = requested ? [requested] : countries;
      const seen = new Set<string>();
      let emitted = 0;

      for (const country of targets) {
        const site = JOBSTREET_SITES[country];
        if (!site) {
          ctx.log(`jobstreet: unknown country "${country}" (known: ${Object.keys(JOBSTREET_SITES).join(", ")})`);
          continue;
        }
        for (const keyword of keywords) {
          for (let page = 1; emitted < limit; page++) {
            // Only filter by location when the site was derived from it; passing
            // "Riyadh" to the Indonesian site would just return 0 rows.
            const where = requested ? query.location : undefined;
            const url = jobStreetSearchUrl(site, { keywords: keyword, where, page, pageSize });

            const res = await ctx.fetch({
              url,
              headers: { accept: "application/json" },
              timeoutMs: 30_000,
            });
            if (res.status !== 200) {
              ctx.log(`jobstreet/${country}: HTTP ${res.status}`, { status: res.status });
              break;
            }

            const jobs = parseJobStreetSearch(res.body, site.host);
            if (jobs.length === 0) {
              if (page === 1) {
                ctx.log(
                  `jobstreet/${country}/${keyword ?? "*"}: HTTP 200 but 0 jobs — payload shape may have changed`,
                );
              }
              break;
            }

            for (const job of jobs) {
              if (seen.has(job.sourceJobId)) continue;
              seen.add(job.sourceJobId);
              emitted++;
              yield job;
              if (emitted >= limit) break;
            }

            ctx.log(`jobstreet/${country}/${keyword ?? "*"} page ${page}: ${jobs.length} job`);
            // A short page means this is the last one.
            if (jobs.length < pageSize) break;
          }
        }
      }
    },
  };
}
