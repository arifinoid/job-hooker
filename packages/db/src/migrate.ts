#!/usr/bin/env bun
/**
 * Database migration entrypoint for the root CLI `bun run migrate`.
 * Bun loads .env automatically; connect to the DB then run the migrations.
 */
import { connectDb, migrate } from "./index.ts";

async function main(): Promise<void> {
  const sql = await connectDb();
  try {
    const result = await migrate(sql);
    if (result.applied.length === 0) {
      console.log("no new migrations.");
    }
    for (const f of result.applied) console.log(`  ✔ ${f}`);
    for (const f of result.skipped) console.log(`  ⤼ ${f} (skipped — optional)`);
  } finally {
    await sql.end({ timeout: 5 });
  }
}

main().catch((err) => {
  console.error(`✘ ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});