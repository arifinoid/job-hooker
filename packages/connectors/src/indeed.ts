/**
 * Indeed.com — HTML + TLS impersonation (Tier-2).
 *
 * Verified facts (probe 2026-10-07, docs/00-brainstorm.md §6.1) that this
 * connector must preserve:
 *  1. Plain fetch/curl → HTTP 403. Cloudflare blocks on the TLS fingerprint,
 *     not on headers (§6.2), so `impersonate` mode is a REQUIREMENT, not an
 *     optimization.
 *  2. Search URLs must use query params (`/jobs?q=...&l=...`). Slug paths are
 *     filtered harder (§6.3).
 *  3. One query returns ~1.7MB of HTML with 46 `data-jk` markers and 32
 *     `jobTitle` elements.
 *
 * A card looks like this (Indeed "mosaic provider"):
 *   <div class="cardOutline" data-jk="1kgq7s3">
 *     <a class="tapItem" href="/viewjob?jk=1abc...&vjs=1">
 *       <h2 class="jobTitle jcs-JobTitle">Backend Engineer</h2>
 *       <div class="companyLocation">
 *         <span class="company">Acme Corp</span>
 *         <div class="location">Jakarta</div>
 *       </div>
 *       <div class="date">2 days ago</div>
 *     </a>
 *   </div>
 * but the order of the title link, the title block and the meta block differs
 * between the mosaic layout and the older `cardOutline` layout. The parser
 * therefore anchors on the two things that are stable in every layout — the
 * `jk=` job id and the `jobTitle` element — and reads the surrounding fields
 * from the block between two job titles.
 *
 * LIVE VERIFICATION (2026-10-29, curl-impersonate 0.6.1, id.indeed.com):
 *  - chrome116 → HTTP 403 "Security Check - Indeed.com", safari15_5 → 403,
 *    ff117 → HTTP 200. `chrome124` is not in the shipped build at all.
 *  - The live card nests an `a.jcs-JobTitle` inside the `h3.jobTitle`. The
 *    title element must therefore be the OUTER one, or the card block ends at
 *    the inner anchor — see `findTitleElements`.
 *  - Company, location and snippet are only exposed as `data-testid`
 *    (`company-name`, `text-location`, `belowJobSnippet`); the class-based
 *    selectors of the older layout no longer match.
 *
 * The health check is still the safety net: a markup change yields 0 records,
 * which is recorded as `degraded` — never as a silent success (§6.3).
 */
import type { JobQuery, RawJob } from "@jh/core";
import { htmlToText, inferSeniority, mapCareerLevel } from "@jh/core";
import { DegradedSourceError } from "@jh/fetcher";
import type { FetchResponse, ImpersonateProfile } from "@jh/fetcher";
import type { Connector, ConnectorContext, ConnectorMeta } from "./types.ts";
import { clampLimit } from "./types.ts";

const DEFAULT_HOST = "www.indeed.com";
const DEFAULT_LIMIT = 30;
const MAX_LIMIT = 100;

/**
 * Fingerprints to try, in order. Rotating is the documented mitigation for
 * "the fingerprint changed" (§6.4).
 *
 * Order is measured, not guessed (2026-10-29, curl-impersonate 0.6.1):
 * `ff117` → HTTP 200, `safari15_5` → 403, `chrome116` → 403. `chrome124` was
 * in the chain before and always failed with "binary not found" — that build
 * ships up to chrome116, so it is gone. The two rejected profiles stay behind
 * `ff117` in case Indeed changes its mind about them again.
 */
const PROFILE_CHAIN: readonly ImpersonateProfile[] = ["ff117", "safari15_5", "chrome116"];

/** Country code → Indeed country host. */
export const INDEED_COUNTRY_HOSTS: Record<string, string> = {
  us: "www.indeed.com",
  id: "id.indeed.com",
  sg: "sg.indeed.com",
  my: "my.indeed.com",
  ph: "ph.indeed.com",
  th: "th.indeed.com",
  vn: "vn.indeed.com",
  uk: "uk.indeed.com",
  ie: "ie.indeed.com",
  au: "au.indeed.com",
  nz: "nz.indeed.com",
  ca: "ca.indeed.com",
  ae: "ae.indeed.com",
  sa: "sa.indeed.com",
  qa: "qa.indeed.com",
  kw: "kw.indeed.com",
  bh: "bh.indeed.com",
  om: "om.indeed.com",
  nl: "nl.indeed.com",
  de: "de.indeed.com",
  fr: "fr.indeed.com",
  es: "es.indeed.com",
  it: "it.indeed.com",
  br: "br.indeed.com",
  mx: "mx.indeed.com",
  in: "in.indeed.com",
  za: "za.indeed.com",
};

