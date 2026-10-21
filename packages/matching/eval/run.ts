/**
 * JH-040: deterministic match quality evaluation.
 *
 * Does not require a DB or LLM. The fixtures contain 5 role personas + 20 job
 * descriptions. The harness measures precision@10, coverage calibration,
 * anti-fabrication violations, and duration. Regression thresholds live in
 * `thresholds.json`; CI fails when they regress.
 */
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { CvFact, MasterCv } from "@jh/core";
import { extractFacts, extractKeywords } from "@jh/cv";
import { tailorCv, verifyTailoredCv } from "@jh/tailor";
import { MATCH_MODEL, scoreMatch } from "../src/score.ts";
import {
  EVAL_JOBS,
  EVAL_NOW,
  EVAL_ROLES,
  FABRICATION_GOLDEN,
  type EvalJob,
  type EvalRole,
  type RoleId,
} from "./fixtures.ts";
import thresholds from "./thresholds.json";

export interface RoleMetrics {
  role: RoleId;
  precisionAt10: number;
  relevantInTop10: number;
  totalRelevant: number;
  top10: string[];
}

export interface EvalMetrics {
  precisionAt10: number;
  coverageCalibration: number;
  coverageCorrect: number;
  coverageTotal: number;
  violations: number;
  fabricationGuard: boolean;
  fabricationViolations: number;
  durationMs: number;
}

export interface EvalResult {
  pass: boolean;
  metrics: EvalMetrics;
  perRole: RoleMetrics[];
  failures: string[];
  artifactPath: string;
}

interface ScoredJob {
  job: EvalJob;
  score: number;
  coverage: ReturnType<typeof scoreMatch>["coverage"];
}

interface RoleContext {
  role: EvalRole;
  facts: CvFact[];
  masterCv: MasterCv;
}

const round4 = (value: number) => Math.round(value * 10_000) / 10_000;

function keywordsFor(job: EvalJob) {
  return extractKeywords(job.description, { title: job.title, limit: 40 });
}

function scoreRole(context: RoleContext): ScoredJob[] {
  return EVAL_JOBS.map((job) => {
    const scored = scoreMatch({
      masterCv: context.masterCv,
      job: {
        id: job.id,
        title: job.title,
        description: job.description,
        seniority: job.seniority,
        remote: job.remote,
        location: job.location,
        postedAt: job.postedAt,
      },
      keywords: keywordsFor(job),
      now: EVAL_NOW,
    });
    return { job, score: scored.score, coverage: scored.coverage };
  }).sort((a, b) => b.score - a.score || a.job.id.localeCompare(b.job.id));
}

function evaluateRoles(contexts: RoleContext[]): {
  perRole: RoleMetrics[];
  failures: string[];
} {
  const perRole: RoleMetrics[] = [];
  const failures: string[] = [];

  for (const context of contexts) {
    const ranked = scoreRole(context);
    const top10 = ranked.slice(0, 10);
    const relevantInTop10 = top10.filter((item) =>
      item.job.relevantRoles.includes(context.role.id),
    ).length;
    const totalRelevant = EVAL_JOBS.filter((job) =>
      job.relevantRoles.includes(context.role.id),
    ).length;
    const precisionAt10 = round4(relevantInTop10 / Math.min(10, EVAL_JOBS.length));


    perRole.push({
      role: context.role.id,
      precisionAt10,
      relevantInTop10,
      totalRelevant,
      top10: top10.map((item) => item.job.id),
    });
  }

  return { perRole, failures };
}

function evaluateCoverage(contexts: RoleContext[]): {
  correct: number;
  total: number;
  failures: string[];
} {
  const byRole = new Map(contexts.map((context) => [context.role.id, context]));
  let correct = 0;
  let total = 0;
  const failures: string[] = [];

  for (const job of EVAL_JOBS) {
    const context = byRole.get(job.primaryRole);
    if (!context) {
      failures.push(`${job.id}: role ${job.primaryRole} has no CV fixture`);
      continue;
    }
    const scored = scoreMatch({
      masterCv: context.masterCv,
      job: {
        id: job.id,
        title: job.title,
        description: job.description,
        seniority: job.seniority,
        remote: job.remote,
        location: job.location,
        postedAt: job.postedAt,
      },
      keywords: keywordsFor(job),
      now: EVAL_NOW,
    });
    const items = new Map(scored.coverage.items.map((item) => [item.term.toLowerCase(), item]));

    for (const term of job.expectedCoverage.match) {
      const item = items.get(term);
      total++;
      if (!item) {
        failures.push(`${job.id}: keyword "${term}" was not extracted`);
        continue;
      }
      if (item.bucket !== "missing") correct++;
      else failures.push(`${job.id}: "${term}" should be covered/weak, got ${item.bucket}`);
    }
    for (const term of job.expectedCoverage.miss) {
      const item = items.get(term);
      total++;
      if (!item) {
        failures.push(`${job.id}: keyword "${term}" was not extracted`);
        continue;
      }
      if (item.bucket === "missing") correct++;
      else failures.push(`${job.id}: "${term}" should be missing, got ${item.bucket}`);
    }
  }

  return { correct, total, failures };
}

