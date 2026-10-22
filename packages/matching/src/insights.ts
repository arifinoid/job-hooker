/**
 * Matching insights — the feedback loop of JH-053.
 *
 * The tracking data already says how every application ended. This module
 * turns that into numbers a person can act on: the callback rate, the buckets
 * where the process works (and where it does not), and a *proposal* for the
 * scoring weights.
 *
 * The proposal is never applied automatically. `MATCH_WEIGHTS` stays a code
 * constant, so a score computed today is the same score computed tomorrow.
 * Changing a weight is an explicit edit, and the insights only tell you
 * whether that edit is worth making.
 */
import type { Sql } from "@jh/db";
import { listApplicationOutcomes, listJobKeywords } from "@jh/db";
import { MATCH_WEIGHTS } from "./score.ts";

/** The weights the deterministic model uses. */
export interface MatchWeights {
  skill: number;
  seniority: number;
  location: number;
  recency: number;
}

/** The outcome events that mean the employer answered. */
export const OUTCOME_RESPONSE_KINDS = ["replied", "interview", "offer"] as const;

/** The outcome events that mean the employer said no. */
export const OUTCOME_REJECTION_KINDS = ["rejected"] as const;

/** The outcome event that means the employer never answered. */
export const OUTCOME_GHOST_KINDS = ["ghosted"] as const;

/**
 * How an application ended.
 *
 * `pending` means there is no answer yet (or none was recorded), so it must
 * not be counted as a failure: doing so would make the callback rate look
 * worse with every application that is still waiting.
 */
export type OutcomeClass = "responded" | "rejected" | "ghosted" | "pending";

/**
 * Classify an application from its outcome events.
 *
 * The events win over the status: an application that was replied to and
 * later rejected still had a callback, and that callback is what the rate
 * measures. The status is only used when no event was recorded at all.
 */
export function classifyOutcome(
  kinds: string[],
  status?: string | null,
): OutcomeClass {
  if (kinds.includes(OUTCOME_RESPONSE_KINDS[0])) return "responded";
  if (kinds.includes(OUTCOME_RESPONSE_KINDS[1])) return "responded";
  if (kinds.includes(OUTCOME_RESPONSE_KINDS[2])) return "responded";
  if (kinds.includes(OUTCOME_REJECTION_KINDS[0])) return "rejected";
  if (kinds.includes(OUTCOME_GHOST_KINDS[0])) return "ghosted";

  const fallback = (status ?? "").toLowerCase();
  if (fallback === "replied" || fallback === "interview" || fallback === "offer") {
    return "responded";
  }
  if (fallback === "rejected") return "rejected";
  if (fallback === "ghosted") return "ghosted";
  return "pending";
}

/** One application as the insights see it. */
export interface InsightSample {
  applicationId: string;
  jobId: string;
  score: number | null;
  subscores: { skill: number; seniority: number; location: number; recency: number } | null;
  location: string | null;
  remote: boolean | null;
  seniority: string | null;
  channel: string | null;
  keywords: string[];
  outcome: OutcomeClass;
}

/** The numbers of one bucket (a skill, a seniority level, a location, …). */
export interface BucketStat {
  key: string;
  /** Applications that touched this bucket. */
  applications: number;
  responded: number;
  rejected: number;
  ghosted: number;
  /** Applications without an answer yet — excluded from the response rate. */
  pending: number;
  /** Applications with an answer: responded + rejected + ghosted. */
  terminal: number;
  /** responded / terminal, or null while nothing has been answered. */
  responseRate: number | null;
  /** The average match score of the applications in this bucket. */
  avgScore: number | null;
  /** The average match score of the applications that got an answer. */
  avgScoreResponded: number | null;
}

/** The suggested weights — advisory, never applied by the code. */
export interface WeightProposal {
  current: MatchWeights;
  /** null while there is not enough data to say anything. */
  proposed: MatchWeights | null;
  /** Always false: the scoring weights are a code constant. */
  applied: false;
  /** The terminal applications the proposal was computed from. */
  samples: number;
  /** How many terminal applications are needed before a proposal is made. */
  minSamples: number;
  rationale: string[];
  note: string;
}

