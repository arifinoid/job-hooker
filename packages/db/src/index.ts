/**
 * Thin query builder on top of `postgres` (porsgren). Chosen over an ORM because
 * all DB access in v0.x is explicit job/ingest operations; an ORM only adds a
 * layer to learn without removing the need for raw SQL.
 */
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import postgres from "postgres";
import type { Sql } from "postgres";

export type { Sql };
export type { TransactionSql } from "postgres";
export * from "./repo.ts";
export * from "./alerts.ts";
export * from "./match.ts";
export * from "./playbook.ts";
export * from "./settings.ts";
export * from "./answer-bank.ts";
export * from "./pii.ts";
export * from "./apply.ts";
export * from "./insights.ts";
export * from "./retention.ts";
export * from "./privacy.ts";

export interface DbOptions {
  url?: string;
  max?: number;
  onnotice?: (notice: unknown) => void;
}

export async function connectDb(options: DbOptions = {}): Promise<Sql> {
  const url = options.url ?? process.env.DATABASE_URL;
  if (!url) {
    throw new Error(
      "DATABASE_URL is not set. For local dev:\n" +
        "  bash scripts/pg-dev.sh init && bash scripts/pg-dev.sh start\n" +
        "  export DATABASE_URL=postgres://postgres@127.0.0.1:55432/jobhooker",
    );
  }
  return postgres(url, {
    max: options.max ?? 10,
    idle_timeout: 20,
    onnotice: options.onnotice ?? (() => {}),
  });
}

export interface MigrationResult {
  applied: string[];
  skipped: string[];
}

async function pgvectorAvailable(sql: Sql): Promise<boolean> {
  if (process.env.PGVECTOR_ENABLED === "0") return false;
  if (process.env.PGVECTOR_ENABLED === "1") return true;
  const rows = await sql`
    SELECT 1 FROM pg_available_extensions WHERE name = 'vector' LIMIT 1`;
  return rows.length > 0;
}

/**
 * Simple + idempotent migrator. `*.sql` files run in order; files already
 * recorded in `schema_migration` are skipped. The embedding migration (0002)
 * runs automatically when the pgvector extension is available (e.g. the Docker
 * image `pgvector/pgvector`), and is skipped otherwise. `PGVECTOR_ENABLED=1/0`
 * forces the migration to run/skip.
 */
export async function migrate(
  sql: Sql,
  options: { dir?: string; skip?: string[] } = {},
): Promise<MigrationResult> {
  const dir = options.dir ?? join(import.meta.dir, "..", "migrations");
  const skip = new Set(options.skip ?? []);
  if (!(await pgvectorAvailable(sql))) skip.add("0002_embeddings.sql");

  await sql`CREATE TABLE IF NOT EXISTS schema_migration (
    name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now()
  )`;

  const files = (await readdir(dir)).filter((f) => f.endsWith(".sql")).sort();
  const applied: string[] = [];
  const skipped: string[] = [];

  for (const file of files) {
    if (skip.has(file)) {
      skipped.push(file);
      continue;
    }
    const done = await sql`SELECT 1 FROM schema_migration WHERE name = ${file}`;
    if (done.length > 0) continue;

    const body = await readFile(join(dir, file), "utf8");
    await sql.begin(async (tx) => {
      await tx.unsafe(body);
      await tx`INSERT INTO schema_migration (name) VALUES (${file})`;
    });
    applied.push(file);
  }
  return { applied, skipped };
}
