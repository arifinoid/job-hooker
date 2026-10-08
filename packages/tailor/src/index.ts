/**
 * Tailoring: pilih fakta relevan → (opsional) rapikan dengan LLM → verifikasi → susun CV.
 *
 * Urutan ini penting: verifier DIPANGGIL SETELAH LLM dan hasilnya mengikat.
 * Selama belum ada API key, `tailorCv` tetap menghasilkan CV yang berguna lewat
 * jalur deterministik (urutan fakta berdasarkan kecocokan keyword) — bukan gagal.
 */
import type { CvFact, CoverageReport, Keyword, MasterCv, TailorResult, Violation } from "@jh/core";
import { complete } from "@jh/llm";
import type { LlmDeps } from "@jh/llm";
import { verifyTailoredCv } from "./verify.ts";

export * from "./verify.ts";

function termIn(fact: CvFact, keyword: Keyword): boolean {
  const hay = `${fact.text}`.toLowerCase();
  if (hay.includes(keyword.termNorm)) return true;
  // Kecocokan pada akar kata (cukup untuk "cache"/"caching").
  const stem = keyword.termNorm.replace(/(ing|ed|es|s)$/i, "");
  return stem.length > 3 && hay.includes(stem);
}

export interface SelectOptions {
  /** Berapa bullet per pengalaman yang dipertahankan. */
  maxBulletsPerRole?: number;
  maxSkills?: number;
}

export interface Selection {
  facts: CvFact[];
  /** id fakta yang dipilih, beserta skor relevansinya (untuk audit FR-TAILOR-4). */
  scored: { factId: string; score: number; matched: string[] }[];
}

/**
 * Selector deterministik. Menghasilkan urutan bullet yang paling relevan dengan
 * lowongan, tanpa mengubah isinya sama sekali.
 */
export function selectFacts(
  facts: CvFact[],
  keywords: Keyword[],
  options: SelectOptions = {},
): Selection {
  const maxBullets = options.maxBulletsPerRole ?? 5;

  const scored = facts.map((fact) => {
    const matched: string[] = [];
    let score = 0;
    for (const kw of keywords) {
      if (termIn(fact, kw)) {
        matched.push(kw.term);
        score += kw.weight;
      }
    }
    // Fakta yang mengandung angka sedikit diunggulkan: hasil terukur lebih kuat di CV.
    if (fact.numbers.length > 0) score += 0.5;
    return { factId: fact.id, score: Math.round(score * 100) / 100, matched };
  });

  const scoreOf = new Map(scored.map((s) => [s.factId, s.score]));

  // Bullet dikelompokkan per peran (provenance.section = "experience[i].bullets").
  const byRole = new Map<string, CvFact[]>();
  const others: CvFact[] = [];
  for (const fact of facts) {
    if (fact.kind === "bullet" && fact.provenance.section.startsWith("experience[")) {
      const roleKey = fact.provenance.section.split(".")[0]!;
      const list = byRole.get(roleKey) ?? [];
      list.push(fact);
      byRole.set(roleKey, list);
    } else {
      others.push(fact);
    }
  }

  const selected: CvFact[] = [];
  for (const [, list] of byRole) {
    const sorted = [...list].sort(
      (a, b) => (scoreOf.get(b.id) ?? 0) - (scoreOf.get(a.id) ?? 0),
    );
    selected.push(...sorted.slice(0, Math.max(1, maxBullets)));
  }
  selected.push(...others);

  const keepIds = new Set(selected.map((f) => f.id));
  return {
    facts: selected,
    scored: scored.filter((s) => keepIds.has(s.factId)),
  };
}

/** Bangun MasterCv baru dari fakta terpilih, mempertahankan teks asli persis. */
export function rebuildCv(masterCv: MasterCv, selection: Selection): {
  data: MasterCv;
  factMap: Record<string, string>;
} {
  const factMap: Record<string, string> = {};
  const bySection = new Map<string, CvFact[]>();
  for (const fact of selection.facts) {
    const key = fact.provenance.section;
    const list = bySection.get(key) ?? [];
    list.push(fact);
    bySection.set(key, list);
  }

  const experience = masterCv.experience.map((exp, i) => {
    const bulletFacts = bySection.get(`experience[${i}].bullets`) ?? [];
    const bullets = bulletFacts.map((f) => {
      factMap[`experience[${i}].bullets`] = factMap[`experience[${i}].bullets`] ?? f.id;
      return f.text;
    });
    return { ...exp, bullets };
  });

  const summaryFact = selection.facts.find((f) => f.provenance.section === "summary");
  if (summaryFact) factMap.summary = summaryFact.id;

  return {
    data: { ...masterCv, experience },
    factMap,
  };
}

export interface TailorOptions extends SelectOptions {
  deps?: LlmDeps;
  /** true = paksa jalur deterministik walau API key tersedia (untuk uji). */
  deterministicOnly?: boolean;
}

export interface TailorOutcome extends TailorResult {
  /** Kenapa jalur deterministik dipakai, bila dipakai. */
  fallbackReason?: string;
  llmUsed: boolean;
}

