/**
 * Flag parsing and the small coercions every command shares.
 *
 * Kept out of index.ts so it can be tested without a terminal or a database:
 * the entry file runs a command as soon as it is imported.
 */

export interface Flags {
  [key: string]: string | boolean;
}

/**
 * `--key=value`, `--key value`, or a bare `--flag` meaning true.
 *
 * Everything that is not a flag is positional, in the order it was typed.
 */
export function parseArgs(argv: string[]): { command: string; flags: Flags; positional: string[] } {
  const [command = "help", ...rest] = argv;
  const flags: Flags = {};
  const positional: string[] = [];
  for (let i = 0; i < rest.length; i++) {
    const token = rest[i]!;
    if (!token.startsWith("--")) {
      positional.push(token);
      continue;
    }
    const body = token.slice(2);
    const eq = body.indexOf("=");
    if (eq >= 0) {
      flags[body.slice(0, eq)] = body.slice(eq + 1);
      continue;
    }
    const next = rest[i + 1];
    if (next && !next.startsWith("--")) {
      flags[body] = next;
      i++;
    } else {
      flags[body] = true;
    }
  }
  return { command, flags, positional };
}

/**
 * A numeric flag: undefined when absent, an error when it is not a number.
 *
 * `Number("--limit")` is not a safe substitute. A bare `--limit` parses as
 * `true` (so Number() gives 1 and the command silently returns one row) and
 * `--limit=abc` gives NaN, which Postgres rejects as a LIMIT.
 */
export function intFlag(flags: Flags, key: string): number | undefined {
  const raw = flags[key];
  if (raw === undefined) return undefined;
  if (typeof raw !== "string") {
    throw new Error(`--${key} needs a number`);
  }
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 1) {
    throw new Error(`--${key} needs a positive number, got: ${raw}`);
  }
  return Math.floor(value);
}

/**
 * The words to search for: every positional token, or `--query`.
 *
 * `search backend engineer` is one query. Reading only the first token searched
 * for "backend" and dropped the rest without saying so.
 */
export function searchQuery(positional: string[], flags: Flags): string | undefined {
  const words = positional.join(" ").trim();
  if (words) return words;
  const fromFlag = flags.query;
  if (typeof fromFlag === "string" && fromFlag.trim()) return fromFlag.trim();
  return undefined;
}

/**
 * Remote-only filter: `--remote` means true, absent means no filter at all.
 *
 * Passing `false` when the flag is absent filters the result down to on-site
 * postings, which is not what "I did not ask for remote" means — it hid every
 * remote job from `cli search` without a word.
 */
export function remoteOnly(flags: Flags): true | undefined {
  return flags.remote === true ? true : undefined;
}