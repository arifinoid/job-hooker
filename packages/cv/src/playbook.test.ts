import { describe, expect, it } from "bun:test";
import {
  formatPlaybook,
  formatPlaybookSummary,
  isTaxonomyBased,
  playbookSourceLabel,
  TAXONOMY_SOURCE_LABEL,
} from "./playbook.ts";
import { findTaxonomyPlaybook, TAXONOMY_PLAYBOOKS } from "./playbook-seed.ts";

describe("taxonomy playbooks", () => {
  it("covers the five core role families", () => {
    const families = TAXONOMY_PLAYBOOKS.map((p) => p.roleFamily).sort();
    expect(families).toEqual(["backend", "data", "devops", "frontend", "fullstack"]);
  });

  it("marks every seeded playbook as taxonomy-based", () => {
    for (const playbook of TAXONOMY_PLAYBOOKS) {
      expect(playbook.corpusSize).toBe(0);
      expect(isTaxonomyBased(playbook)).toBe(true);
      expect(playbookSourceLabel(playbook)).toBe(TAXONOMY_SOURCE_LABEL);
    }
  });

  it("gives every playbook a taxonomy reference and non-empty keywords", () => {
    for (const playbook of TAXONOMY_PLAYBOOKS) {
      expect(playbook.taxonomyRef).toBeTruthy();
      expect(playbook.keywords.length).toBeGreaterThan(0);
      expect(playbook.keywords.every((k) => k.term.length > 0)).toBe(true);
      expect(playbook.keywords.every((k) => k.weight > 0)).toBe(true);
      expect(playbook.keywords.every((k) => k.kind === "must" || k.kind === "nice")).toBe(true);
    }
  });

  it("finds a playbook by role family regardless of case", () => {
    expect(findTaxonomyPlaybook("Backend")?.roleFamily).toBe("backend");
    expect(findTaxonomyPlaybook("  devops ")?.roleFamily).toBe("devops");
    expect(findTaxonomyPlaybook("wizard")).toBeUndefined();
  });

  it("exposes the same lookup from the seed module", () => {
    expect(findTaxonomyPlaybook("frontend")?.roleFamily).toBe("frontend");
  });
});
describe("playbook source label", () => {
  it("labels a corpus-backed playbook with its posting count", () => {
    expect(playbookSourceLabel({ corpusSize: 42 })).toBe("corpus-based (42 postings)");
    expect(isTaxonomyBased({ corpusSize: 42 })).toBe(false);
  });
});

describe("playbook formatting", () => {
  it("renders the header, keywords, and taxonomy source", () => {
    const backend = findTaxonomyPlaybook("backend")!;
    const output = formatPlaybook(backend);

    expect(output).toContain("Role family : backend");
    expect(output).toContain(`Source      : ${TAXONOMY_SOURCE_LABEL}`);
    expect(output).toContain(backend.taxonomyRef!);
    expect(output).toContain("TERM");
    expect(output).toContain("WEIGHT");
    expect(output).toContain("KIND");
    expect(output).toContain("api design");
  });

  it("shows a corpus-backed playbook as corpus-based", () => {
    const output = formatPlaybook({
      roleFamily: "backend",
      taxonomyRef: null,
      keywords: [{ term: "sql", weight: 3, kind: "must" }],
      corpusSize: 7,
    });
    expect(output).toContain("Source      : corpus-based (7 postings)");
    expect(output).toContain("Taxonomy ref: (not mapped)");
  });

  it("handles a playbook without keywords", () => {
    const output = formatPlaybook({
      roleFamily: "empty",
      taxonomyRef: null,
      keywords: [],
      corpusSize: 0,
    });
    expect(output).toContain("(no keywords)");
  });

  it("summarizes the keyword count and the must-have split", () => {
    const summary = formatPlaybookSummary({
      roleFamily: "backend",
      taxonomyRef: null,
      keywords: [
        { term: "sql", weight: 3, kind: "must" },
        { term: "redis", weight: 1, kind: "nice" },
      ],
      corpusSize: 0,
    });
    expect(summary).toContain("backend");
    expect(summary).toContain("2 keywords");
    expect(summary).toContain("1 must");
    expect(summary).toContain(TAXONOMY_SOURCE_LABEL);
  });
});
