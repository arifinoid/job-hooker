/**
 * Bayt.com — HTML + Cloudflare.
 *
 * Two things are ALREADY verified and must be preserved:
 * 1. Requires `impersonate` mode with a modern profile. Plain curl → 403 (§6.2 brainstorm).
 *    As of 2026-10, only the `safari15_5` profile passes Cloudflare; chrome116/ff117 → 403.
 * 2. MUST use the `?text=` query param, NOT a slug path. `/en/uae/jobs/software-engineer-jobs/`
 *    → 403, whereas `/en/uae/jobs/?text=software+engineer` → 200 (§6.3).
 *
 * Card structure (verified 2026-10-07, recorded in docs/02-tech-spec.md §14):
 *   <li data-js-job data-job-id="5491797">
 *     <img class="jb-logo" title="Michael Page logo">
 *     <a data-js-link href="/en/uae/jobs/sap-technical-project-manager-5491797/"
 *        title="SAP Technical Project Manager">
 *     <dt class="... jb-label-location ..."><span>Dubai</span>, <span>UAE</span></dt>
 *     <dt class="... jb-label-careerlevel ...">Management</dt>
 */
import type { JobQuery, RawJob } from "@jh/core";
import { htmlToText, mapCareerLevel } from "@jh/core";
import type { Connector, ConnectorContext, ConnectorMeta } from "./types.ts";
import { clampLimit } from "./types.ts";

const BASE = "https://www.bayt.com";
const PROFILE = "safari15_5" as const;

const LOCATION_COUNTRIES: Record<string, string> = {
  jakarta: "indonesia",
  indonesia: "indonesia",
  singapore: "singapore",
  malaysia: "malaysia",
  "kuala lumpur": "malaysia",
  riyadh: "saudi-arabia",
  jeddah: "saudi-arabia",
  mecca: "saudi-arabia",
  makkah: "saudi-arabia",
  madinah: "saudi-arabia",
  medina: "saudi-arabia",
  "saudi arabia": "saudi-arabia",
  dubai: "uae",
  "abu dhabi": "uae",
  uae: "uae",
  "united arab emirates": "uae",
  qatar: "qatar",
  doha: "qatar",
  kuwait: "kuwait",
  "kuwait city": "kuwait",
  bahrain: "bahrain",
  manama: "bahrain",
  oman: "oman",
  muscat: "oman",
  jordan: "jordan",
  amman: "jordan",
};

/** Map a free-form location to the Bayt country slug it should query. */
export function baytCountryForLocation(location?: string): string | undefined {
  if (!location) return undefined;
  const normalized = location.toLowerCase().trim();
  for (const [needle, country] of Object.entries(LOCATION_COUNTRIES)) {
    if (normalized.includes(needle)) return country;
  }
  return undefined;
}

const META: ConnectorMeta = {
  kind: "html",
  requiresImpersonate: true,
  // Test result: 30 jobs for one query. A threshold of 5 catches degradation without
  // false positives when the query is genuinely narrow.
  expectedMinRecords: 5,
  rateLimit: { rps: 0.5 },
};

export interface ParsedBaytJob extends RawJob {}

/**
 * Pure parser (no I/O) — testable with HTML fixtures.
 * Regex is used (not a DOM parser) because the structure is stable and it yields
 * zero dependencies; this is a deliberate choice, not laziness.
 */
export function parseBaytJobs(html: string): ParsedBaytJob[] {
  const jobs: ParsedBaytJob[] = [];
  const openingTag = /<li[^>]*data-js-job[^>]*>/g;
  const marks: { tag: string; contentStart: number }[] = [];
  for (const m of html.matchAll(openingTag)) {
    marks.push({ tag: m[0], contentStart: (m.index ?? 0) + m[0].length });
  }

  for (let i = 0; i < marks.length; i++) {
    const mark = marks[i]!;
    const next = marks[i + 1];
    const seg = html.slice(mark.contentStart, next ? next.contentStart : html.length);

    const id = mark.tag.match(/data-job-id="(\d+)"/)?.[1] ?? seg.match(/data-job-id="(\d+)"/)?.[1];
    const anchor = seg.match(/<a[^>]*data-js-link[^>]*>/)?.[0] ?? "";
    const href = anchor.match(/href="([^"]+)"/)?.[1];
    const title = anchor.match(/title="([^"]*)"/)?.[1]?.trim() || seg.match(/<a[^>]*data-js-link[^>]*>([^<]+)</)?.[1]?.trim();
    if (!id || !href || !title) continue;

    const company = seg
      .match(/<img[^>]*class="[^"]*jb-logo[^"]*"[^>]*title="([^"]*)"/)?.[1]
      ?.replace(/\s*logo$/i, "")
      .trim();

    // The location is inside nested <span>s, NOT direct text.
    const locationBlock = seg.match(/<dt[^>]*jb-label-location[^>]*>([\s\S]*?)<\/dt>/)?.[1];
    const location = locationBlock
      ? [...locationBlock.matchAll(/<span>([^<]+)<\/span>/g)].map((m) => m[1]!.trim()).join(", ")
      : undefined;

    const levelBlock = seg.match(/<dt[^>]*jb-label-careerlevel[^>]*>([\s\S]*?)<\/dt>/)?.[1];
    const levelText = levelBlock
      ? ([...levelBlock.matchAll(/<span>([^<]+)<\/span>/g)].map((m) => m[1]!.trim()).join(", ") ||
         levelBlock.replace(/<[^>]+>/g, " ").trim())
      : undefined;

    jobs.push({
      source: "bayt",
      sourceJobId: id,
      url: href.startsWith("http") ? href : BASE + href,
      title,
      company: company || undefined,
      location: location || undefined,
      seniority: mapCareerLevel(levelText),
      remote: /remote/i.test(title),
    });
  }
  return jobs;
}

