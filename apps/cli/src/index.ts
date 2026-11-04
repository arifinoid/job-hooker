#!/usr/bin/env bun
/**
 * CLI Job Hooker v0.1.
 * Usage: bun run cli <command> [options]
 */
import { createInterface } from "node:readline/promises";
import { buildRegistry, registryFromEnv } from "@jh/connectors";
import { normalizeDomain } from "@jh/core";
import type { MasterCv } from "@jh/core";
import {
  applyCvEdit,
  buildCoverageReport,
  extractDocument,
  extractFacts,
  extractKeywords,
  formatPlaybook,
  formatPlaybookSummary,
  lintCv,
  parseCv,
  playbookSourceLabel,
  repairMasterCv,
  TAXONOMY_PLAYBOOKS,
  type CvEditPatch,
  type SourceKind as CvSourceKind,
} from "@jh/cv";
import {
  activateMasterCv,
  currentMasterCv,
  decodePiiPayload,
  encodePiiPayload,
  encodePiiPayloadWith,
  encodePiiText,
  encodePiiTextWith,
  getUserSettings,
  saveUserSettings,
  ensureDefaultUser,
  findJobForTailoring,
  findUserByEmail,
  getRolePlaybook,
  listMasterCvVersions,
  listRolePlaybooks,
  saveMasterCv,
  saveRolePlaybook,
  deleteUserData,
  exportUserData,
  purgeExpiredData,
  RETENTION_POLICY,
} from "@jh/db";
import { TailorPreconditionError, tailorForJob, tailorMany } from "@jh/pipeline";
import { match } from "ts-pattern";
import { parseAnswers } from "@jh/tracking";
import { ALLOWED_HOSTS, buildFieldValues, fillApplicationForm } from "@jh/autofill";
import { llmConfigForProvider, llmUseAllowed } from "@jh/llm";
import {
  generateKey,
  generateKeyBytes,
  keyFilePath,
  readKeyFile,
  resolveKey,
  writeKeyFile,
} from "@jh/pii";
import type { Connector } from "@jh/connectors";
import { connectDb, countJobs, countSources, migrate, sourceHealth } from "@jh/db";
import type { Sql } from "@jh/db";
import { runIngest } from "@jh/pipeline";
import { formatMvpScorecard, loadMvpScorecard } from "./mvp.ts";
import {
  buildPickList,
  formatHostLine,
  isHostBlocked,
  parseSelection,
  toggleHosts,
  type HostRow,
} from "./blocked.ts";

/** JSONB params must go through `sql.json()` so they are not stored as a string. */
type JsonValue = Parameters<Sql["json"]>[0];

interface Flags {
  [key: string]: string | boolean;
}

function parseArgs(argv: string[]): { command: string; flags: Flags; positional: string[] } {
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
    // Support both `--key=value` and `--key value`; `--flag` = boolean true.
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

function fmtNum(n: number): string {
  return n.toLocaleString("en-US");
}

/** Read a numeric flag; undefined when the flag is absent, an error when it is not a number. */
function intFlag(flags: Flags, key: string): number | undefined {
  const raw = flags[key];
  if (raw === undefined) return undefined;
  if (typeof raw !== "string") {
    console.error(`--${key} needs a number`);
    process.exit(1);
  }
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 1) {
    console.error(`--${key} needs a positive number, got: ${raw}`);
    process.exit(1);
  }
  return Math.floor(value);
}

async function withDb<T>(fn: (sql: Sql) => Promise<T>): Promise<T> {
  const sql = await connectDb();
  try {
    return await fn(sql);
  } finally {
    await sql.end({ timeout: 5 });
  }
}

const USAGE = `Job Hooker CLI

  migrate                     Run database migrations
  ingest [options]            Fetch postings from all active connectors
        --source=<id>           Limit to one or more connectors (comma-separated)
        --keyword=<text>        Search keyword
        --location=<text>       Location
        --limit=<n>             Limit per connector
        --concurrency=<n>       Parallel connectors (default 3)
        --dry-run               Do not write to the DB
  backfill --descriptions [options]  Re-read descriptions the source never sent
        --source=<id>           Limit to one or more sources (comma-separated)
        --limit=<n>             Postings to examine (default 500)
        --dry-run               Fetch but do not write
  list [--limit=20]           Show the most recent postings
  enrich [--limit=100]        Extract job keywords → job_keyword
        --all                   Work through the whole backlog, batch by batch
        --max=<n>               Stop --all after roughly <n> jobs
  cv parse <file>             Parse CV → master CV + atomic facts (PDF/DOCX/JSON)
  cv edit [options]           Edit the active CV → save as a new version
        --json=<file>           Full or partial patch in JSON
        --name, --email, --phone, --location, --summary
        --skills=a,b            Replace the entire skill list
        --add-skill=x           Add a single skill
        --remove-skill=x        Remove a single skill
  cv repair                   Merge bullets that were split by an older parser
  cv versions                 Master CV version history
  cv activate <version|uuid>   Make an older version current
  cv gap <file> [--job=<n>]    Match a CV against a posting: gap report + lint
  tailor <job>                Tailor the CV to a posting → save cv_variant
  tailor --top=<n>           Tailor the top <n> shortlist postings (by match score)
  tailor --job-ids=a,b,c     Tailor an explicit list of postings
        --max=<n>             Hard cap for a bulk run (max 100)
        --query=<text>        Search query for the bulk shortlist selection
        --force               Tailor again even if a variant already exists
        --no-llm              Deterministic path only (no CV content is sent out)
  render <variant>            Render cv_variant → PDF/DOCX/TXT
        --format=pdf|docx|txt|all  Output format (default: all)
        --output=<dir>          Output directory (default: ./var/artifacts)
  search <query>              Search postings (FTS) — shortlist for the user
        --limit=<n>             Result limit (default 20)
        --seniority=         Filter seniority (comma-separated)
        --remote                Remote only
        --location=<text>       Location filter
  shortlist [query]           Shortlist + coverage + match score for the active CV
        --limit=<n>             Result limit (default 20)
        --candidates=<n>        Candidates to score before picking the best (default 3x limit)
  dismiss <job>               Mark a match dismissed (hidden from the shortlist)
  save <job>                  Mark a match saved
  match insights              Callback rate + outcome stats per bucket (skill, seniority, location)
        --since=<date>        Only applications updated on/after this date (YYYY-MM-DD)
        --min-samples=<n>     Answered applications a weight proposal needs (default 10)
        --json                Print the raw insights as JSON
  apply <job>                 Create or record an application for a posting
        --variant=<uuid>        cv_variant used
        --channel=url|email     Application channel
  apply --top=<n>            Record applications for the top <n> shortlist postings
  apply --job-ids=a,b,c     Record applications for an explicit list of postings
        --max=<n>             Hard cap for a bulk run (max 100)
        --query=<text>        Search query for the bulk shortlist selection
  track <job>                 Show the application status
  track list                  List applications [--status=applied,interview --limit=20]
  followup                    Check applications needing follow-up (>7 days applied)
  outcome <job> <kind>        Record an outcome: applied|replied|interview|offer|rejected|ghosted
  sources                     Health of all connectors
  blocked                     Portals whose postings are hidden (paid or gated boards)
        --pick                  Choose from the hosts that are really in the DB (needs a terminal)
        --add=a,b               Block more domains (URLs are accepted)
        --remove=a,b            Unblock domains
        --set=a,b               Replace the whole list (--set= blocks nothing)
        --json                  Print the list as JSON
  stats                       Summary of the database contents
  mvp                         Read-only MVP scorecard (G1–G7)
        --since=<YYYY-MM-DD>    Window start (default: the last 30 days)
        --pilot=<file>          Pilot CSV with minutes_total and outcome columns
        --json                  Print the scorecard as stable JSON
        --eval=<file>           Path to eval artifact (default: var/eval/latest.json)

  pii                        Show the PII encryption status
        --init-key              Create the key file (var/pii-key) and print where it is
        --encrypt               Encrypt the rows that are still plaintext
        --rotate                Re-encrypt every row with a new key
  llm                        Show the LLM opt-in status
        --enable               Allow sending CV content to the LLM provider
        --disable              Forbid it again (the deterministic path is used)
  autofill <url>              Fill an ATS application form and stop at the review
        --dry-run               Report what would be filled, write nothing
        --output=<file>         Screenshot path (default: ./var/artifacts/autofill-review.png)
        --allow-host=<host>     Extra host to allow (comma separated), for local test forms
  autofill --job=<uuid>      Fill the form of an application and stop at the review
        --output-dir=<dir>      Where the review screenshot is written (default: ./var/artifacts)
  submit --job=<uuid>        Send one application automatically (greenhouse only)
        --job-ids=a,b           Send several (max 10 per run)
        --yes                   Confirm the send (required)
        --dry-run               Report what would be sent, click nothing
        --timeout=<ms>          How long to wait for the confirmation page
        --output-dir=<dir>      Where the CV and the confirmation screenshot go
  data policy                Show the data retention policy (table, purpose, TTL)
  data export                Export all your data as JSON
        --output=<file>         Write the export to a file (default: stdout)
  data delete                Delete your personal data
        --account               Delete the account as well
        --yes                   Confirm the deletion (required)
  data purge                 Delete the data that is past its retention TTL
        --apply                Actually delete it (default: a dry run)
        --days=<n>             Override every TTL, in days
  answers                     Show the application answers (work authorization, salary, ...)
        --json=<file>          Replace the answers from a JSON file
  playbook seed               Seed the taxonomy role playbooks into the DB
  playbook list               List the stored role playbooks
  playbook <role>             Show the keyword playbook for one role family

  Note: Tier-2 connectors (bayt) require CURL_IMPERSONATE_DIR.
`;

async function cmdMigrate(): Promise<void> {
  await withDb(async (sql) => {
    const result = await migrate(sql);
    if (result.applied.length === 0) console.log("no new migrations.");
    for (const f of result.applied) console.log(`  ✔ ${f}`);
    for (const f of result.skipped) console.log(`  ⤼ ${f} (skipped — optional)`);
  });
}

