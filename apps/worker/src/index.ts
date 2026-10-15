#!/usr/bin/env bun
/**
 * Job Hooker Worker — BullMQ consumers for background jobs.
 * Queues: ingest, enrich, tailor, healthcheck.
 */
import { Queue, Worker, QueueEvents } from "bullmq";
import { createClient } from "ioredis";
import { runIngest } from "@jh/pipeline";
import { registryFromEnv } from "@jh/connectors";
import { connectDb } from "@jh/db";
import type { Sql } from "@jh/db";
import { migrate } from "@jh/db";

const REDIS_URL = process.env.REDIS_URL ?? "redis://localhost:6379";

const connection = new Redis(REDIS_URL, {
  maxRetriesPerRequest: null,
  enableReadyCheck: true,
  lazyConnect: true,
});

const queues = {
  ingest: new Queue("ingest", { connection }),
  enrich: new Queue("enrich", { connection }),
  tailor: new Queue("tailor", { connection }),
  healthcheck: new Queue("healthcheck", { connection }),
};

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
      // TODO: keyword extraction / embedding for jobs
      console.log("[enrich] not implemented yet", job.id);
      return { ok: true };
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

  console.log("Workers started. Queues: ingest, enrich, tailor, healthcheck");
  console.log("Press Ctrl+C to stop.");

  process.on("SIGINT", async () => {
    console.log("\nShutting down workers...");
    await Promise.all(workers.map((w) => w.close()));
    await Promise.all(Object.values(queues).map((q) => q.close()));
    await connection.quit();
    process.exit(0);
  });
}

main().catch((err) => {
  console.error("Worker startup failed:", err);
  process.exit(1);
});