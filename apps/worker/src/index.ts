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
            `${result.embeddingsWritten} embedding, ${result.jobsSkipped} dilewati`,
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

function createHealthcheckWorker() {
  return new Worker(
    "healthcheck",
    async () => {
      const sql = await connectDb();
      try {
        const { sourceHealth } = await import("@jh/db");
        const health = await sourceHealth(sql);
        const unhealthy = health.filter((h) => h.lastStatus !== "ok");
        if (unhealthy.length > 0) {
          console.error(`HEALTHCHECK: ${unhealthy.length} sumber tidak sehat`);
          
          // Send webhook alert if configured
          const webhookUrl = process.env.SLACK_WEBHOOK || process.env.GENERIC_WEBHOOK;
          if (webhookUrl) {
            const payload = {
              text: `🚨 Job Hooker Health Alert: ${unhealthy.length} source(s) unhealthy`,
              blocks: [
                {
                  type: "section",
                  text: {
                    type: "mrkdwn",
                    text: `*Job Hooker Health Alert* — ${unhealthy.length} connector(s) unhealthy`,
                  },
                },
                {
                  type: "section",
                  fields: unhealthy.map((h) => ({
                    type: "mrkdwn",
                    text: `*${h.source}*: ${h.lastStatus} (${h.failures7d} failures in 7d, last run: ${h.lastRunAt})`,
                  })),
                },
              ],
            };
            
            try {
              const response = await fetch(webhookUrl, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(payload),
              });
              if (!response.ok) {
                console.error(`Webhook failed: ${response.status} ${response.statusText}`);
              }
            } catch (err) {
              console.error("Webhook send error:", err);
            }
          }
          
          process.exitCode = 2;
        }
        return { checked: health.length, unhealthy: unhealthy.length };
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