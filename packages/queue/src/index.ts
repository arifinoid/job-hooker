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

export async function queueStats(): Promise<QueueStats> {
  const entries = await Promise.all(
    QUEUE_NAMES.map(async (name) => {
      const counts = await getQueue(name).getJobCounts("waiting", "active", "delayed", "failed");
      return [name, (counts.waiting ?? 0) + (counts.active ?? 0) + (counts.delayed ?? 0)] as const;
    }),
  );
  return Object.fromEntries(entries) as unknown as QueueStats;
}

export async function closeQueues(): Promise<void> {
  const open = [...queues.values()];
  queues.clear();
  await Promise.all(open.map((queue) => queue.close()));
}
