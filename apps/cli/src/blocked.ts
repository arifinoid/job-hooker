/**
 * The pure half of `cli blocked`.
 *
 * No database and no readline here: the numbers the user types, the toggling
 * and the "is this host covered by a blocked domain" rule are plain functions,
 * so `scripts/blocked-cli.test.ts` can check them without a terminal.
 */

export interface HostRow {
  host: string;
  jobs: number;
}

/**
 * "1,3-5" → [1, 3, 4, 5]. One-based, because that is what the list shows.
 * Anything that is not a number in range is dropped instead of failing the
 * whole line: a typo should not throw away the numbers that were right.
 */
export function parseSelection(input: string, count: number): number[] {
  const picked: number[] = [];
  for (const part of input.split(/[\s,]+/)) {
    if (!part) continue;

    const range = /^(\d+)-(\d+)$/.exec(part);
    if (range) {
      const from = Number(range[1]);
      const to = Number(range[2]);
      const low = Math.min(from, to);
      const high = Math.max(from, to);
      for (let n = low; n <= high; n++) {
        if (n >= 1 && n <= count) picked.push(n);
      }
      continue;
    }

    if (!/^\d+$/.test(part)) continue;
    const n = Number(part);
    if (n >= 1 && n <= count) picked.push(n);
  }
  return [...new Set(picked)];
}

/**
 * Flips the hosts at the picked positions: a blocked host becomes unblocked and
 * the other way around, so one list serves both directions. The result is
 * sorted so the stored list does not depend on the order of the clicks.
 */
export function toggleHosts(
  blocked: readonly string[],
  hosts: readonly string[],
  picks: readonly number[],
): string[] {
  const next = new Set(blocked);
  for (const pick of picks) {
    const host = hosts[pick - 1];
    if (!host) continue;
    if (next.has(host)) next.delete(host);
    else next.add(host);
  }
  return [...next].sort();
}

/**
 * The same rule the search filter uses: a host is covered when it is the
 * blocked domain itself or a subdomain of it.
 */
export function isHostBlocked(host: string, blocked: readonly string[]): boolean {
  return blocked.some((domain) => host === domain || host.endsWith(`.${domain}`));
}

/**
 * What the picker shows: the hosts that are really in the database, busiest
 * first, plus any blocked domain that has no posting left (otherwise a portal
 * blocked before its postings were cleaned could never be unblocked again).
 */
export function buildPickList(
  rows: readonly HostRow[],
  blocked: readonly string[],
  limit = 20,
): HostRow[] {
  const list = [...rows]
    .sort((a, b) => b.jobs - a.jobs || a.host.localeCompare(b.host))
    .slice(0, limit);
  const shown = new Set(list.map((row) => row.host));
  for (const domain of blocked) {
    if (!shown.has(domain) && !list.some((row) => isHostBlocked(row.host, [domain]))) {
      list.push({ host: domain, jobs: 0 });
    }
  }
  return list;
}

/** One line of the list: a checkbox, the number to type, the host and its size. */
export function formatHostLine(row: HostRow, index: number, blocked: boolean): string {
  const mark = blocked ? "[x]" : "[ ]";
  const jobs = `${row.jobs} posting${row.jobs === 1 ? "" : "s"}`;
  return `  ${mark} ${String(index).padStart(2)}. ${row.host.padEnd(32)} ${jobs.padStart(11)}`;
}
