/**
 * The host of a link, in the shape the blocklist stores: lowercase, no scheme,
 * no port, no path, no leading `www.`. Returns null when the text is not a
 * domain, so a typo can never block a whole source.
 *
 * This mirrors `normalizeDomain` in `packages/core/src/domains.ts`. The web app
 * does not depend on the core package, so `scripts/domains.test.ts` runs both
 * over the same table and fails when they start to disagree.
 */
const DOMAIN = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/

export function normalizeDomain(input: string | null | undefined): string | null {
  const raw = (input ?? '').trim().toLowerCase()
  if (!raw) return null

  let host: string
  if (raw.includes('://')) {
    try {
      host = new URL(raw).hostname
    } catch {
      return null
    }
  } else {
    host = raw.replace(/^\/+/, '').split(/[/?#]/)[0]!.split(':')[0]!
  }

  const bare = host.replace(/^www\./, '').replace(/\.$/, '')
  return DOMAIN.test(bare) ? bare : null
}