export interface MatchingInsights {
  generatedAt: string;
  since: string | null;
  totals: {
    applications: number;
    responded: number;
    rejected: number;
    ghosted: number;
    pending: number;
    terminal: number;
    /** responded / terminal, or null while nothing has been answered. */
    callbackRate: number | null;
    avgScore: number | null;
    avgScoreResponded: number | null;
    avgScoreRejected: number | null;
  };
  bySkill: BucketStat[];
  bySeniority: BucketStat[];
  byLocation: BucketStat[];
  byScoreBand: BucketStat[];
  byChannel: BucketStat[];
  weights: WeightProposal;
  notes: string[];
}

export interface InsightsOptions {
  /** How many terminal applications are needed before a weight proposal. */
  minSamples?: number;
  /** How many buckets a dimension reports at most. */
  topBuckets?: number;
}

/** The default number of answered applications a proposal needs. */
export const DEFAULT_MIN_SAMPLES = 10;

/** A weight never drops below this, and never goes above it. */
export const MIN_WEIGHT = 0.02;
export const MAX_WEIGHT = 0.8;

const SCORE_BANDS: { label: string; min: number; max: number }[] = [
  { label: "0-39", min: 0, max: 39 },
  { label: "40-59", min: 40, max: 59 },
  { label: "60-79", min: 60, max: 79 },
  { label: "80-100", min: 80, max: 100 },
];

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function average(values: number[]): number | null {
  if (values.length === 0) return null;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function scoreBand(score: number | null): string {
  if (score === null) return "unscored";
  const band = SCORE_BANDS.find((b) => score >= b.min && score <= b.max);
  return band ? band.label : "unscored";
}

function locationKey(location: string | null, remote: boolean | null): string {
  const value = (location ?? "").trim().toLowerCase();
  if (value) return value;
  if (remote === true) return "remote";
  return "unknown";
}

function seniorityKey(seniority: string | null): string {
  const value = (seniority ?? "").trim().toLowerCase();
  return value || "unknown";
}

interface BucketAccumulator {
  key: string;
  applications: number;
  responded: number;
  rejected: number;
  ghosted: number;
  pending: number;
  scores: number[];
  scoresResponded: number[];
}

/**
 * Group the samples by a key function and compute the rate of every group.
 *
 * A sample can land in more than one bucket (a posting has many keywords),
 * but only once per bucket.
 */
export function buildBuckets(
  samples: InsightSample[],
  keyOf: (sample: InsightSample) => string[] | string | null,
): BucketStat[] {
  const buckets = new Map<string, BucketAccumulator>();

  for (const sample of samples) {
    const raw = keyOf(sample);
    const keys = raw === null ? [] : Array.isArray(raw) ? raw : [raw];
    for (const key of new Set(keys.filter((k) => k.length > 0))) {
      let bucket = buckets.get(key);
      if (!bucket) {
        bucket = {
          key,
          applications: 0,
          responded: 0,
          rejected: 0,
          ghosted: 0,
          pending: 0,
          scores: [],
          scoresResponded: [],
        };
        buckets.set(key, bucket);
      }
      bucket.applications += 1;
      if (sample.score !== null) bucket.scores.push(sample.score);
      if (sample.outcome === "responded") {
        bucket.responded += 1;
        if (sample.score !== null) bucket.scoresResponded.push(sample.score);
      } else if (sample.outcome === "rejected") {
        bucket.rejected += 1;
      } else if (sample.outcome === "ghosted") {
        bucket.ghosted += 1;
      } else {
        bucket.pending += 1;
      }
    }
  }

  const stats: BucketStat[] = [...buckets.values()].map((bucket) => {
    const terminal = bucket.responded + bucket.rejected + bucket.ghosted;
    return {
      key: bucket.key,
      applications: bucket.applications,
      responded: bucket.responded,
      rejected: bucket.rejected,
      ghosted: bucket.ghosted,
      pending: bucket.pending,
      terminal,
      responseRate: terminal > 0 ? round2(bucket.responded / terminal) : null,
      avgScore: average(bucket.scores) === null ? null : round2(average(bucket.scores)!),
      avgScoreResponded:
        average(bucket.scoresResponded) === null
          ? null
          : round2(average(bucket.scoresResponded)!),
    };
  });

  return stats.sort(
    (a, b) =>
      b.applications - a.applications ||
      b.terminal - a.terminal ||
      a.key.localeCompare(b.key),
  );
}

/**
 * Propose new weights from the data.
 *
 * For every component the proposal compares the average subscore of the
 * applications that got an answer with the average subscore of the ones that
 * did not. A component that separates the two groups carries more signal and
 * deserves more weight; the new weights are the current ones scaled by that
 * difference and normalized back to 1.
 *
 * The result is a suggestion. Nothing applies it.
 */
export function proposeWeights(
  samples: InsightSample[],
  options: { minSamples?: number } = {},
): WeightProposal {
  const minSamples = options.minSamples ?? DEFAULT_MIN_SAMPLES;
  const current: MatchWeights = { ...MATCH_WEIGHTS };

  const answered = samples.filter((s) => s.outcome === "responded" && s.subscores);
  const refused = samples.filter((s) => s.outcome === "rejected" && s.subscores);
  const terminal = answered.length + refused.length;

  const base: WeightProposal = {
    current,
    proposed: null,
    applied: false,
    samples: terminal,
    minSamples,
    rationale: [],
    note: "",
  };

  if (terminal < minSamples) {
    return {
      ...base,
      note:
        `Not enough answered applications yet: ${terminal} of the ${minSamples} needed. ` +
        "Keep the current weights.",
    };
  }

  const components = Object.keys(current) as (keyof MatchWeights)[];
  const lifts = new Map<keyof MatchWeights, number>();
  const rationale: string[] = [];

  for (const component of components) {
    const respondedAverage = average(
      answered.map((s) => s.subscores![component]),
    ) ?? 0;
    const refusedAverage = average(refused.map((s) => s.subscores![component])) ?? 0;
    const lift = respondedAverage - refusedAverage;
    lifts.set(component, lift);
    rationale.push(
      `${component}: ${respondedAverage.toFixed(2)} on the answered applications ` +
        `vs ${refusedAverage.toFixed(2)} on the refused ones (${lift >= 0 ? "+" : ""}${lift.toFixed(2)}).`,
    );
  }

  const scaled = components.map((component) => {
    const weight = current[component];
    const lift = lifts.get(component) ?? 0;
    return Math.min(MAX_WEIGHT, Math.max(MIN_WEIGHT, weight * (1 + lift)));
  });
  const sum = scaled.reduce((acc, value) => acc + value, 0);
  const normalized = scaled.map((value) => value / sum);

  // Rounding to two decimals moves the total, so the largest weight takes the
  // remainder and the proposal still sums to exactly 1.
  const rounded = normalized.map((value) => round2(value));
  const drift = round2(1 - rounded.reduce((acc, value) => acc + value, 0));
  const largest = rounded.indexOf(Math.max(...rounded));
  rounded[largest] = round2(rounded[largest]! + drift);

  const proposed = {} as MatchWeights;
  components.forEach((component, index) => {
    proposed[component] = rounded[index]!;
  });

  for (const component of components) {
    const from = current[component];
    const to = proposed[component];
    rationale.push(
      `${component} weight: ${from} -> ${to} (${to >= from ? "+" : ""}${round2(to - from)}).`,
    );
  }

  return {
    current,
    proposed,
    applied: false,
    samples: terminal,
    minSamples,
    rationale,
    note:
      "Advisory only. The scoring weights are a code constant (MATCH_WEIGHTS) and " +
      "were not changed — copying these numbers into the code is an explicit decision.",
  };
}

/** Compute the insights from the applications and their outcomes. */
export function computeInsights(
  samples: InsightSample[],
  options: InsightsOptions & { since?: string | null } = {},
): MatchingInsights {
  const notes: string[] = [];
  const responded = samples.filter((s) => s.outcome === "responded");
  const rejected = samples.filter((s) => s.outcome === "rejected");
  const ghosted = samples.filter((s) => s.outcome === "ghosted");
  const pending = samples.filter((s) => s.outcome === "pending");
  const terminal = responded.length + rejected.length + ghosted.length;

  const scores = samples.map((s) => s.score).filter((s): s is number => s !== null);
  const respondedScores = responded
    .map((s) => s.score)
    .filter((s): s is number => s !== null);
  const rejectedScores = rejected
    .map((s) => s.score)
    .filter((s): s is number => s !== null);

  const topBuckets = options.topBuckets ?? 15;

  const insights: MatchingInsights = {
    generatedAt: new Date().toISOString(),
    since: options.since ?? null,
    totals: {
      applications: samples.length,
      responded: responded.length,
      rejected: rejected.length,
      ghosted: ghosted.length,
      pending: pending.length,
      terminal,
      callbackRate: terminal > 0 ? round2(responded.length / terminal) : null,
      avgScore: average(scores) === null ? null : round2(average(scores)!),
      avgScoreResponded:
        average(respondedScores) === null ? null : round2(average(respondedScores)!),
      avgScoreRejected:
        average(rejectedScores) === null ? null : round2(average(rejectedScores)!),
    },
    bySkill: buildBuckets(samples, (s) => s.keywords).slice(0, topBuckets),
    bySeniority: buildBuckets(samples, (s) => seniorityKey(s.seniority)),
    byLocation: buildBuckets(samples, (s) => locationKey(s.location, s.remote)),
    byScoreBand: buildBuckets(samples, (s) => scoreBand(s.score)),
    byChannel: buildBuckets(samples, (s) => (s.channel ?? "unknown").toLowerCase()),
    weights: proposeWeights(samples, { minSamples: options.minSamples }),
    notes,
  };

  if (samples.length === 0) {
    notes.push(
      "No applications yet — record one with 'cli apply' and log the answer with " +
        "'cli outcome <job> <kind>'.",
    );
  } else if (terminal === 0) {
    notes.push(
      `No application has an answer yet (${pending.length} pending). The callback rate ` +
        "only counts the applications that were answered.",
    );
  }
  const unscored = samples.filter((s) => s.score === null).length;
  if (unscored > 0) {
    notes.push(`${unscored} application(s) have no match score and were left out of the score averages.`);
  }
  notes.push(
    "The weight proposal is advisory — the scoring weights were not changed by this run.",
  );

  return insights;
}

export interface MatchingInsightsQuery {
  userId?: string;
  since?: string;
  minSamples?: number;
  topBuckets?: number;
}

/**
 * Load the applications, classify them and compute the insights.
 */
export async function matchingInsights(
  sql: Sql,
  query: MatchingInsightsQuery = {},
): Promise<MatchingInsights> {
  const rows = await listApplicationOutcomes(sql, {
    userId: query.userId,
    since: query.since,
  });
  const keywords = await listJobKeywords(
    sql,
    [...new Set(rows.map((row) => row.jobId))],
  );

  const samples: InsightSample[] = rows.map((row) => ({
    applicationId: row.applicationId,
    jobId: row.jobId,
    score: row.score,
    subscores: row.subscores,
    location: row.location,
    remote: row.remote,
    seniority: row.seniority,
    channel: row.channel,
    keywords: keywords.get(row.jobId) ?? [],
    outcome: classifyOutcome(row.outcomeKinds, row.status),
  }));

  return computeInsights(samples, {
    minSamples: query.minSamples,
    topBuckets: query.topBuckets,
    since: query.since ?? null,
  });
}