async function cmdIngest(flags: Flags): Promise<void> {
  const registry = registryFromEnv();
  if (registry.length === 0) {
    console.error("No active connectors. Fill in .env or use --source with public sources.");
    process.exit(1);
  }

  const only = typeof flags.source === "string" ? flags.source.split(",").map((s) => s.trim()) : null;
  const connectors: Connector[] = only ? registry.filter((c) => only.includes(c.id)) : registry;

  if (typeof flags.source === "string" && connectors.length === 0) {
    // If public sources are selected but the env registry is empty, build a minimal one.
    const fallback = buildRegistry({});
    const picked = fallback.filter((c) => only!.includes(c.id));
    connectors.push(...picked);
  }

  const dryRun = flags["dry-run"] === true;
  const keyword = typeof flags.keyword === "string" ? flags.keyword : undefined;
  const location = typeof flags.location === "string" ? flags.location : undefined;
  const limit = typeof flags.limit === "string" ? Number(flags.limit) : undefined;
  const concurrency = typeof flags.concurrency === "string" ? Number(flags.concurrency) : 3;

  // Dry-run still connects: the query fallback reads the saved search
  // defaults, so a dry run must behave like a real one. A connection that
  // fails (no DB up) is tolerated for dry-run — the run then skips the
  // fallback, as it did before.
  const sql = dryRun ? await connectDb().catch(() => undefined) : await connectDb();
  try {
    const report = await runIngest(sql, connectors, {
      dryRun,
      concurrency,
      query: { keywords: keyword ? [keyword] : undefined, location, limit },
    });
    console.log(
      `\nTOTAL: ${fmtNum(report.totals.records)} records, ${fmtNum(report.totals.inserted)} new, ` +
        `${fmtNum(report.totals.updated)} updated, ${report.totals.degraded} degraded sources`,
    );

    if (!dryRun && sql) {
      const { enrichJobs } = await import("@jh/pipeline");
      const enriched = await enrichJobs(sql, { limit: limit ?? 200 });
      console.log(
        `Enrich: ${fmtNum(enriched.jobsProcessed)} jobs, ` +
          `${fmtNum(enriched.keywordsWritten)} keywords, ` +
          `${fmtNum(enriched.embeddingsWritten)} embeddings, ${fmtNum(enriched.jobsSkipped)} skipped.`,
      );
    }

    // Non-zero exit code when a source is broken → usable for cron/alerting (NFR-4).
    if (report.totals.degraded > 0) process.exitCode = 2;
  } finally {
    if (sql) await sql.end({ timeout: 5 });
  }
}

async function cmdEnrich(flags: Flags): Promise<void> {
  const limit = typeof flags.limit === "string" ? Number(flags.limit) : 100;
  const max = typeof flags.max === "string" ? Number(flags.max) : undefined;
  await withDb(async (sql) => {
    const { drainEnrichment, enrichJobs } = await import("@jh/pipeline");

    if (flags.all !== true) {
      const result = await enrichJobs(sql, { limit });
      console.log(
        `${fmtNum(result.jobsProcessed)} jobs processed, ` +
          `${fmtNum(result.keywordsWritten)} keywords written, ` +
          `${fmtNum(result.embeddingsWritten)} embeddings written, ` +
          `${fmtNum(result.jobsSkipped)} skipped.`,
      );
      return;
    }

    const startedAt = Date.now();
    const result = await drainEnrichment(sql, {
      batchSize: limit,
      maxJobs: max,
      onBatch: (batch) =>
        console.log(
          `batch ${batch.batch}: ${fmtNum(batch.jobsProcessed)} jobs, ` +
            `${fmtNum(batch.keywordsWritten)} keywords, ` +
            `${fmtNum(batch.embeddingsWritten)} embeddings, ` +
            `${fmtNum(batch.jobsSkipped)} skipped`,
        ),
    });
    const seconds = ((Date.now() - startedAt) / 1000).toFixed(1);
    console.log(
      `\nTOTAL: ${fmtNum(result.jobsProcessed)} jobs, ` +
        `${fmtNum(result.keywordsWritten)} keywords, ` +
        `${fmtNum(result.embeddingsWritten)} embeddings, ` +
        `${fmtNum(result.jobsSkipped)} skipped in ${fmtNum(result.batches)} batches (${seconds}s) — ` +
        (result.remaining === 0
          ? "queue empty."
          : `${fmtNum(result.remaining)} still queued` +
            (max === undefined ? " (embeddings rate-limited?) — run again." : " — stopped at --max.")),
    );
  });
}

/**
 * Re-read descriptions a source never sent at ingest time (glints until
 * 2026-11-04, smartrecruiters before 2026-10-30). Only sources that implement
 * `describe()` are walked; the rest are reported, not guessed at.
 */
async function cmdBackfill(flags: Flags): Promise<void> {
  if (flags.descriptions !== true) {
    console.error("backfill: pass --descriptions (that is the only backfill so far).");
    process.exit(1);
  }

  const registry = registryFromEnv();
  const describable = registry.filter((c) => c.describe);
  const requested =
    typeof flags.source === "string"
      ? flags.source.split(",").map((s) => s.trim()).filter(Boolean)
      : null;
  const picked = requested ? describable.filter((c) => requested.includes(c.id)) : describable;

  if (picked.length === 0) {
    console.error(
      "No active source can describe a posting" +
        (requested ? ` (asked for ${requested.join(", ")}).` : "."),
    );
    process.exit(1);
  }
  const unsupported = requested?.filter((id) => !picked.some((c) => c.id === id)) ?? [];
  if (unsupported.length > 0) {
    console.log(`Skipping ${unsupported.join(", ")}: no describe() for those sources.`);
  }

  const limit = typeof flags.limit === "string" ? Number(flags.limit) : 500;
  const dryRun = flags["dry-run"] === true;

  await withDb(async (sql) => {
    const { backfillDescriptions, connectorContext } = await import("@jh/pipeline");
    const byId = new Map(picked.map((c) => [c.id, c]));
    // One request per posting, so the source's own rps is the only brake there
    // is: a board that asked for 1 rps must not get 50 requests in a second.
    const lastCall = new Map<string, number>();

    const result = await backfillDescriptions(sql, {
      sources: [...byId.keys()],
      limit,
      dryRun,
      describe: async (target) => {
        const connector = byId.get(target.source);
        if (!connector?.describe) return undefined;

        const gap = 1000 / Math.max(connector.meta.rateLimit.rps, 0.1);
        const wait = (lastCall.get(connector.id) ?? 0) + gap - Date.now();
        if (wait > 0) await Bun.sleep(wait);
        lastCall.set(connector.id, Date.now());

        return connector.describe(connectorContext(connector), target);
      },
      onProgress: (p) => {
        if (p.examined % 25 === 0) {
          console.log(
            `  ${fmtNum(p.examined)} examined, ${fmtNum(p.filled)} filled, ` +
              `${fmtNum(p.missing)} without text, ${fmtNum(p.failed)} failed`,
          );
        }
      },
    });

    console.log(
      `${dryRun ? "[dry run] " : ""}${fmtNum(result.filled)} of ${fmtNum(result.examined)} postings ` +
        `gained a description, ${fmtNum(result.missing)} had none to give, ` +
        `${fmtNum(result.failed)} failed. ${fmtNum(result.remaining)} still empty.`,
    );
  });
}

function flagString(flags: Flags, key: string): string | undefined {
  const value = flags[key];
  return typeof value === "string" ? value : value === true ? "" : undefined;
}

async function editPatchFromFlags(flags: Flags): Promise<CvEditPatch> {
  let patch: CvEditPatch = {};
  const jsonPath = flagString(flags, "json");
  if (jsonPath) {
    if (!(await Bun.file(jsonPath).exists())) {
      console.error(`Patch file not found: ${jsonPath}`);
      process.exit(1);
    }
    const parsed = await Bun.file(jsonPath).json().catch(() => null);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      console.error("--json must contain a CV patch object.");
      process.exit(1);
    }
    patch = parsed as CvEditPatch;
  }

  const contact: NonNullable<CvEditPatch["contact"]> = { ...(patch.contact ?? {}) };
  for (const key of ["name", "email", "phone", "location"] as const) {
    const value = flagString(flags, key);
    if (value !== undefined) contact[key] = value;
  }
  if (Object.keys(contact).length > 0) patch.contact = contact;

  const summary = flagString(flags, "summary");
  if (summary !== undefined) patch.summary = summary;

  const skills = flagString(flags, "skills");
  if (skills !== undefined) {
    patch.skills = skills.split(",").map((skill) => skill.trim()).filter(Boolean);
  }

  return patch;
}

async function cmdCvVersions(): Promise<void> {
  await withDb(async (sql) => {
    const userId = await ensureDefaultUser(sql);
    const versions = await listMasterCvVersions(sql, userId);
    if (versions.length === 0) {
      console.log("No master CV yet. Run `bun run cli cv parse <file>`.");
      return;
    }
    for (const version of versions) {
      const mark = version.isCurrent ? "*" : " ";
      console.log(
        `${mark} v${version.version}  ${version.createdAt.slice(0, 10)}  ` +
          `${version.sourceKind}/${version.sourcePath ?? "-"}  ${version.facts} facts  ${version.id}`
      );
    }
  });
}

async function cmdCvActivate(ref: string): Promise<void> {
  await withDb(async (sql) => {
    const userId = await ensureDefaultUser(sql);
    const versions = await listMasterCvVersions(sql, userId);
    const target = versions.find((version) => version.id === ref || String(version.version) === ref);
    if (!target) {
      console.error(`CV version not found: ${ref}`);
      process.exitCode = 1;
      return;
    }
    await activateMasterCv(sql, userId, target.id);
    console.log(`✔ Master CV v${target.version} is now current.`);
  });
}

async function cmdCvEdit(flags: Flags): Promise<void> {
  const patch = await editPatchFromFlags(flags);
  const addSkill = flagString(flags, "add-skill");
  const removeSkill = flagString(flags, "remove-skill");
  if (Object.keys(patch).length === 0 && addSkill === undefined && removeSkill === undefined) {
    console.error("No fields to edit. See `bun run cli cv edit --help` or USAGE.");
    process.exitCode = 1;
    return;
  }

  await withDb(async (sql) => {
    const userId = await ensureDefaultUser(sql);
    const master = await currentMasterCv(sql, userId);
    if (!master) {
      console.error("No master CV yet. Upload one first: bun run cli cv parse <file>");
      process.exitCode = 1;
      return;
    }

    if (addSkill !== undefined || removeSkill !== undefined) {
      const skills = [...(patch.skills ?? master.data.skills)];
      if (addSkill) skills.push(addSkill);
      if (removeSkill) {
        const target = removeSkill.trim().toLowerCase();
        for (let i = skills.length - 1; i >= 0; i--) {
          if (skills[i]!.trim().toLowerCase() === target) skills.splice(i, 1);
        }
      }
      patch.skills = skills;
    }

    const updated = applyCvEdit(master.data as Parameters<typeof applyCvEdit>[0], patch);
    const facts = extractFacts(updated, master.sourceKind as CvSourceKind);
    const saved = await saveMasterCv(sql, userId, updated, master.sourceKind, {
      sourcePath: "manual-edit",
      facts: facts.map((fact) => ({
        kind: fact.kind,
        text: fact.text,
        entities: fact.entities,
        numbers: fact.numbers,
        provenance: fact.provenance as Record<string, unknown>,
      })),
    });
    console.log(
      `✔ Saved as master CV v${saved.version} (${saved.factsCount} facts). ` +
        `The previous version is still available.`
    );
  });
}