/** Free-form location → country code, so the right country host is queried. */
const LOCATION_COUNTRIES: Record<string, string> = {
  jakarta: "id",
  indonesia: "id",
  bandung: "id",
  surabaya: "id",
  denpasar: "id",
  singapore: "sg",
  malaysia: "my",
  "kuala lumpur": "my",
  philippines: "ph",
  manila: "ph",
  thailand: "th",
  bangkok: "th",
  vietnam: "vn",
  "hanoi": "vn",
  "ho chi minh": "vn",
  "united kingdom": "uk",
  "london": "uk",
  "manchester": "uk",
  ireland: "ie",
  dublin: "ie",
  australia: "au",
  sydney: "au",
  melbourne: "au",
  "new zealand": "nz",
  canada: "ca",
  toronto: "ca",
  "united arab emirates": "ae",
  dubai: "ae",
  "abu dhabi": "ae",
  "saudi arabia": "sa",
  riyadh: "sa",
  jeddah: "sa",
  qatar: "qa",
  doha: "qa",
  kuwait: "kw",
  bahrain: "bh",
  manama: "bh",
  oman: "om",
  muscat: "om",
  netherlands: "nl",
  amsterdam: "nl",
  germany: "de",
  berlin: "de",
  france: "fr",
  paris: "fr",
  spain: "es",
  madrid: "es",
  italy: "it",
  milan: "it",
  brazil: "br",
  "sao paulo": "br",
  mexico: "mx",
  india: "in",
  bangalore: "in",
  "south africa": "za",
  "cape town": "za",
};

/** The Indeed country host that serves the listings for a free-form location. */
export function indeedHostForLocation(location?: string): string {
  if (!location) return DEFAULT_HOST;
  const normalized = location.toLowerCase().trim();
  for (const [needle, country] of Object.entries(LOCATION_COUNTRIES)) {
    if (normalized.includes(needle)) {
      return INDEED_COUNTRY_HOSTS[country] ?? DEFAULT_HOST;
    }
  }
  return DEFAULT_HOST;
}

export interface IndeedSearchOptions {
  host: string;
  keyword?: string;
  location?: string;
  /** Only postings posted within N days. */
  days?: number;
  /** Result offset (pagination). */
  start?: number;
}

/**
 * Builds the search URL. Query params only — Indeed filters slug paths harder
 * than a plain search URL (§6.3).
 */
export function indeedSearchUrl(options: IndeedSearchOptions): string {
  const params = new URLSearchParams();
  if (options.keyword) params.set("q", options.keyword);
  if (options.location) params.set("l", options.location);
  if (options.days && options.days > 0) params.set("fromage", String(options.days));
  if (options.start && options.start > 0) params.set("start", String(options.start));
  const query = params.toString();
  return `https://${options.host}/jobs${query ? `?${query}` : ""}`;
}

// ============ HTML parsing ============

const TAG_PATTERN = /<([a-z][a-z0-9]*)\b([^>]*)>/gi;
const VOID_TAGS = new Set(["img", "br", "hr", "input", "meta", "link", "source"]);

interface ElementMatch {
  /** Offset of the opening tag. */
  start: number;
  /** Offset just after the opening tag. */
  contentStart: number;
  /** Offset of the closing tag (end of the element when it has none). */
  contentEnd: number;
  inner: string;
  attrs: string;
  tag: string;
}

