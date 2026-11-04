/**
 * Ingest orchestration: connector → normalization → persist → record health.
 * Source: docs/02-tech-spec.md §6 (health check) and PRD FR-JOB-1/2.
 */
import type { ConnectorRunSummary, JobQuery } from "@jh/core";
import { normalizeJob } from "@jh/core";
import type { Connector, ConnectorContext } from "@jh/connectors";
import type { Sql } from "@jh/db";
import {
  classifyConnectorStatus,
  ensureDefaultUser,
  finishConnectorRun,
  getUserSettings,
  persistJob,
  startConnectorRun,
} from "@jh/db";
import { DegradedSourceError, createFetcher } from "@jh/fetcher";
import type { ImpersonateProfile } from "@jh/fetcher";

/**
 * The query an ingest actually runs with.
 *
 * Indeed (and other query-shaped boards) return nothing for a bare search URL
 * — measured 2026-10-29: `/jobs` → 0 cards, `/jobs?q=` → 0 cards, but
 * `/jobs?q=engineer` or `/jobs?l=Jakarta` → cards. So "no keyword, no
 * location" is not a real search. The saved search defaults (Settings →
 * search) are what the user already told us to look for, so they are the
 * fallback — no hard-coded keyword.
 */
/**
 * The context a connector runs with. Shared by ingest and the description
 * backfill so a source that needs impersonation gets it in both.
 */
export function connectorContext(
  connector: Connector,
  options: { profile?: ImpersonateProfile; log?: (line: string) => void } = {},
): ConnectorContext {
  const log = options.log ?? (() => {});
  const fetcher = createFetcher(options.profile ?? "chrome116");
  return {
    fetch: (req) =>
      fetcher.fetch(
        connector.meta.requiresImpersonate && !req.mode ? { ...req, mode: "impersonate" } : req,
      ),
    log: (message, meta) =>
      log(`[${connector.id}] ${message}${meta ? ` ${JSON.stringify(meta)}` : ""}`),
    config: {},
  };
}

export async function resolveIngestQuery(
  sql: Sql | undefined,
  query: JobQuery = {},
): Promise<JobQuery> {
  const given = (query.keywords ?? []).map((k) => k.trim()).filter(Boolean);
  if (given.length > 0) return { ...query, keywords: given };
  if (!sql) return query;
  const userId = await ensureDefaultUser(sql);
  const { searchDefaults } = await getUserSettings(sql, userId);
  const saved = searchDefaults.keywords.map((k) => k.trim()).filter(Boolean);
  return saved.length > 0 ? { ...query, keywords: saved } : query;
}

export interface RunIngestOptions {
  query?: JobQuery;
  /** Maximum number of connectors running in parallel. */
  concurrency?: number;
  profile?: ImpersonateProfile;
  /** false = dry run only (fetch + normalize, no DB writes). */
  dryRun?: boolean;
  log?: (line: string) => void;
}

export interface IngestReport {
  summaries: ConnectorRunSummary[];
  totals: { records: number; inserted: number; updated: number; degraded: number };
}

/**
 * Small semaphore. Hand-written instead of adding a dependency for 15 lines.
 */
async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (true) {
      const index = cursor++;
      if (index >= items.length) return;
      results[index] = await fn(items[index]!);
    }
  });
  await Promise.all(workers);
  return results;
}

async function runOneConnector(
  sql: Sql | undefined,
  connector: Connector,
  options: RunIngestOptions,
): Promise<ConnectorRunSummary> {
  const log = options.log ?? (() => {});
  const startedAt = performance.now();
  const runId = sql && !options.dryRun ? await startConnectorRun(sql, connector.id) : undefined;

  const ctx = connectorContext(connector, { profile: options.profile, log });

  let records = 0;
  let inserted = 0;
  let merged = 0;
  let updated = 0;
  let error: string | undefined;
  let degraded = false;

  const query: JobQuery = { limit: 100, fanout: true, ...options.query };
  // A caller asking for fewer records than the reasonable minimum is a choice,
  // not a broken source: `--limit 3` must not turn into "degraded".
  const minimum = Math.max(
    1,
    Math.min(connector.meta.expectedMinRecords, query.limit ?? connector.meta.expectedMinRecords),
  );

  try {
    for await (const raw of connector.fetchJobs(ctx, query)) {
      records++;
      const normalized = normalizeJob(raw);
      if (options.dryRun || !sql) {
        if (records <= 2) log(`[${connector.id}] sample: ${normalized.title} @ ${normalized.companyNorm || "?"}`);
        continue;
      }
      const outcome = await persistJob(sql, normalized);
      if (outcome === "inserted") inserted++;
      else if (outcome === "merged") merged++;
      else updated++;
    }

    // §6.3 rule: "0 records" is not success. Throw so it is recorded as degraded.
    if (records < minimum) {
      throw new DegradedSourceError(
        connector.id,
        `only ${records} records (reasonable minimum ${minimum}) — the source may be broken or have changed structure`,
      );
    }
  } catch (err) {
    error = err instanceof Error ? err.message : String(err);
    // The request itself worked, the source just had no usable data. That is
    // DEGRADED, not FAILED (tech spec §6.3) — the health check must tell the
    // difference between "the board is down" and "the board changed".
    degraded = err instanceof DegradedSourceError;
    log(`[${connector.id}] ${degraded ? "DEGRADED" : "FAILED"}: ${error}`);
  }

  const status = degraded
    ? "degraded"
    : classifyConnectorStatus(records, minimum, error);
  const summary: ConnectorRunSummary = {
    source: connector.id,
    status,
    records,
    inserted,
    updated: updated + merged,
    durationMs: Math.round(performance.now() - startedAt),
    error,
  };
  if (runId && sql) await finishConnectorRun(sql, runId, summary);
  return summary;
}

export async function runIngest(
  sql: Sql | undefined,
  connectors: Connector[],
  options: RunIngestOptions = {},
): Promise<IngestReport> {
  const log = options.log ?? ((line: string) => console.log(line));
  // Resolve the query once: a caller that passes no keyword falls back to the
  // saved search defaults, so the same source is not silently asked for a bare
  // search URL it will answer with nothing.
  const query = await resolveIngestQuery(sql, options.query);
  if (
    !(options.query?.keywords ?? []).some((k) => k.trim()) &&
    (query.keywords ?? []).some((k) => k.trim())
  ) {
    log(`ingest: no keyword given — using the saved search defaults (${query.keywords!.join(", ")})`);
  }
  const summaries = await mapWithConcurrency(connectors, options.concurrency ?? 3, (c) =>
    runOneConnector(sql, c, { ...options, query }),
  );

  const totals = summaries.reduce(
    (acc, s) => ({
      records: acc.records + s.records,
      inserted: acc.inserted + s.inserted,
      updated: acc.updated + s.updated,
      degraded: acc.degraded + (s.status === "degraded" || s.status === "failed" ? 1 : 0),
    }),
    { records: 0, inserted: 0, updated: 0, degraded: 0 },
  );

  for (const s of summaries) {
    log(
      `${s.status.toUpperCase().padEnd(8)} ${s.source.padEnd(16)} ` +
        `${String(s.records).padStart(5)} records, ${s.inserted} new, ${s.durationMs}ms` +
        (s.error ? ` — ${s.error}` : ""),
    );
  }
  return { summaries, totals };
}

export * from "./tailor.ts";
export * from "./bulk-tailor.ts";
export * from "./enrich.ts";
export * from "./backfill.ts";
