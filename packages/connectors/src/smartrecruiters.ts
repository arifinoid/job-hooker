/**
 * SmartRecruiters postings API.
 *
 * WARNING (probe finding §6.3): this endpoint replies with HTTP 200 and
 * `{"totalFound":0,"content":[]}` for a WRONG company id. The status code
 * cannot be trusted — completeness must be verified from `totalFound`.
 *
 * The list endpoint (`/postings`) carries no description; only the detail
 * endpoint (`/postings/{id}`) returns `jobAd.sections`. So one extra request
 * per posting is needed to store a description. Both endpoints are plain JSON
 * (Tier-1, no impersonation). A detail that fails is logged and the posting is
 * still emitted, without a description, so one bad call never drops the job.
 */
import type { JobQuery, RawJob } from "@jh/core";
import { htmlToText } from "@jh/core";
import type { Connector, ConnectorContext } from "./types.ts";
import { clampLimit } from "./types.ts";

interface SrPosting {
  id: string;
  name?: string;
  releasedDate?: string;
  ref?: string;
  location?: {
    city?: string;
    region?: string;
    country?: string;
    remote?: boolean;
    hybrid?: boolean;
    fullLocation?: string;
  };
}

interface SrResponse {
  totalFound?: number;
  content?: SrPosting[];
}

interface SrAdSection {
  title?: string;
  text?: string;
}

interface SrDetail {
  jobAd?: { sections?: Record<string, SrAdSection> };
}

/**
 * Pure parser for the list payload. Returns the postings as-is; [] on a shape
 * change so it surfaces as "0 jobs" upstream instead of a crash.
 */
export function parseSmartRecruitersList(body: string): SrPosting[] {
  try {
    const payload = JSON.parse(body) as SrResponse;
    return Array.isArray(payload.content) ? payload.content : [];
  } catch {
    return [];
  }
}

/**
 * Build the description from a detail payload. Only the sections that carry
 * the actual posting are kept: companyDescription is the same boilerplate on
 * every posting of a company, so including it would drown the real content.
 */
export function parseSmartRecruitersDetail(body: string): string | undefined {
  let detail: SrDetail;
  try {
    detail = JSON.parse(body) as SrDetail;
  } catch {
    return undefined;
  }
  const sections = detail.jobAd?.sections;
  if (!sections) return undefined;

  const parts = ["jobDescription", "qualifications", "additionalInformation"]
    .map((key) => htmlToText(sections[key]?.text))
    .filter((text) => text.length > 0);

  return parts.length > 0 ? parts.join("\n\n") : undefined;
}

async function smartRecruitersDescription(
  ctx: ConnectorContext,
  companyId: string,
  postingId: string,
): Promise<string | undefined> {
  const url = `https://api.smartrecruiters.com/v1/companies/${encodeURIComponent(companyId)}/postings/${encodeURIComponent(postingId)}`;
  const res = await ctx.fetch({ url, headers: { accept: "application/json" } });
  return res.status === 200 ? parseSmartRecruitersDetail(res.body) : undefined;
}

function locationOf(p: SrPosting): string | undefined {
  const loc = p.location;
  if (!loc) return undefined;
  return (
    loc.fullLocation ??
    ([loc.city, loc.region, loc.country?.toUpperCase()].filter(Boolean).join(", ") || undefined)
  );
}

export function smartrecruiters(companyIds: string[]): Connector {
  return {
    id: "smartrecruiters",
    meta: { kind: "ats", requiresImpersonate: false, expectedMinRecords: 1, rateLimit: { rps: 2 } },
    async *fetchJobs(ctx: ConnectorContext, query: JobQuery): AsyncIterable<RawJob> {
      // The API caps a page at 100; a larger limit would need pagination, which
      // is out of scope. Default to one full page.
      const limit = clampLimit(query.limit, 100, 100);
      let emitted = 0;

      for (const companyId of companyIds) {
        if (emitted >= limit) return;
        const url = `https://api.smartrecruiters.com/v1/companies/${encodeURIComponent(companyId)}/postings?limit=100`;
        const res = await ctx.fetch({ url, headers: { accept: "application/json" } });
        if (res.status !== 200) {
          ctx.log(`smartrecruiters/${companyId}: HTTP ${res.status} — skipped`, { status: res.status });
          continue;
        }
        const postings = parseSmartRecruitersList(res.body);
        // This is the silent-failure detection: 200 but no postings = wrong id.
        if (postings.length === 0) {
          ctx.log(
            `smartrecruiters/${companyId}: HTTP 200 but 0 postings — the company id is probably wrong (not a network error)`,
          );
          continue;
        }

        let described = 0;
        for (const p of postings) {
          if (emitted >= limit) break;
          if (!p.name) continue;

          const description = await smartRecruitersDescription(ctx, companyId, p.id);
          if (description) described++;

          emitted++;
          yield {
            source: "smartrecruiters",
            sourceJobId: `${companyId}:${p.id}`,
            // `ref` is the API resource (api.smartrecruiters.com/v1/...), not a page a
            // human or the autofill can open. Verified 2026-11-03: the public page is
            // /<companyIdentifier>/<postingId> and returns 200 with the same title.
            url: `https://jobs.smartrecruiters.com/${companyId}/${p.id}`,
            title: p.name,
            company: companyId,
            location: locationOf(p),
            remote: p.location?.remote,
            postedAt: p.releasedDate,
            description,
            raw: p,
          } satisfies RawJob;
        }

        ctx.log(`smartrecruiters/${companyId}: ${emitted} job, ${described} with description`);
      }
    },
    // sourceJobId is "<company>:<posting>" because one connector serves many boards.
    describe: async (ctx, target) => {
      const [companyId, postingId] = target.sourceJobId.split(":");
      if (!companyId || !postingId) return undefined;
      return smartRecruitersDescription(ctx, companyId, postingId);
    },
  };
}
