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
  finishConnectorRun,
  persistJob,
  startConnectorRun,
} from "@jh/db";
import { DegradedSourceError, createFetcher } from "@jh/fetcher";
import type { ImpersonateProfile } from "@jh/fetcher";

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
  const fetcher = createFetcher(options.profile ?? "chrome116");
  const startedAt = performance.now();
  const runId = sql && !options.dryRun ? await startConnectorRun(sql, connector.id) : undefined;

  const ctx: ConnectorContext = {
    fetch: (req) =>
      fetcher.fetch(
        connector.meta.requiresImpersonate && !req.mode ? { ...req, mode: "impersonate" } : req,
      ),
    log: (message, meta) =>
      log(`[${connector.id}] ${message}${meta ? ` ${JSON.stringify(meta)}` : ""}`),
    config: {},
  };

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
  const summaries = await mapWithConcurrency(connectors, options.concurrency ?? 3, (c) =>
    runOneConnector(sql, c, options),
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
