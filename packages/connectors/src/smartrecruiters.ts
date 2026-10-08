/**
 * SmartRecruiters postings API.
 *
 * PERINGATAN (temuan probe §6.3): endpoint ini membalas HTTP 200 dengan
 * `{"totalFound":0,"content":[]}` untuk company id yang SALAH. Status code
 * tidak bisa dipercaya — kelengkapan harus diverifikasi dari `totalFound`.
 */
import type { JobQuery, RawJob } from "@jh/core";
import type { Connector, ConnectorContext } from "./types.ts";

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

export function smartrecruiters(companyIds: string[]): Connector {
  return {
    id: "smartrecruiters",
    meta: { kind: "ats", requiresImpersonate: false, expectedMinRecords: 1, rateLimit: { rps: 2 } },
    async *fetchJobs(ctx: ConnectorContext, _query: JobQuery): AsyncIterable<RawJob> {
      for (const companyId of companyIds) {
        // Batas praktis API: limit maksimum 100 per halaman.
        const url = `https://api.smartrecruiters.com/v1/companies/${encodeURIComponent(companyId)}/postings?limit=100`;
        const res = await ctx.fetch({ url, headers: { accept: "application/json" } });
        if (res.status !== 200) {
          ctx.log(`smartrecruiters/${companyId}: HTTP ${res.status} — dilewati`, { status: res.status });
          continue;
        }
        let payload: SrResponse;
        try {
          payload = JSON.parse(res.body) as SrResponse;
        } catch {
          ctx.log(`smartrecruiters/${companyId}: respons bukan JSON — dilewati`);
          continue;
        }
        // Inilah deteksi silent-failure-nya: 200 tapi totalFound 0 = id salah.
        if ((payload.totalFound ?? 0) === 0) {
          ctx.log(
            `smartrecruiters/${companyId}: HTTP 200 tapi totalFound=0 — kemungkinan company id salah (bukan error network)`,
          );
          continue;
        }
        for (const p of payload.content ?? []) {
          if (!p.name) continue;
          const loc = p.location;
          yield {
            source: "smartrecruiters",
            sourceJobId: `${companyId}:${p.id}`,
            url: p.ref ?? `https://jobs.smartrecruiters.com/${companyId}/${p.id}`,
            title: p.name,
            company: companyId,
            location: loc?.fullLocation ??
              [loc?.city, loc?.region, loc?.country?.toUpperCase()].filter(Boolean).join(", "),
            remote: loc?.remote,
            postedAt: p.releasedDate,
            raw: p,
          } satisfies RawJob;
        }
      }
    },
  };
}