async function cmdCvRepair(): Promise<void> {
  await withDb(async (sql) => {
    const userId = await ensureDefaultUser(sql);
    const master = await currentMasterCv(sql, userId);
    if (!master) {
      console.error("No master CV yet. Upload one first: bun run cli cv parse <file>");
      process.exitCode = 1;
      return;
    }

    const { cv, merged } = repairMasterCv(master.data as Parameters<typeof repairMasterCv>[0]);
    if (merged === 0) {
      console.log("Nothing to repair: no split bullets found.");
      return;
    }

    const facts = extractFacts(cv, master.sourceKind as CvSourceKind);
    const saved = await saveMasterCv(sql, userId, cv, master.sourceKind, {
      sourcePath: "bullet-repair",
      facts: facts.map((fact) => ({
        kind: fact.kind,
        text: fact.text,
        entities: fact.entities,
        numbers: fact.numbers,
        provenance: fact.provenance as Record<string, unknown>,
      })),
    });
    console.log(
      `✔ Repaired ${merged} split bullets and saved master CV v${saved.version} ` +
        `(${saved.factsCount} facts). The previous version is still available.`
    );
  });
}

async function cmdCv(sub: string, flags: Flags, positional: string[]): Promise<void> {
  if (sub === "repair") {
    await cmdCvRepair();
    return;
  }
  if (sub === "versions") {
    await cmdCvVersions();
    return;
  }
  if (sub === "activate") {
    const ref = positional[0];
    if (!ref) {
      console.error("Specify a version: bun run cli cv activate <version|uuid>");
      process.exit(1);
    }
    await cmdCvActivate(ref);
    return;
  }
  if (sub === "edit") {
    await cmdCvEdit(flags);
    return;
  }

  const file = positional[0];
  if (!file) {
    console.error("Specify a CV file: bun run cli cv parse <file>");
    process.exit(1);
  }
  if (!(await Bun.file(file).exists())) {
    console.error(`File not found: ${file}`);
    process.exit(1);
  }
  const bytes = new Uint8Array(await Bun.file(file).arrayBuffer());
  const doc = await extractDocument(bytes, file);
  const parsed = parseCv(doc.text, doc.kind);

  if (sub === "parse") {
    console.log(`Format      : ${doc.kind}${doc.pages ? ` (${doc.pages} pages)` : ""}`);
    console.log(`Parseable   : ${parsed.parseable ? "yes" : "NO"}`);
    if (parsed.warnings.length) {
      console.log("Warnings    :");
      for (const w of parsed.warnings) console.log(`  ⚠ ${w}`);
    }
    const cv = parsed.masterCv;
    console.log(`\nName        : ${cv.contact.name || "(not detected)"}`);
    console.log(`Email       : ${cv.contact.email ?? "-"}   Phone: ${cv.contact.phone ?? "-"}`);
    console.log(`Experience  : ${cv.experience.length} positions, ${cv.experience.reduce((n, e) => n + e.bullets.length, 0)} bullets`);
    console.log(`Education   : ${cv.education.length}`);
    console.log(`Skills      : ${cv.skills.length}`);
    console.log(`Atomic facts: ${parsed.facts.length}`);

    const lint = lintCv(cv, doc.text);
    console.log(`\nLint parseability:`);
    if (lint.length === 0) console.log("  ✔ no findings");
    for (const f of lint) {
      const mark = match(f.severity)
        .with("error", () => "✘")
        .with("warning", () => "⚠")
        .with("info", () => "·")
        .exhaustive();
      console.log(`  ${mark} [${f.code}] ${f.message}`);
    }

    if (!parsed.parseable) {
      console.log("\nNot saved: the parse result is not good enough for automatic tailoring.");
      process.exitCode = 3;
      return;
    }
    await withDb(async (sql) => {
      const userId = await ensureDefaultUser(sql);
      const saved = await saveMasterCv(sql, userId, cv, doc.kind, {
        sourcePath: file,
        facts: parsed.facts.map((f) => ({
          kind: f.kind, text: f.text, entities: f.entities, numbers: f.numbers,
          provenance: f.provenance as Record<string, unknown>,
        })),
      });
      console.log(`\n✔ Saved as master CV v${saved.version} (${saved.factsCount} facts).`);
    });
    if (lint.some((f) => f.severity === "error")) process.exitCode = 2;
    return;
  }

  if (sub === "gap") {
    const jobRef = typeof flags.job === "string" ? flags.job : undefined;
    await withDb(async (sql) => {
      const rows = jobRef
        ? await sql`SELECT id, title, description FROM job WHERE id::text = ${jobRef} OR title ILIKE ${"%" + jobRef + "%"} ORDER BY posted_at DESC NULLS LAST LIMIT 1`
        : await sql`SELECT id, title, description FROM job WHERE description IS NOT NULL AND length(description) > 800 ORDER BY first_seen_at DESC LIMIT 1`;
      if (rows.length === 0) {
        console.log("Posting not found. Run ingest first.");
        process.exitCode = 1;
        return;
      }
      const job = rows[0]!;
      const kws = extractKeywords(String(job.description ?? ""), { title: String(job.title), limit: 40 });
      const report = buildCoverageReport(parsed.masterCv, kws);
      const by = (b: string) => report.items.filter((i) => i.bucket === b);
      console.log(`Posting     : ${job.title}`);
      console.log(`Match score : ${(report.score * 100).toFixed(0)}%  (must-have ${(report.mustHaveScore * 100).toFixed(0)}%)`);
      console.log(`\n✔ Covered (${by("covered").length}): ${by("covered").map((i) => i.term).join(", ") || "-"}`);
      console.log(`◐ Weak (${by("weak").length}): ${by("weak").map((i) => i.term).join(", ") || "-"}`);
      console.log(`✘ Missing (${by("missing").length}): ${by("missing").map((i) => i.term).join(", ") || "-"}`);
      const master = await currentMasterCv(sql, await ensureDefaultUser(sql));
      console.log(`\nActive master CV: v${master?.version ?? "-"}`);
    });
  }
}

async function cmdTailor(flags: Flags, positional: string[]): Promise<void> {
  const jobIdsFlag = typeof flags["job-ids"] === "string" ? flags["job-ids"] : undefined;
  if (jobIdsFlag !== undefined || flags.top !== undefined) {
    await cmdTailorBulk(flags);
    return;
  }

  const jobRef = positional[0] ?? (typeof flags.job === "string" ? flags.job : undefined);
  if (!jobRef) {
    console.error("Specify a posting: bun run cli tailor <uuid|title fragment>");
    console.error("Or tailor many at once: bun run cli tailor --top=20");
    process.exit(1);
  }
  const deterministicOnly = flags["no-llm"] === true || flags.deterministic === true;

  await withDb(async (sql) => {
    const userId = await ensureDefaultUser(sql);
    // Sending CV content to the provider needs the explicit opt-in (NFR-5).
    const settings = await getUserSettings(sql, userId);
    const allowLlm = llmUseAllowed(settings.llmEnabled);
    let result;
    try {
      result = await tailorForJob(sql, {
        userId,
        jobRef,
        deps: { sql, config: llmConfigForProvider(settings.llm.provider, settings.llm.model) },
        deterministicOnly: deterministicOnly || !allowLlm,
        maxBulletsPerRole: typeof flags.bullets === "string" ? Number(flags.bullets) : undefined,
      });
    } catch (err) {
      if (err instanceof TailorPreconditionError) {
        console.error(`Preconditions not met: ${err.message}`);
        process.exitCode = 4;
        return;
      }
      throw err;
    }

    const pct = (n: number) => `${(n * 100).toFixed(0)}%`;
    console.log(`Posting       : ${result.job.title}${result.job.company ? ` — ${result.job.company}` : ""}`);
    console.log(`Sources       : ${result.job.sources ?? "-"}`);
    console.log(`Master CV     : v${result.masterCvVersion}`);
    console.log(`Match score   : ${pct(result.coverage.score)} (must-have ${pct(result.coverage.mustHaveScore)})`);
    const buckets = (b: string) => result.coverage.items.filter((i) => i.bucket === b).map((i) => i.term);
    console.log(`  covered (${buckets("covered").length}): ${buckets("covered").slice(0, 12).join(", ") || "-"}`);
    console.log(`  weak    (${buckets("weak").length}): ${buckets("weak").slice(0, 12).join(", ") || "-"}`);
    console.log(`  MISSING (${buckets("missing").length}): ${buckets("missing").slice(0, 12).join(", ") || "-"}`);

    console.log(`\nEngine        : ${result.llmUsed ? "LLM + verifier" : "deterministic (no LLM)"}`);
    if (result.fallbackApplied) {
      console.log(`Fallback reason: ${result.fallbackReason ?? "-"}`);
    }
    console.log(`Bullets added : ${result.data.experience.reduce((n, e) => n + e.bullets.length, 0)}`);
    console.log(`Violations     : ${result.violations.length}`);
    for (const v of result.violations.slice(0, 8)) {
      console.log(`  ${v.blocking ? "✘ BLOCKED" : "⚠"} [${v.kind}] ${v.detail}`);
    }
    const { scoreMatchForJob } = await import("@jh/matching");
    const scored = await scoreMatchForJob(sql, userId, result.job.id);
    console.log(`\nMatch          : ${scored.match.score}/100` +
      ` (skill ${Math.round(scored.match.subscores.skill * 100)}%,` +
      ` seniority ${Math.round(scored.match.subscores.seniority * 100)}%,` +
      ` location ${Math.round(scored.match.subscores.location * 100)}%,` +
      ` recency ${Math.round(scored.match.subscores.recency * 100)}%)`);
    for (const reason of scored.match.reasons) console.log(`  - ${reason}`);

    console.log(`\n✔ cv_variant saved: ${result.variantId}`);
  });
}