async function evaluateFabrication(contexts: RoleContext[]): Promise<{
  violations: number;
  guard: boolean;
  guardViolations: number;
  failures: string[];
}> {
  let violations = 0;
  const failures: string[] = [];

  for (const job of EVAL_JOBS) {
    const context = contexts.find((item) => item.role.id === job.primaryRole);
    if (!context) continue;
    const keywords = keywordsFor(job);
    const coverage = scoreMatch({
      masterCv: context.masterCv,
      job: {
        id: job.id,
        title: job.title,
        description: job.description,
        seniority: job.seniority,
        remote: job.remote,
        location: job.location,
        postedAt: job.postedAt,
      },
      keywords,
      now: EVAL_NOW,
    }).coverage;
    const result = await tailorCv(context.masterCv, context.facts, keywords, coverage, {
      deterministicOnly: true,
    });
    const verified = verifyTailoredCv(result.data, context.facts);
    violations += verified.violations.length;
    for (const violation of verified.violations) {
      failures.push(`${job.id}: deterministic CV kena ${violation.kind}: ${violation.detail}`);
    }
  }

  const backend = contexts.find((item) => item.role.id === "backend");
  if (!backend) {
    return { violations, guard: false, guardViolations: 0, failures };
  }
  const golden = structuredClone(backend.masterCv);
  golden.summary = FABRICATION_GOLDEN.summary;
  const guardResult = verifyTailoredCv(golden, backend.facts);
  const guardKinds = new Set(guardResult.violations.map((violation) => violation.kind));
  const guard =
    FABRICATION_GOLDEN.expectedKinds.every((kind) => guardKinds.has(kind)) &&
    guardResult.violations.some((violation) => violation.blocking);
  if (!guard) {
    failures.push(
      `fabrication guard failed: kinds=${[...guardKinds].join(",") || "none"} blocking=${guardResult.violations.some((v) => v.blocking)}`,
    );
  }

  return {
    violations,
    guard,
    guardViolations: guardResult.violations.length,
    failures,
  };
}

export async function runEval(): Promise<EvalResult> {
  const startedAt = performance.now();
  const contexts: RoleContext[] = EVAL_ROLES.map((role) => ({
    role,
    masterCv: role.masterCv,
    facts: extractFacts(role.masterCv, "json_resume"),
  }));

  const { perRole, failures: roleFailures } = evaluateRoles(contexts);
  const coverage = evaluateCoverage(contexts);
  const fabrication = await evaluateFabrication(contexts);
  const durationMs = round4(performance.now() - startedAt);

  const metrics: EvalMetrics = {
    precisionAt10: round4(
      perRole.reduce((sum, role) => sum + role.precisionAt10, 0) / perRole.length,
    ),
    coverageCalibration: round4(coverage.correct / Math.max(1, coverage.total)),
    coverageCorrect: coverage.correct,
    coverageTotal: coverage.total,
    violations: fabrication.violations,
    fabricationGuard: fabrication.guard,
    fabricationViolations: fabrication.guardViolations,
    durationMs,
  };

  const failures = [...roleFailures, ...coverage.failures, ...fabrication.failures];
  if (metrics.precisionAt10 < thresholds.precisionAt10) {
    failures.push(
      `precision@10 ${metrics.precisionAt10} < threshold ${thresholds.precisionAt10}`,
    );
  }
  for (const role of perRole) {
    if (role.precisionAt10 < thresholds.minRolePrecisionAt10) {
      failures.push(
        `${role.role}: precision@10 ${role.precisionAt10} < role threshold ${thresholds.minRolePrecisionAt10}`,
      );
    }
  }
  if (metrics.coverageCalibration < thresholds.coverageCalibration) {
    failures.push(
      `coverage calibration ${metrics.coverageCalibration} < threshold ${thresholds.coverageCalibration}`,
    );
  }
  if (metrics.violations > thresholds.maxViolations) {
    failures.push(`violations ${metrics.violations} > threshold ${thresholds.maxViolations}`);
  }
  if (thresholds.requireFabricationGuard && !metrics.fabricationGuard) {
    failures.push("fabrication guard did not detect the golden fabricated CV");
  }
  if (metrics.durationMs > thresholds.maxDurationMs) {
    failures.push(`duration ${metrics.durationMs}ms > threshold ${thresholds.maxDurationMs}ms`);
  }

  const artifactPath = join(process.cwd(), "var", "eval", "latest.json");
  const artifact = {
    version: 1,
    model: MATCH_MODEL,
    fixture: { roles: EVAL_ROLES.length, jobs: EVAL_JOBS.length },
    metrics,
    thresholds,
    perRole,
    pass: failures.length === 0,
    failures,
  };
  await mkdir(dirname(artifactPath), { recursive: true });
  await writeFile(artifactPath, `${JSON.stringify(artifact, null, 2)}\n`, "utf8");

  return {
    pass: failures.length === 0,
    metrics,
    perRole,
    failures,
    artifactPath,
  };
}

if (import.meta.main) {
  const result = await runEval();
  const { metrics } = result;
  console.log(`Match eval (${MATCH_MODEL})`);
  console.log(
    `  precision@10 : ${(metrics.precisionAt10 * 100).toFixed(1)}% ` +
      `(threshold ${(thresholds.precisionAt10 * 100).toFixed(1)}%)`,
  );
  console.log(
    `  coverage     : ${(metrics.coverageCalibration * 100).toFixed(1)}% ` +
      `(${metrics.coverageCorrect}/${metrics.coverageTotal}, threshold ${(thresholds.coverageCalibration * 100).toFixed(1)}%)`,
  );
  console.log(`  violations   : ${metrics.violations} (max ${thresholds.maxViolations})`);
  console.log(
    `  fabrication  : ${metrics.fabricationGuard ? "PASS" : "FAIL"} ` +
      `(${metrics.fabricationViolations} violations on golden)`,
  );
  console.log(`  duration     : ${metrics.durationMs.toFixed(1)}ms`);
  console.log(`  artifact     : ${result.artifactPath}`);
  if (result.pass) {
    console.log("RESULT: PASS");
  } else {
    console.error("RESULT: FAIL");
    for (const failure of result.failures) console.error(`  - ${failure}`);
    process.exitCode = 1;
  }
}
