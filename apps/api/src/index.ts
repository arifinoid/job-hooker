/**
 * API entry point — Hono server with graceful shutdown.
 */
import app from "./presentation/routes";
import { closeSql } from "./infrastructure/db";
import { closeQueues } from "@jh/queue";

const port = Number(process.env.PORT) || 3000;

console.log(`Starting Job Hooker API on port ${port}`);

const server = Bun.serve({
  port,
  fetch: app.fetch,
});

console.log(`Server running at http://localhost:${port}`);

// Handle signals
async function shutdown() {
  console.log("Shutting down...");
  await server.stop(true);
  await closeQueues();
  await closeSql();
  console.log("Database connections closed");
  process.exit(0);
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);