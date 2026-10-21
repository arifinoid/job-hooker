#!/usr/bin/env bun
/**
 * CLI Job Hooker v0.1.
 * Pakai: bun run cli <command> [opsi]
 */
import { buildRegistry, registryFromEnv } from "@jh/connectors";
import {
  applyCvEdit,
  buildCoverageReport,
  extractDocument,
  extractFacts,
  extractKeywords,
  lintCv,
  parseCv,
  type CvEditPatch,
  type SourceKind as CvSourceKind,
} from "@jh/cv";
import {
  activateMasterCv,
  currentMasterCv,
  ensureDefaultUser,
  findJobForTailoring,
  listMasterCvVersions,
  saveMasterCv,
} from "@jh/db";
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
  enrich [--limit=100]        Ekstrak keyword lowongan → job_keyword
  cv parse <berkas>           Parse CV → master CV + fakta atomik (PDF/DOCX/JSON)
  cv edit [opsi]              Edit CV aktif → simpan sebagai versi baru
        --json=<berkas>         Patch lengkap/parsial dalam JSON
        --name, --email, --phone, --location, --summary
        --skills=a,b            Ganti seluruh daftar skill
        --add-skill=x           Tambah satu skill
        --remove-skill=x        Hapus satu skill
  cv versions                 Riwayat versi master CV
  cv activate <versi|uuid>    Jadikan versi lama sebagai current
  cv gap <berkas> [--job=<n>] Cocokkan CV dengan lowongan: gap report + lint
  tailor <job>                Sesuaikan CV ke lowongan → simpan cv_variant
  render <variant>            Render cv_variant → PDF/DOCX/TXT
        --format=pdf|docx|txt|all  Format output (default: all)
        --output=<dir>          Direktori output (default: ./var/artifacts)
  search <query>              Cari lowongan (FTS) — shortlist untuk user
        --limit=<n>             Batas hasil (default 20)
        --seniority=         Filter seniority (kompis koma)
        --remote                Hanya remote
        --location=<teks>       Filter lokasi
  shortlist <query>           Shortlist + coverage + match score untuk CV aktif
        --limit=<n>             Batas hasil (default 20)
  dismiss <job>               Tandai match dismissed (tidak muncul di shortlist)
  save <job>                  Tandai match saved
  apply <job>                 Buat/catat aplikasi untuk lowongan
        --variant=<uuid>        cv_variant yang dipakai
        --channel=url|email     Saluran aplikasi
  track <job>                 Lihat status aplikasi
  track list                  Daftar aplikasi [--status=applied,interview --limit=20]
  followup                    Cek aplikasi butuh follow-up (>7 hari applied)
  outcome <job> <kind>        Catat outcome: applied|replied|interview|offer|rejected|ghosted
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

    if (!dryRun && sql) {
      const { enrichJobs } = await import("@jh/pipeline");
      const enriched = await enrichJobs(sql, { limit: limit ?? 200 });
      console.log(
        `Enrich: ${fmtNum(enriched.jobsProcessed)} job, ` +
          `${fmtNum(enriched.keywordsWritten)} keyword, ` +
          `${fmtNum(enriched.embeddingsWritten)} embedding, ${fmtNum(enriched.jobsSkipped)} dilewati.`,
      );
    }

    // Exit code non-nol bila ada sumber rusak → bisa dipakai cron/alert (NFR-4).
    if (report.totals.degraded > 0) process.exitCode = 2;
  } finally {
    if (sql) await sql.end({ timeout: 5 });
  }
}

async function cmdEnrich(flags: Flags): Promise<void> {
  const limit = typeof flags.limit === "string" ? Number(flags.limit) : 100;
  await withDb(async (sql) => {
    const { enrichJobs } = await import("@jh/pipeline");
    const result = await enrichJobs(sql, { limit });
    console.log(
      `${fmtNum(result.jobsProcessed)} job diproses, ` +
        `${fmtNum(result.keywordsWritten)} keyword ditulis, ` +
        `${fmtNum(result.embeddingsWritten)} embedding ditulis, ` +
        `${fmtNum(result.jobsSkipped)} dilewati.`,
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
      console.error(`Berkas patch tidak ditemukan: ${jsonPath}`);
      process.exit(1);
    }
    const parsed = await Bun.file(jsonPath).json().catch(() => null);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      console.error("Isi --json harus berupa objek patch CV.");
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
      console.log("Belum ada master CV. Jalankan `bun run cli cv parse <berkas>`.");
      return;
    }
    for (const version of versions) {
      const mark = version.isCurrent ? "*" : " ";
      console.log(
        `${mark} v${version.version}  ${version.createdAt.slice(0, 10)}  ` +
          `${version.sourceKind}/${version.sourcePath ?? "-"}  ${version.facts} fakta  ${version.id}`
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
      console.error(`Versi CV tidak ditemukan: ${ref}`);
      process.exitCode = 1;
      return;
    }
    await activateMasterCv(sql, userId, target.id);
    console.log(`✔ Master CV v${target.version} sekarang menjadi current.`);
  });
}

