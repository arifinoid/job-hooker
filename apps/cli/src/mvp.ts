/**
 * JH-074: the MVP scorecard.
 *
 * One read-only command that turns the database and the eval artifact into the
 * G1..G7 numbers from PRD §2. It never writes: the queries are SELECTs, the
 * eval and the pilot CSV are read from disk, and the output is either a table
 * or stable JSON.
 */
import type { Sql } from "@jh/db";
import { decodePiiPayload, sourceHealth } from "@jh/db";
import type { Keyword, MasterCv } from "@jh/core";
import { buildCoverageReport } from "@jh/cv";
import { matchingInsights } from "@jh/matching";

export type GoalId = "G1" | "G2" | "G3" | "G4" | "G5" | "G6" | "G7";
export type GoalStatus = "pass" | "below" | "baseline" | "no_data";

export interface MvpGoal {
  id: GoalId;
  metric: string;
  /** Numeric value in the unit named by the metric; null when there is no data. */
  value: number | null;
  /** Human-readable value for the table. */
  display: string;
  target: string;
  status: GoalStatus;
  samples: number | null;
  note?: string;
}

export interface EvalSummary {
  path: string;
  status: "ok" | "no_artifact" | "invalid";
  violations: number | null;
  pass: boolean | null;
  model: string | null;
  error?: string;
}

export interface CoverageSummary {
  samples: number;
  averageMustHave: number | null;
  withoutKeywords: number;
  withoutMustHave: number;
  unreadable: number;
}

export interface SourceFailure {
  source: string;
  status: string;
  at: string;
  error: string | null;
}

export interface SourceSummary {
  total: number;
  healthy: number;
  lastFailure: SourceFailure | null;
}

export interface PilotRow {
  minutes: number | null;
  outcomeClass: "applied" | "dismissed" | "pending";
}

export interface PilotSummary {
  path: string | null;
  rows: number;
  applied: number;
  dismissed: number;
  medianMinutes: number | null;
}

export interface ApplicationSummary {
  inWindow: number;
  projected30: number;
  basis: "application.created_at";
}

export interface InsightsSummary {
  applications: number;
  responded: number;
  rejected: number;
  ghosted: number;
  pending: number;
  terminal: number;
  callbackRate: number | null;
}

export interface MvpEvidence {
  applications: ApplicationSummary;
  eval: EvalSummary;
  coverage: CoverageSummary;
  sources: SourceSummary;
  insights: InsightsSummary;
  pilot: PilotSummary;
}

export interface ScorecardWindow {
  /** ISO timestamp of the start (UTC). */
  since: string;
  /** ISO timestamp of the end (UTC). */
  until: string;
  /** Whole days covered, at least 1. */
  days: number;
}

export interface MvpScorecard {
  version: 1;
  generatedAt: string;
  readOnly: true;
  window: ScorecardWindow;
  goals: MvpGoal[];
  evidence: MvpEvidence;
}

export interface MvpOptions {
  /** Omit when the default user does not exist yet; the DB goals then report no data. */
  userId?: string;
  /** YYYY-MM-DD; defaults to the last 30 days. */
  since?: string;
  /** Pilot CSV; when absent G1/G2 are explicitly "no pilot data". */
  pilotPath?: string;
  /** Defaults to var/eval/latest.json. */
  evalPath?: string;
  now?: Date;
}

export class PilotCsvError extends Error {
  override name = "PilotCsvError";
}

const DAY_MS = 24 * 60 * 60 * 1000;
const DEFAULT_WINDOW_DAYS = 30;