/** Offset of the closing tag for `tag`, honouring nested elements of the same name. */
function findClosingTag(html: string, from: number, tag: string): number {
  const open = new RegExp(`<${tag}\\b`, "gi");
  const close = new RegExp(`</${tag}\\s*>`, "gi");
  let depth = 1;
  let cursor = from;
  while (depth > 0) {
    open.lastIndex = cursor;
    close.lastIndex = cursor;
    const nextOpen = open.exec(html);
    const nextClose = close.exec(html);
    if (!nextClose) return html.length;
    if (nextOpen && nextOpen.index < nextClose.index) {
      depth += 1;
      cursor = nextOpen.index + nextOpen[0].length;
    } else {
      depth -= 1;
      cursor = nextClose.index + nextClose[0].length;
      if (depth === 0) return nextClose.index;
    }
  }
  return html.length;
}

/**
 * All elements whose class list contains `token` (exact token match, so
 * `companyLocation` never matches the token `company`).
 */
function findAllByClass(html: string, token: string): ElementMatch[] {
  const wanted = token.toLowerCase();
  const found: ElementMatch[] = [];
  for (const match of html.matchAll(TAG_PATTERN)) {
    const attrs = match[2] ?? "";
    const classAttr = attrs.match(/class="([^"]*)"/)?.[1];
    if (!classAttr) continue;
    const tokens = classAttr.split(/\s+/).map((t) => t.toLowerCase());
    if (!tokens.includes(wanted)) continue;
    const start = match.index ?? 0;
    const contentStart = start + match[0].length;
    if (VOID_TAGS.has((match[1] ?? "").toLowerCase())) {
      found.push({ start, contentStart, contentEnd: contentStart, inner: "", attrs, tag: match[1]! });
      continue;
    }
    const contentEnd = findClosingTag(html, contentStart, match[1]!);
    found.push({
      start,
      contentStart,
      contentEnd,
      inner: html.slice(contentStart, contentEnd),
      attrs,
      tag: match[1]!,
    });
  }
  return found;
}

/** Text of the first element with the given class token. */
function textByClass(html: string, token: string): string | undefined {
  for (const element of findAllByClass(html, token)) {
    // A void element (a logo image) carries its text in the alt attribute.
    const alt = element.attrs.match(/alt="([^"]*)"/)?.[1];
    const text = htmlToText(element.inner) || (alt ? htmlToText(alt) : "");
    if (text.length > 0) return text;
  }
  return undefined;
}

/** Text of the first element with the given `data-testid`. */
function textByTestId(html: string, testId: string): string | undefined {
  const pattern = new RegExp(
    `<([a-z][a-z0-9]*)\\b[^>]*data-testid="${testId}"[^>]*>`,
    "i",
  );
  const match = pattern.exec(html);
  if (!match) return undefined;
  const contentStart = match.index + match[0].length;
  const contentEnd = findClosingTag(html, contentStart, match[1]!);
  const text = htmlToText(html.slice(contentStart, contentEnd));
  return text.length > 0 ? text : undefined;
}

interface JobLink {
  /** Offset of the opening tag. */
  start: number;
  /** Offset just after the opening tag. */
  end: number;
  jk: string;
  href: string;
}

/** Every link that points at a job posting (`?jk=<id>`). */
function findJobLinks(html: string): JobLink[] {
  const links: JobLink[] = [];
  const pattern = /<a\b([^>]*)>/gi;
  for (const match of html.matchAll(pattern)) {
    const attrs = match[1] ?? "";
    const href = attrs.match(/href="([^"]*)"/)?.[1];
    if (!href) continue;
    const jk = href.match(/[?&]jk=([A-Za-z0-9_-]+)/)?.[1];
    if (!jk) continue;
    links.push({ start: match.index ?? 0, end: (match.index ?? 0) + match[0].length, jk, href });
  }
  return links;
}

/**
 * The title elements of the postings, in document order.
 *
 * Indeed nests the title link inside the title block (h3.jobTitle >
 * a.jcs-JobTitle > span), so both selectors match the same card. Keeping both
 * cuts the card in half: the "next title" starts inside the current card, the
 * block between them holds nothing but the h3 open tag, and the company,
 * location and snippet are lost (JH-061, verified live 2026-10-29). Only the
 * outermost element of a nesting is a title — which also collapses an element
 * that carries both tokens, since it starts at the same offset as itself.
 */