async function cmdCvEdit(flags: Flags): Promise<void> {
  const patch = await editPatchFromFlags(flags);
  const addSkill = flagString(flags, "add-skill");
  const removeSkill = flagString(flags, "remove-skill");
  if (Object.keys(patch).length === 0 && addSkill === undefined && removeSkill === undefined) {
    console.error("Tidak ada field yang diedit. Lihat `bun run cli cv edit --help` atau USAGE.");
    process.exitCode = 1;
    return;
  }

  await withDb(async (sql) => {
    const userId = await ensureDefaultUser(sql);
    const master = await currentMasterCv(sql, userId);
    if (!master) {
      console.error("Belum ada master CV. Upload dulu: bun run cli cv parse <berkas>");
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
      `✔ Tersimpan sebagai master CV v${saved.version} (${saved.factsCount} fakta). ` +
        `Versi sebelumnya tetap tersedia.`
    );
  });
}

async function cmdCv(sub: string, flags: Flags, positional: string[]): Promise<void> {
  if (sub === "versions") {
    await cmdCvVersions();
    return;
  }
  if (sub === "activate") {
    const ref = positional[0];
    if (!ref) {
      console.error("Sebutkan versi: bun run cli cv activate <versi|uuid>");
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
    const { scoreMatchForJob } = await import("@jh/matching");
    const scored = await scoreMatchForJob(sql, userId, result.job.id);
    console.log(`\nMatch          : ${scored.match.score}/100` +
      ` (skill ${Math.round(scored.match.subscores.skill * 100)}%,` +
      ` seniority ${Math.round(scored.match.subscores.seniority * 100)}%,` +
      ` location ${Math.round(scored.match.subscores.location * 100)}%,` +
      ` recency ${Math.round(scored.match.subscores.recency * 100)}%)`);
    for (const reason of scored.match.reasons) console.log(`  - ${reason}`);

    console.log(`\n✔ cv_variant disimpan: ${result.variantId}`);
  });
}

async function cmdRender(flags: Flags, positional: string[]): Promise<void> {
  const variantRef = positional[0] ?? (typeof flags.variant === "string" ? flags.variant : undefined);
  if (!variantRef) {
    console.error("Sebutkan cv_variant UUID: bun run cli render <variant-uuid> [--format=pdf|docx|txt|all]");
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
      console.error(`cv_variant tidak ditemukan: ${variantRef}`);
      process.exitCode = 1;
      return;
    }
    const variant = rows[0]!;

    // cv_variant.data is stored as JSON string (escaped), parse it
    const cv = typeof variant.data === "string" ? JSON.parse(variant.data) : variant.data;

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
        console.error(`Format tidak dikenal: ${fmt}`);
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
    console.error("Sebutkan query: bun run cli search <query> [--limit=20] [--seniority=senior,lead] [--remote] [--location=Berlin]");
    process.exit(1);
  }
  const limit = typeof flags.limit === "string" ? Number(flags.limit) : 20;
  const seniority = typeof flags.seniority === "string" ? flags.seniority.split(",").map((s) => s.trim()) : undefined;
  const remote = flags.remote === true;
  const location = typeof flags.location === "string" ? flags.location : undefined;

  await withDb(async (sql) => {
    const { searchJobs } = await import("@jh/matching");
    const results = await searchJobs(sql, { query, limit, seniority, remote, location });
    if (results.length === 0) {
      console.log("Tidak ada hasil.");
      return;
    }
    console.log(`${results.length} hasil untuk "${query}":\n`);
    for (const r of results) {
      const tags = [r.seniority, r.remote ? "remote" : null].filter(Boolean).join(", ");
      console.log(`• ${r.title}\n    ${r.company ?? "?"} — ${r.location ?? "?"}${tags ? `  [${tags}]` : ""}  ⟨rank: ${r.rank.toFixed(4)}⟩  ⟨${r.source}⟩`);
    }
  });
}

