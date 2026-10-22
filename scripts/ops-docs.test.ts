/**
 * The environment file and the documentation have to describe the code that
 * actually runs. A variable that nothing reads is a trap for whoever deploys
 * the stack, and a variable the code reads but the file does not mention is a
 * setting that is silently missing on a fresh machine.
 *
 * The README used to say `docker compose exec app ...` for a service called
 * `app` that does not exist, and the environment file carried variables the
 * code had never heard of. This test is the guard for that (JH-027, JH-042).
 */
import { describe, expect, it } from "bun:test";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

const ROOT = resolve(import.meta.dir, "..");
const ENV_EXAMPLE = join(ROOT, ".env.example");
const README = join(ROOT, "README.md");
const COMPOSE = join(ROOT, "docker-compose.yml");
const RUNBOOK = join(ROOT, "docs", "08-runbook.md");

/** Variables that only the tests use, so they are not in the env file. */
const TEST_ONLY = [
  "RUN_DB_TESTS",
  "RUN_BROWSER_TESTS",
  "SMOKE_API_URL",
  "SMOKE_BASE_URL",
  "SMOKE_SHOT_DIR",
];

/** Every .ts file of the monorepo, except the tests themselves. */
function sourceFiles(dir: string): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === "dist") continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      found.push(...sourceFiles(path));
      continue;
    }
    if (!entry.name.endsWith(".ts")) continue;
    if (entry.name.endsWith(".test.ts")) continue;
    found.push(path);
  }
  return found;
}

/** The variables the code reads from the environment. */
function codeEnvVars(): Set<string> {
  const vars = new Set<string>();
  const files = [
    ...sourceFiles(join(ROOT, "packages")),
    ...sourceFiles(join(ROOT, "apps")),
    ...sourceFiles(join(ROOT, "scripts")),
  ];
  for (const file of files) {
    const source = readFileSync(file, "utf8");
    for (const match of source.matchAll(/process\.env\.([A-Z][A-Z0-9_]*)/g)) vars.add(match[1]!);
    for (const match of source.matchAll(/\benv\.([A-Z][A-Z0-9_]*)/g)) vars.add(match[1]!);
    // The browser package lists its variables in an array of names.
    if (file.endsWith(join("browser", "src", "index.ts"))) {
      for (const match of source.matchAll(/"([A-Z][A-Z0-9_]*)"/g)) vars.add(match[1]!);
    }
  }
  return vars;
}

/** The variables the compose file reads. */
function composeEnvVars(): Set<string> {
  const compose = readFileSync(COMPOSE, "utf8");
  const vars = new Set<string>();
  for (const match of compose.matchAll(/\$\{([A-Z][A-Z0-9_]*)/g)) vars.add(match[1]!);
  return vars;
}

/** The variables the environment file declares. */
function declaredEnvVars(): Map<string, string> {
  const declared = new Map<string, string>();
  for (const line of readFileSync(ENV_EXAMPLE, "utf8").split("\n")) {
    const match = line.match(/^([A-Z][A-Z0-9_]*)=/);
    if (match) declared.set(match[1]!, line);
  }
  return declared;
}

describe("the environment file", () => {
  it("declares no variable that nothing reads", () => {
    const known = new Set([...codeEnvVars(), ...composeEnvVars()]);
    const dead = [...declaredEnvVars().keys()].filter((name) => !known.has(name));
    expect(dead, `unused variables in .env.example: ${dead.join(", ")}`).toEqual([]);
  });

  it("declares every variable the code reads", () => {
    const declared = declaredEnvVars();
    const missing = [...codeEnvVars()].filter(
      (name) => !declared.has(name) && !TEST_ONLY.includes(name),
    );
    expect(missing, `missing from .env.example: ${missing.join(", ")}`).toEqual([]);
  });

  it("has no variable twice", () => {
    const seen = new Set<string>();
    const twice: string[] = [];
    for (const line of readFileSync(ENV_EXAMPLE, "utf8").split("\n")) {
      const match = line.match(/^([A-Z][A-Z0-9_]*)=/);
      if (!match) continue;
      if (seen.has(match[1]!)) twice.push(match[1]!);
      seen.add(match[1]!);
    }
    expect(twice, `declared twice: ${twice.join(", ")}`).toEqual([]);
  });
});

describe("the documentation", () => {
  it("lists every compose service in the README", () => {
    const compose = readFileSync(COMPOSE, "utf8");
    // Only the services section: the volumes below it are not services.
    const services = compose
      .split(/^volumes:/m)[0]!
      .split(/^services:/m)[1]!
      .matchAll(/^ {2}([a-z][a-z0-9-]*):$/gm);
    const names = [...services].map((m) => m[1]!);
    const readme = readFileSync(README, "utf8");
    const missing = names.filter((service) => !readme.includes(`| ${service} `));
    expect(missing, `not in the README service table: ${missing.join(", ")}`).toEqual([]);
  });

  it("points at the runbook and the backup scripts", () => {
    const readme = readFileSync(README, "utf8");
    expect(readme).toContain("docs/08-runbook.md");
    expect(readme).toContain("scripts/backup.sh");

    const runbook = readFileSync(RUNBOOK, "utf8");
    expect(runbook).toContain("scripts/backup.sh");
    expect(runbook).toContain("scripts/restore.sh");
    for (const script of ["scripts/backup.sh", "scripts/restore.sh"]) {
      expect(statSync(join(ROOT, script)).isFile()).toBe(true);
    }
  });
});
