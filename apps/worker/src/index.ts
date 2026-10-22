#!/usr/bin/env bun
/**
 * Job Hooker Worker — BullMQ consumers for background jobs.
 * Queues: ingest, enrich, tailor, healthcheck.
 */
import { Worker, QueueEvents } from "bullmq";
import { runIngest } from "@jh/pipeline";
import { registryFromEnv } from "@jh/connectors";
import { connectDb } from "@jh/db";
import { migrate } from "@jh/db";
import { closeQueues, createRedisConnection, scheduleRepeatableJobs } from "@jh/queue";

const connection = createRedisConnection();

async function ensureMigrations() {
  const sql = await connectDb();
  try {
    await migrate(sql);
  } finally {
    await sql.end({ timeout: 5 });
  }
}

function createIngestWorker() {
  return new Worker(
    "ingest",
    async (job) => {
      const { keyword, location, limit, concurrency, dryRun } = job.data;
      const sql = await connectDb();
      try {
        const connectors = registryFromEnv();
        const report = await runIngest(sql, connectors, {
          query: { keywords: keyword ? [keyword] : undefined, location, limit },
          concurrency: concurrency ?? 3,
          dryRun: dryRun ?? false,
        });
        return report.totals;
      } finally {
        await sql.end({ timeout: 5 });
      }
    },
    { connection, concurrency: 1 }
  );
}

function createEnrichWorker() {
  return new Worker(
    "enrich",
    async (job) => {
      const { jobIds, limit } = job.data;
      const sql = await connectDb();
      try {
        const { enrichJobs } = await import("@jh/pipeline");
        const result = await enrichJobs(sql, { jobIds, limit });
        console.log(
          `[enrich] ${result.jobsProcessed} job, ${result.keywordsWritten} keyword, ` +
            `${result.embeddingsWritten} embedding, ${result.jobsSkipped} skipped`,
        );
        return result;
      } finally {
        await sql.end({ timeout: 5 });
      }
    },
    { connection, concurrency: 2 }
  );
}

function createTailorWorker() {
  return new Worker(
    "tailor",
    async (job) => {
      const { userId, jobRef, deterministicOnly } = job.data;
      const sql = await connectDb();
      try {
        const { tailorForJob } = await import("@jh/pipeline");
        const result = await tailorForJob(sql, {
          userId,
          jobRef,
          deterministicOnly,
          deps: { sql },
        });
        return { variantId: result.variantId, violations: result.violations.length };
      } finally {
        await sql.end({ timeout: 5 });
      }
    },
    { connection, concurrency: 1 }
  );
}

/** True when the API answers its own health check. */
async function probeApi(): Promise<boolean> {
  const base = process.env.API_URL ?? "http://api:3000";
  try {
    const response = await fetch(`${base}/api/health`, { signal: AbortSignal.timeout(5000) });
    return response.ok;
  } catch {
    return false;
  }
}

function createHealthcheckWorker() {
  return new Worker(
    "healthcheck",
    async () => {
      const sql = await connectDb();
      try {
        const { sourceHealth } = await import("@jh/db");
        const { dispatchAlerts, resolveWebhook } = await import("@jh/monitoring");
        const health = await sourceHealth(sql);

        let queueDepth: Record<string, number> = {};
        let queueFailed: Record<string, number> = {};
        try {
          const { queueStatsDetailed } = await import("@jh/queue");
          const queues = await queueStatsDetailed();
          queueDepth = Object.fromEntries(Object.entries(queues).map(([q, d]) => [q, d.depth]));
          queueFailed = Object.fromEntries(Object.entries(queues).map(([q, d]) => [q, d.failed]));
        } catch {
          // Redis is not reachable: the queues are not part of the alerts.
        }

        // The webhook of the user has the priority over the one of the env.
        const webhookUrl = await resolveWebhook(sql);
        const result = await dispatchAlerts({
          sql,
          webhookUrl,
          queueDepth,
          queueFailed,
          apiReachable: await probeApi(),
        });

        for (const alert of result.alerts) {
          console.error(`[healthcheck] ${alert.severity}: ${alert.title} — ${alert.detail}`);
        }
        if (result.sent.length > 0) {
          console.error(`[healthcheck] sent ${result.sent.length} alert(s) to the webhook`);
        }
        for (const key of result.errors) {
          console.error(`[healthcheck] the webhook refused the alert ${key}`);
        }
        if (result.alerts.some((alert) => alert.severity === "critical")) {
          process.exitCode = 2;
        }
        return {
          checked: health.length,
          alerts: result.alerts.length,
          sent: result.sent.length,
        };
      } finally {
        await sql.end({ timeout: 5 });
      }
    },
    { connection, concurrency: 1 }
  );
}

async function main() {
  await connection.connect();
  await ensureMigrations();

  const workers = [
    createIngestWorker(),
    createEnrichWorker(),
    createTailorWorker(),
    createHealthcheckWorker(),
  ];

  for (const w of workers) {
    w.on("completed", (j) => console.log(`[${w.name}] job ${j.id} completed`));
    w.on("failed", (j, err) => console.error(`[${w.name}] job ${j?.id} failed:`, err));
  }

  const qEvents = new QueueEvents("healthcheck", { connection });
  qEvents.on("completed", ({ jobId }) => console.log(`[healthcheck] ${jobId} done`));
  qEvents.on("failed", ({ jobId, failedReason }) => console.error(`[healthcheck] ${jobId} failed:`, failedReason));

  const scheduled = await scheduleRepeatableJobs();
  console.log("Workers started. Queues: ingest, enrich, tailor, healthcheck");
  if (scheduled.length > 0) console.log(`Scheduled: ${scheduled.join(", ")}`);
  console.log("Press Ctrl+C to stop.");

  async function shutdown() {
    console.log("\nShutting down workers...");
    await Promise.all(workers.map((w) => w.close()));
    await closeQueues();
    await connection.quit();
    process.exit(0);
  }

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((err) => {
  console.error("Worker startup failed:", err);
  process.exit(1);
});