async function cmdShortlist(flags: Flags, positional: string[]): Promise<void> {
  const query = positional[0] ?? (typeof flags.query === "string" ? flags.query : undefined);
  if (!query) {
    console.error("Sebutkan query: bun run cli shortlist <query> [--limit=20]");
    process.exit(1);
  }
  const limit = typeof flags.limit === "string" ? Number(flags.limit) : 20;

  await withDb(async (sql) => {
    const { ensureDefaultUser } = await import("@jh/db");
    const userId = await ensureDefaultUser(sql);
    const { shortlistForCv } = await import("@jh/matching");
    const results = await shortlistForCv(sql, userId, { query, limit });
    if (results.length === 0) {
      console.log("Tidak ada hasil.");
      return;
    }
    console.log(`${results.length} hasil shortlist untuk "${query}":\n`);
    for (const r of results) {
      const tags = [r.seniority, r.remote ? "remote" : null].filter(Boolean).join(", ");
      const cov = r.coverage;
      const pct = cov ? `${(cov.score * 100).toFixed(0)}% (must-have ${(cov.mustHaveScore * 100).toFixed(0)}%)` : "-";
      const match = r.match;
      console.log(`• ${r.title}\n    ${r.company ?? "?"} — ${r.location ?? "?"}${tags ? `  [${tags}]` : ""}  ⟨rank: ${r.rank.toFixed(4)}⟩  ⟨cov: ${pct}⟩  ⟨match: ${match.score}/100⟩  ⟨${r.source}⟩`);
      if (cov) {
        const kurang = cov.items.filter((i) => i.bucket === "kurang").map((i) => i.term).slice(0, 8);
        if (kurang.length) console.log(`    KURANG: ${kurang.join(", ")}`);
      }
      for (const reason of match.reasons.slice(0, 3)) console.log(`    - ${reason}`);
    }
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

async function cmdApply(flags: Flags, positional: string[]): Promise<void> {
  const jobRef = positional[0] ?? (typeof flags.job === "string" ? flags.job : undefined);
  if (!jobRef) {
    console.error("Sebutkan lowongan: bun run cli apply <uuid|potongan judul> --variant=<uuid> [--channel=url|email]");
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
      console.error(`Lowongan tidak ditemukan: ${jobRef}`);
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
    console.log(`✔ Aplikasi dibuat: ${app.applicationId}`);
    console.log(`  Lowongan: ${job.title} — ${job.company ?? "?"}`);
    console.log(`  Status: ${app.status}`);
    console.log(`  CV Variant: ${variantId ?? "belum ada"}`);
    console.log(`  Match: ${match ? `${match.score}/100 (${match.matchId})` : "belum ada"}`);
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
        console.log("Tidak ada aplikasi.");
        return;
      }
      console.log(`${apps.length} aplikasi:\\n`);
      for (const a of apps) {
        console.log(`• ${a.applicationId}  [${a.status}]  job: ${a.jobId}  updated: ${a.updatedAt.slice(0, 16).replace("T", " ")}`);
      }
    });
    return;
  }

  // track <job> — show single application
  const jobRef = positional[0] ?? (typeof flags.job === "string" ? flags.job : undefined);
  if (!jobRef) {
    console.error("Sebutkan lowongan: bun run cli track <uuid|potongan judul>");
    process.exit(1);
  }

  await withDb(async (sql) => {
    const { findJobForTailoring } = await import("@jh/db");
    const job = await findJobForTailoring(sql, jobRef);
    if (!job) {
      console.error(`Lowongan tidak ditemukan: ${jobRef}`);
      process.exitCode = 1;
      return;
    }
    const { getApplicationByJob } = await import("@jh/tracking");
    const app = await getApplicationByJob(sql, job.id);
    if (!app) {
      console.log(`Belum ada aplikasi untuk: ${job.title}`);
      return;
    }
    const { getOutcomeEvents } = await import("@jh/tracking");
    const events = await getOutcomeEvents(sql, app.applicationId);
    console.log(`Aplikasi: ${app.applicationId}`);
    console.log(`Lowongan: ${job.title} — ${job.company ?? "?"}`);
    console.log(`Status: ${app.status}`);
    console.log(`Dibuat: ${app.updatedAt.slice(0, 16).replace("T", " ")}`);
    if (app.appliedAt) console.log(`Applied: ${app.appliedAt.slice(0, 16).replace("T", " ")}  (channel: ${app.channel ?? "-"})`);
    if (app.cvVariantId) console.log(`CV Variant: ${app.cvVariantId}`);
    console.log("\\nOutcome events:");
    for (const e of events) {
      console.log(`  ${e.at.slice(0, 16).replace("T", " ")}  ${e.kind.toUpperCase()}`);
    }
    if (events.length === 0) console.log("  (belum ada)");
  });
}

