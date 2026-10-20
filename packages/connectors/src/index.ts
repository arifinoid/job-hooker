/**
 * Registry connector. Menambah sumber = tambah 1 baris di sini (FR-JOB-1 AC1).
 * Sumber ber-token yang tokennya kosong otomatis tidak didaftarkan, supaya
 * developer baru bisa menjalankan tanpa menyiapkan 10 API key (tech spec §11).
 */
import type { Connector } from "./types.ts";
import { greenhouse } from "./greenhouse.ts";
import { ashby } from "./ashby.ts";
import { lever } from "./lever.ts";
import { smartrecruiters } from "./smartrecruiters.ts";
import { arbeitnow, himalayas, jobicy, remoteok, remotive, weworkremotely } from "./aggregators.ts";
import { bayt } from "./bayt.ts";
import { hnHiring } from "./hn-hiring.ts";
import { linkedin } from "./linkedin.ts";
import { glints } from "./glints.ts";

export interface RegistryOptions {
  greenhouseTokens?: string[];
  ashbyOrgs?: string[];
  leverSlugs?: string[];
  smartrecruitersIds?: string[];
  baytCountries?: string[];
  /** Bila false, connector Tier-2 (butuh impersonate) tidak didaftarkan. */
  enableImpersonate?: boolean;
}

export function buildRegistry(options: RegistryOptions = {}): Connector[] {
  const list: Connector[] = [];

  // --- Sumber tanpa konfigurasi: selalu aktif ---
  list.push(
    remotive(), remoteok(), arbeitnow(), himalayas(), jobicy(), weworkremotely(), hnHiring(),
    linkedin(), glints(),
  );

  // --- Sumber ber-token: hanya bila token tersedia ---
  if (options.greenhouseTokens?.length) list.push(greenhouse(options.greenhouseTokens));
  if (options.ashbyOrgs?.length) list.push(ashby(options.ashbyOrgs));
  if (options.leverSlugs?.length) list.push(lever(options.leverSlugs));
  if (options.smartrecruitersIds?.length) list.push(smartrecruiters(options.smartrecruitersIds));

  // --- Tier-2: butuh CURL_IMPERSONATE_DIR ---
  if (options.enableImpersonate !== false && process.env.CURL_IMPERSONATE_DIR) {
    list.push(bayt(options.baytCountries?.length ? options.baytCountries : ["uae"]));
  }

  return list;
}

export function registryFromEnv(): Connector[] {
  const split = (v: string | undefined) => v?.split(",").map((s) => s.trim()).filter(Boolean) ?? [];
  return buildRegistry({
    greenhouseTokens: split(process.env.GREENHOUSE_TOKENS),
    ashbyOrgs: split(process.env.ASHBY_ORGS),
    leverSlugs: split(process.env.LEVER_SLUGS),
    smartrecruitersIds: split(process.env.SMARTRECRUITERS_IDS),
    baytCountries: split(process.env.BAYT_COUNTRIES),
  });
}

export * from "./types.ts";
export { parseBaytJobs, baytCountryForLocation } from "./bayt.ts";
export { parseLinkedInJobs, extractLinkedInDescription } from "./linkedin.ts";
export { parseGlintsJobs } from "./glints.ts";
export { parseRssItems } from "./aggregators.ts";
