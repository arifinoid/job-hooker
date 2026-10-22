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

/** A mount of the compose file. */
interface ComposeMount {
  source: string;
  target: string;
  readOnly: boolean;
}

/** The block of one service of the compose file. */
function serviceBlock(name: string): string {
  const compose = readFileSync(COMPOSE, "utf8");
  // Only the services section: the volumes below it are not services.
  const services = compose.split(/^volumes:/m)[0]!.split(/^services:/m)[1]!;
  const match = new RegExp(
    `^ {2}${name}:$([\\s\\S]*?)(?=^ {2}[a-z][a-z0-9-]*:$|(?![\\s\\S]))`,
    "m",
  ).exec(services);
  if (!match) throw new Error(`the compose file has no service named ${name}`);
  return match[1]!;
}

/** The mounts of a service block. */
function mountsOf(block: string): ComposeMount[] {
  const mounts: ComposeMount[] = [];
  // Every mount starts with "- type: bind" (or another type).
  for (const entry of block.split(/\n\s+- type: /).slice(1)) {
    const source = /source: (.+)/.exec(entry)?.[1]?.trim();
    const target = /target: (.+)/.exec(entry)?.[1]?.trim();
    if (!source || !target) continue;
    const readOnly = /read_only: (true|false)/.exec(entry)?.[1] === "true";
    mounts.push({ source, target, readOnly });
  }
  return mounts;
}

describe("the compose file", () => {
  it("lets the api write its render artifacts", () => {
    const api = serviceBlock("api");
    const mounts = mountsOf(api);
    // The PII key stays read-only.
    expect(
      mounts.some((mount) => mount.source === "./var" && mount.readOnly),
      "the PII key is no longer mounted read-only",
    ).toBe(true);
    // The artifacts directory is writable, or the render endpoint dies with
    // EROFS (JH-054).
    const artifacts = mounts.find(
      (mount) => mount.source === "./var/artifacts" && mount.target === "/app/var/artifacts",
    );
    expect(artifacts, "the api has no writable mount for the render artifacts").toBeDefined();
    expect(artifacts!.readOnly, "the render artifacts are mounted read-only").toBe(false);
  });

  it("mounts the artifacts directory the render code writes to", () => {
    const api = serviceBlock("api");
    const useCases = readFileSync(
      join(ROOT, "apps", "api", "src", "application", "use-cases.ts"),
      "utf8",
    );
    const target = /\.\/(\S*artifacts\S*?)\/\$\{/.exec(useCases)?.[1];
    expect(target, "the render code does not write into an artifacts directory").toBeDefined();
    const mounts = mountsOf(api);
    expect(
      mounts.some((mount) => mount.target === `/app/${target!}`),
      `the api does not mount /app/${target!}`,
    ).toBe(true);
  });
});