async function cmdFollowup(): Promise<void> {
  await withDb(async (sql) => {
    const { getStaleApplications } = await import("@jh/tracking");
    const stale = await getStaleApplications(sql, 7);
    if (stale.length === 0) {
      console.log("Tidak ada aplikasi butuh follow-up (>7 hari).");
      return;
    }
    console.log(`${stale.length} aplikasi butuh follow-up (>7 hari applied):\\n`);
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
    console.error(`Kind tidak valid: ${kind}. Pilih: ${validKinds.join(", ")}`);
    process.exit(1);
  }
  const outcomeKind = kind as OutcomeKind;

  await withDb(async (sql) => {
    const { findJobForTailoring } = await import("@jh/db");
    const job = await findJobForTailoring(sql, jobRef);
    if (!job) {
      console.error(`Lowongan tidak ditemukan: ${jobRef}`);
      process.exitCode = 1;
      return;
    }
    const { getApplicationByJob, addOutcomeEvent } = await import("@jh/tracking");
    const app = await getApplicationByJob(sql, job.id);
    if (!app) {
      console.error("Belum ada aplikasi untuk lowongan ini. Jalankan 'apply' dulu.");
      process.exitCode = 1;
      return;
    }
    const event = await addOutcomeEvent(sql, { applicationId: app.applicationId, kind: outcomeKind });
    console.log(`✔ Outcome dicatat: ${event.kind.toUpperCase()} @ ${event.at.slice(0, 16).replace("T", " ")}`);

    // Update application status if applied/replied/interview/offer/rejected
    if (outcomeKind !== "ghosted") {
      const { updateApplication } = await import("@jh/tracking");
      await updateApplication(sql, app.applicationId, { status: outcomeKind });
      console.log(`  Status aplikasi → ${outcomeKind}`);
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
    console.error(`Sebutkan lowongan: bun run cli ${feedback === "dismissed" ? "dismiss" : "save"} <uuid|potongan judul>`);
    process.exit(1);
  }

  await withDb(async (sql) => {
    const { ensureDefaultUser, findJobForTailoring } = await import("@jh/db");
    const { setMatchFeedback } = await import("@jh/matching");
    const userId = await ensureDefaultUser(sql);
    const job = await findJobForTailoring(sql, jobRef);
    if (!job) {
      console.error(`Lowongan tidak ditemukan: ${jobRef}`);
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
      console.log("belum ada riwayat ingest. Jalankan: bun run cli ingest");
      return;
    }
    console.log("SUMBER           STATUS     RECORD   RUN(7d)  GAGAL  TERAKHIR");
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
      console.log("belum ada riwayat ingest. Jalankan: bun run cli ingest");
      return;
    }
    console.log("SUMBER           STATUS     RECORD   RUN(7d)  GAGAL  TERAKHIR");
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
    case "render": await cmdRender(flags, positional); break;
    case "search": await cmdSearch(flags, positional); break;
    case "shortlist": await cmdShortlist(flags, positional); break;
    case "dismiss": await cmdFeedback(flags, positional, "dismissed"); break;
    case "save": await cmdFeedback(flags, positional, "saved"); break;
    case "apply": await cmdApply(flags, positional); break;
    case "track": await cmdTrack(flags, positional); break;
    case "followup": await cmdFollowup(); break;
    case "outcome": await cmdOutcome(flags, positional); break;
    case "ingest": await cmdIngest(flags); break;
    case "enrich": await cmdEnrich(flags); break;
    case "list": await cmdList(flags); break;
    case "sources": await cmdSources(positional); break;
    case "stats": await cmdStats(); break;
    default: console.log(USAGE); break;
  }
} catch (err) {
  console.error(`\n✘ ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
}
