#!/usr/bin/env bun
/**
 * CLI Job Hooker v0.1.
 * Pakai: bun run cli <command> [opsi]
 */
import { buildRegistry, registryFromEnv } from "@jh/connectors";
import { buildCoverageReport, extractDocument, extractKeywords, lintCv, parseCv } from "@jh/cv";
import { currentMasterCv, ensureDefaultUser, findJobForTailoring, saveMasterCv } from "@jh/db";
import { TailorPreconditionError, tailorForJob } from "@jh/pipeline";
import type { Connector } from "@jh/connectors";
import { connectDb, countJobs, countSources, migrate, sourceHealth } from "@jh/db";
import type { Sql } from "@jh/db";
import { runIngest } from "@jh/pipeline";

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
    // Dukung `--key=value` maupun `--key value`; `--flag` = boolean true.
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

async function withDb<T>(fn: (sql: Sql) => Promise<T>): Promise<T> {
  const sql = await connectDb();
  try {
    return await fn(sql);
  } finally {
    await sql.end({ timeout: 5 });
  }
}

const USAGE = `Job Hooker CLI

  migrate                     Jalankan migrasi database
  ingest [opsi]               Ambil lowongan dari semua connector aktif
        --source=<id>           Batasi ke satu/multi connector (pisah koma)
        --keyword=<teks>        Kata kunci pencarian
        --location=<teks>       Lokasi
        --limit=<n>             Batas per connector
        --concurrency=<n>       Connector paralel (default 3)
        --dry-run               Tanpa tulis DB
  list [--limit=20]           Tampilkan lowongan terbaru
  cv parse <berkas>           Parse CV → master CV + fakta atomik (PDF/DOCX/JSON)
  cv gap <berkas> [--job=<n>] Cocokkan CV dengan lowongan: gap report + lint
  tailor <job>                Sesuaikan CV ke lowongan → simpan cv_variant
  sources                     Kesehatan semua connector
  stats                       Ringkasan isi database

  Catatan: connector Tier-2 (bayt) butuh CURL_IMPERSONATE_DIR.
`;

async function cmdMigrate(): Promise<void> {
  await withDb(async (sql) => {
    const result = await migrate(sql);
    if (result.applied.length === 0) console.log("tidak ada migrasi baru.");
    for (const f of result.applied) console.log(`  ✔ ${f}`);
    for (const f of result.skipped) console.log(`  ⤼ ${f} (dilewati — opsional)`);
  });
}

async function cmdIngest(flags: Flags): Promise<void> {
  const registry = registryFromEnv();
  if (registry.length === 0) {
    console.error("Tidak ada connector aktif. Isi .env atau pakai --source dengan sumber publik.");
    process.exit(1);
  }

  const only = typeof flags.source === "string" ? flags.source.split(",").map((s) => s.trim()) : null;
  const connectors: Connector[] = only ? registry.filter((c) => only.includes(c.id)) : registry;

  if (typeof flags.source === "string" && connectors.length === 0) {
    // Bila sumber publik dipilih tapi registry env kosong, bangun minimal.
    const fallback = buildRegistry({});
    const picked = fallback.filter((c) => only!.includes(c.id));
    connectors.push(...picked);
  }

  const dryRun = flags["dry-run"] === true;
  const keyword = typeof flags.keyword === "string" ? flags.keyword : undefined;
  const location = typeof flags.location === "string" ? flags.location : undefined;
  const limit = typeof flags.limit === "string" ? Number(flags.limit) : undefined;
  const concurrency = typeof flags.concurrency === "string" ? Number(flags.concurrency) : 3;

  const sql = dryRun ? undefined : await connectDb();
  try {
    const report = await runIngest(sql, connectors, {
      dryRun,
      concurrency,
      query: { keywords: keyword ? [keyword] : undefined, location, limit },
    });
    console.log(
      `\nTOTAL: ${fmtNum(report.totals.records)} record, ${fmtNum(report.totals.inserted)} baru, ` +
        `${fmtNum(report.totals.updated)} diperbarui, ${report.totals.degraded} sumber degraded`,
    );
    // Exit code non-nol bila ada sumber rusak → bisa dipakai cron/alert (NFR-4).
    if (report.totals.degraded > 0) process.exitCode = 2;
  } finally {
    if (sql) await sql.end({ timeout: 5 });
  }
}

