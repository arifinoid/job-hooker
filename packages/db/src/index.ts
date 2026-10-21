/**
 * Query builder tipis di atas `postgres` (porsgren). Dipilih alih-alih ORM karena
 * seluruh akses DB di v0.x berbentuk operasi job/ingest yang eksplisit; ORM hanya
 * menambah lapisan yang harus dipelajari tanpa menghilangkan kebutuhan SQL mentah.
 */
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import postgres from "postgres";
import type { Sql } from "postgres";

export type { Sql };
export type { TransactionSql } from "postgres";
export * from "./repo.ts";
export * from "./match.ts";

export interface DbOptions {
  url?: string;
  max?: number;
  onnotice?: (notice: unknown) => void;
}

export async function connectDb(options: DbOptions = {}): Promise<Sql> {
  const url = options.url ?? process.env.DATABASE_URL;
  if (!url) {
    throw new Error(
      "DATABASE_URL tidak diset. Untuk dev lokal:\n" +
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
 * Migrator sederhana + idempotent. File `*.sql` dijalankan berurutan; file yang
 * sudah tercatat di `schema_migration` dilewati. Migrasi embedding (0002)
 * dijalankan otomatis bila ekstensi pgvector tersedia (mis. image Docker
 * `pgvector/pgvector`), dan dilewati bila tidak. `PGVECTOR_ENABLED=1/0`
 * memaksa migrasi jalan/dilewati.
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
