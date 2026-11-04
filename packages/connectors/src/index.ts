/**
 * Connector registry. Adding a source = adding one line here (FR-JOB-1 AC1).
 * Token-based sources with no token are skipped automatically, so a new
 * developer can run the app without preparing 10 API keys (tech spec §11).
 */
import type { Connector } from "./types.ts";
import { greenhouse } from "./greenhouse.ts";
import { ashby } from "./ashby.ts";
import { lever } from "./lever.ts";
import { smartrecruiters } from "./smartrecruiters.ts";
import { arbeitnow, himalayas, jobicy, remoteok, remotive, weworkremotely } from "./aggregators.ts";
import { bayt } from "./bayt.ts";
import { indeed } from "./indeed.ts";
import { hnHiring } from "./hn-hiring.ts";
import { linkedin } from "./linkedin.ts";
import { glints } from "./glints.ts";
import { jobstreet } from "./jobstreet.ts";
import { jobsch } from "./jobsch.ts";

export interface RegistryOptions {
  greenhouseTokens?: string[];
  ashbyOrgs?: string[];
  leverSlugs?: string[];
  smartrecruitersIds?: string[];
  baytCountries?: string[];
  /** Country codes for Indeed (e.g. "id", "sg"). Empty = derive from the location. */
  indeedCountries?: string[];
  /** Country codes for JobStreet ("id", "my", "sg", "ph"). Default: ["id"]. */
  jobstreetCountries?: string[];
  /** When false, Tier-2 connectors (which need impersonation) are not registered. */
  enableImpersonate?: boolean;
}

export function buildRegistry(options: RegistryOptions = {}): Connector[] {
  const list: Connector[] = [];

  // --- Sources without configuration: always active ---
  list.push(
    remotive(), remoteok(), arbeitnow(), himalayas(), jobicy(), weworkremotely(), hnHiring(),
    linkedin(), glints(),
  );

  // JobStreet defaults to the Indonesian site; JOBSTREET_COUNTRIES widens it.
  list.push(jobstreet(options.jobstreetCountries?.length ? options.jobstreetCountries : ["id"]));
  list.push(jobsch());

  // --- Token-based sources: only when a token is available ---
  if (options.greenhouseTokens?.length) list.push(greenhouse(options.greenhouseTokens));
  if (options.ashbyOrgs?.length) list.push(ashby(options.ashbyOrgs));
  if (options.leverSlugs?.length) list.push(lever(options.leverSlugs));
  if (options.smartrecruitersIds?.length) list.push(smartrecruiters(options.smartrecruitersIds));

  // --- Tier-2: requires CURL_IMPERSONATE_DIR ---
  if (options.enableImpersonate !== false && process.env.CURL_IMPERSONATE_DIR) {
    list.push(bayt(options.baytCountries?.length ? options.baytCountries : ["uae"]));
    list.push(indeed(options.indeedCountries?.length ? { countries: options.indeedCountries } : {}));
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
    indeedCountries: split(process.env.INDEED_COUNTRIES),
    jobstreetCountries: split(process.env.JOBSTREET_COUNTRIES),
  });
}

export * from "./types.ts";
export { parseBaytJobs, baytCountryForLocation } from "./bayt.ts";
export {
  parseIndeedJobs,
  parseIndeedDate,
  indeedHostForLocation,
  indeedJobId,
  indeedSearchUrl,
  resolveIndeedHosts,
} from "./indeed.ts";
export { parseLinkedInJobs, extractLinkedInDescription } from "./linkedin.ts";
export { parseGlintsJobs } from "./glints.ts";
export { parseJobsChListing, parseJobsChDetail, jobsChSearchUrl } from "./jobsch.ts";
export {
  parseJobStreetSearch,
  jobStreetCountryForLocation,
  jobStreetSearchUrl,
  JOBSTREET_SITES,
} from "./jobstreet.ts";
export { parseRssItems } from "./aggregators.ts";
