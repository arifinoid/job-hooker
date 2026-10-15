#!/usr/bin/env bun
/**
 * Entrypoint migrasi database untuk CLI root `bun run migrate`.
 * Memuat .env, connect ke DB, jalankan migrasi dari packages/db/migrations/.
 */
import "dotenv/config";
import { connectDb, migrate } from "./index.ts";

async function main(): Promise<void> {
  const sql = await connectDb();
  try {
    const result = await migrate(sql);
    if (result.applied.length === 0) {
      console.log("tidak ada migrasi baru.");
    }
    for (const f of result.applied) console.log(`  ✔ ${f}`);
    for (const f of result.skipped) console.log(`  ⤼ ${f} (dilewati — opsional)`);
  } finally {
    await sql.end({ timeout: 5 });
  }
}

main().catch((err) => {
  console.error(`✘ ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});