export function resolveWindow(since: string | undefined, now: Date = new Date()): ScorecardWindow {
  const until = now;
  let start: Date;

  if (since === undefined) {
    start = new Date(until.getTime() - DEFAULT_WINDOW_DAYS * DAY_MS);
  } else {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(since)) {
      throw new Error(`--since must be a date in YYYY-MM-DD form, got: ${since}`);
    }
    start = new Date(`${since}T00:00:00.000Z`);
    if (Number.isNaN(start.getTime()) || start.toISOString().slice(0, 10) !== since) {
      throw new Error(`--since is not a valid date: ${since}`);
    }
  }

  if (start.getTime() > until.getTime()) {
    throw new Error("--since must not be in the future");
  }

  const days = Math.max(1, Math.ceil((until.getTime() - start.getTime()) / DAY_MS));
  return { since: start.toISOString(), until: until.toISOString(), days };
}

export function projectApplications(count: number, days: number): number {
  return Math.round((count * DEFAULT_WINDOW_DAYS) / Math.max(1, days));
}

export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[middle]!
    : (sorted[middle - 1]! + sorted[middle]!) / 2;
}

export function summarizePilot(
  path: string | null,
  rows: PilotRow[],
): PilotSummary {
  const minutes = rows
    .map((row) => row.minutes)
    .filter((value): value is number => value !== null);
  return {
    path,
    rows: rows.length,
    applied: rows.filter((row) => row.outcomeClass === "applied").length,
    dismissed: rows.filter((row) => row.outcomeClass === "dismissed").length,
    medianMinutes: median(minutes),
  };
}

export const APPLIED_OUTCOMES = new Set([
  "applied",
  "submitted",
  "replied",
  "interview",
  "offer",
  "rejected",
  "ghosted",
]);
export const DISMISSED_OUTCOMES = new Set([
  "dismissed",
  "skipped",
  "discarded",
  "dropped",
]);
export const PENDING_OUTCOMES = new Set([
  "",
  "found",
  "pending",
  "shortlisted",
  "tailored",
  "prepared",
]);

function parseCsvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;

  for (let index = 0; index < text.length; index++) {
    const char = text[index]!;
    if (quoted) {
      if (char === '"') {
        if (text[index + 1] === '"') {
          field += '"';
          index++;
        } else {
          quoted = false;
        }
      } else {
        field += char;
      }
      continue;
    }

    if (char === '"') {
      quoted = true;
    } else if (char === ",") {
      row.push(field);
      field = "";
    } else if (char === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else if (char !== "\r") {
      field += char;
    }
  }

  if (quoted) throw new PilotCsvError("Invalid pilot CSV: unterminated quoted field");
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((cells) => cells.some((cell) => cell.trim() !== ""));
}

/**
 * Parse the pilot CSV. Only the two columns the scorecard needs are required:
 * `minutes_total` and `outcome`. Extra columns (the JH-075 template) are kept
 * for later work and ignored here.
 */
export function parsePilotCsv(text: string): PilotRow[] {
  const rows = parseCsvRows(text);
  if (rows.length === 0) throw new PilotCsvError("Invalid pilot CSV: the file is empty");

  const header = rows[0]!.map((cell) =>
    cell.replace(/^\uFEFF/, "").trim().toLowerCase(),
  );
  const minutesColumn = header.indexOf("minutes_total");
  const outcomeColumn = header.indexOf("outcome");
  if (minutesColumn < 0 || outcomeColumn < 0) {
    throw new PilotCsvError(
      "Invalid pilot CSV: the header needs minutes_total and outcome",
    );
  }

  const parsed: PilotRow[] = [];
  const errors: string[] = [];
  for (let index = 1; index < rows.length; index++) {
    const cells = rows[index]!;
    const line = index + 1;
    const rawMinutes = (cells[minutesColumn] ?? "").trim();
    const rawOutcome = (cells[outcomeColumn] ?? "").trim().toLowerCase();

    let minutes: number | null = null;
    if (rawMinutes !== "") {
      const value = Number(rawMinutes);
      if (!Number.isFinite(value) || value < 0) {
        errors.push(`line ${line}: minutes_total must be a non-negative number, got "${rawMinutes}"`);
        continue;
      }
      minutes = value;
    }

    let outcomeClass: PilotRow["outcomeClass"];
    if (APPLIED_OUTCOMES.has(rawOutcome)) outcomeClass = "applied";
    else if (DISMISSED_OUTCOMES.has(rawOutcome)) outcomeClass = "dismissed";
    else if (PENDING_OUTCOMES.has(rawOutcome)) outcomeClass = "pending";
    else {
      errors.push(`line ${line}: unknown outcome "${rawOutcome}"`);
      continue;
    }

    parsed.push({ minutes, outcomeClass });
  }

  if (errors.length > 0) {
    throw new PilotCsvError(`Invalid pilot CSV:\n  ${errors.join("\n  ")}`);
  }
  return parsed;
}

