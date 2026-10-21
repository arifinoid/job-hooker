/**
 * Taxonomy-based role playbooks (FR-ATS-4).
 *
 * These are curated lists: they encode what usually shows up in postings for a
 * role family, not what was mined from a corpus. Every entry therefore has
 * `corpus_size = 0` and is labeled "taxonomy-based" wherever it is shown.
 */
import type { PlaybookKeyword, RolePlaybook } from "@jh/core";

function must(term: string, weight = 3): PlaybookKeyword {
  return { term, weight, kind: "must" };
}

function nice(term: string, weight = 1.5): PlaybookKeyword {
  return { term, weight, kind: "nice" };
}

export const TAXONOMY_PLAYBOOKS: RolePlaybook[] = [
  {
    roleFamily: "backend",
    taxonomyRef: "O*NET SOC 15-1252.00 (Software Developers)",
    corpusSize: 0,
    keywords: [
      must("api design"),
      must("sql"),
      must("postgresql"),
      must("typescript"),
      must("node.js"),
      must("rest"),
      must("graphql"),
      must("testing"),
      must("caching"),
      must("messaging"),
      nice("redis"),
      nice("docker"),
      nice("kubernetes"),
      nice("aws"),
      nice("microservices"),
      nice("ci/cd"),
      nice("observability"),
      nice("performance"),
    ],
  },
  {
    roleFamily: "frontend",
    taxonomyRef: "O*NET SOC 15-1254.00 (Web Developers and Digital Interface Designers)",
    corpusSize: 0,
    keywords: [
      must("typescript"),
      must("javascript"),
      must("react"),
      must("css"),
      must("html"),
      must("responsive design"),
      must("accessibility"),
      must("state management"),
      must("testing"),
      must("web performance"),
      nice("next.js"),
      nice("vite"),
      nice("tailwind"),
      nice("testing library"),
      nice("storybook"),
      nice("rest"),
      nice("graphql"),
    ],
  },
  {
    roleFamily: "fullstack",
    taxonomyRef: "O*NET SOC 15-1252.00 (Software Developers)",
    corpusSize: 0,
    keywords: [
      must("typescript"),
      must("javascript"),
      must("api design"),
      must("sql"),
      must("postgresql"),
      must("react"),
      must("node.js"),
      must("rest"),
      must("testing"),
      must("authentication"),
      nice("prisma"),
      nice("redis"),
      nice("docker"),
      nice("ci/cd"),
      nice("aws"),
      nice("graphql"),
      nice("tailwind"),
    ],
  },
  {
    roleFamily: "data",
    taxonomyRef: "O*NET SOC 15-2051.00 (Data Scientists)",
    corpusSize: 0,
    keywords: [
      must("sql"),
      must("python"),
      must("data modeling"),
      must("etl"),
      must("data pipeline"),
      must("analytics"),
      must("dashboards"),
      must("data quality"),
      must("statistical analysis"),
      nice("spark"),
      nice("airflow"),
      nice("dbt"),
      nice("snowflake"),
      nice("bigquery"),
      nice("pandas"),
      nice("tableau"),
      nice("kafka"),
      nice("hadoop"),
    ],
  },
  {
    roleFamily: "devops",
    taxonomyRef: "O*NET SOC 15-1244.00 (Network and Computer Systems Administrators)",
    corpusSize: 0,
    keywords: [
      must("ci/cd"),
      must("docker"),
      must("kubernetes"),
      must("terraform"),
      must("aws"),
      must("monitoring"),
      must("incident response"),
      must("linux"),
      must("automation"),
      must("security"),
      nice("ansible"),
      nice("jenkins"),
      nice("github actions"),
      nice("prometheus"),
      nice("grafana"),
      nice("bash"),
      nice("python"),
      nice("networking"),
    ],
  },
];

/** Looks up a taxonomy playbook by role family (case-insensitive). */
export function findTaxonomyPlaybook(roleFamily: string): RolePlaybook | undefined {
  const needle = roleFamily.trim().toLowerCase();
  return TAXONOMY_PLAYBOOKS.find((p) => p.roleFamily.toLowerCase() === needle);
}