async function cmdCv(sub: string, flags: Flags, positional: string[]): Promise<void> {
  const file = positional[0];
  if (!file) {
    console.error("Sebutkan berkas CV: bun run cli cv parse <berkas>");
    process.exit(1);
  }
  if (!(await Bun.file(file).exists())) {
    console.error(`Berkas tidak ditemukan: ${file}`);
    process.exit(1);
  }
  const bytes = new Uint8Array(await Bun.file(file).arrayBuffer());
  const doc = await extractDocument(bytes, file);
  const parsed = parseCv(doc.text, doc.kind);

  if (sub === "parse") {
    console.log(`Format      : ${doc.kind}${doc.pages ? ` (${doc.pages} halaman)` : ""}`);
    console.log(`Parseable   : ${parsed.parseable ? "ya" : "TIDAK"}`);
    if (parsed.warnings.length) {
      console.log("Peringatan  :");
      for (const w of parsed.warnings) console.log(`  ⚠ ${w}`);
    }
    const cv = parsed.masterCv;
    console.log(`\nNama        : ${cv.contact.name || "(tidak terdeteksi)"}`);
    console.log(`Email       : ${cv.contact.email ?? "-"}   Telepon: ${cv.contact.phone ?? "-"}`);
    console.log(`Pengalaman  : ${cv.experience.length} posisi, ${cv.experience.reduce((n, e) => n + e.bullets.length, 0)} bullet`);
    console.log(`Pendidikan  : ${cv.education.length}`);
    console.log(`Skill       : ${cv.skills.length}`);
    console.log(`Fakta atomik: ${parsed.facts.length}`);

    const lint = lintCv(cv, doc.text);
    console.log(`\nLint parseability:`);
    if (lint.length === 0) console.log("  ✔ tidak ada temuan");
    for (const f of lint) {
      const mark = f.severity === "error" ? "✘" : f.severity === "warning" ? "⚠" : "·";
      console.log(`  ${mark} [${f.code}] ${f.message}`);
    }

    if (!parsed.parseable) {
      console.log("\nTidak disimpan: hasil parse tidak layak dipakai untuk tailoring otomatis.");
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
      console.log(`\n✔ Tersimpan sebagai master CV v${saved.version} (${saved.factsCount} fakta).`);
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
        console.log("Lowongan tidak ditemukan. Jalankan ingest dulu.");
        process.exitCode = 1;
        return;
      }
      const job = rows[0]!;
      const kws = extractKeywords(String(job.description ?? ""), { title: String(job.title), limit: 40 });
      const report = buildCoverageReport(parsed.masterCv, kws);
      const by = (b: string) => report.items.filter((i) => i.bucket === b);
      console.log(`Lowongan    : ${job.title}`);
      console.log(`Skor cocok  : ${(report.score * 100).toFixed(0)}%  (must-have ${(report.mustHaveScore * 100).toFixed(0)}%)`);
      console.log(`\n✔ Cukup (${by("cukup").length}): ${by("cukup").map((i) => i.term).join(", ") || "-"}`);
      console.log(`◐ Lemah (${by("lemah").length}): ${by("lemah").map((i) => i.term).join(", ") || "-"}`);
      console.log(`✘ Kurang (${by("kurang").length}): ${by("kurang").map((i) => i.term).join(", ") || "-"}`);
      const master = await currentMasterCv(sql, await ensureDefaultUser(sql));
      console.log(`\nMaster CV aktif: v${master?.version ?? "-"}`);
    });
  }
}

