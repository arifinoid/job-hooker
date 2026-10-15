/**
 * API entry point — Hono server with graceful shutdown.
 */
import app from "./presentation/routes";
import { closeSql } from "./infrastructure/db";

const port = Number(process.env.PORT) || 3000;

console.log(`Starting Job Hooker API on port ${port}`);

const server = Bun.serve({
  port,
  fetch: app.fetch,
  // Graceful shutdown
  async shutdown() {
    console.log("Shutting down...");
    await closeSql();
    console.log("Database connections closed");
  },
});

console.log(`Server running at http://localhost:${port}`);

// Handle signals
process.on("SIGINT", async () => {
  await server.stop(true);
  process.exit(0);
});

process.on("SIGTERM", async () => {
  await server.stop(true);
  process.exit(0);
});