#!/usr/bin/env bun
/**
 * The browser tests with a real Chromium.
 *
 * They are skipped by default because a laptop is not the Playwright image:
 * a Chromium in the Playwright cache can exist and still fail to start, which
 * is exactly what happens on a host without its system libraries. So the
 * runner tries a real launch first, and falls back to the compose `api`
 * image, which is built FROM the Playwright image and already has both the
 * browser and the libraries.
 *
 * The working tree is bind-mounted over /app in the docker path, so the run
 * uses the code being edited, not whatever the image was built from.
 *
 * The suite itself lives in scripts/browser-suite.ts: it opens the database
 * gate too, so `packages/apply` runs in full instead of skipping the DB tests.
 *
 *   bun run test:browser
 */
import { launchChromium } from "@jh/browser";
import { runBrowserSuite } from "./browser-suite.ts";

export type Runner = "local" | "docker";

export interface Availability {
  chromium: boolean;
  docker: boolean;
}

/** Local when a Chromium actually starts, docker when it is the only option. */
export function chooseRunner({ chromium, docker }: Availability): Runner | null {
  if (chromium) return "local";
  if (docker) return "docker";
  return null;
}

/** The compose invocation that runs the suite against the working tree. */
export function dockerArgs(cwd: string, extra: string[] = []): string[] {
  return [
    "compose",
    "run",
    "--rm",
    "--no-deps",
    "-v",
    cwd + ":/app",
    "api",
    "bun",
    "run",
    "scripts/browser-suite.ts",
    ...extra,
  ];
}

function run(cmd: string[], env: NodeJS.ProcessEnv = process.env): number {
  const result = Bun.spawnSync({
    cmd,
    env,
    stdout: "inherit",
    stderr: "inherit",
    stdin: "inherit",
  });
  return result.exitCode ?? 1;
}

/**
 * Existence is not enough: a Playwright cache without libglib starts and dies
 * with exit 127. Only a launch that survives counts.
 */
async function localChromiumWorks(): Promise<boolean> {
  try {
    const { browser } = await launchChromium();
    await browser.close();
    return true;
  } catch {
    return false;
  }
}

async function main(): Promise<void> {
  const extra = process.argv.slice(2);
  const chromium = await localChromiumWorks();
  const runner = chooseRunner({ chromium, docker: Bun.which("docker") !== null });

  if (runner === "local") {
    console.log("browser tests: local Chromium");
    process.exit(await runBrowserSuite(extra));
  }

  if (runner === "docker") {
    console.log("browser tests: compose api image (Chromium from the Playwright base)");
    process.exit(run(["docker", ...dockerArgs(process.cwd(), extra)]));
  }

  console.error(
    "browser tests: no working Chromium and no docker.\n" +
      "  install one:       bunx playwright install --with-deps chromium\n" +
      "  or build the image: docker compose build api",
  );
  process.exit(1);
}

if (import.meta.main) {
  main().catch((error) => {
    console.error("browser tests: " + (error instanceof Error ? error.message : String(error)));
    process.exit(1);
  });
}