function findTitleElements(html: string): ElementMatch[] {
  const candidates = [...findAllByClass(html, "jobTitle"), ...findAllByClass(html, "jcs-JobTitle")]
    .sort((a, b) => a.start - b.start);
  const titles: ElementMatch[] = [];
  for (const candidate of candidates) {
    const previous = titles[titles.length - 1];
    if (previous && candidate.start < previous.contentEnd) continue;
    titles.push(candidate);
  }
  return titles;
}

/**
 * True when Indeed answered with its Cloudflare interstitial instead of
 * results. The page captured live on 2026-10-29 is titled "Security Check -
 * Indeed.com" and carries an INDEED_CLOUDFLARE_STATIC_PAGE payload; a generic
 * Cloudflare challenge is accepted too.
 *
 * Worth its own check because the interstitial can also arrive with HTTP 200,
 * which would otherwise be reported as "0 cards — the HTML structure may have
 * changed": the wrong diagnosis sends the next person to the parser instead of
 * to the fingerprint (§6.3).
 */
export function isIndeedChallengePage(html: string): boolean {
  return (
    /<title>[^<]*Security Check/i.test(html) ||
    /INDEED_CLOUDFLARE_STATIC_PAGE/.test(html) ||
    /cf-browser-verification|cf_chl_opt/.test(html)
  );
}

/** Text of a title element, without the tags. */
function titleText(element: ElementMatch): string {
  return htmlToText(element.inner);
}

/** The job id of a posting. */
export function indeedJobId(href: string): string | undefined {
  return href.match(/[?&]jk=([A-Za-z0-9_-]+)/)?.[1];
}

// ============ Date parsing ============

const MONTHS: Record<string, number> = {
  jan: 0, january: 0,
  feb: 1, february: 1,
  mar: 2, march: 2,
  apr: 3, april: 3,
  may: 4,
  jun: 5, june: 5,
  jul: 6, july: 6,
  aug: 7, august: 7,
  sep: 8, sept: 8, september: 8,
  oct: 9, october: 9,
  nov: 10, november: 10,
  dec: 11, december: 11,
};

function startOfDay(date: Date): Date {
  const copy = new Date(date.getTime());
  copy.setUTCHours(0, 0, 0, 0);
  return copy;
}

/**
 * Turns Indeed's relative date labels ("Today", "2 days ago", "30+ days ago",
 * "Aug 12") into an ISO date. Unknown labels return undefined — a wrong date
 * is worse than no date.
 */
export function parseIndeedDate(text: string | undefined, now: Date): string | undefined {
  if (!text) return undefined;
  const value = text.trim().toLowerCase();
  if (!value) return undefined;

  if (/\bjust posted\b|\bposted today\b|^today$/.test(value)) {
    return startOfDay(now).toISOString();
  }
  if (/\byesterday\b/.test(value)) {
    return startOfDay(new Date(now.getTime() - 86_400_000)).toISOString();
  }
  const hours = value.match(/(\d+)\s*\+?\s*hours?\s*ago/);
  if (hours) return startOfDay(now).toISOString();
  const days = value.match(/(\d+)\s*\+?\s*days?\s*ago/);
  if (days) {
    return startOfDay(new Date(now.getTime() - Number(days[1]) * 86_400_000)).toISOString();
  }
  if (/\bmonth\s+ago\b/.test(value)) {
    const date = new Date(now.getTime());
    date.setUTCMonth(date.getUTCMonth() - 1);
    return startOfDay(date).toISOString();
  }
  if (/\byear\s+ago\b/.test(value)) {
    const date = new Date(now.getTime());
    date.setUTCFullYear(date.getUTCFullYear() - 1);
    return startOfDay(date).toISOString();
  }

  // "Aug 12" / "12 Aug" / "Aug 12, 2025"
  const monthFirst = value.match(/([a-z]{3,9})\.?\s+(\d{1,2})(?!\d)(?:,?\s+(\d{4}))?/);
  const dayFirst = value.match(/(\d{1,2})(?!\d)\s+([a-z]{3,9})\.?(?:,?\s+(\d{4}))?/);
  const parts = monthFirst
    ? { month: MONTHS[monthFirst[1]!], day: Number(monthFirst[2]), year: monthFirst[3] ? Number(monthFirst[3]) : undefined }
    : dayFirst
      ? { month: MONTHS[dayFirst[2]!], day: Number(dayFirst[1]), year: dayFirst[3] ? Number(dayFirst[3]) : undefined }
      : undefined;
  if (!parts || parts.month === undefined || !Number.isFinite(parts.day)) return undefined;

  const year = parts.year ?? now.getUTCFullYear();
  const date = new Date(Date.UTC(year, parts.month, parts.day));
  if (Number.isNaN(date.getTime())) return undefined;
  // A date in the future means the posting is from last year.
  if (!parts.year && date.getTime() > now.getTime() + 86_400_000) {
    date.setUTCFullYear(year - 1);
  }
  return date.toISOString();
}

