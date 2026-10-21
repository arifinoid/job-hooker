import type { MasterCv } from "@jh/core";

export const EVAL_NOW = new Date("2026-10-21T00:00:00Z");

export type RoleId = "backend" | "frontend" | "fullstack" | "data" | "devops";

export interface EvalRole {
  id: RoleId;
  label: string;
  masterCv: MasterCv;
}

export interface ExpectedCoverage {
  /** termNorm values that must have evidence in the CV (bucket covered/weak). */
  match: string[];
  /** termNorm values that must have no evidence (bucket missing). */
  miss: string[];
}

export interface EvalJob {
  id: string;
  primaryRole: RoleId;
  /** Role families relevant to the precision@10 metric. */
  relevantRoles: RoleId[];
  title: string;
  description: string;
  seniority: string;
  remote: boolean;
  location: string;
  postedAt: string;
  expectedCoverage: ExpectedCoverage;
}

function makeCv(input: {
  name: string;
  title: string;
  summary: string;
  company: string;
  skills: string[];
  bullets: string[];
}): MasterCv {
  return {
    contact: {
      name: input.name,
      email: `${input.name.toLowerCase().replace(/\s+/g, ".")}@example.com`,
      location: "Jakarta, Indonesia",
      links: [],
    },
    summary: input.summary,
    experience: [
      {
        company: input.company,
        title: input.title,
        location: "Jakarta, Indonesia",
        start: "2021-01",
        end: null,
        bullets: input.bullets,
      },
    ],
    education: [],
    skills: input.skills,
    projects: [],
    certifications: [],
    meta: {
      parsedAt: EVAL_NOW.toISOString(),
      parserVersion: "eval-1",
      sourceKind: "json_resume",
    },
  };
}

export const EVAL_ROLES: EvalRole[] = [
  {
    id: "backend",
    label: "Backend",
    masterCv: makeCv({
      name: "Backend Eval",
      title: "Senior Backend Engineer",
      summary: "Senior Backend Engineer building TypeScript APIs on Node.js.",
      company: "API Works",
      skills: ["TypeScript", "Node.js", "PostgreSQL", "Redis", "AWS", "GraphQL", "REST", "Docker"],
      bullets: [
        "Built TypeScript REST APIs with Node.js and PostgreSQL.",
        "Cut API latency 40% with Redis caching.",
        "Deployed Node.js services to AWS using Docker.",
      ],
    }),
  },
  {
    id: "frontend",
    label: "Frontend",
    masterCv: makeCv({
      name: "Frontend Eval",
      title: "Senior Frontend Engineer",
      summary: "Senior Frontend Engineer focused on React and Next.js.",
      company: "UI Works",
      skills: ["React", "TypeScript", "Next.js", "CSS", "Tailwind", "Jest", "accessibility"],
      bullets: [
        "Built React and Next.js interfaces with TypeScript.",
        "Improved accessibility and CSS consistency with Tailwind.",
        "Added Jest coverage for shared React components.",
      ],
    }),
  },
  {
    id: "fullstack",
    label: "Fullstack",
    masterCv: makeCv({
      name: "Fullstack Eval",
      title: "Senior Fullstack Engineer",
      summary: "Senior Fullstack Engineer shipping React and Node.js products.",
      company: "Product Works",
      skills: ["TypeScript", "React", "Node.js", "PostgreSQL", "GraphQL", "AWS"],
      bullets: [
        "Shipped React and Node.js features with TypeScript.",
        "Built GraphQL APIs backed by PostgreSQL.",
        "Deployed fullstack services on AWS.",
      ],
    }),
  },
  {
    id: "data",
    label: "Data",
    masterCv: makeCv({
      name: "Data Eval",
      title: "Senior Data Engineer",
      summary: "Senior Data Engineer building batch and streaming pipelines.",
      company: "Data Works",
      skills: ["Python", "SQL", "Spark", "Airflow", "dbt", "Snowflake", "Kafka"],
      bullets: [
        "Built Spark and Airflow pipelines in Python and SQL.",
        "Modeled warehouse data with dbt on Snowflake.",
        "Moved event data through Kafka.",
      ],
    }),
  },
  {
    id: "devops",
    label: "DevOps",
    masterCv: makeCv({
      name: "DevOps Eval",
      title: "Senior DevOps Engineer",
      summary: "Senior DevOps Engineer running Kubernetes platforms on AWS.",
      company: "Platform Works",
      skills: ["Kubernetes", "Terraform", "AWS", "Docker", "CI/CD", "Prometheus", "Linux", "Golang"],
      bullets: [
        "Ran Kubernetes workloads on AWS with Terraform.",
        "Built CI/CD pipelines and Docker images.",
        "Monitored Linux services with Prometheus and Golang exporters.",
      ],
    }),
  },
];

