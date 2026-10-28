/**
 * Coverage gate for CI.
 *
 * Bun 1.4.2 accepts `--coverage-threshold` and silently ignores it, so the
 * threshold has to be enforced here, on the lcov report the test run leaves
 * behind.
 *
 *   bun test packages/ scripts/ apps/api/src \
 *     --coverage --coverage-reporter=lcov --coverage-dir=coverage
 *   bun run scripts/coverage-gate.ts
 *
 * The defaults match what the CI job measures; both can be raised as the
 * suite grows. A run without a database skips the DB tests and lands far
 * below the threshold, which is the point: the number is only meaningful
 * with the integration suite included.
 *
 * The parsing and the comparison are exported because a gate that cannot be
 * tested is a gate that can quietly pass everything.
 */
import { readFileSync } from "node:fs";

export interface Metric {
  hit: number;
  found: number;
}

export interface FileCoverage {
  file: string;
  lines: Metric;
}

export interface CoverageTotals {
  lines: Metric;
  functions: Metric;
  files: FileCoverage[];
}

export interface Minimums {
  lines: number;
  functions: number;
}

export const DEFAULTS = { lcov: "coverage/lcov.info", minLines: 75, minFunctions: 80 };

export function percent(hit: number, found: number): number {
  return found === 0 ? 0 : (hit / found) * 100;
}

export function parseLcov(text: string): CoverageTotals {
  const lines: Metric = { hit: 0, found: 0 };
  const functions: Metric = { hit: 0, found: 0 };
  const files: FileCoverage[] = [];

  let current: FileCoverage | null = null;

  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (line.startsWith("SF:")) {
      current = { file: line.slice(3), lines: { hit: 0, found: 0 } };
      files.push(current);
      continue;
    }
    if (line.startsWith("LF:")) {
      const found = Number(line.slice(3));
      lines.found += found;
      if (current) current.lines.found = found;
      continue;
    }
    if (line.startsWith("LH:")) {
      const hit = Number(line.slice(3));
      lines.hit += hit;
      if (current) current.lines.hit = hit;
      continue;
    }
    if (line.startsWith("FNF:")) {
      functions.found += Number(line.slice(4));
      continue;
    }
    if (line.startsWith("FNH:")) {
      functions.hit += Number(line.slice(4));
    }
  }

  return { lines, functions, files };
}

export interface Row {
  name: "lines" | "functions";
  value: number;
  min: number;
  hit: number;
  found: number;
}

export function evaluate(totals: CoverageTotals, minimums: Minimums): Row[] {
  return [
    {
      name: "lines",
      value: percent(totals.lines.hit, totals.lines.found),
      min: minimums.lines,
      hit: totals.lines.hit,
      found: totals.lines.found,
    },
    {
      name: "functions",
      value: percent(totals.functions.hit, totals.functions.found),
      min: minimums.functions,
      hit: totals.functions.hit,
      found: totals.functions.found,
    },
  ];
}

/** The files worth naming when the gate fails: the ones dragging the number. */
export function worstFiles(files: FileCoverage[], count = 5, minLines = 20): FileCoverage[] {
  return files
    .filter((entry) => entry.lines.found >= minLines)
    .sort((a, b) => percent(a.lines.hit, a.lines.found) - percent(b.lines.hit, b.lines.found))
    .slice(0, count);
}

function format(value: number): string {
  return `${value.toFixed(2)}%`;
}

function arg(name: string, fallback: string): string {
  const prefix = `--${name}=`;
  const found = process.argv.find((value) => value.startsWith(prefix));
  return found ? found.slice(prefix.length) : fallback;
}

function main(): never {
  // Flags, not environment: this is a CI knob, not app config, so it has no
  // business in .env.example (which the ops-docs guard keeps honest).
  const lcovPath = arg("lcov", DEFAULTS.lcov);
  const minimums: Minimums = {
    lines: Number(arg("min-lines", String(DEFAULTS.minLines))),
    functions: Number(arg("min-functions", String(DEFAULTS.minFunctions))),
  };

  let report: string;
  try {
    report = readFileSync(lcovPath, "utf8");
  } catch {
    console.error(
      `coverage gate: no report at ${lcovPath}.\n` +
        "  run: bun test packages/ scripts/ apps/api/src --coverage --coverage-reporter=lcov"
    );
    process.exit(1);
  }

  const totals = parseLcov(report);
  if (totals.lines.found === 0) {
    console.error(`coverage gate: ${lcovPath} has no line data`);
    process.exit(1);
  }

  const rows = evaluate(totals, minimums);

  console.log(`coverage gate: ${lcovPath}`);
  for (const row of rows) {
    const verdict = row.value >= row.min ? "ok" : "UNDER";
    console.log(
      `  ${row.name.padEnd(9)} ${format(row.value).padStart(7)}  (${row.hit}/${row.found}, min ${format(row.min)})  ${verdict}`
    );
  }

  const failed = rows.filter((row) => row.value < row.min);
  if (failed.length === 0) process.exit(0);

  // A number alone does not say where to look, so name the worst files.
  const worst = worstFiles(totals.files);
  if (worst.length > 0) {
    console.error("\nlowest files:");
    for (const entry of worst) {
      console.error(
        `  ${format(percent(entry.lines.hit, entry.lines.found)).padStart(7)}  ${entry.file}`
      );
    }
  }

  console.error(`\ncoverage gate failed: ${failed.map((row) => row.name).join(", ")} below the minimum`);
  process.exit(1);
}

if (import.meta.main) main();