export interface BaytDetail {
  description?: string;
  postedAt?: string;
}

function findJobPosting(data: unknown): Record<string, unknown> | undefined {
  const items = Array.isArray(data) ? data : [data];
  for (const item of items) {
    if (item && typeof item === "object" && (item as { "@type"?: unknown })["@type"] === "JobPosting") {
      return item as Record<string, unknown>;
    }
  }
  return undefined;
}

/**
 * Pure parser for a job detail page (no I/O) — testable with an HTML fixture.
 *
 * The card carries no description, but the detail page embeds a schema.org
 * JobPosting as JSON-LD, which is stable markup rather than a layout class
 * (the visible body sits in generic `col is-8-d` divs). `description` there is
 * HTML, so it is converted to text the same way every other connector does.
 */
export function parseBaytDetail(html: string): BaytDetail {
  const block = html.match(/<script[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/)?.[1];
  if (!block) return {};
  let data: unknown;
  try {
    data = JSON.parse(block);
  } catch {
    return {};
  }
  const posting = findJobPosting(data);
  if (!posting) return {};
  const description = typeof posting.description === "string" ? htmlToText(posting.description) : "";
  const postedAt = typeof posting.datePosted === "string" ? posting.datePosted : undefined;
  return { description: description || undefined, postedAt };
}

export function bayt(countries: string[]): Connector {
  return {
    id: "bayt",
    meta: META,
    async *fetchJobs(ctx: ConnectorContext, query: JobQuery): AsyncIterable<RawJob> {
      const limit = clampLimit(query.limit, 30, 200);
      const keywords = query.keywords?.length ? query.keywords : [""];
      const requested = baytCountryForLocation(query.location);
      const targets = requested ? [requested] : countries;
      let emitted = 0;
      let described = 0;

      for (const country of targets) {
        for (const keyword of keywords) {
          if (emitted >= limit) return;
          // controlled fan-out: country × keyword combinations, one request each.
          const params = new URLSearchParams();
          if (keyword) params.set("text", keyword);
          if (query.remote) params.set("remote", "1");
          const url = `${BASE}/en/${country}/jobs/?${params.toString()}`;

          const res = await ctx.fetch({
            url,
            mode: "impersonate",
            profile: PROFILE,
            timeoutMs: 30_000,
          });
          if (res.status !== 200) {
            ctx.log(`bayt/${country}: HTTP ${res.status} (requires impersonate mode)`, { status: res.status });
            continue;
          }
          const parsed = parseBaytJobs(res.body);
          if (parsed.length === 0) {
            ctx.log(`bayt/${country}/${keyword || "*"}: HTTP 200 but 0 cards — HTML structure may have changed`);
            continue;
          }

          for (const job of parsed) {
            if (emitted >= limit) break;
            // The card has no description; the detail page's JSON-LD does. A
            // detail that fails (Cloudflare, expired posting) is not fatal: the
            // job is still emitted, just without a description.
            const detail = await ctx.fetch({
              url: job.url,
              mode: "impersonate",
              profile: PROFILE,
              timeoutMs: 30_000,
            });
            const extra = detail.status === 200 ? parseBaytDetail(detail.body) : {};
            if (extra.description) described++;
            emitted++;
            yield {
              ...job,
              description: extra.description,
              postedAt: extra.postedAt ?? job.postedAt,
            };
          }

          ctx.log(
            `bayt/${country}/${keyword || "*"}: ${parsed.length} job, ${described} with description`,
          );
        }
      }
    },
  };
}