const JOB_TEMPLATES: EvalJob[] = [
  {
    id: "backend-1",
    primaryRole: "backend",
    relevantRoles: ["backend", "fullstack"],
    title: "Senior Backend Engineer",
    description: "TypeScript Node.js PostgreSQL Redis Kubernetes React REST API production services.",
    seniority: "senior",
    remote: true,
    location: "Remote",
    postedAt: "2026-10-19T00:00:00Z",
    expectedCoverage: {
      match: ["typescript", "node.js", "postgresql", "redis"],
      miss: ["kubernetes", "react"],
    },
  },
  {
    id: "backend-2",
    primaryRole: "backend",
    relevantRoles: ["backend", "fullstack"],
    title: "Backend Platform Engineer",
    description: "TypeScript PostgreSQL AWS GraphQL Docker Spark React data platform services.",
    seniority: "senior",
    remote: false,
    location: "Jakarta, Indonesia",
    postedAt: "2026-10-18T00:00:00Z",
    expectedCoverage: {
      match: ["typescript", "postgresql", "aws", "graphql"],
      miss: ["spark", "react"],
    },
  },
  {
    id: "backend-3",
    primaryRole: "backend",
    relevantRoles: ["backend", "data", "devops"],
    title: "API Engineer",
    description: "Node.js REST GraphQL Redis Docker Terraform React API gateway services.",
    seniority: "mid",
    remote: true,
    location: "Remote",
    postedAt: "2026-10-17T00:00:00Z",
    expectedCoverage: {
      match: ["node.js", "rest", "graphql", "redis"],
      miss: ["terraform", "react"],
    },
  },
  {
    id: "backend-4",
    primaryRole: "backend",
    relevantRoles: ["backend", "data", "devops"],
    title: "Senior Backend Engineer, Payments",
    description: "TypeScript PostgreSQL Redis AWS Docker Kafka React payment APIs.",
    seniority: "senior",
    remote: false,
    location: "Jakarta, Indonesia",
    postedAt: "2026-10-16T00:00:00Z",
    expectedCoverage: {
      match: ["typescript", "postgresql", "redis", "aws"],
      miss: ["kafka", "react"],
    },
  },
  {
    id: "frontend-1",
    primaryRole: "frontend",
    relevantRoles: ["frontend", "fullstack"],
    title: "Senior Frontend Engineer",
    description: "React TypeScript Next.js CSS Kubernetes Spark design system.",
    seniority: "senior",
    remote: true,
    location: "Remote",
    postedAt: "2026-10-19T00:00:00Z",
    expectedCoverage: {
      match: ["react", "typescript", "next.js", "css"],
      miss: ["kubernetes", "spark"],
    },
  },
  {
    id: "frontend-2",
    primaryRole: "frontend",
    relevantRoles: ["frontend", "fullstack"],
    title: "UI Engineer",
    description: "React TypeScript Tailwind accessibility PostgreSQL Terraform component library.",
    seniority: "mid",
    remote: false,
    location: "Jakarta, Indonesia",
    postedAt: "2026-10-18T00:00:00Z",
    expectedCoverage: {
      match: ["react", "typescript", "tailwind", "accessibility"],
      miss: ["postgresql", "terraform"],
    },
  },
  {
    id: "frontend-3",
    primaryRole: "frontend",
    relevantRoles: ["frontend"],
    title: "Frontend Platform Engineer",
    description: "Next.js React Jest CSS Python Spark frontend platform.",
    seniority: "senior",
    remote: true,
    location: "Remote",
    postedAt: "2026-10-17T00:00:00Z",
    expectedCoverage: {
      match: ["next.js", "react", "jest", "css"],
      miss: ["python", "spark"],
    },
  },
  {
    id: "frontend-4",
    primaryRole: "frontend",
    relevantRoles: ["frontend"],
    title: "Design Systems Engineer",
    description: "React CSS Tailwind accessibility Kafka Terraform design tokens.",
    seniority: "mid",
    remote: false,
    location: "Jakarta, Indonesia",
    postedAt: "2026-10-15T00:00:00Z",
    expectedCoverage: {
      match: ["react", "css", "tailwind", "accessibility"],
      miss: ["kafka", "terraform"],
    },
  },
  {
    id: "fullstack-1",
    primaryRole: "fullstack",
    relevantRoles: ["fullstack", "frontend", "backend"],
    title: "Senior Fullstack Engineer",
    description: "TypeScript React Node.js PostgreSQL Spark Terraform product engineering.",
    seniority: "senior",
    remote: true,
    location: "Remote",
    postedAt: "2026-10-19T00:00:00Z",
    expectedCoverage: {
      match: ["typescript", "react", "node.js", "postgresql"],
      miss: ["spark", "terraform"],
    },
  },
  {
    id: "fullstack-2",
    primaryRole: "fullstack",
    relevantRoles: ["fullstack", "frontend", "backend"],
    title: "Fullstack Product Engineer",
    description: "React Node.js GraphQL PostgreSQL Kubernetes Spark product APIs.",
    seniority: "mid",
    remote: false,
    location: "Jakarta, Indonesia",
    postedAt: "2026-10-18T00:00:00Z",
    expectedCoverage: {
      match: ["react", "node.js", "graphql", "postgresql"],
      miss: ["kubernetes", "spark"],
    },
  },
  {
    id: "fullstack-3",
    primaryRole: "fullstack",
    relevantRoles: ["fullstack", "frontend"],
    title: "Fullstack TypeScript Engineer",
    description: "TypeScript React Node.js AWS Airflow Terraform web applications.",
    seniority: "senior",
    remote: true,
    location: "Remote",
    postedAt: "2026-10-17T00:00:00Z",
    expectedCoverage: {
      match: ["typescript", "react", "node.js", "aws"],
      miss: ["airflow", "terraform"],
    },
  },
  {
    id: "fullstack-4",
    primaryRole: "fullstack",
    relevantRoles: ["fullstack", "frontend"],
    title: "Senior Fullstack Engineer, Growth",
    description: "React TypeScript Node.js GraphQL Spark Prometheus Terraform growth experiments.",
    seniority: "senior",
    remote: false,
    location: "Jakarta, Indonesia",
    postedAt: "2026-10-16T00:00:00Z",
    expectedCoverage: {
      match: ["react", "typescript", "node.js", "graphql"],
      miss: ["spark", "prometheus"],
    },
  },
  {
    id: "data-1",
    primaryRole: "data",
    relevantRoles: ["data", "devops"],
    title: "Senior Data Engineer",
    description: "Python SQL Spark Airflow React CSS analytics pipelines.",
    seniority: "senior",
    remote: true,
    location: "Remote",
    postedAt: "2026-10-19T00:00:00Z",
    expectedCoverage: {
      match: ["python", "sql", "spark", "airflow"],
      miss: ["react", "css"],
    },
  },
  {
    id: "data-2",
    primaryRole: "data",
    relevantRoles: ["data", "devops"],
    title: "Analytics Engineer",
    description: "SQL dbt Snowflake Python Node.js React reporting models.",
    seniority: "mid",
    remote: false,
    location: "Jakarta, Indonesia",
    postedAt: "2026-10-18T00:00:00Z",
    expectedCoverage: {
      match: ["sql", "dbt", "snowflake", "python"],
      miss: ["node.js", "react"],
    },
  },
  {
    id: "data-3",
    primaryRole: "data",
    relevantRoles: ["data"],
    title: "Data Platform Engineer",
    description: "Python Kafka Airflow Snowflake Terraform React data platform.",
    seniority: "senior",
    remote: true,
    location: "Remote",
    postedAt: "2026-10-17T00:00:00Z",
    expectedCoverage: {
      match: ["python", "kafka", "airflow", "snowflake"],
      miss: ["terraform", "react"],
    },
  },
  {
    id: "data-4",
    primaryRole: "data",
    relevantRoles: ["data"],
    title: "Streaming Data Engineer",
    description: "Python Kafka Spark SQL CSS React event streaming.",
    seniority: "mid",
    remote: false,
    location: "Jakarta, Indonesia",
    postedAt: "2026-10-15T00:00:00Z",
    expectedCoverage: {
      match: ["python", "kafka", "spark", "sql"],
      miss: ["css", "react"],
    },
  },
  {
    id: "devops-1",
    primaryRole: "devops",
    relevantRoles: ["devops", "data"],
    title: "Senior DevOps Engineer",
    description: "Kubernetes Terraform AWS Docker React Spark platform reliability.",
    seniority: "senior",
    remote: true,
    location: "Remote",
    postedAt: "2026-10-19T00:00:00Z",
    expectedCoverage: {
      match: ["kubernetes", "terraform", "aws", "docker"],
      miss: ["react", "spark"],
    },
  },
  {
    id: "devops-2",
    primaryRole: "devops",
    relevantRoles: ["devops", "data"],
    title: "Site Reliability Engineer",
    description: "Kubernetes Prometheus Linux Golang React dbt observability.",
    seniority: "mid",
    remote: false,
    location: "Jakarta, Indonesia",
    postedAt: "2026-10-18T00:00:00Z",
    expectedCoverage: {
      match: ["kubernetes", "prometheus", "linux", "golang"],
      miss: ["react", "dbt"],
    },
  },
  {
    id: "devops-3",
    primaryRole: "devops",
    relevantRoles: ["devops", "backend"],
    title: "Platform Engineer",
    description: "Kubernetes Terraform CI/CD AWS React Spark internal platform.",
    seniority: "senior",
    remote: true,
    location: "Remote",
    postedAt: "2026-10-17T00:00:00Z",
    expectedCoverage: {
      match: ["kubernetes", "terraform", "ci/cd", "aws"],
      miss: ["react", "spark"],
    },
  },
  {
    id: "devops-4",
    primaryRole: "devops",
    relevantRoles: ["devops", "backend"],
    title: "Infrastructure Engineer",
    description: "Terraform AWS Docker Linux React Airflow infrastructure.",
    seniority: "mid",
    remote: false,
    location: "Jakarta, Indonesia",
    postedAt: "2026-10-16T00:00:00Z",
    expectedCoverage: {
      match: ["terraform", "aws", "docker", "linux"],
      miss: ["react", "airflow"],
    },
  },
];

export const EVAL_JOBS = JOB_TEMPLATES;

export const FABRICATION_GOLDEN = {
  summary: "Senior engineer who increased revenue 250% at Acme Quantum Technologies.",
  expectedKinds: ["unknown_number", "unknown_entity"] as const,
};
