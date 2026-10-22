/**
 * BullMQ producer + shared queue definitions.
 *
 * Workers may always consume from the queue. Producers (API/CLI) only enqueue
 * when QUEUE_ENABLED=1, so installs without Redis keep running synchronously.
 */
import { Queue } from "bullmq";
import { Redis } from "ioredis";

export const QUEUE_NAMES = ["ingest", "enrich", "tailor", "healthcheck"] as const;
export type QueueName = (typeof QUEUE_NAMES)[number];

export interface IngestJobData {
  keywords?: string[];
  location?: string;
  limit?: number;
  concurrency?: number;
  dryRun?: boolean;
}

export interface EnrichJobData {
  jobIds?: string[];
  limit?: number;
}

export interface TailorJobData {
  userId: string;
  jobRef: string;
  deterministicOnly?: boolean;
  maxBulletsPerRole?: number;
}

export interface HealthcheckJobData {
  days?: number;
}

export interface QueueJobMap {
  ingest: IngestJobData;
  enrich: EnrichJobData;
  tailor: TailorJobData;
  healthcheck: HealthcheckJobData;
}

export function queueEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.QUEUE_ENABLED === "1" || env.QUEUE_ENABLED === "true";
}

export function createRedisConnection(
  url: string = process.env.REDIS_URL ?? "redis://localhost:6379",
): Redis {
  return new Redis(url, {
    maxRetriesPerRequest: null,
    enableReadyCheck: true,
    lazyConnect: true,
  });
}

const queues = new Map<QueueName, Queue>();

function createQueue(name: QueueName): Queue {
  const queue = new Queue(name, { connection: createRedisConnection() });
  queue.on("error", (err) => console.error(`[queue:${name}]`, err));
  return queue;
}

export function getQueue(name: QueueName): Queue {
  let queue = queues.get(name);
  if (!queue) {
    queue = createQueue(name);
    queues.set(name, queue);
  }
  return queue;
}

export interface EnqueueOptions {
  jobId?: string;
  delay?: number;
  attempts?: number;
}

/** Null means the queue is disabled; the caller must have a synchronous path. */
export async function enqueue<N extends QueueName>(
  name: N,
  data: QueueJobMap[N],
  options: EnqueueOptions = {},
): Promise<{ id: string } | null> {
  if (!queueEnabled()) return null;

  const job = await getQueue(name).add(name, data, {
    jobId: options.jobId,
    delay: options.delay,
    attempts: options.attempts ?? 3,
    backoff: { type: "exponential", delay: 5_000 },
    removeOnComplete: 100,
    removeOnFail: 500,
  });

  return { id: String(job.id) };
}

/**
 * Repeatable jobs are run by the worker. By default only healthcheck; automatic
 * ingest must be opted into via INGEST_CRON because it can eat source quota.
 */
export async function scheduleRepeatableJobs(
  env: Record<string, string | undefined> = process.env,
): Promise<string[]> {
  const scheduled: string[] = [];

  const healthCron = env.HEALTHCHECK_CRON ?? "*/15 * * * *";
  await getQueue("healthcheck").add(
    "scheduled",
    {},
    {
      repeat: { pattern: healthCron },
      jobId: "healthcheck-cron",
      removeOnComplete: 50,
      removeOnFail: 100,
    },
  );
  scheduled.push(`healthcheck:${healthCron}`);

  const ingestCron = env.INGEST_CRON;
  if (ingestCron) {
    await getQueue("ingest").add(
      "scheduled",
      { limit: Number(env.INGEST_LIMIT ?? 100) },
      {
        repeat: { pattern: ingestCron },
        jobId: "ingest-cron",
        removeOnComplete: 50,
        removeOnFail: 100,
      },
    );
    scheduled.push(`ingest:${ingestCron}`);
  }

  return scheduled;
}

export interface QueueStats {
  ingest: number;
  enrich: number;
  tailor: number;
  healthcheck: number;
}

/** The depth and the failed jobs of every queue. */
export interface QueueDetail {
  depth: number;
  failed: number;
}

export async function queueStats(): Promise<QueueStats> {
  const entries = await Promise.all(
    QUEUE_NAMES.map(async (name) => {
      const counts = await getQueue(name).getJobCounts("waiting", "active", "delayed", "failed");
      return [name, (counts.waiting ?? 0) + (counts.active ?? 0) + (counts.delayed ?? 0)] as const;
    }),
  );
  return Object.fromEntries(entries) as unknown as QueueStats;
}

/**
 * True when a Redis is configured. The API only reads the queues when one is
 * there, so an install without Redis keeps working without a failed scrape.
 */
export function redisConfigured(env: Record<string, string | undefined> = process.env): boolean {
  return Boolean(env.REDIS_URL);
}

/**
 * A connection for the read-only stats. It gives up instead of retrying, so a
 * Redis that is down fails the read quickly instead of hanging the scrape.
 */
function createStatsConnection(url: string): Redis {
  return new Redis(url, {
    maxRetriesPerRequest: 1,
    connectTimeout: 2000,
    enableReadyCheck: true,
    lazyConnect: true,
    retryStrategy: () => null,
  });
}

let statsConnection: Redis | null = null;
let statsQueues: Map<QueueName, Queue> | null = null;

async function getStatsQueues(): Promise<Map<QueueName, Queue>> {
  if (!statsQueues) {
    const connection = createStatsConnection(process.env.REDIS_URL ?? "redis://localhost:6379");
    connection.on("error", (err) => console.error("[queue:stats]", err.message));
    statsConnection = connection;
    statsQueues = new Map(
      QUEUE_NAMES.map((name) => [name, new Queue(name, { connection })] as const),
    );
  }
  return statsQueues;
}

/**
 * The depth and the failed jobs of every queue, for the monitoring. It reads
 * the queues even when this process never produces them, so the metrics of the
 * worker are visible from the API.
 */
export async function queueStatsDetailed(): Promise<Record<string, QueueDetail>> {
  const queues = await getStatsQueues();
  const entries = await Promise.all(
    QUEUE_NAMES.map(async (name) => {
      const counts = await queues.get(name)!.getJobCounts("waiting", "active", "delayed", "failed");
      const depth = (counts.waiting ?? 0) + (counts.active ?? 0) + (counts.delayed ?? 0);
      return [name, { depth, failed: counts.failed ?? 0 }] as const;
    }),
  );
  return Object.fromEntries(entries);
}

export async function closeQueues(): Promise<void> {
  const open = [...queues.values()];
  queues.clear();
  await Promise.all(open.map((queue) => queue.close()));

  if (statsQueues) {
    const statQueues = [...statsQueues.values()];
    statsQueues = null;
    await Promise.all(statQueues.map((queue) => queue.close()));
  }
  if (statsConnection) {
    const connection = statsConnection;
    statsConnection = null;
    await connection.quit().catch(() => connection.disconnect());
  }
}