// ============ JSON-LD ============

interface LdPosting {
  title?: string;
  company?: string;
  location?: string;
  description?: string;
  postedAt?: string;
}

function ldString(value: unknown): string | undefined {
  if (typeof value === "string") return value.trim() || undefined;
  return undefined;
}

function ldLocation(value: unknown): string | undefined {
  if (!value || typeof value !== "object") return undefined;
  const entry = Array.isArray(value) ? value[0] : value;
  if (!entry || typeof entry !== "object") return undefined;
  const address = (entry as { address?: unknown }).address;
  if (!address || typeof address !== "object") return undefined;
  const addr = address as { addressLocality?: unknown; addressRegion?: unknown; addressCountry?: unknown };
  const locality = ldString(addr.addressLocality);
  const region = ldString(addr.addressRegion);
  const country = ldString(addr.addressCountry);
  return [locality, region, country].filter(Boolean).join(", ") || undefined;
}

/**
 * Postings that Indeed describes with JSON-LD. The search page embeds them for
 * the listings it renders, and they carry the full description — which the
 * HTML cards do not have.
 */
function parseJsonLd(html: string): Map<string, LdPosting> {
  const postings = new Map<string, LdPosting>();
  const blocks = html.matchAll(
    /<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi,
  );
  for (const block of blocks) {
    const raw = block[1];
    if (!raw) continue;
    let payload: unknown;
    try {
      payload = JSON.parse(raw);
    } catch {
      continue;
    }
    collectLdPostings(payload, postings);
  }
  return postings;
}

function collectLdPostings(payload: unknown, postings: Map<string, LdPosting>): void {
  if (Array.isArray(payload)) {
    for (const item of payload) collectLdPostings(item, postings);
    return;
  }
  if (!payload || typeof payload !== "object") return;
  const node = payload as Record<string, unknown>;
  const type = node["@type"];
  const isJobPosting =
    type === "JobPosting" ||
    (Array.isArray(type) && type.includes("JobPosting"));
  if (isJobPosting) {
    const url = ldString(node.url) ?? ldString(node["@id"]);
    const key = url ? indeedJobId(url) : undefined;
    const posting: LdPosting = {
      title: ldString(node.title),
      company: ldString((node.hiringOrganization as { name?: unknown } | undefined)?.name),
      location: ldLocation(node.jobLocation),
      description: ldString(node.description),
      postedAt: ldString(node.datePosted),
    };
    if (key) postings.set(key, posting);
  }
  for (const value of Object.values(node)) {
    if (value && typeof value === "object") collectLdPostings(value, postings);
  }
}

// ============ Parser ============

export interface ParseIndeedOptions {
  /** Host used to build absolute job URLs. */
  host?: string;
  /** Reference point for relative dates ("2 days ago"). */
  now?: Date;
}

/**
 * Pure parser (no I/O) — testable with HTML fixtures.
 *
 * The card is located by the two markers that are stable across Indeed's
 * layouts: the `jk=` job link and the `jobTitle` element. The fields of a card
 * are read from the block between two job titles, so the order of the title,
 * the link and the meta block does not matter.
 */
