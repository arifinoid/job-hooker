/**
 * Blocked portals.
 *
 * Some job boards only show a posting after a sign-up, a subscription or a
 * sales call. Blocking the host hides every posting whose link points at it,
 * whichever connector brought the posting in: lemon.io is not a source of ours,
 * it only ever arrives as a link inside another source's result.
 */

/**
 * The portals that ask for an account before they show the job. They are
 * blocked for a user who has never touched the setting; clearing the list in
 * Settings stays cleared.
 */
export const DEFAULT_BLOCKED_DOMAINS = [
  "lemon.io",
  "remotive.com",
  "weworkremotely.com",
] as const;

/** A host: labels separated by dots, no scheme, no port, no path. */
const DOMAIN = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/;

/**
 * Turns whatever a user typed into the bare host the search filter compares
 * against: a full URL, an uppercase host, a `www.` prefix, a path, a port.
 * Returns null for anything that is not a domain, so a typo ("lem on") can
 * never end up blocking a whole source.
 */
export function normalizeDomain(input: string): string | null {
  const raw = input.trim().toLowerCase();
  if (!raw) return null;

  let host: string;
  if (raw.includes("://")) {
    try {
      host = new URL(raw).hostname;
    } catch {
      return null;
    }
  } else {
    // "//lemon.io/x", "lemon.io/x", "lemon.io:443" — the host ends at the
    // first path, query, fragment or port separator.
    host = raw.replace(/^\/+/, "").split(/[/?#]/)[0]!.split(":")[0]!;
  }

  const bare = host.replace(/^www\./, "").replace(/\.$/, "");
  return DOMAIN.test(bare) ? bare : null;
}

/** Normalizes a list: drops duplicates and anything that is not a domain. */
export function normalizeDomains(input: readonly string[]): string[] {
  const out: string[] = [];
  for (const item of input) {
    const domain = normalizeDomain(item);
    if (domain && !out.includes(domain)) out.push(domain);
  }
  return out;
}
