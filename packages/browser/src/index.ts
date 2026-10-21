/**
 * Shared Chromium launcher.
 *
 * One browser stack for the whole project: Playwright. The Docker image
 * (`mcr.microsoft.com/playwright`) ships a matching Chromium build, and the
 * renderer + the future autofill adapters both need the same binary, so the
 * launcher lives in its own package instead of being duplicated.
 *
 * Resolution order for the Chromium executable:
 * 1. `CHROME_PATH` / `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` (explicit override)
 * 2. The browser bundled with the installed `playwright-core` (host installs)
 * 3. The `mcr.microsoft.com/playwright` image layout (`/ms-playwright`)
 *
 * When nothing is found the caller gets `null` and can fall back to a
 * non-browser renderer.
 */
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { chromium, type Browser } from "playwright-core";

export type { Browser, ElementHandle, Page } from "playwright-core";

export interface LaunchOptions {
  /** Extra Chromium flags. */
  args?: string[];
  /** Run without a visible window (default: true). */
  headless?: boolean;
  /** Milliseconds to wait for the browser to start. */
  timeoutMs?: number;
}

export type ChromiumSource = "env" | "playwright" | "docker-image";

export interface LaunchResult {
  browser: Browser;
  /** How the Chromium binary was located. */
  source: ChromiumSource;
  executablePath: string;
}

const ENV_KEYS = ["CHROME_PATH", "PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH"] as const;

function fromEnv(): string | null {
  for (const key of ENV_KEYS) {
    const value = process.env[key]?.trim();
    if (value && existsSync(value)) return value;
  }
  return null;
}

function fromPlaywrightInstall(): string | null {
  try {
    const path = chromium.executablePath();
    return path && existsSync(path) ? path : null;
  } catch {
    return null;
  }
}

/** Finds a Chromium build inside a Playwright browsers directory. */
function findInBrowsersRoot(root: string): string | null {
  if (!existsSync(root)) return null;

  const chromiumDirs = readdirSync(root)
    .filter((entry) => entry.startsWith("chromium-"))
    .sort()
    .reverse();

  for (const dir of chromiumDirs) {
    const base = join(root, dir);
    for (const relative of [
      "chrome-linux64/chrome",
      "chrome-linux/chrome",
      "chrome-linux/headless_shell",
    ]) {
      const candidate = join(base, relative);
      if (existsSync(candidate)) return candidate;
    }
  }
  return null;
}

function fromDockerImage(): string | null {
  const root = process.env.PLAYWRIGHT_BROWSERS_PATH ?? "/ms-playwright";
  return findInBrowsersRoot(root);
}

/** Locates a usable Chromium binary, or null when none is installed. */
export function resolveChromiumExecutable(): { path: string; source: ChromiumSource } | null {
  const env = fromEnv();
  if (env) return { path: env, source: "env" };

  const installed = fromPlaywrightInstall();
  if (installed) return { path: installed, source: "playwright" };

  const docker = fromDockerImage();
  if (docker) return { path: docker, source: "docker-image" };

  return null;
}

/** True when a Chromium binary is available on this machine. */
export function chromiumAvailable(): boolean {
  return resolveChromiumExecutable() !== null;
}

/**
 * Launches Chromium. Throws when no browser is installed so callers can decide
 * whether to fall back to a non-browser renderer.
 */
export async function launchChromium(options: LaunchOptions = {}): Promise<LaunchResult> {
  const resolved = resolveChromiumExecutable();
  if (!resolved) {
    throw new Error(
      "Chromium is not installed. Set CHROME_PATH, install Playwright browsers " +
        "(`bunx playwright install chromium`), or run inside the Playwright Docker image.",
    );
  }

  const browser = await chromium.launch({
    headless: options.headless ?? true,
    executablePath: resolved.path,
    args: ["--no-sandbox", "--disable-setuid-sandbox", ...(options.args ?? [])],
    timeout: options.timeoutMs ?? 30_000,
  });

  return { browser, source: resolved.source, executablePath: resolved.path };
}