export function parseIndeedJobs(html: string, options: ParseIndeedOptions = {}): RawJob[] {
  const host = options.host ?? DEFAULT_HOST;
  const now = options.now ?? new Date();
  const links = findJobLinks(html);
  if (links.length === 0) return [];

  const titles = findTitleElements(html);
  const jsonLd = parseJsonLd(html);
  const jobs: RawJob[] = [];
  const seen = new Set<string>();

  links.forEach((link, index) => {
    if (seen.has(link.jk)) return;

    // The title of a card is the closest one to its job link. When the counts
    // match, the document order is the same for both, so index pairing is
    // exact; otherwise fall back to the closest title.
    const titleElement =
      titles.length === links.length
        ? titles[index]
        : closestTitle(titles, link.start);
    if (!titleElement) return;

    const title = titleText(titleElement);
    if (!title) return;

    // The card block runs from this title up to the next one.
    const nextTitle = titles.find((element) => element.start > titleElement.start);
    const block = html.slice(titleElement.start, nextTitle ? nextTitle.start : html.length);

    const company =
      textByClass(block, "company") ??
      textByTestId(block, "company-name") ??
      undefined;
    const location =
      textByClass(block, "location") ??
      textByTestId(block, "text-location") ??
      undefined;
    const dateText =
      textByClass(block, "date") ??
      textByClass(block, "date-a11y") ??
      textByTestId(block, "date-posted") ??
      undefined;
    const description =
      textByClass(block, "description") ??
      textByClass(block, "jobDescription") ??
      textByClass(block, "job-snippet") ??
      // The live layout (2026-10-29) only exposes the snippet this way.
      textByTestId(block, "belowJobSnippet") ??
      undefined;
    const level = textByClass(block, "level") ?? undefined;

    const posting = jsonLd.get(link.jk);
    const postedAt = parseIndeedDate(dateText, now) ?? posting?.postedAt;

    seen.add(link.jk);
    jobs.push({
      source: "indeed",
      sourceJobId: link.jk,
      url: absoluteJobUrl(host, link.href, link.jk),
      title,
      company: company ?? posting?.company,
      location: location ?? posting?.location,
      remote: /remote|work from home/i.test(`${title} ${location ?? ""}`),
      seniority: mapCareerLevel(level) ?? inferSeniority(title),
      description: description ?? posting?.description,
      postedAt,
    });
  });

  return jobs;
}

/** The closest job title element to an offset. */
function closestTitle(titles: ElementMatch[], offset: number): ElementMatch | undefined {
  let best: ElementMatch | undefined;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const title of titles) {
    const distance =
      offset >= title.start && offset <= title.contentEnd
        ? 0
        : Math.min(Math.abs(title.start - offset), Math.abs(title.contentEnd - offset));
    if (distance < bestDistance) {
      bestDistance = distance;
      best = title;
    }
  }
  return best;
}

/** Decodes the HTML entities of an attribute value. */
function decodeEntities(value: string): string {
  return value
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");
}

