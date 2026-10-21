/**
 * Role playbook (FR-ATS-4).
 *
 * A playbook is the list of keywords that usually show up for a role family,
 * with a weight per keyword. Playbooks can come from two places:
 * - taxonomy-based: a curated list, `corpus_size = 0`
 * - corpus-based: mined from real job descriptions, `corpus_size > 0`
 *
 * The distinction matters: a curated list must never be presented as if it were
 * derived from job data (FR-ATS-4 AC2).
 */
import type { RolePlaybook } from "@jh/core";

export const TAXONOMY_SOURCE_LABEL = "taxonomy-based";

/** Human-readable origin of a playbook. */
export function playbookSourceLabel(playbook: Pick<RolePlaybook, "corpusSize">): string {
  if (playbook.corpusSize > 0) return `corpus-based (${playbook.corpusSize} postings)`;
  return TAXONOMY_SOURCE_LABEL;
}

/** True when the playbook is a curated list rather than a mined corpus. */
export function isTaxonomyBased(playbook: Pick<RolePlaybook, "corpusSize">): boolean {
  return playbook.corpusSize === 0;
}

function pad(value: string, width: number): string {
  return value.length >= width ? value : value + " ".repeat(width - value.length);
}

function padStart(value: string | number, width: number): string {
  const text = String(value);
  return text.length >= width ? text : " ".repeat(width - text.length) + text;
}

/**
 * Renders a playbook as plain text for the CLI.
 * Columns: term, weight, kind, plus the source label of the list itself.
 */
export function formatPlaybook(playbook: RolePlaybook): string {
  const lines: string[] = [];
  lines.push(`Role family : ${playbook.roleFamily}`);
  lines.push(`Source      : ${playbookSourceLabel(playbook)}`);
  lines.push(`Taxonomy ref: ${playbook.taxonomyRef ?? "(not mapped)"}`);
  lines.push(`Keywords    : ${playbook.keywords.length}`);
  lines.push("");

  if (playbook.keywords.length === 0) {
    lines.push("(no keywords)");
    return lines.join("\n");
  }

  const termWidth = Math.max(4, ...playbook.keywords.map((k) => k.term.length));
  lines.push(`${pad("TERM", termWidth)}  ${padStart("WEIGHT", 6)}  KIND`);
  for (const keyword of playbook.keywords) {
    lines.push(
      `${pad(keyword.term, termWidth)}  ${padStart(keyword.weight.toFixed(1), 6)}  ${keyword.kind}`,
    );
  }
  return lines.join("\n");
}

/** One-line summary used by `playbook list`. */
export function formatPlaybookSummary(playbook: RolePlaybook): string {
  const must = playbook.keywords.filter((k) => k.kind === "must").length;
  return (
    `${pad(playbook.roleFamily, 14)} ${padStart(playbook.keywords.length, 3)} keywords ` +
    `(${must} must)  ${playbookSourceLabel(playbook)}`
  );
}