async function cmdTailorBulk(flags: Flags): Promise<void> {
  const jobIds = (typeof flags["job-ids"] === "string" ? flags["job-ids"] : "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
  const top = intFlag(flags, "top");
  if (jobIds.length === 0 && top === undefined) {
    console.error("Specify the postings to tailor: --top=<n> or --job-ids=a,b,c");
    process.exit(1);
  }
  const max = intFlag(flags, "max");
  const deterministicOnly = flags["no-llm"] === true || flags.deterministic === true;

  await withDb(async (sql) => {
    const userId = await ensureDefaultUser(sql);
    const settings = await getUserSettings(sql, userId);
    const allowLlm = llmUseAllowed(settings.llmEnabled);

    const result = await tailorMany(sql, {
      userId,
      jobIds: jobIds.length > 0 ? jobIds : undefined,
      top,
      query: typeof flags.query === "string" ? flags.query : undefined,
      limit: max,
      deterministicOnly: deterministicOnly || !allowLlm,
      maxBulletsPerRole: typeof flags.bullets === "string" ? Number(flags.bullets) : undefined,
      force: flags.force === true,
      deps: { sql, config: llmConfigForProvider(settings.llm.provider, settings.llm.model) },
      onProgress: (done, total, item) => {
        const mark = match(item.status)
          .with("ok", () => "✔")
          .with("skipped", () => "•")
          .with("failed", () => "✘")
          .exhaustive();
        const details = item.status === "ok"
          ? `coverage ${Math.round((item.coverageScore ?? 0) * 100)}%` +
            ` · match ${item.matchScore ?? "-"} · variant ${item.variantId?.slice(0, 8) ?? "-"}`
          : item.reason ?? "-";
        console.log(
          `[${done}/${total}] ${mark} ${item.title}${item.company ? ` — ${item.company}` : ""} · ${details}`,
        );
      },
    });

    console.log(
      `\n${result.attempted} attempted · ${result.succeeded} tailored · ` +
      `${result.skipped} skipped · ${result.failed} failed` +
      (result.dropped > 0 ? ` · ${result.dropped} not attempted (cap)` : ""),
    );
    if (result.failed > 0) {
      for (const item of result.items.filter((i) => i.status === "failed")) {
        console.log(`  ✘ ${item.title}: ${item.reason ?? "unknown error"}`);
      }
      process.exitCode = 1;
    }
  });
}

async function cmdRender(flags: Flags, positional: string[]): Promise<void> {
  const variantRef = positional[0] ?? (typeof flags.variant === "string" ? flags.variant : undefined);
  if (!variantRef) {
    console.error("Specify a cv_variant UUID: bun run cli render <variant-uuid> [--format=pdf|docx|txt|all]");
    process.exit(1);
  }
  const format = typeof flags.format === "string" ? flags.format : "all";

  await withDb(async (sql) => {
    const rows = await sql`
      SELECT cv.id, cv.data, cv.job_id, j.title as job_title
      FROM cv_variant cv
      LEFT JOIN job j ON j.id = cv.job_id
      WHERE cv.id = ${variantRef}
      LIMIT 1
    `;
    if (rows.length === 0) {
      console.error(`cv_variant not found: ${variantRef}`);
      process.exitCode = 1;
      return;
    }
    const variant = rows[0]!;

    // cv_variant.data is stored encrypted (or as a JSON string), decode it
    const cv = (await decodePiiPayload(variant.data)) as MasterCv;

    const { renderTxt, renderDocx, renderDocxAndLint, renderPdf, renderPdfAndLint } = await import("@jh/renderer");

    const formats = format === "all" ? ["pdf", "docx", "txt"] : [format];
    const outDir = typeof flags.output === "string" ? flags.output : "./var/artifacts";

    for (const fmt of formats) {
      let result: Uint8Array;
      let violations: string[] = [];

      if (fmt === "txt") {
        const txt = renderTxt(cv);
        result = new TextEncoder().encode(txt);
      } else if (fmt === "docx") {
        const out = await renderDocxAndLint(cv);
        result = out.docx;
        violations = out.violations;
      } else if (fmt === "pdf") {
        const out = await renderPdfAndLint(cv);
        result = out.pdf;
        violations = out.violations;
      } else {
        console.error(`Unknown format: ${fmt}`);
        process.exitCode = 1;
        return;
      }

      const filename = `${outDir}/${variant.id}.${fmt}`;
      await Bun.write(filename, result);
      console.log(`✔ ${fmt.toUpperCase()} → ${filename} (${result.length} bytes)`);

      if (violations.length > 0) {
        console.log(`  ⚠ Lint violations: ${violations.join(", ")}`);
      }
    }
  });
}

async function cmdSearch(flags: Flags, positional: string[]): Promise<void> {
  const query = positional[0] ?? (typeof flags.query === "string" ? flags.query : undefined);
  if (!query) {
    console.error("Specify a query: bun run cli search <query> [--limit=20] [--seniority=senior,lead] [--remote] [--location=Berlin]");
    process.exit(1);
  }
  const limit = typeof flags.limit === "string" ? Number(flags.limit) : 20;
  const seniority = typeof flags.seniority === "string" ? flags.seniority.split(",").map((s) => s.trim()) : undefined;
  const remote = flags.remote === true;
  const location = typeof flags.location === "string" ? flags.location : undefined;

  await withDb(async (sql) => {
    const { ensureDefaultUser, getUserSettings } = await import("@jh/db");
    const settings = await getUserSettings(sql, await ensureDefaultUser(sql));
    const { searchJobs } = await import("@jh/matching");
    // The same list the web uses: a portal blocked there is hidden here too.
    const results = await searchJobs(sql, {
      query,
      limit,
      seniority,
      remote,
      location,
      blockedDomains: settings.blockedDomains,
    });
    if (results.length === 0) {
      console.log("No results.");
      return;
    }
    console.log(`${results.length} results for "${query}":\n`);
    for (const r of results) {
      const tags = [r.seniority, r.remote ? "remote" : null].filter(Boolean).join(", ");
      console.log(`• ${r.title}\n    ${r.company ?? "?"} — ${r.location ?? "?"}${tags ? `  [${tags}]` : ""}  ⟨rank: ${r.rank.toFixed(4)}⟩  ⟨${r.source}⟩`);
    }
  });
}

async function cmdShortlist(flags: Flags, positional: string[]): Promise<void> {
  const query = positional[0] ?? (typeof flags.query === "string" ? flags.query : "");
  const limit = typeof flags.limit === "string" ? Number(flags.limit) : 20;
  const candidates = typeof flags.candidates === "string" ? Number(flags.candidates) : undefined;

  await withDb(async (sql) => {
    const { ensureDefaultUser, getUserSettings } = await import("@jh/db");
    const userId = await ensureDefaultUser(sql);
    const settings = await getUserSettings(sql, userId);
    const { shortlistForCv } = await import("@jh/matching");
    const results = await shortlistForCv(sql, userId, {
      query,
      limit,
      candidateLimit: candidates,
      blockedDomains: settings.blockedDomains,
    });
    if (results.length === 0) {
      console.log("No results.");
      return;
    }
    console.log(
      `${results.length} shortlist results${query ? ` for "${query}"` : ""} (ordered by match score):\n`,
    );
    for (const r of results) {
      const tags = [r.seniority, r.remote ? "remote" : null].filter(Boolean).join(", ");
      const cov = r.coverage;
      const pct = cov ? `${(cov.score * 100).toFixed(0)}% (must-have ${(cov.mustHaveScore * 100).toFixed(0)}%)` : "-";
      const match = r.match;
      console.log(`• ${r.title}\n    ${r.company ?? "?"} — ${r.location ?? "?"}${tags ? `  [${tags}]` : ""}  ⟨rank: ${r.rank.toFixed(4)}⟩  ⟨cov: ${pct}⟩  ⟨match: ${match.score}/100⟩  ⟨${r.source}⟩`);
      if (cov) {
        const missing = cov.items.filter((i) => i.bucket === "missing").map((i) => i.term).slice(0, 8);
        if (missing.length) console.log(`    MISSING: ${missing.join(", ")}`);
      }
      for (const reason of match.reasons.slice(0, 3)) console.log(`    - ${reason}`);
    }
  });
}

function formatRate(rate: number | null): string {
  return rate === null ? "-" : `${(rate * 100).toFixed(1)}%`;
}

function formatScore(score: number | null): string {
  return score === null ? "-" : score.toFixed(1);
}

function printBucketTable(title: string, buckets: { key: string; applications: number; responded: number; terminal: number; responseRate: number | null; avgScore: number | null }[]): void {
  if (buckets.length === 0) return;
  console.log(`\n${title}:`);
  const keyWidth = Math.min(28, Math.max(...buckets.map((b) => b.key.length)));
  for (const bucket of buckets) {
    const key = bucket.key.length > keyWidth ? `${bucket.key.slice(0, keyWidth - 1)}…` : bucket.key;
    const apps = `${bucket.applications} app${bucket.applications === 1 ? "" : "s"}`;
    console.log(
      `  ${key.padEnd(keyWidth)}  ${apps.padStart(4)}` +
        ` · ${String(bucket.responded).padStart(2)} answered` +
        ` · ${formatRate(bucket.responseRate).padStart(6)}` +
        ` · avg ${formatScore(bucket.avgScore)}`,
    );
  }
}

async function cmdMatchInsights(flags: Flags): Promise<void> {
  const since = typeof flags.since === "string" ? flags.since : undefined;
  const minSamples = typeof flags["min-samples"] === "string" ? Number(flags["min-samples"]) : undefined;

  await withDb(async (sql) => {
    const { ensureDefaultUser } = await import("@jh/db");
    const userId = await ensureDefaultUser(sql);
    const { matchingInsights } = await import("@jh/matching");
    const insights = await matchingInsights(sql, { userId, since, minSamples });

    if (flags.json) {
      console.log(JSON.stringify(insights, null, 2));
      return;
    }

    const totals = insights.totals;
    console.log(`Matching insights${since ? ` (since ${since})` : ""}`);
    console.log(
      `  Applications  : ${totals.applications} (${totals.responded} answered, ` +
        `${totals.rejected} refused, ${totals.ghosted} ignored, ${totals.pending} pending)`,
    );
    console.log(
      `  Callback rate : ${formatRate(totals.callbackRate)}` +
        (totals.terminal > 0 ? ` (${totals.responded} of ${totals.terminal} answered)` : " (no answered application yet)"),
    );
    console.log(
      `  Match score   : avg ${formatScore(totals.avgScore)}` +
        ` (answered ${formatScore(totals.avgScoreResponded)}, refused ${formatScore(totals.avgScoreRejected)})`,
    );

    printBucketTable("By skill", insights.bySkill);
    printBucketTable("By seniority", insights.bySeniority);
    printBucketTable("By location", insights.byLocation);
    printBucketTable("By score band", insights.byScoreBand);
    printBucketTable("By channel", insights.byChannel);

    console.log("\nWeight proposal (advisory — the scoring weights were NOT changed):");
    if (insights.weights.proposed) {
      for (const component of Object.keys(insights.weights.proposed) as (keyof typeof insights.weights.proposed)[]) {
        const from = insights.weights.current[component];
        const to = insights.weights.proposed[component];
        console.log(`  ${component.padEnd(10)} ${from} -> ${to}`);
      }
      for (const line of insights.weights.rationale) console.log(`  · ${line}`);
    } else {
      console.log(`  ${insights.weights.note}`);
    }

    if (insights.notes.length > 0) {
      console.log("\nNotes:");
      for (const note of insights.notes) console.log(`  - ${note}`);
    }
  });
}

async function cmdMatch(flags: Flags, positional: string[]): Promise<void> {
  const sub = positional[0] ?? "";
  if (sub !== "insights") {
    console.error("Usage: bun run cli match insights");
    process.exit(1);
  }
  await cmdMatchInsights(flags);
}

async function cmdList(flags: Flags): Promise<void> {
  await withDb(async (sql) => {
    const limit = typeof flags.limit === "string" ? Number(flags.limit) : 20;
    const rows = await sql`
      SELECT j.title, c.name AS company, j.location, j.seniority, j.remote,
             j.posted_at, (SELECT string_agg(DISTINCT js.source, ',') FROM job_source js WHERE js.job_id = j.id) AS sources
      FROM job j LEFT JOIN company c ON c.id = j.company_id
      WHERE j.is_active
      ORDER BY j.first_seen_at DESC
      LIMIT ${limit}`;
    if (rows.length === 0) {
      console.log("no postings yet. Run: bun run cli ingest");
      return;
    }
    console.log(`${String(rows.length)} recent postings:\n`);
    for (const r of rows) {
      const flags = [r.seniority, r.remote ? "remote" : null].filter(Boolean).join(",");
      console.log(
        `• ${r.title}\n    ${r.company ?? "?"} — ${r.location ?? "?"}` +
          `${flags ? `  [${flags}]` : ""}  ⟨${r.sources}⟩`,
      );
    }
  });
}

async function cmdApply(flags: Flags, positional: string[]): Promise<void> {
  const jobIds = (typeof flags["job-ids"] === "string" ? flags["job-ids"] : "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
  const top = intFlag(flags, "top");

  // Bulk mode: record many applications in one command. No browser is opened.
  if (jobIds.length > 0 || top !== undefined) {
    await cmdApplyBulk(flags, jobIds, top);
    return;
  }

  const jobRef = positional[0] ?? (typeof flags.job === "string" ? flags.job : undefined);
  if (!jobRef) {
    console.error("Specify a posting: bun run cli apply <uuid|title fragment> --variant=<uuid> [--channel=url|email]");
    console.error("Or record many at once: bun run cli apply --top=10");
    process.exit(1);
  }
  const variantId = typeof flags.variant === "string" ? flags.variant : undefined;
  const channel = typeof flags.channel === "string" ? flags.channel : undefined;

  await withDb(async (sql) => {
    const { ensureDefaultUser } = await import("@jh/db");
    const userId = await ensureDefaultUser(sql);
    const { findJobForTailoring } = await import("@jh/db");
    const job = await findJobForTailoring(sql, jobRef);
    if (!job) {
      console.error(`Posting not found: ${jobRef}`);
      process.exitCode = 1;
      return;
    }
    const { createApplication } = await import("@jh/tracking");
    const { ensureMatchForJob, setMatchFeedback } = await import("@jh/matching");
    const match = await ensureMatchForJob(sql, userId, job.id).catch(() => null);
    const app = await createApplication(sql, {
      jobId: job.id,
      cvVariantId: variantId,
      channel,
      matchId: match?.matchId,
    });
    if (match) {
      await setMatchFeedback(sql, userId, job.id, "applied").catch(() => undefined);
    }
    console.log(`✔ Application created: ${app.applicationId}`);
    console.log(`  Posting: ${job.title} — ${job.company ?? "?"}`);
    console.log(`  Status: ${app.status}`);
    console.log(`  CV Variant: ${variantId ?? "none"}`);
    console.log(`  Match: ${match ? `${match.score}/100 (${match.matchId})` : "none"}`);
  });
}

async function cmdApplyBulk(
  flags: Flags,
  jobIds: string[],
  top: number | undefined,
): Promise<void> {
  const max = intFlag(flags, "max");
  const channel = typeof flags.channel === "string" ? flags.channel : undefined;

  await withDb(async (sql) => {
    const { ensureDefaultUser } = await import("@jh/db");
    const { applyMany } = await import("@jh/apply");
    const userId = await ensureDefaultUser(sql);

    const result = await applyMany(sql, {
      userId,
      jobIds: jobIds.length > 0 ? jobIds : undefined,
      top,
      query: typeof flags.query === "string" ? flags.query : undefined,
      limit: max,
      channel,
    });

    for (const warning of result.warnings) {
      console.log(`  ! ${warning}`);
    }

    for (const item of result.items) {
      const mark = match(item.status)
        .with("created", () => "✔")
        .with("existing", () => "•")
        .with("failed", () => "✘")
        .exhaustive();
      const details = item.status === "failed"
        ? item.reason ?? "-"
        : [
            item.cvVariantId ? `variant ${item.cvVariantId.slice(0, 8)}` : "no tailored CV",
            item.matchScore !== null ? `match ${item.matchScore}` : null,
            item.reason,
          ]
            .filter(Boolean)
            .join(" · ");
      console.log(
        `${mark} ${item.title ?? item.jobId}${item.company ? ` — ${item.company}` : ""} · ${details}`,
      );
    }

    console.log(
      `\n${result.attempted} attempted · ${result.created} recorded · ` +
      `${result.existing} already existed · ${result.failed} failed` +
      (result.dropped > 0 ? ` · ${result.dropped} not attempted` : ""),
    );
    console.log("No form was filled and nothing was submitted. Prepare a form with: bun run cli autofill --job=<uuid>");
    if (result.failed > 0) process.exitCode = 1;
  });
}

async function cmdTrack(flags: Flags, positional: string[]): Promise<void> {
  const sub = positional[0];
  if (sub === "list") {
    await withDb(async (sql) => {
      const status = typeof flags.status === "string" ? flags.status.split(",").map((s) => s.trim()) : undefined;
      const limit = typeof flags.limit === "string" ? Number(flags.limit) : 20;
      const { listApplications } = await import("@jh/tracking");
      const apps = await listApplications(sql, { status, limit });
      if (apps.length === 0) {
        console.log("No applications.");
        return;
      }
      console.log(`${apps.length} applications:\\n`);
      for (const a of apps) {
        console.log(`• ${a.applicationId}  [${a.status}]  job: ${a.jobId}  updated: ${a.updatedAt.slice(0, 16).replace("T", " ")}`);
      }
    });
    return;
  }

  // track <job> — show single application
  const jobRef = positional[0] ?? (typeof flags.job === "string" ? flags.job : undefined);
  if (!jobRef) {
    console.error("Specify a posting: bun run cli track <uuid|title fragment>");
    process.exit(1);
  }

  await withDb(async (sql) => {
    const { findJobForTailoring } = await import("@jh/db");
    const job = await findJobForTailoring(sql, jobRef);
    if (!job) {
      console.error(`Posting not found: ${jobRef}`);
      process.exitCode = 1;
      return;
    }
    const { getApplicationByJob } = await import("@jh/tracking");
    const app = await getApplicationByJob(sql, job.id);
    if (!app) {
      console.log(`No application for: ${job.title}`);
      return;
    }
    const { getOutcomeEvents } = await import("@jh/tracking");
    const events = await getOutcomeEvents(sql, app.applicationId);
    console.log(`Application: ${app.applicationId}`);
    console.log(`Posting: ${job.title} — ${job.company ?? "?"}`);
    console.log(`Status: ${app.status}`);
    console.log(`Created: ${app.updatedAt.slice(0, 16).replace("T", " ")}`);
    if (app.appliedAt) console.log(`Applied: ${app.appliedAt.slice(0, 16).replace("T", " ")}  (channel: ${app.channel ?? "-"})`);
    if (app.cvVariantId) console.log(`CV Variant: ${app.cvVariantId}`);
    console.log("\\nOutcome events:");
    for (const e of events) {
      console.log(`  ${e.at.slice(0, 16).replace("T", " ")}  ${e.kind.toUpperCase()}`);
    }
    if (events.length === 0) console.log("  (none)");
  });
}

async function cmdFollowup(): Promise<void> {
  await withDb(async (sql) => {
    const { getStaleApplications } = await import("@jh/tracking");
    const stale = await getStaleApplications(sql, 7);
    if (stale.length === 0) {
      console.log("No applications need follow-up (>7 days).");
      return;
    }
    console.log(`${stale.length} applications need follow-up (>7 days applied):\\n`);
    for (const a of stale) {
      const { findJobForTailoring } = await import("@jh/db");
      const job = await findJobForTailoring(sql, a.jobId);
      const days = Math.floor((Date.now() - new Date(a.appliedAt!).getTime()) / 86400000);
      console.log(`• ${a.applicationId}  [${a.status}]  ${job?.title ?? a.jobId}  applied H-${days}`);
    }
  });
}

async function cmdOutcome(flags: Flags, positional: string[]): Promise<void> {
  const jobRef = positional[0];
  const kind = positional[1];
  if (!jobRef || !kind) {
    console.error("Usage: bun run cli outcome <job> <kind>  — kind: applied|replied|interview|offer|rejected|ghosted");
    process.exit(1);
  }
  const validKinds = ["applied", "replied", "interview", "offer", "rejected", "ghosted"] as const;
  type OutcomeKind = (typeof validKinds)[number];
  if (!validKinds.includes(kind as OutcomeKind)) {
    console.error(`Invalid kind: ${kind}. Choose: ${validKinds.join(", ")}`);
    process.exit(1);
  }
  const outcomeKind = kind as OutcomeKind;

  await withDb(async (sql) => {
    const { findJobForTailoring } = await import("@jh/db");
    const job = await findJobForTailoring(sql, jobRef);
    if (!job) {
      console.error(`Posting not found: ${jobRef}`);
      process.exitCode = 1;
      return;
    }
    const { getApplicationByJob, addOutcomeEvent } = await import("@jh/tracking");
    const app = await getApplicationByJob(sql, job.id);
    if (!app) {
      console.error("No application for this posting. Run 'apply' first.");
      process.exitCode = 1;
      return;
    }
    const event = await addOutcomeEvent(sql, { applicationId: app.applicationId, kind: outcomeKind });
    console.log(`✔ Outcome recorded: ${event.kind.toUpperCase()} @ ${event.at.slice(0, 16).replace("T", " ")}`);

    // Update application status if applied/replied/interview/offer/rejected
    if (outcomeKind !== "ghosted") {
      const { updateApplication } = await import("@jh/tracking");
      await updateApplication(sql, app.applicationId, { status: outcomeKind });
      console.log(`  Application status → ${outcomeKind}`);
    }
  });
}

async function cmdFeedback(
  flags: Flags,
  positional: string[],
  feedback: "dismissed" | "saved",
): Promise<void> {
  const jobRef = positional[0] ?? (typeof flags.job === "string" ? flags.job : undefined);
  if (!jobRef) {
    console.error(`Specify a posting: bun run cli ${feedback === "dismissed" ? "dismiss" : "save"} <uuid|title fragment>`);
    process.exit(1);
  }

  await withDb(async (sql) => {
    const { ensureDefaultUser, findJobForTailoring } = await import("@jh/db");
    const { setMatchFeedback } = await import("@jh/matching");
    const userId = await ensureDefaultUser(sql);
    const job = await findJobForTailoring(sql, jobRef);
    if (!job) {
      console.error(`Posting not found: ${jobRef}`);
      process.exitCode = 1;
      return;
    }
    const match = await setMatchFeedback(sql, userId, job.id, feedback);
    console.log(`✔ Match ${feedback}: ${job.title} — ${match.score}/100`);
    console.log(`  match_id: ${match.matchId}`);
  });
}

async function cmdSourcesHealth(): Promise<void> {
  await withDb(async (sql) => {
    const health = await sourceHealth(sql);
    if (health.length === 0) {
      console.log("no ingest history yet. Run: bun run cli ingest");
      return;
    }
    console.log("SOURCE           STATUS     RECORD   RUN(7d)  FAILS  LAST RUN");
    for (const h of health) {
      console.log(
        `${h.source.padEnd(16)} ${h.lastStatus.padEnd(10)} ${String(h.records).padStart(6)}   ` +
          `${String(h.runs7d).padStart(6)}  ${String(h.failures7d).padStart(5)}  ${h.lastRunAt.slice(0, 16).replace("T", " ")}`,
      );
    }
    const unhealthy = health.filter((h) => h.lastStatus !== "ok");
    if (unhealthy.length > 0) {
      console.log(`\n⚠ ${unhealthy.length} unhealthy sources: ${unhealthy.map((h) => h.source).join(", ")}`);
      process.exitCode = 2;
    }
  });
}

/** Every host that appears in job_source, with how many postings point at it. */
async function hostRows(sql: Sql): Promise<HostRow[]> {
  const rows = await sql`
    SELECT host, count(*)::int AS jobs
    FROM (
      SELECT regexp_replace(
               lower(substring(url from '^[a-zA-Z][a-zA-Z0-9+.-]*://([^/:?#]+)')),
               '^www\\.', ''
             ) AS host
      FROM job_source
      WHERE url IS NOT NULL
    ) AS hosts
    WHERE host IS NOT NULL AND host <> ''
    GROUP BY host
    ORDER BY jobs DESC`;
  return rows.map((row) => ({ host: row.host as string, jobs: Number(row.jobs) }));
}

/** Interactive multi-select: numbers toggle, Enter saves. */
async function pickBlocked(rows: HostRow[], blocked: string[]): Promise<string[]> {
  if (!process.stdin.isTTY) {
    console.error("--pick needs a terminal. Use --add=domain1,domain2 instead.");
    process.exit(1);
  }

  const list = buildPickList(rows, blocked);
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  let current = [...blocked];
  try {
    for (;;) {
      console.log("");
      list.forEach((row, index) => {
        console.log(formatHostLine(row, index + 1, isHostBlocked(row.host, current)));
      });
      // Ctrl+D ends the input: save what is on the screen instead of throwing.
      let answer: string;
      try {
        answer = (await rl.question("\nNumbers to toggle (1,3-5) — Enter to save: ")).trim();
      } catch {
        return [...current].sort();
      }
      if (!answer) return [...current].sort();

      const picks = parseSelection(answer, list.length);
      if (picks.length === 0) {
        console.log(`No number between 1 and ${list.length}.`);
        continue;
      }
      current = toggleHosts(current, list.map((row) => row.host), picks);
    }
  } finally {
    rl.close();
  }
}

async function cmdBlocked(flags: Flags): Promise<void> {
  const domainsOf = (value: string | boolean | undefined): string[] =>
    typeof value === "string"
      ? value.split(",").map((entry) => entry.trim()).filter(Boolean)
      : [];

  await withDb(async (sql) => {
    const userId = await ensureDefaultUser(sql);
    let blocked = (await getUserSettings(sql, userId)).blockedDomains;

    const set = typeof flags.set === "string" ? domainsOf(flags.set) : undefined;
    const add = domainsOf(flags.add);
    const remove = domainsOf(flags.remove);

    if (set !== undefined || add.length > 0 || remove.length > 0) {
      const next = new Set<string>();
      for (const entry of [...(set ?? blocked), ...add]) {
        const domain = normalizeDomain(entry);
        if (domain) next.add(domain);
        else console.error(`skipped (not a domain): ${entry}`);
      }
      for (const entry of remove) {
        const domain = normalizeDomain(entry);
        if (domain) next.delete(domain);
      }
      blocked = [...next].sort();
      await saveUserSettings(sql, userId, { blockedDomains: blocked });
    }

    const rows = await hostRows(sql);

    if (flags.pick === true) {
      const picked = await pickBlocked(rows, blocked);
      if (picked.join(",") !== blocked.join(",")) {
        blocked = picked;
        await saveUserSettings(sql, userId, { blockedDomains: blocked });
      }
    }

    if (flags.json === true) {
      console.log(JSON.stringify({ blockedDomains: blocked }, null, 2));
      return;
    }

    const hidden = (domain: string) =>
      rows.filter((row) => isHostBlocked(row.host, [domain])).reduce((sum, row) => sum + row.jobs, 0);

    console.log(`Blocked portals (${blocked.length}):`);
    if (blocked.length === 0) console.log("  (nothing is blocked)");
    for (const domain of blocked) {
      const count = hidden(domain);
      console.log(
        `  • ${domain.padEnd(32)} ${String(count).padStart(5)} posting${count === 1 ? "" : "s"} hidden`,
      );
    }
    console.log("");
    console.log("  add:    bun run cli blocked --add=lemon.io,toptal.com");
    console.log("  remove: bun run cli blocked --remove=remotive.com");
    console.log("  pick:   bun run cli blocked --pick");
  });
}

async function cmdSources(positional: string[]): Promise<void> {
  const sub = positional[0];
  if (sub === "health") {
    await cmdSourcesHealth();
    return;
  }
  // Default: show current sources config
  await withDb(async (sql) => {
    const health = await sourceHealth(sql);
    if (health.length === 0) {
      console.log("no ingest history yet. Run: bun run cli ingest");
      return;
    }
    console.log("SOURCE           STATUS     RECORD   RUN(7d)  FAILS  LAST RUN");
    for (const h of health) {
      console.log(
        `${h.source.padEnd(16)} ${h.lastStatus.padEnd(10)} ${String(h.records).padStart(6)}   ` +
          `${String(h.runs7d).padStart(6)}  ${String(h.failures7d).padStart(5)}  ${h.lastRunAt.slice(0, 16).replace("T", " ")}`,
      );
    }
    const unhealthy = health.filter((h) => h.lastStatus !== "ok");
    if (unhealthy.length > 0) {
      console.log(`\n⚠ ${unhealthy.length} unhealthy sources: ${unhealthy.map((h) => h.source).join(", ")}`);
      process.exitCode = 2;
    }
  });
}

async function cmdStats(): Promise<void> {
  await withDb(async (sql) => {
    const [jobs, sources] = await Promise.all([countJobs(sql), countSources(sql)]);
    const bySource = await sql`
      SELECT source, count(*)::int AS n FROM job_source GROUP BY source ORDER BY n DESC`;
    const bySeniority = await sql`
      SELECT COALESCE(seniority, '(none)') AS s, count(*)::int AS n
      FROM job GROUP BY s ORDER BY n DESC`;
    console.log(`Total unique jobs: ${fmtNum(jobs)}`);
    console.log(`Active sources  : ${sources}\n`);
    console.log("By source:");
    for (const r of bySource) console.log(`  ${String(r.source).padEnd(18)} ${fmtNum(Number(r.n))}`);
    console.log("\nBy seniority:");
    for (const r of bySeniority) console.log(`  ${String(r.s).padEnd(18)} ${fmtNum(Number(r.n))}`);
  });
}

async function cmdMvp(flags: Flags): Promise<void> {
  const since = typeof flags.since === "string" ? flags.since : undefined;
  const pilotPath = typeof flags.pilot === "string" ? flags.pilot : undefined;
  const evalPath = typeof flags.eval === "string" ? flags.eval : undefined;

  await withDb(async (sql) => {
    const userId = (await findUserByEmail(sql)) ?? undefined;
    const card = await loadMvpScorecard(sql, { userId, since, pilotPath, evalPath });
    if (flags.json === true) {
      console.log(JSON.stringify(card, null, 2));
      return;
    }
    console.log(formatMvpScorecard(card));
  });
}

async function cmdPii(flags: Flags): Promise<void> {
  const encrypt = flags.encrypt === true;
  const initKey = flags["init-key"] === true;
  const rotate = flags.rotate === true;

  if (initKey) {
    await cmdPiiInitKey();
    return;
  }

  const path = keyFilePath();
  const { key, source } = await resolveKey();

  await withDb(async (sql) => {
    if (!encrypt && !rotate) {
      const [masters, variants, facts, cache] = await Promise.all([
        sql`SELECT count(*)::int AS n FROM master_cv`,
        sql`SELECT count(*)::int AS n FROM cv_variant`,
        sql`SELECT count(*)::int AS n FROM cv_fact`,
        sql`SELECT count(*)::int AS n FROM llm_cache`,
      ]);
      console.log("PII ENCRYPTION");
      console.log(`  key file        : ${path} (${source === "file" ? "in use" : "not used"})`);
      console.log(`  key configured  : ${key ? "yes" : "no"}`);
      console.log(`  master_cv rows  : ${masters[0]!.n}`);
      console.log(`  cv_variant rows : ${variants[0]!.n}`);
      console.log(`  cv_fact rows    : ${facts[0]!.n}`);
      console.log(`  llm_cache rows  : ${cache[0]!.n}`);
      if (!key) {
        console.log("  No key: payloads are stored in the clear.");
        console.log("  Create a key with: bun run cli pii --init-key");
      }
      return;
    }

    // A key that only lives in the environment is lost with the shell, and
    // every row encrypted with it becomes unreadable. So encryption and
    // rotation require a key file.
    if (source !== "file") {
      console.error(
        `No key file at ${path}. Encryption needs a key that survives a restart.`,
      );
      console.error("Create one with: bun run cli pii --init-key");
      process.exitCode = 1;
      return;
    }

    if (rotate) {
      await cmdPiiRotate(sql, key!, path);
      return;
    }

    // Encrypt the rows that are still in the clear.
    const masters = await sql`
      SELECT id, data FROM master_cv WHERE NOT (data #>> '{}' LIKE 'v1.%')`;
    for (const row of masters) {
      const data = await decodePiiPayload(row.data);
      await sql`
        UPDATE master_cv SET data = ${sql.json((await encodePiiPayload(data)) as JsonValue)}
        WHERE id = ${row.id}`;
    }

    const variants = await sql`
      SELECT id, data FROM cv_variant WHERE NOT (data #>> '{}' LIKE 'v1.%')`;
    for (const row of variants) {
      const data = await decodePiiPayload(row.data);
      await sql`
        UPDATE cv_variant SET data = ${sql.json((await encodePiiPayload(data)) as JsonValue)}
        WHERE id = ${row.id}`;
    }

    const factRows = await sql`
      SELECT id, text FROM cv_fact WHERE text NOT LIKE 'v1.%'`;
    for (const row of factRows) {
      await sql`UPDATE cv_fact SET text = ${await encodePiiText(String(row.text))} WHERE id = ${row.id}`;
    }

    const cacheRows = await sql`
      SELECT key, response FROM llm_cache WHERE NOT (response #>> '{}' LIKE 'v1.%')`;
    for (const row of cacheRows) {
      const response = await decodePiiPayload(row.response);
      await sql`
        UPDATE llm_cache SET response = ${sql.json((await encodePiiPayload(response)) as JsonValue)}
        WHERE key = ${row.key}`;
    }

    console.log(
      `✔ Encrypted ${masters.length} master CV rows, ${variants.length} variants, ` +
        `${factRows.length} facts, ${cacheRows.length} LLM cache rows.`,
    );
    console.log("  Restart the API and the worker so they pick up the key.");
  });
}

/** Creates the key file the deployment encrypts with. */
async function cmdPiiInitKey(): Promise<void> {
  const path = keyFilePath();
  const existing = await readKeyFile(path);
  if (existing) {
    console.error(
      `A key already exists at ${path}. Rotating it makes every encrypted row unreadable,`,
    );
    console.error("so it needs the current key: bun run cli pii --rotate");
    process.exitCode = 1;
    return;
  }
  const key = generateKey();
  await writeKeyFile(path, key);
  console.log(`✔ Created ${path} (owner-only permissions).`);
  console.log("  Back this file up together with the database: without it the CV data");
  console.log("  in the database cannot be read.");
  console.log("  Then encrypt the rows with: bun run cli pii --encrypt");
}

/**
 * Re-encrypts every row with a new key.
 *
 * The old key is needed to read the rows, so the new key is only written to
 * the key file after every row was re-encrypted.
 */
async function cmdPiiRotate(sql: Sql, oldKey: Buffer, path: string): Promise<void> {
  const newKey = generateKeyBytes();

  const masters = await sql`SELECT id, data FROM master_cv`;
  for (const row of masters) {
    const data = await decodePiiPayload(row.data);
    await sql`
      UPDATE master_cv SET data = ${sql.json(encodePiiPayloadWith(data, newKey) as JsonValue)}
      WHERE id = ${row.id}`;
  }

  const variants = await sql`SELECT id, data FROM cv_variant`;
  for (const row of variants) {
    const data = await decodePiiPayload(row.data);
    await sql`
      UPDATE cv_variant SET data = ${sql.json(encodePiiPayloadWith(data, newKey) as JsonValue)}
      WHERE id = ${row.id}`;
  }

  const facts = await sql`SELECT id, text FROM cv_fact`;
  for (const row of facts) {
    await sql`UPDATE cv_fact SET text = ${encodePiiTextWith(String(row.text), newKey)} WHERE id = ${row.id}`;
  }

  const cache = await sql`SELECT key, response FROM llm_cache`;
  for (const row of cache) {
    const response = await decodePiiPayload(row.response);
    await sql`
      UPDATE llm_cache SET response = ${sql.json(encodePiiPayloadWith(response, newKey) as JsonValue)}
      WHERE key = ${row.key}`;
  }

  await writeKeyFile(path, newKey.toString("hex"));
  console.log(
    `✔ Rotated the key: ${masters.length} master CV rows, ${variants.length} variants, ` +
      `${facts.length} facts and ${cache.length} LLM cache rows were re-encrypted.`,
  );
  console.log(`  The new key is in ${path}. The old key is gone.`);
  console.log("  Restart the API and the worker so they pick up the new key.");
}

async function cmdLlm(flags: Flags): Promise<void> {
  const enable = flags.enable === true;
  const disable = flags.disable === true;

  await withDb(async (sql) => {
    const userId = await ensureDefaultUser(sql);
    if (enable || disable) {
      const settings = await saveUserSettings(sql, userId, { llmEnabled: enable });
      console.log(
        settings.llmEnabled
          ? "✔ Opt-in enabled: CV content may be sent to the LLM provider."
          : "✔ Opt-in disabled: the deterministic path is used, nothing leaves this machine.",
      );
      return;
    }

    const settings = await getUserSettings(sql, userId);
    console.log("LLM OPT-IN");
    console.log(`  user opt-in      : ${settings.llmEnabled ? "yes" : "no"}`);
    console.log(`  env LLM_OPT_IN   : ${process.env.LLM_OPT_IN === "1" ? "1 (forced on)" : "not set"}`);
    console.log(`  provider / model : ${settings.llm.provider || "(env)"} / ${settings.llm.model || "(env)"}`);
    console.log(
      `  effective        : ${llmUseAllowed(settings.llmEnabled) ? "LLM may be used" : "deterministic only"}`,
    );
    if (!llmUseAllowed(settings.llmEnabled)) {
      console.log("  Enable it with: bun run cli llm --enable");
    }
  });
}

async function cmdAutofill(flags: Flags, positional: string[]): Promise<void> {
  const dryRun = flags["dry-run"] === true;
  const output = flagString(flags, "output") ?? "./var/artifacts/autofill-review.png";
  // Extra hosts are opt-in per run (handy for a local test form). The ATS
  // allowlist is the default and always applies.
  const extraHosts = typeof flags["allow-host"] === "string"
    ? flags["allow-host"].split(",").map((h) => h.trim()).filter(Boolean)
    : [];
  const allowedHosts = [...ALLOWED_HOSTS, ...extraHosts];

  // `--job` prepares the form of a recorded application.
  const jobRef = typeof flags.job === "string" ? flags.job : undefined;
  if (jobRef) {
    await cmdAutofillJob(flags, jobRef, { dryRun, allowedHosts });
    return;
  }

  const url = positional[0];
  if (!url) {
    console.error("Specify the application form URL: bun run cli autofill <url>");
    console.error("Or prepare a recorded application: bun run cli autofill --job=<uuid>");
    process.exit(1);
  }

  const sql = await connectDb();
  try {
    const userId = await ensureDefaultUser(sql);
    const master = await currentMasterCv(sql, userId);
    const settings = await getUserSettings(sql, userId);
    const answers = parseAnswers(settings.answers);
    const values = buildFieldValues(master?.data as never, answers);

    const report = await fillApplicationForm({
      url,
      values,
      screenshotPath: output,
      dryRun,
      allowedHosts,
    });

    console.log(`Form   : ${report.url}`);
    console.log(`Result : ${report.summary}`);
    if (report.filled.length > 0) {
      console.log("Filled :");
      for (const text of report.filled) console.log(`  + ${text}`);
    }
    if (report.unknown.length > 0) {
      console.log("Unknown fields (left empty, review them yourself):");
      for (const text of report.unknown) console.log(`  ? ${text}`);
    }
    if (report.submitControls.length > 0) {
      console.log("Submit controls (never clicked):");
      for (const text of report.submitControls) console.log(`  - ${text}`);
    }
    console.log(`Review the screenshot: ${report.screenshotPath}`);
    console.log("The form was NOT submitted — review it and submit yourself.");
  } finally {
    await sql.end({ timeout: 5 });
  }
}

/**
 * Prepares the ATS form of a recorded application: the posting is looked up,
 * the application is created when it does not exist yet, the form is filled
 * and the run stops at the review page.
 */
async function cmdAutofillJob(
  flags: Flags,
  jobRef: string,
  options: { dryRun: boolean; allowedHosts: string[] },
): Promise<void> {
  const outputDir = flagString(flags, "output-dir") ?? "./var/artifacts";

  await withDb(async (sql) => {
    const { ensureDefaultUser, findJobForTailoring } = await import("@jh/db");
    const { getApplication } = await import("@jh/tracking");
    const { prepareApplication } = await import("@jh/apply");
    const userId = await ensureDefaultUser(sql);

    // The reference may be an application id or a posting id.
    const application = await getApplication(sql, jobRef).catch(() => null);
    const job = application ? null : await findJobForTailoring(sql, jobRef);
    if (!application && !job) {
      console.error(`Posting or application not found: ${jobRef}`);
      process.exitCode = 1;
      return;
    }

    const result = await prepareApplication(sql, {
      userId,
      applicationId: application?.applicationId,
      jobId: job?.id,
      dryRun: options.dryRun,
      outputDir,
      allowedHosts: options.allowedHosts,
    });

    if (result.status !== "prepared") {
      console.error(`✘ The form was not filled (${result.status}): ${result.reason ?? "unknown error"}`);
      console.error("Nothing was submitted. Open the posting and fill the form by hand.");
      process.exitCode = 1;
      return;
    }

    console.log(`✔ Application ${result.applicationId} prepared for ${result.title ?? job?.title ?? "the posting"}`);
    console.log(`  Form   : ${result.formUrl}`);
    console.log(`  Result : ${result.summary}`);
    if (result.filled.length > 0) {
      console.log("  Filled :");
      for (const text of result.filled) console.log(`    + ${text}`);
    }
    if (result.skipped.length > 0) {
      console.log("  Left empty:");
      for (const text of result.skipped) console.log(`    - ${text}`);
    }
    if (result.unknown.length > 0) {
      console.log("  Unknown fields (left empty, review them yourself):");
      for (const text of result.unknown) console.log(`    ? ${text}`);
    }
    if (result.submitControls.length > 0) {
      console.log("  Submit controls (never clicked):");
      for (const text of result.submitControls) console.log(`    - ${text}`);
    }
    console.log(`  Review the screenshot: ${result.screenshotPath}`);
    console.log("  The form was NOT submitted — review it and submit yourself.");
  });
}

/**
 * Sends applications (JH-086).
 *
 * The command refuses to run without `--yes`: a typo in a batch must not cost
 * ten applications. `--dry-run` is how you look first.
 */
async function cmdSubmit(flags: Flags, positional: string[]): Promise<void> {
  const dryRun = flags["dry-run"] === true;
  const yes = flags.yes === true || flags.y === true;

  if (!yes && !dryRun) {
    console.error("Refusing to submit without --yes.");
    console.error("Look first with: bun run cli submit --job=<uuid> --dry-run");
    process.exitCode = 1;
    return;
  }

  const refs = [
    ...(typeof flags.job === "string" ? [flags.job] : []),
    ...(typeof flags["job-ids"] === "string" ? flags["job-ids"].split(",") : []),
    ...positional,
  ]
    .map((ref) => ref.trim())
    .filter(Boolean);

  if (refs.length === 0) {
    console.error("Specify what to send: bun run cli submit --job=<uuid> --yes");
    console.error("Or several at once: bun run cli submit --job-ids=<a>,<b> --yes");
    process.exitCode = 1;
    return;
  }

  const timeoutFlag = flagString(flags, "timeout");
  const confirmationTimeoutMs = timeoutFlag ? Number(timeoutFlag) : undefined;
  const outputDir = flagString(flags, "output-dir");

  await withDb(async (sql) => {
    const { ensureDefaultUser, findJobForTailoring } = await import("@jh/db");
    const { getApplication } = await import("@jh/tracking");
    const { submitApplication, MAX_SUBMITS_PER_RUN } = await import("@jh/apply");
    const userId = await ensureDefaultUser(sql);

    if (refs.length > MAX_SUBMITS_PER_RUN) {
      console.error(
        `Too many at once: ${refs.length}. One run sends at most ${MAX_SUBMITS_PER_RUN}.`,
      );
      process.exitCode = 1;
      return;
    }

    let failed = 0;
    for (const ref of refs) {
      // The reference may be an application id or a posting id.
      const application = await getApplication(sql, ref).catch(() => null);
      const job = application ? null : await findJobForTailoring(sql, ref);
      if (!application && !job) {
        console.error(`✘ Posting or application not found: ${ref}`);
        failed += 1;
        continue;
      }

      const result = await submitApplication(sql, {
        userId,
        applicationId: application?.applicationId,
        jobId: job?.id,
        confirm: yes,
        dryRun,
        confirmationTimeoutMs,
        outputDir,
      });

      const label = result.title ?? job?.title ?? ref;
      const company = result.company ? ` at ${result.company}` : "";
      if (result.submitted) {
        console.log(`✔ Sent: ${label}${company}`);
        if (result.confirmationText) {
          console.log(`  Confirmation: "${result.confirmationText.slice(0, 160)}"`);
        }
        if (result.confirmationPath) console.log(`  Screenshot  : ${result.confirmationPath}`);
        continue;
      }
      if (result.status === "dry-run") {
        console.log(
          `• Would send: ${label}${company} (${result.filled.length} fields, ${result.uploaded.length} file)`,
        );
        continue;
      }
      failed += 1;
      console.error(`✘ Not sent (${result.status}): ${result.reason ?? "no reason given"}`);
      if (result.requiredMissing.length > 0) {
        console.error(`  Missing     : ${result.requiredMissing.join(", ")}`);
      }
      if (result.blockers.length > 0) {
        console.error(`  Blocked by  : ${result.blockers.join(", ")}`);
      }
    }

    if (failed > 0) process.exitCode = 1;
  });
}

async function cmdAnswers(flags: Flags): Promise<void> {
  const jsonPath = flagString(flags, "json");
  await withDb(async (sql) => {
    const userId = await ensureDefaultUser(sql);

    if (jsonPath) {
      if (!(await Bun.file(jsonPath).exists())) {
        console.error(`File not found: ${jsonPath}`);
        process.exit(1);
      }
      const raw = await Bun.file(jsonPath).json().catch(() => null);
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
        console.error("--json must contain an answers object.");
        process.exit(1);
      }
      const answers = parseAnswers(raw);
      await saveUserSettings(sql, userId, { answers });
      console.log("✔ Answers saved:");
      for (const [key, value] of Object.entries(answers)) {
        if (value === "" || value === null) continue;
        console.log(`  ${key.padEnd(20)} ${String(value)}`);
      }
      return;
    }

    const settings = await getUserSettings(sql, userId);
    const answers = parseAnswers(settings.answers);
    console.log("APPLICATION ANSWERS");
    for (const [key, value] of Object.entries(answers)) {
      const empty = value === "" || value === null;
      console.log(`  ${key.padEnd(20)} ${empty ? "(empty)" : String(value)}`);
    }
  });
}

async function cmdPlaybookSeed(): Promise<void> {
  await withDb(async (sql) => {
    for (const playbook of TAXONOMY_PLAYBOOKS) {
      await saveRolePlaybook(sql, playbook);
    }
    console.log(`✔ Seeded ${TAXONOMY_PLAYBOOKS.length} taxonomy playbooks:`);
    for (const playbook of TAXONOMY_PLAYBOOKS) {
      console.log(`  ${playbook.roleFamily.padEnd(14)} ${playbook.keywords.length} keywords (${playbookSourceLabel(playbook)})`);
    }
  });
}

async function cmdPlaybookList(): Promise<void> {
  await withDb(async (sql) => {
    const playbooks = await listRolePlaybooks(sql);
    if (playbooks.length === 0) {
      console.log("No playbooks stored yet. Run: bun run cli playbook seed");
      return;
    }
    console.log("ROLE FAMILY     KEYWORDS  SOURCE");
    for (const playbook of playbooks) {
      console.log(formatPlaybookSummary(playbook));
    }
  });
}

async function cmdPlaybookShow(roleFamily: string): Promise<void> {
  await withDb(async (sql) => {
    const playbook = await getRolePlaybook(sql, roleFamily);
    if (!playbook) {
      const known = (await listRolePlaybooks(sql)).map((p) => p.roleFamily);
      console.error(`Unknown role family: ${roleFamily}`);
      if (known.length > 0) console.error(`Known roles: ${known.join(", ")}`);
      console.error("Seed the playbooks first: bun run cli playbook seed");
      process.exitCode = 1;
      return;
    }
    console.log(formatPlaybook(playbook));
  });
}

async function cmdPlaybook(sub: string, positional: string[]): Promise<void> {
  if (sub === "seed") {
    await cmdPlaybookSeed();
    return;
  }
  if (sub === "list") {
    await cmdPlaybookList();
    return;
  }
  const role = sub || positional[0];
  if (!role) {
    console.error("Specify a role family: bun run cli playbook <role> | list | seed");
    process.exit(1);
  }
  await cmdPlaybookShow(role);
}

// ============ DATA & PRIVACY (JH-048) ============

async function cmdData(sub: string, flags: Flags): Promise<void> {
  switch (sub) {
    case "policy":
      cmdDataPolicy();
      return;
    case "export":
      await cmdDataExport(flags);
      return;
    case "delete":
      await cmdDataDelete(flags);
      return;
    case "purge":
      await cmdDataPurge(flags);
      return;
    default:
      console.error(`Unknown data command: ${sub || "(none)"}`);
      console.error("Usage: bun run cli data policy|export|delete|purge");
      process.exit(1);
  }
}

/** Show how long every table is kept, and why. */
function cmdDataPolicy(): void {
  console.log("DATA RETENTION POLICY");
  console.log("");
  for (const rule of RETENTION_POLICY) {
    const ttl = rule.ttlDays === null ? "on request" : `${rule.ttlDays} days`;
    const kind = rule.personal ? "personal" : "operational";
    console.log(`  ${rule.table}  (${ttl}, ${kind})`);
    console.log(`    ${rule.purpose}`);
    console.log(`    ${rule.reason}`);
  }
  console.log("");
  console.log("  Personal data is only removed when you ask for it:");
  console.log("    bun run cli data delete --yes");
  console.log("  Operational data expires on its own:");
  console.log("    bun run cli data purge --apply");
}

/** Export everything the database holds about the user. */
async function cmdDataExport(flags: Flags): Promise<void> {
  const output = flagString(flags, "output");
  await withDb(async (sql) => {
    const userId = await ensureDefaultUser(sql);
    const data = await exportUserData(sql, userId);
    const json = JSON.stringify(data, null, 2);
    if (output) {
      await Bun.write(output, `${json}\n`);
      console.log(`✔ Wrote your data to ${output}`);
      console.log(
        `  ${data.masterCvs.length} master CV(s), ${data.facts.length} fact(s), ` +
          `${data.variants.length} variant(s), ${data.matches.length} match(es), ` +
          `${data.applications.length} application(s), ${data.outcomes.length} outcome event(s).`,
      );
      return;
    }
    console.log(json);
  });
}

/** Remove the personal data of the user. */
async function cmdDataDelete(flags: Flags): Promise<void> {
  if (flags.yes !== true) {
    console.error("This removes your personal data and cannot be undone.");
    console.error("Run it again with --yes to confirm.");
    process.exit(1);
  }
  const account = flags.account === true;

  await withDb(async (sql) => {
    const userId = await ensureDefaultUser(sql);
    const result = await deleteUserData(sql, userId, { account });
    console.log(
      `✔ Removed ${account ? "your data and your account" : "your personal data"}.`,
    );
    for (const [table, count] of Object.entries(result.tables)) {
      if (count > 0) console.log(`  ${table}: ${count}`);
    }
    if (!account) {
      console.log("  The account is still there. Add --account to remove it too.");
    }
  });
}

/** Remove the data that is past its retention TTL. */
async function cmdDataPurge(flags: Flags): Promise<void> {
  const apply = flags.apply === true;
  const days = intFlag(flags, "days");

  await withDb(async (sql) => {
    const result = await purgeExpiredData(sql, { dryRun: !apply, days });
    console.log(
      apply ? "PURGE" : "PURGE (dry run — add --apply to delete)",
    );
    for (const step of result.steps) {
      console.log(
        `  ${step.table.padEnd(16)} ${String(step.deleted).padStart(6)}  ${step.what}`,
      );
    }
    console.log(`  ${"total".padEnd(16)} ${String(result.total).padStart(6)}`);
    if (!apply && result.total > 0) {
      console.log("");
      console.log("  Nothing was deleted. Run it again with --apply.");
    }
  });
}

const { command, flags, positional } = parseArgs(process.argv.slice(2));

try {
  switch (command) {
    case "migrate": await cmdMigrate(); break;
    case "cv": await cmdCv(positional[0] ?? "", flags, positional.slice(1)); break;
    case "tailor": await cmdTailor(flags, positional); break;
    case "render": await cmdRender(flags, positional); break;
    case "search": await cmdSearch(flags, positional); break;
    case "shortlist": await cmdShortlist(flags, positional); break;
    case "match": await cmdMatch(flags, positional); break;
    case "dismiss": await cmdFeedback(flags, positional, "dismissed"); break;
    case "save": await cmdFeedback(flags, positional, "saved"); break;
    case "apply": await cmdApply(flags, positional); break;
    case "track": await cmdTrack(flags, positional); break;
    case "followup": await cmdFollowup(); break;
    case "outcome": await cmdOutcome(flags, positional); break;
    case "ingest": await cmdIngest(flags); break;
    case "enrich": await cmdEnrich(flags); break;
    case "backfill": await cmdBackfill(flags); break;
    case "list": await cmdList(flags); break;
    case "sources": await cmdSources(positional); break;
    case "blocked": await cmdBlocked(flags); break;
    case "stats": await cmdStats(); break;
    case "mvp": await cmdMvp(flags); break;
    case "answers": await cmdAnswers(flags); break;
    case "autofill": await cmdAutofill(flags, positional); break;
    case "submit": await cmdSubmit(flags, positional); break;
    case "llm": await cmdLlm(flags); break;
    case "pii": await cmdPii(flags); break;
    case "data": await cmdData(positional[0] ?? "", flags); break;
    case "playbook": await cmdPlaybook(positional[0] ?? "", positional.slice(1)); break;
    default: console.log(USAGE); break;
  }
} catch (err) {
  console.error(`\n✘ ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
}