export async function loadPilot(path: string): Promise<PilotSummary> {
  const file = Bun.file(path);
  if (!(await file.exists())) throw new Error(`Pilot CSV not found: ${path}`);
  return summarizePilot(path, parsePilotCsv(await file.text()));
}

export async function loadEvalArtifact(path?: string): Promise<EvalSummary> {
  const target = path ?? `${process.cwd()}/var/eval/latest.json`;
  const file = Bun.file(target);
  if (!(await file.exists())) {
    return {
      path: target,
      status: "no_artifact",
      violations: null,
      pass: null,
      model: null,
    };
  }

  try {
    const raw = (await file.json()) as {
      model?: unknown;
      pass?: unknown;
      metrics?: { violations?: unknown };
    };
    const violations = raw.metrics?.violations;
    if (typeof violations !== "number" || !Number.isFinite(violations) || violations < 0) {
      return {
        path: target,
        status: "invalid",
        violations: null,
        pass: null,
        model: null,
        error: "metrics.violations is missing or not a non-negative number",
      };
    }
    return {
      path: target,
      status: "ok",
      violations,
      pass: typeof raw.pass === "boolean" ? raw.pass : null,
      model: typeof raw.model === "string" ? raw.model : null,
    };
  } catch (err) {
    return {
      path: target,
      status: "invalid",
      violations: null,
      pass: null,
      model: null,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export function summarizeCoverage(
  samples: number[],
  options: { withoutKeywords?: number; withoutMustHave?: number; unreadable?: number } = {},
): CoverageSummary {
  return {
    samples: samples.length,
    averageMustHave:
      samples.length === 0
        ? null
        : Math.round((samples.reduce((sum, value) => sum + value, 0) / samples.length) * 10_000) / 10_000,
    withoutKeywords: options.withoutKeywords ?? 0,
    withoutMustHave: options.withoutMustHave ?? 0,
    unreadable: options.unreadable ?? 0,
  };
}

export function summarizeSources(
  health: { source: string; lastStatus: string }[],
  lastFailure: SourceFailure | null,
): SourceSummary {
  return {
    total: health.length,
    healthy: health.filter((row) => row.lastStatus === "ok").length,
    lastFailure,
  };
}

function formatPercent(value: number | null, digits = 1): string {
  return value === null ? "-" : `${(value * 100).toFixed(digits)}%`;
}

function formatMinutes(value: number | null): string {
  return value === null ? "-" : `${value.toFixed(1)} min`;
}

export function buildMvpScorecard(
  evidence: MvpEvidence,
  window: ScorecardWindow,
  generatedAt: Date = new Date(),
): MvpScorecard {
  const { applications, coverage, eval: evalArtifact, insights, pilot, sources } = evidence;

  const pilotDecision = pilot.applied + pilot.dismissed;
  const g1: MvpGoal = {
    id: "G1",
    metric: "Time per application (median)",
    value: pilot.medianMinutes,
    display: pilot.medianMinutes === null ? "no pilot data" : formatMinutes(pilot.medianMinutes),
    target: "< 5 min",
    status:
      pilot.medianMinutes === null
        ? "no_data"
        : pilot.medianMinutes < 5
          ? "pass"
          : "below",
    samples: pilot.rows,
    note:
      pilot.medianMinutes === null
        ? "Pass --pilot=<csv> to measure the pilot; no number is guessed."
        : undefined,
  };

  const g2: MvpGoal = {
    id: "G2",
    metric: "Shortlist applied",
    value: pilotDecision > 0 ? pilot.applied / pilotDecision : null,
    display:
      pilotDecision > 0
        ? `${pilot.applied}/${pilotDecision} (${formatPercent(pilot.applied / pilotDecision)})`
        : "no pilot data",
    target: "> 60%",
    status:
      pilotDecision === 0
        ? "no_data"
        : pilot.applied / pilotDecision > 0.6
          ? "pass"
          : "below",
    samples: pilotDecision,
    note:
      pilotDecision === 0
        ? "Pass --pilot=<csv> to measure applied vs dismissed shortlists."
        : undefined,
  };

  const g3: MvpGoal = {
    id: "G3",
    metric: "Applications per 30 days",
    value: applications.inWindow,
    display: `${applications.inWindow} in ${window.days}d (30d projection: ${applications.projected30})`,
    target: ">= 100 / 30 days",
    status: applications.projected30 >= 100 ? "pass" : "below",
    samples: applications.inWindow,
    note: "Counted from application.created_at, the record's creation time.",
  };

  const g4: MvpGoal = {
    id: "G4",
    metric: "Verifier violations",
    value: evalArtifact.violations,
    display:
      evalArtifact.status === "ok"
        ? `${evalArtifact.violations} violation${evalArtifact.violations === 1 ? "" : "s"}`
        : evalArtifact.status === "invalid"
          ? "invalid eval artifact"
          : "no eval artifact",
    target: "= 0",
    status:
      evalArtifact.status !== "ok"
        ? "no_data"
        : evalArtifact.violations === 0
          ? "pass"
          : "below",
    samples: null,
    note:
      evalArtifact.status === "ok"
        ? evalArtifact.pass === false
          ? "The eval artifact reports a failure outside the violation count."
          : undefined
        : evalArtifact.error
          ? `${evalArtifact.path}: ${evalArtifact.error}`
          : `${evalArtifact.path} is missing; run: bun run eval`,
  };

  const g5: MvpGoal = {
    id: "G5",
    metric: "Must-have coverage (avg)",
    value: coverage.averageMustHave,
    display:
      coverage.averageMustHave === null
        ? "no variant data"
        : `${formatPercent(coverage.averageMustHave)} (n=${coverage.samples})`,
    target: ">= 85%",
    status:
      coverage.averageMustHave === null
        ? "no_data"
        : coverage.averageMustHave >= 0.85
          ? "pass"
          : "below",
    samples: coverage.samples,
    note:
      coverage.samples === 0
        ? "No tailored variant with a must-have keyword in this window."
        : coverage.withoutKeywords + coverage.withoutMustHave + coverage.unreadable > 0
          ? `${coverage.withoutKeywords} variant(s) had no keywords, ` +
            `${coverage.withoutMustHave} had no must-have keyword, ` +
            `${coverage.unreadable} could not be decoded.`
          : undefined,
  };

  const sourceRatio = sources.total > 0 ? sources.healthy / sources.total : null;
  const g6: MvpGoal = {
    id: "G6",
    metric: "Healthy connectors",
    value: sourceRatio,
    display:
      sources.total === 0
        ? "no connector data"
        : `${sources.healthy}/${sources.total} (${formatPercent(sourceRatio, 0)})`,
    target: "100% or alert < 24h",
    status:
      sourceRatio === null
        ? "no_data"
        : sourceRatio === 1
          ? "pass"
          : "below",
    samples: sources.total,
    note:
      sources.lastFailure
        ? `Last ${sources.lastFailure.status} run: ${sources.lastFailure.source} at ${sources.lastFailure.at}. ` +
          "Alert delivery is not checked by this scorecard."
        : sources.total === 0
          ? "No connector runs recorded yet."
          : undefined,
  };

  const g7: MvpGoal = {
    id: "G7",
    metric: "Callback rate",
    value: insights.callbackRate,
    display:
      insights.callbackRate === null
        ? "no answered application yet"
        : `${formatPercent(insights.callbackRate)} (${insights.responded}/${insights.terminal})`,
    target: "baseline (no target)",
    status: insights.callbackRate === null ? "no_data" : "baseline",
    samples: insights.terminal,
    note:
      insights.callbackRate === null
        ? `${insights.pending} application(s) pending; the rate excludes pending applications.`
        : `${insights.rejected} rejected, ${insights.ghosted} ghosted, ${insights.pending} pending.`,
  };

  return {
    version: 1,
    generatedAt: generatedAt.toISOString(),
    readOnly: true,
    window,
    goals: [g1, g2, g3, g4, g5, g6, g7],
    evidence,
  };
}

async function loadApplicationSummary(
  sql: Sql,
  userId: string | undefined,
  window: ScorecardWindow,
): Promise<ApplicationSummary> {
  if (!userId) {
    return {
      inWindow: 0,
      projected30: 0,
      basis: "application.created_at",
    };
  }
  const rows = await sql`
    SELECT count(*)::int AS n
    FROM application a
    LEFT JOIN match m ON m.id = a.match_id
    LEFT JOIN cv_variant cv ON cv.id = a.cv_variant_id
    LEFT JOIN master_cv mc ON mc.id = COALESCE(m.master_cv_id, cv.master_cv_id)
    WHERE a.created_at >= ${window.since}::timestamptz
      AND mc.user_id = ${userId}::uuid`;
  const count = Number(rows[0]?.n ?? 0);
  return {
    inWindow: count,
    projected30: projectApplications(count, window.days),
    basis: "application.created_at",
  };
}

async function loadCoverageSummary(
  sql: Sql,
  userId: string | undefined,
  window: ScorecardWindow,
): Promise<CoverageSummary> {
  if (!userId) return summarizeCoverage([]);
  const variants = await sql`
    SELECT cv.id, cv.job_id, cv.data
    FROM cv_variant cv
    JOIN master_cv mc ON mc.id = cv.master_cv_id
    WHERE mc.user_id = ${userId}::uuid
      AND cv.job_id IS NOT NULL
      AND cv.created_at >= ${window.since}::timestamptz`;
  if (variants.length === 0) return summarizeCoverage([]);

  const jobIds = [...new Set(variants.map((row) => row.job_id as string))];
  const keywordRows = await sql`
    SELECT job_id, term, term_norm, weight, kind
    FROM job_keyword
    WHERE job_id = ANY(${jobIds}::uuid[]) AND weight > 0`;
  const keywords = new Map<string, Keyword[]>();
  for (const row of keywordRows) {
    const kind = row.kind === "must" || row.kind === "nice" ? row.kind : null;
    if (!kind) continue;
    const jobId = row.job_id as string;
    const list = keywords.get(jobId) ?? [];
    list.push({
      term: row.term as string,
      termNorm: row.term_norm as string,
      weight: Number(row.weight),
      kind,
    });
    keywords.set(jobId, list);
  }

  const scores: number[] = [];
  let withoutKeywords = 0;
  let withoutMustHave = 0;
  let unreadable = 0;

  for (const row of variants) {
    const list = keywords.get(row.job_id as string) ?? [];
    if (list.length === 0) {
      withoutKeywords++;
      continue;
    }
    if (!list.some((keyword) => keyword.kind === "must")) {
      withoutMustHave++;
      continue;
    }
    try {
      const cv = (await decodePiiPayload(row.data)) as MasterCv;
      scores.push(buildCoverageReport(cv, list).mustHaveScore);
    } catch {
      unreadable++;
    }
  }

  return summarizeCoverage(scores, { withoutKeywords, withoutMustHave, unreadable });
}

async function loadSourceSummary(sql: Sql): Promise<SourceSummary> {
  const [health, latest] = await Promise.all([
    sourceHealth(sql),
    sql`
      SELECT source, status, started_at, error
      FROM connector_run
      WHERE status IN ('failed', 'degraded')
      ORDER BY started_at DESC
      LIMIT 1`,
  ]);
  const failure = latest[0]
    ? {
        source: latest[0].source as string,
        status: latest[0].status as string,
        at: (latest[0].started_at as Date).toISOString(),
        error: (latest[0].error as string | null) ?? null,
      }
    : null;
  return summarizeSources(health, failure);
}

async function loadInsightsSummary(
  sql: Sql,
  userId: string | undefined,
  since: string,
): Promise<InsightsSummary> {
  if (!userId) {
    return {
      applications: 0,
      responded: 0,
      rejected: 0,
      ghosted: 0,
      pending: 0,
      terminal: 0,
      callbackRate: null,
    };
  }
  const insights = await matchingInsights(sql, { userId, since });
  return {
    applications: insights.totals.applications,
    responded: insights.totals.responded,
    rejected: insights.totals.rejected,
    ghosted: insights.totals.ghosted,
    pending: insights.totals.pending,
    terminal: insights.totals.terminal,
    callbackRate: insights.totals.callbackRate,
  };
}

export async function loadMvpScorecard(
  sql: Sql,
  options: MvpOptions,
): Promise<MvpScorecard> {
  const now = options.now ?? new Date();
  const window = resolveWindow(options.since, now);

  const [applications, coverage, sources, insights, evalArtifact, pilot] =
    await Promise.all([
      loadApplicationSummary(sql, options.userId, window),
      loadCoverageSummary(sql, options.userId, window),
      loadSourceSummary(sql),
      loadInsightsSummary(sql, options.userId, window.since),
      loadEvalArtifact(options.evalPath),
      options.pilotPath ? loadPilot(options.pilotPath) : summarizePilot(null, []),
    ]);

  return buildMvpScorecard(
    { applications, eval: evalArtifact, coverage, sources, insights, pilot },
    window,
    now,
  );
}

const STATUS_LABELS: Record<GoalStatus, string> = {
  pass: "PASS",
  below: "BELOW",
  baseline: "BASELINE",
  no_data: "NO DATA",
};

export function formatMvpScorecard(card: MvpScorecard): string {
  const header = ["GOAL", "METRIC", "VALUE", "TARGET", "STATUS"];
  const rows = card.goals.map((goal) => [
    goal.id,
    goal.metric,
    goal.display,
    goal.target,
    STATUS_LABELS[goal.status],
  ]);
  const widths = header.map((title, index) =>
    Math.max(title.length, ...rows.map((row) => row[index]!.length)),
  );
  const line = (cells: string[]) =>
    cells.map((cell, index) => cell.padEnd(widths[index]!)).join("  ").trimEnd();

  const lines = [
    "MVP SCORECARD — read-only",
    `Window: ${card.window.since.slice(0, 10)} → ${card.window.until.slice(0, 10)} (${card.window.days} days)`,
    "",
    line(header),
    line(widths.map((width) => "-".repeat(width))),
    ...rows.map(line),
  ];

  const notes = card.goals.filter((goal) => goal.note);
  if (notes.length > 0) {
    lines.push("", "Notes:");
    for (const goal of notes) lines.push(`  ${goal.id}: ${goal.note}`);
  }

  lines.push(
    "",
    `Evidence: DB window ${card.evidence.applications.inWindow}, ` +
      `eval ${card.evidence.eval.path}, ` +
      `pilot ${card.evidence.pilot.path ?? "not provided"}.`,
  );
  return lines.join("\n");
}
