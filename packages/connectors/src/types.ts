/**
 * Connector contract. Source: docs/02-tech-spec.md §6.
 * Goal: adding a source = write 1 file + register 1 line. No core code changes.
 */
import type { JobQuery, NormalizedJob, RawJob, SourceKind } from "@jh/core";
import { normalizeJob } from "@jh/core";
import type { FetchRequest, FetchResponse } from "@jh/fetcher";

export interface ConnectorContext {
  fetch(req: FetchRequest): Promise<FetchResponse>;
  log(message: string, meta?: Record<string, unknown>): void;
  /** Per-source token/credentials (board token, org id, etc.). */
  config: Record<string, unknown>;
}

export interface ConnectorMeta {
  kind: SourceKind;
  requiresImpersonate: boolean;
  /**
   * Minimum number of records considered reasonable for 1 query.
   * Used to detect "200 but empty" (§6.3 tech spec). 0 = source may be empty.
   */
  expectedMinRecords: number;
  /** Capacity per second; runners must respect it. */
  rateLimit: { rps: number };
}

export interface DescribeTarget {
  /** The stored posting URL — the page a human (and the autofill) opens. */
  url: string;
  /** The id this source uses for the posting. */
  sourceJobId: string;
}

export interface Connector {
  readonly id: string;
  readonly meta: ConnectorMeta;
  /** Streaming so large sources don't have to be held entirely in memory. */
  fetchJobs(ctx: ConnectorContext, query: JobQuery): AsyncIterable<RawJob>;
  /**
   * Read one posting's description from the source itself.
   *
   * Optional on purpose: a source whose list payload already carries the text
   * (greenhouse, lever) has nothing to add, and one that publishes no
   * description anywhere (jobstreet) must not pretend it can. Callers skip the
   * sources that do not implement it rather than guessing from the URL.
   */
  describe?(ctx: ConnectorContext, target: DescribeTarget): Promise<string | undefined>;
}

/**
 * Normalization is centralized in core (`normalizeJob`), not a method per connector:
 * no source needs special rules, and 7 copied implementations would surely drift.
 * This is a deliberate deviation from tech spec §6 (which lists `normalize()` per connector).
 */
export function normalizeAll(raw: RawJob[]): NormalizedJob[] {
  return raw.map(normalizeJob);
}

export function splitList(value: unknown): string[] {
  if (typeof value !== "string") return [];
  return value.split(",").map((s) => s.trim()).filter(Boolean);
}

export function clampLimit(limit: number | undefined, fallback: number, max = 200): number {
  if (!limit || limit <= 0) return fallback;
  return Math.min(limit, max);
}
