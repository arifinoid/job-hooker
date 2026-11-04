/**
 * Glints job search.
 *
 * Glints renders its search results with Next.js. The first page is embedded as
 * `__NEXT_DATA__`, so no private GraphQL token is needed. The list payload has
 * no description, so each posting costs one detail request (like Bayt): the
 * detail page carries the text as a Draft.js raw state. `describe()` exposes
 * that same read to `cli backfill --descriptions`.
 */
import type { JobQuery, RawJob } from "@jh/core";
import type { Connector, ConnectorContext, DescribeTarget } from "./types.ts";
import { clampLimit } from "./types.ts";

const BASE = "https://glints.com";

interface GlintsSalary {
  minAmount?: number | null;
  maxAmount?: number | null;
  CurrencyCode?: string | null;
}

interface GlintsLocation {
  formattedName?: string | null;
  name?: string | null;
  parents?: { formattedName?: string | null; name?: string | null }[] | null;
}

interface GlintsJob {
  id?: string;
  title?: string;
  workArrangementOption?: string | null;
  createdAt?: string | null;
  company?: { name?: string | null; brandName?: string | null } | null;
  location?: GlintsLocation | null;
  city?: GlintsLocation | null;
  salaries?: GlintsSalary[] | null;
}

interface GlintsPayload {
  props?: {
    pageProps?: {
      initialJobs?: {
        jobsInPage?: GlintsJob[] | null;
      } | null;
    };
  };
}

function slugify(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function locationName(job: GlintsJob): string | undefined {
  const primary = job.location ?? job.city;
  if (!primary) return undefined;
  const parts = [
    primary.formattedName ?? primary.name,
    ...(primary.parents ?? []).map((p) => p.formattedName ?? p.name),
  ].filter((p): p is string => Boolean(p));
  return parts.length ? parts.join(", ") : undefined;
}

export function parseGlintsJobs(html: string): RawJob[] {
  const script = html.match(
    /<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/,
  )?.[1];
  if (!script) return [];

  let payload: GlintsPayload;
  try {
    payload = JSON.parse(script) as GlintsPayload;
  } catch {
    return [];
  }

  const items = payload.props?.pageProps?.initialJobs?.jobsInPage ?? [];
  if (items.length === 0) return [];

  const urls = new Map<string, string>();
  for (const match of html.matchAll(/href="([^"]*\/opportunities\/jobs\/[^"]*)"/g)) {
    const raw = match[1]!.replace(/&amp;/g, "&").split("?")[0]!;
    const id = raw.match(
      /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/,
    )?.[1];
    if (id) urls.set(id, raw.startsWith("http") ? raw : `${BASE}${raw}`);
  }

  const jobs: RawJob[] = [];
  for (const item of items) {
    if (!item.id || !item.title) continue;
    const url = urls.get(item.id) ?? `${BASE}/id/opportunities/jobs/${slugify(item.title)}/${item.id}`;
    const salary = item.salaries?.[0];
    const location = locationName(item);

    jobs.push({
      source: "glints",
      sourceJobId: item.id,
      url,
      title: item.title,
      company: item.company?.brandName ?? item.company?.name ?? undefined,
      location,
      remote: item.workArrangementOption === "REMOTE",
      postedAt: item.createdAt ?? undefined,
      salary: salary
        ? {
            min: salary.minAmount ?? undefined,
            max: salary.maxAmount ?? undefined,
            currency: salary.CurrencyCode ?? undefined,
          }
        : undefined,
    });
  }

  return jobs;
}

/**
 * Detail page (`/id/opportunities/jobs/<slug>/<id>`): the posting text is in
 * `__NEXT_DATA__.props.pageProps.initialData.data.descriptionJsonString`, which
 * is a Draft.js raw state — a JSON string of `{blocks: [{text, type}]}`, not
 * HTML. List items lose their bullets in the raw text, so they are put back.
 */
export function parseGlintsDetail(html: string): string | undefined {
  const script = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/)?.[1];
  if (!script) return undefined;

  let payload: unknown;
  try {
    payload = JSON.parse(script);
  } catch {
    return undefined;
  }

  const raw = (
    payload as {
      props?: { pageProps?: { initialData?: { data?: { descriptionJsonString?: unknown } } } };
    }
  ).props?.pageProps?.initialData?.data?.descriptionJsonString;
  if (typeof raw !== "string" || raw.trim() === "") return undefined;

  let blocks: unknown;
  try {
    blocks = (JSON.parse(raw) as { blocks?: unknown }).blocks;
  } catch {
    return undefined;
  }
  if (!Array.isArray(blocks)) return undefined;

  const text = blocks
    .map((block) => {
      const { text: body, type } = block as { text?: unknown; type?: unknown };
      const line = typeof body === "string" ? body.trim() : "";
      if (!line) return "";
      if (type === "unordered-list-item") return `- ${line}`;
      if (type === "ordered-list-item") return `1. ${line}`;
      return line;
    })
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  return text.length > 0 ? text : undefined;
}

async function glintsDescription(
  ctx: ConnectorContext,
  target: DescribeTarget,
): Promise<string | undefined> {
  const res = await ctx.fetch({
    url: target.url,
    headers: { accept: "text/html" },
    timeoutMs: 30_000,
  });
  if (res.status !== 200) {
    ctx.log(`glints: detail HTTP ${res.status}`, { status: res.status });
    return undefined;
  }
  return parseGlintsDetail(res.body);
}

export function glints(): Connector {
  return {
    id: "glints",
    meta: {
      kind: "html",
      requiresImpersonate: false,
      expectedMinRecords: 1,
      rateLimit: { rps: 1 },
    },
    async *fetchJobs(ctx: ConnectorContext, query: JobQuery): AsyncIterable<RawJob> {
      const limit = clampLimit(query.limit, 30, 30);
      const keyword = query.keywords?.[0];
      const params = new URLSearchParams();
      if (keyword) params.set("keyword", keyword);
      if (query.location) params.set("location", query.location);

      const queryString = params.toString();
      const url = `${BASE}/id/opportunities/jobs/explore${
        queryString ? `?${queryString}` : ""
      }`;
      const res = await ctx.fetch({
        url,
        headers: { accept: "text/html" },
        timeoutMs: 30_000,
      });
      if (res.status !== 200) {
        ctx.log(`glints: HTTP ${res.status}`, { status: res.status });
        return;
      }

      let emitted = 0;
      for (const job of parseGlintsJobs(res.body)) {
        if (emitted >= limit) break;
        emitted++;
        // The list payload has no text, so every posting costs one detail
        // request. A detail that fails still yields the card, without a
        // description, exactly like Bayt and SmartRecruiters.
        const description = await glintsDescription(ctx, {
          url: job.url,
          sourceJobId: job.sourceJobId,
        });
        yield description ? { ...job, description } : job;
      }
    },
    describe: glintsDescription,
  };
}
