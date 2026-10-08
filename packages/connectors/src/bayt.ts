/**
 * Bayt.com — HTML + Cloudflare.
 *
 * Dua hal yang SUDAH diverifikasi dan wajib dipertahankan:
 * 1. Butuh mode `impersonate` dengan profil modern. curl biasa → 403 (§6.2 brainstorm).
 * 2. WAJIB pakai query-param `?text=`, BUKAN path slug. `/en/uae/jobs/software-engineer-jobs/`
 *    → 403, sedangkan `/en/uae/jobs/?text=software+engineer` → 200 (§6.3).
 *
 * Struktur kartu (terverifikasi 2026-10-07, tercatat di docs/02-tech-spec.md §14):
 *   <li data-js-job data-job-id="5491797">
 *     <img class="jb-logo" title="Michael Page logo">
 *     <a data-js-link href="/en/uae/jobs/sap-technical-project-manager-5491797/"
 *        title="SAP Technical Project Manager">
 *     <dt class="... jb-label-location ..."><span>Dubai</span>, <span>UAE</span></dt>
 *     <dt class="... jb-label-careerlevel ...">Management</dt>
 */
import type { JobQuery, RawJob } from "@jh/core";
import { mapCareerLevel } from "@jh/core";
import type { Connector, ConnectorContext, ConnectorMeta } from "./types.ts";

const BASE = "https://www.bayt.com";

const META: ConnectorMeta = {
  kind: "html",
  requiresImpersonate: true,
  // Hasil uji: 30 job untuk satu query. Ambang 5 menangkap degradasi tanpa
  // false-positive saat query memang sempit.
  expectedMinRecords: 5,
  rateLimit: { rps: 0.5 },
};

export interface ParsedBaytJob extends RawJob {}

/**
 * Parser murni (tanpa I/O) — bisa diuji dengan fixture HTML.
 * Regex dipakai (bukan parser DOM) karena strukturnya stabil dan menghasilkan
 * nol dependensi; ini pilihan sadar, bukan karena malas.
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

    // Lokasi berada di dalam <span> bersarang, BUKAN teks langsung.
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

export function bayt(countries: string[]): Connector {
  return {
    id: "bayt",
    meta: META,
    async *fetchJobs(ctx: ConnectorContext, query: JobQuery): AsyncIterable<RawJob> {
      const keywords = query.keywords?.length ? query.keywords : [""];
      for (const country of countries) {
        for (const keyword of keywords) {
          // fan-out terkendali: kombinasi negara × keyword, masing-masing 1 request.
          const params = new URLSearchParams();
          if (keyword) params.set("text", keyword);
          if (query.remote) params.set("remote", "1");
          const url = `${BASE}/en/${country}/jobs/?${params.toString()}`;

          const res = await ctx.fetch({ url, mode: "impersonate", timeoutMs: 30_000 });
          if (res.status !== 200) {
            ctx.log(`bayt/${country}: HTTP ${res.status} (butuh mode impersonate)`, { status: res.status });
            continue;
          }
          const parsed = parseBaytJobs(res.body);
          if (parsed.length === 0) {
            ctx.log(`bayt/${country}/${keyword || "*"}: HTTP 200 tapi 0 kartu — struktur HTML mungkin berubah`);
            continue;
          }
          ctx.log(`bayt/${country}/${keyword || "*"}: ${parsed.length} job`);
          for (const job of parsed) yield job;
        }
      }
    },
  };
}