async function cmdTailor(flags: Flags, positional: string[]): Promise<void> {
  const jobRef = positional[0] ?? (typeof flags.job === "string" ? flags.job : undefined);
  if (!jobRef) {
    console.error("Sebutkan lowongan: bun run cli tailor <uuid|potongan judul>");
    process.exit(1);
  }
  const deterministicOnly = flags["no-llm"] === true || flags.deterministic === true;

  await withDb(async (sql) => {
    const userId = await ensureDefaultUser(sql);
    let result;
    try {
      result = await tailorForJob(sql, {
        userId,
        jobRef,
        deps: { sql },
        deterministicOnly,
        maxBulletsPerRole: typeof flags.bullets === "string" ? Number(flags.bullets) : undefined,
      });
    } catch (err) {
      if (err instanceof TailorPreconditionError) {
        console.error(`Prasyarat belum terpenuhi: ${err.message}`);
        process.exitCode = 4;
        return;
      }
      throw err;
    }

    const pct = (n: number) => `${(n * 100).toFixed(0)}%`;
    console.log(`Lowongan       : ${result.job.title}${result.job.company ? ` — ${result.job.company}` : ""}`);
    console.log(`Sumber         : ${result.job.sources ?? "-"}`);
    console.log(`Master CV      : v${result.masterCvVersion}`);
    console.log(`Skor cocok     : ${pct(result.coverage.score)} (must-have ${pct(result.coverage.mustHaveScore)})`);
    const buckets = (b: string) => result.coverage.items.filter((i) => i.bucket === b).map((i) => i.term);
    console.log(`  cukup  (${buckets("cukup").length}): ${buckets("cukup").slice(0, 12).join(", ") || "-"}`);
    console.log(`  lemah  (${buckets("lemah").length}): ${buckets("lemah").slice(0, 12).join(", ") || "-"}`);
    console.log(`  KURANG (${buckets("kurang").length}): ${buckets("kurang").slice(0, 12).join(", ") || "-"}`);

    console.log(`\nMesin          : ${result.llmUsed ? "LLM + verifier" : "deterministik (tanpa LLM)"}`);
    if (result.fallbackApplied) {
      console.log(`Alasan fallback: ${result.fallbackReason ?? "-"}`);
    }
    console.log(`Bullet ditambah: ${result.data.experience.reduce((n, e) => n + e.bullets.length, 0)}`);
    console.log(`Violations     : ${result.violations.length}`);
    for (const v of result.violations.slice(0, 8)) {
      console.log(`  ${v.blocking ? "✘ BLOKIR" : "⚠"} [${v.kind}] ${v.detail}`);
    }
    console.log(`\n✔ cv_variant disimpan: ${result.variantId}`);
  });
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
      console.log("belum ada lowongan. Jalankan: bun run cli ingest");
      return;
    }
    console.log(`${String(rows.length)} lowongan terbaru:\n`);
    for (const r of rows) {
      const flags = [r.seniority, r.remote ? "remote" : null].filter(Boolean).join(",");
      console.log(
        `• ${r.title}\n    ${r.company ?? "?"} — ${r.location ?? "?"}` +
          `${flags ? `  [${flags}]` : ""}  ⟨${r.sources}⟩`,
      );
    }
  });
}

async function cmdSources(): Promise<void> {
  await withDb(async (sql) => {
    const health = await sourceHealth(sql);
    if (health.length === 0) {
      console.log("belum ada riwayat ingest. Jalankan: bun run cli ingest");
      return;
    }
    console.log("SUMBER           STATUS     RECORD   RUN(7h)  GAGAL  TERAKHIR");
    for (const h of health) {
      console.log(
        `${h.source.padEnd(16)} ${h.lastStatus.padEnd(10)} ${String(h.records).padStart(6)}   ` +
          `${String(h.runs7d).padStart(6)}  ${String(h.failures7d).padStart(5)}  ${h.lastRunAt.slice(0, 16).replace("T", " ")}`,
      );
    }
    const unhealthy = health.filter((h) => h.lastStatus !== "ok");
    if (unhealthy.length > 0) {
      console.log(`\n⚠ ${unhealthy.length} sumber tidak sehat: ${unhealthy.map((h) => h.source).join(", ")}`);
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
      SELECT COALESCE(seniority, '(tidak ada)') AS s, count(*)::int AS n
      FROM job GROUP BY s ORDER BY n DESC`;
    console.log(`Total job unik : ${fmtNum(jobs)}`);
    console.log(`Sumber aktif   : ${sources}\n`);
    console.log("Per sumber:");
    for (const r of bySource) console.log(`  ${String(r.source).padEnd(18)} ${fmtNum(Number(r.n))}`);
    console.log("\nPer seniority:");
    for (const r of bySeniority) console.log(`  ${String(r.s).padEnd(18)} ${fmtNum(Number(r.n))}`);
  });
}

const { command, flags, positional } = parseArgs(process.argv.slice(2));

try {
  switch (command) {
    case "migrate": await cmdMigrate(); break;
    case "cv": await cmdCv(positional[0] ?? "", flags, positional.slice(1)); break;
    case "tailor": await cmdTailor(flags, positional); break;
    case "ingest": await cmdIngest(flags); break;
    case "list": await cmdList(flags); break;
    case "sources": await cmdSources(); break;
    case "stats": await cmdStats(); break;
    default: console.log(USAGE); break;
  }
} catch (err) {
  console.error(`\n✘ ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
}
