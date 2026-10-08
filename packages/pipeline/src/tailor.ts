/**
 * Orkestrasi tailoring: DB → keyword → coverage → selector/LLM → verifier → DB.
 * Verifier dipanggil di dalam `tailorCv`, jadi tidak ada jalur yang melewatinya.
 */
import type { CoverageReport, CvFact, Keyword, MasterCv, Violation } from "@jh/core";
import { buildCoverageReport, extractKeywords } from "@jh/cv";
import { currentMasterCv, factsForMasterCv, findJobForTailoring, saveCvVariant } from "@jh/db";
import type { JobRow, Sql } from "@jh/db";
import { tailorCv } from "@jh/tailor";
import type { LlmDeps } from "@jh/llm";

export interface TailorForJobInput {
  userId: string;
  /** UUID lowongan atau potongan judul. */
  jobRef: string;
  deps?: LlmDeps;
  deterministicOnly?: boolean;
  maxBulletsPerRole?: number;
  keywordLimit?: number;
}

export interface TailorForJobResult {
  job: JobRow;
  masterCvVersion: number;
  keywords: Keyword[];
  coverage: CoverageReport;
  data: MasterCv;
  violations: Violation[];
  fallbackApplied: boolean;
  fallbackReason?: string;
  llmUsed: boolean;
  factMap: Record<string, string>;
  variantId: string;
}

export class TailorPreconditionError extends Error {}

/**
 * Fakta disimpan di DB dengan bentuk CvFactInput (tanpa id/masterCvId), sedangkan
 * selector bekerja pada CvFact. `factMap` verifier bergantung pada kesetaraan teks,
 * jadi pemetaan ini harus 1:1 dan urutannya stabil.
 */
function toFacts(rows: Awaited<ReturnType<typeof factsForMasterCv>>, masterCvId: string): CvFact[] {
  return rows.map((r, i) => ({
    id: `f${i + 1}`,
    masterCvId,
    kind: r.kind as CvFact["kind"],
    text: r.text,
    entities: r.entities,
    numbers: r.numbers,
    provenance: {
      section: String(r.provenance.section ?? "unknown"),
      index: Number(r.provenance.index ?? 0),
    },
  }));
}

export async function tailorForJob(
  sql: Sql,
  input: TailorForJobInput,
): Promise<TailorForJobResult> {
  const job = await findJobForTailoring(sql, input.jobRef);
  if (!job) {
    throw new TailorPreconditionError(`Lowongan tidak ditemukan: ${input.jobRef}`);
  }
  if (!job.description || job.description.trim().length === 0) {
    throw new TailorPreconditionError(
      `Lowongan "${job.title}" tidak punya deskripsi — tanpa itu gap report tidak bermakna.`,
    );
  }

  const master = await currentMasterCv(sql, input.userId);
  if (!master) {
    throw new TailorPreconditionError(
      "Belum ada master CV. Jalankan: bun run cli cv parse <berkas>",
    );
  }

  const facts = toFacts(await factsForMasterCv(sql, master.id), master.id);
  if (facts.length === 0) {
    throw new TailorPreconditionError("Master CV tidak punya fakta atomik — parse ulang CV-nya.");
  }

  const keywords = extractKeywords(job.description, {
    title: job.title,
    limit: input.keywordLimit ?? 40,
  });
  const coverage = buildCoverageReport(master.data as unknown as MasterCv, keywords);

  const outcome = await tailorCv(
    master.data as unknown as MasterCv,
    facts,
    keywords,
    coverage,
    {
      deps: input.deps,
      deterministicOnly: input.deterministicOnly,
      maxBulletsPerRole: input.maxBulletsPerRole,
    },
  );

  const variantId = await saveCvVariant(sql, {
    masterCvId: master.id,
    jobId: job.id,
    data: outcome.data,
    factMap: outcome.factMap,
    diffSummary: outcome.diffSummary,
    violationLog: outcome.violations,
  });

  return {
    job,
    masterCvVersion: master.version,
    keywords,
    coverage,
    data: outcome.data,
    violations: outcome.violations,
    fallbackApplied: outcome.fallbackApplied,
    fallbackReason: outcome.fallbackReason,
    llmUsed: outcome.llmUsed,
    factMap: outcome.factMap,
    variantId,
  };
}