function absoluteJobUrl(host: string, href: string, jk: string): string {
  const decoded = decodeEntities(href);
  if (/^https?:\/\//i.test(decoded)) return decoded;
  if (decoded.startsWith("/")) return `https://${host}${decoded}`;
  return `https://${host}/viewjob?jk=${jk}`;
}

// ============ Connector ============

const META: ConnectorMeta = {
  kind: "html",
  requiresImpersonate: true,
  // The 2026-10-07 probe saw 32 job titles for one query. A floor of 5 catches
  // "HTTP 200 but 0 records" (§6.3) and structure drift without flagging a
  // genuinely narrow query as broken.
  expectedMinRecords: 5,
  rateLimit: { rps: 0.5 },
};

export interface IndeedOptions {
  /** Country codes to query (e.g. ["id", "sg"]). Defaults to the location. */
  countries?: string[];
  /** Reference point for relative dates. */
  now?: Date;
}

/** The hosts to query: the configured countries, else the one for the location. */
export function resolveIndeedHosts(countries: string[] | undefined, location?: string): string[] {
  if (countries && countries.length > 0) {
    const hosts = countries
      .map((country) => INDEED_COUNTRY_HOSTS[country.toLowerCase().trim()])
      .filter((host): host is string => Boolean(host));
    if (hosts.length > 0) return [...new Set(hosts)];
  }
  return [indeedHostForLocation(location)];
}

/**
 * Fetches a URL, rotating the browser fingerprint.
 *
 * A 403 means the fingerprint was rejected; a missing binary means this
 * curl-impersonate build does not ship that profile. Both are recoverable by
 * trying the next profile, so one stale profile does not fail the run.
 */
async function fetchWithProfileRotation(
  ctx: ConnectorContext,
  url: string,
): Promise<FetchResponse | undefined> {
  for (const profile of PROFILE_CHAIN) {
    try {
      return await ctx.fetch({
        url,
        mode: "impersonate",
        profile,
        headers: { accept: "text/html" },
        timeoutMs: 30_000,
      });
    } catch (err) {
      ctx.log(
        `indeed: profile ${profile} failed — ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
  return undefined;
}

export function indeed(options: IndeedOptions = {}): Connector {
  return {
    id: "indeed",
    meta: META,
    async *fetchJobs(ctx: ConnectorContext, query: JobQuery): AsyncIterable<RawJob> {
      const limit = clampLimit(query.limit, DEFAULT_LIMIT, MAX_LIMIT);
      const keywords = (query.keywords ?? []).map((k) => k.trim()).filter(Boolean);
      // Measured 2026-10-29: /jobs and /jobs?q= return 0 cards, but
      // /jobs?q=engineer and /jobs?l=Jakarta return cards. A request with
      // neither a keyword nor a location is therefore guaranteed to find
      // nothing; do not spend a rate-limited request on it. The pipeline's
      // resolveIngestQuery fills the keyword in from the saved search
      // defaults, so reaching this throw means those are empty too.
      const hasLocation = Boolean(query.location?.trim());
      if (keywords.length === 0 && !hasLocation) {
        throw new DegradedSourceError(
          "indeed",
          "no keyword or location configured — Indeed only serves results for a query; set a keyword or save search defaults",
        );
      }
      // Run at least one iteration so a location-only query still fetches
      // (the inner loop is over keywords, which is empty when only a
      // location is given).
      const keywordList = keywords.length ? keywords : [""];
      const hosts = resolveIndeedHosts(options.countries, query.location);
      let emitted = 0;
      // A request that ended in a challenge. If EVERY request did, the source
      // is blocked and the run has to say so — see the throw at the end.
      let attempts = 0;
      let blocked = 0;

      for (const host of hosts) {
        for (const keyword of keywordList) {
          if (emitted >= limit) return;
          const url = indeedSearchUrl({ host, keyword, location: query.location });

          attempts++;
          const res = await fetchWithProfileRotation(ctx, url);
          if (!res) {
            blocked++;
            ctx.log(
              `indeed/${host}/${keyword || "*"}: every impersonate profile failed (${PROFILE_CHAIN.join(", ")})`,
            );
            continue;
          }
          if (res.status !== 200) {
            if (isIndeedChallengePage(res.body)) blocked++;
            ctx.log(`indeed/${host}/${keyword || "*"}: HTTP ${res.status}`, { status: res.status });
            continue;
          }
          if (isIndeedChallengePage(res.body)) {
            blocked++;
            ctx.log(
              `indeed/${host}/${keyword || "*"}: Cloudflare security check instead of results — the fingerprint was rejected`,
            );
            continue;
          }

          const jobs = parseIndeedJobs(res.body, { host, now: options.now });
          if (jobs.length === 0) {
            ctx.log(
              `indeed/${host}/${keyword || "*"}: HTTP 200 but 0 cards — the HTML structure may have changed`,
            );
            continue;
          }
          ctx.log(`indeed/${host}/${keyword || "*"}: ${jobs.length} job`);

          for (const job of jobs) {
            if (emitted >= limit) return;
            emitted++;
            yield job;
          }

          // Respect the source rate limit between requests.
          await Bun.sleep(Math.round(1000 / META.rateLimit.rps));
        }
      }

      // Every request hit the challenge: throw with the real cause. Without
      // this the pipeline reports "0 records — the source may be broken or
      // have changed structure", which blames the parser and sends the next
      // person to the wrong file (§6.3).
      if (emitted === 0 && attempts > 0 && blocked === attempts) {
        throw new DegradedSourceError(
          "indeed",
          `blocked by the Cloudflare security check on all ${attempts} request(s) — ` +
            "the TLS fingerprint was rejected, not the HTML structure",
        );
      }
    },
  };
}