export async function tailorCv(
  masterCv: MasterCv,
  facts: CvFact[],
  keywords: Keyword[],
  coverage: CoverageReport,
  options: TailorOptions = {},
): Promise<TailorOutcome> {
  const selection = selectFacts(facts, keywords, options);
  const rebuilt = rebuildCv(masterCv, selection);

  // Fakta yang benar-benar "kurang" dilaporkan apa adanya — tidak diisi oleh LLM (FR-ATS-2).
  const gaps = coverage.items.filter((i) => i.bucket === "kurang").map((i) => i.term);
  void gaps;

  if (options.deterministicOnly) {
    return {
      data: rebuilt.data,
      factMap: rebuilt.factMap,
      diffSummary: diffSummary(masterCv, rebuilt.data),
      violations: [],
      fallbackApplied: true,
      fallbackReason: "deterministicOnly",
      llmUsed: false,
    };
  }

  const prompt = buildPrompt(rebuilt.data, keywords, coverage);
  const result = await complete(
    {
      task: "tailor-cv-bullets",
      temperature: 0.2,
      maxTokens: 1500,
      messages: [
        {
          role: "system",
          content:
            "You rewrite CV resume bullets to emphasise the job's keywords. HARD RULES:\n" +
            "1. NEVER invent numbers, metrics, companies, universities, or technologies.\n" +
            "2. Keep every number EXACTLY as in the source bullet.\n" +
            "3. Keep the same meaning; only rephrase wording and ordering.\n" +
            "4. Do not upgrade seniority in titles.\n" +
            "Return JSON only: {\"bullets\": {\"experience[0].bullets\": [\"...\"]}} keyed by the section ids given.",
        },
        { role: "user", content: prompt },
      ],
    },
    options.deps,
  );

  if (!result.ok) {
    return {
      data: rebuilt.data,
      factMap: rebuilt.factMap,
      diffSummary: diffSummary(masterCv, rebuilt.data),
      violations: [],
      fallbackApplied: true,
      fallbackReason: result.reason,
      llmUsed: false,
    };
  }

  const parsed = parseBullets(result.text);
  if (!parsed) {
    // Respons tidak dapat diparse: 0 perubahan lebih baik daripada menebak.
    return {
      data: rebuilt.data,
      factMap: rebuilt.factMap,
      diffSummary: diffSummary(masterCv, rebuilt.data),
      violations: [],
      fallbackApplied: true,
      fallbackReason: "unparseable_llm_response",
      llmUsed: true,
    };
  }
  const candidate: MasterCv = applyBullets(rebuilt.data, parsed);
  const outcome = verifyTailoredCv(candidate, facts);

  if (outcome.blocked) {
    // Hasil LLM dibuang TOTAL. Tidak ada penerapan sebagian — lihat catatan di verify.ts.
    return {
      data: rebuilt.data,
      factMap: rebuilt.factMap,
      diffSummary: diffSummary(masterCv, rebuilt.data),
      violations: outcome.violations,
      fallbackApplied: true,
      fallbackReason: "verifier_blocked",
      llmUsed: true,
    };
  }

  return {
    data: candidate,
    factMap: rebuilt.factMap,
    diffSummary: diffSummary(masterCv, candidate),
    violations: outcome.violations,
    fallbackApplied: false,
    llmUsed: true,
  };
}

function buildPrompt(cv: MasterCv, keywords: Keyword[], coverage: CoverageReport): string {
  const must = keywords.filter((k) => k.kind === "must").map((k) => k.term);
  return JSON.stringify(
    {
      target_keywords: must,
      missing: coverage.items.filter((i) => i.bucket === "kurang").map((i) => i.term),
      experience: cv.experience.map((e, i) => ({ id: `experience[${i}].bullets`, title: e.title, company: e.company, bullets: e.bullets })),
    },
    null,
    2,
  );
}

function parseBullets(text: string): Record<string, string[]> | null {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/.exec(text);
  const body = fenced?.[1] ?? text;
  const start = body.indexOf("{");
  const end = body.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    const obj = JSON.parse(body.slice(start, end + 1)) as { bullets?: Record<string, unknown> };
    if (!obj.bullets || typeof obj.bullets !== "object") return null;
    const out: Record<string, string[]> = {};
    for (const [k, v] of Object.entries(obj.bullets)) {
      if (Array.isArray(v) && v.every((x) => typeof x === "string")) out[k] = v as string[];
    }
    return Object.keys(out).length > 0 ? out : null;
  } catch {
    return null;
  }
}

function applyBullets(cv: MasterCv, bullets: Record<string, string[]>): MasterCv {
  return {
    ...cv,
    experience: cv.experience.map((exp, i) => {
      const replacement = bullets[`experience[${i}].bullets`];
      return replacement ? { ...exp, bullets: replacement } : exp;
    }),
  };
}

export function diffSummary(before: MasterCv, after: MasterCv): TailorResult["diffSummary"] {
  const beforeBullets = before.experience.flatMap((e) => e.bullets);
  const afterBullets = after.experience.flatMap((e) => e.bullets);
  const beforeSet = new Set(beforeBullets);
  const afterSet = new Set(afterBullets);
  return {
    added: afterBullets.filter((b) => !beforeSet.has(b)),
    removed: beforeBullets.filter((b) => !afterSet.has(b)),
    reordered:
      beforeBullets.length === afterBullets.length &&
      beforeBullets.some((b, i) => b !== afterBullets[i]),
  };
}

export type { Violation };
