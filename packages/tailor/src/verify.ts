/**
 * Verifier anti-fabrikasi (FR-TAILOR-3). Ini gerbang keras, bukan saran.
 *
 * Prinsip yang dipegang:
 * - SEMUA angka di CV hasil harus ada di fakta sumber (angka tidak bisa diparafrase).
 * - Entitas besar (nama institusi/universitas/perusahaan ber-sufiks) harus ada sumbernya.
 * - Judul peran/senioritas tidak boleh naik tingkat (mid → senior = blocking).
 * - Kalau ada pelanggaran blocking: hasil LLM DIBUANG TOTAL dan CV asli dipakai apa
 *   adanya. Tidak ada "sebagian diterapkan": mengubah separuh bullet lebih berbahaya
 *   daripada tidak mengubah sama sekali, karena user tidak tahu mana yang diterapkan.
 */
import type { CvFact, MasterCv, Violation } from "@jh/core";

/** Suffix organisasi yang cukup kuat untuk dijadikan syarat verifikasi entitas. */
const ORG_SUFFIX_RE =
  /\b([A-Z][A-Za-z0-9&.'-]*(?:\s+[A-Z][A-Za-z0-9&.'-]*)*\s+(?:Inc|LLC|Ltd|GmbH|Corp|Corporation|Company|Group|Technologies|Technology|Systems|Solutions|Labs|Bank|University|Universitas|Institute|Foundation|Studio|Agency|Consulting|Partners|Pte|Sdn|Bhd))\b/g;

const SENIORITY_LADDER = ["intern", "junior", "mid", "senior", "staff", "lead", "principal", "head", "director", "vp"] as const;

function seniorityRank(title: string): number {
  const lower = title.toLowerCase();
  // "staff" ambigu (staff engineer = tinggi, "staff member" = netral); hanya hitung
  // bila berdiri sebagai kata tingkat peran.
  for (let i = SENIORITY_LADDER.length - 1; i >= 0; i--) {
    const level = SENIORITY_LADDER[i]!;
    if (level === "staff") {
      if (/\bstaff\s+(engineer|software|sre|architect)/.test(lower)) return i;
      continue;
    }
    if (new RegExp(`\\b${level}\\b`).test(lower)) return i;
  }
  return SENIORITY_LADDER.indexOf("mid");
}

/**
 * Normalisasi angka ke bentuk kanonik: digit + satuan.
 * "65%", "65 %", "$2M", "2,000", "3x" → "65%", "65%", "2m", "2000", "3x".
 * Penting: satuan DIPERTAHANKAN, karena "65" (tanpa %) dan "65%" adalah klaim berbeda,
 * tetapi "1,000" dan "1000" adalah angka yang sama.
 */
export function canonicalNumber(raw: string): string {
  const lower = raw.toLowerCase().replace(/\s+/g, "");
  const digits = lower.replace(/[^\d.,]/g, "").replace(/,/g, "");
  const unit = /%/.test(lower) ? "%" : /x$/.test(lower) ? "x" : /([kmb])$/.exec(lower)?.[1] ?? "";
  // Buang nol desimal yang tidak bermakna: "40.0" == "40".
  const normalized = digits.replace(/\.0+$/, "");
  return `${normalized}${unit}`;
}

function numberSet(numbers: string[]): Set<string> {
  const set = new Set<string>();
  for (const n of numbers) {
    const canonical = canonicalNumber(n);
    if (canonical) set.add(canonical);
    // Bentuk digit-saja sebagai cadangan, agar "$2,000" cocok dengan "2000".
    const bare = canonical.replace(/[^\d.]/g, "");
    if (bare) set.add(bare);
  }
  return set;
}

export interface VerifyOptions {
  /** Entitas yang boleh muncul walau tidak ada di fakta (mis. nama teknologi dari profil skill). */
  allowlist?: string[];
}

export interface VerifyOutcome {
  violations: Violation[];
  /** true = jangan pakai hasil LLM sama sekali */
  blocked: boolean;
}

export function verifyTailoredCv(
  tailored: MasterCv,
  facts: CvFact[],
  options: VerifyOptions = {},
): VerifyOutcome {
  const violations: Violation[] = [];

  const factTexts = facts.map((f) => f.text);
  const allowedNumbers = numberSet(facts.flatMap((f) => f.numbers));
  const allowlist = new Set((options.allowlist ?? []).map((s) => s.toLowerCase()));
  const factEntitySet = new Set(
    facts.flatMap((f) => f.entities.map((e) => e.toLowerCase().trim())),
  );
  const factsBlob = factTexts.join("\n").toLowerCase();

  const allTexts: string[] = [
    ...(tailored.summary ? [tailored.summary] : []),
    ...tailored.experience.flatMap((e) => [e.title, e.company, ...e.bullets]),
    ...tailored.education.map((e) => [e.degree, e.field, e.institution].filter(Boolean).join(" ")),
    ...tailored.skills,
    ...tailored.certifications.map((c) => c.name),
  ];

  // 1) Angka: setiap angka hasil harus ada di sumber. Ini cek paling penting —
  //    LLM paling sering mengarang persentase.
  for (const text of allTexts) {
    for (const m of text.matchAll(/[$€£]?\d[\d.,]*\s?(?:%|x\b|[kmb]\b)?/gi)) {
      const raw = m[0];
      const canonical = canonicalNumber(raw);
      const bare = canonical.replace(/[^\d.]/g, "");
      if (allowedNumbers.has(canonical) || (bare && allowedNumbers.has(bare))) continue;
      // Blocking bila angka membawa satuan/kuantitas/mata uang atau punya ≥2 digit.
      // "$2M", "95%", "1.22" = klaim terukur → blocking. "Kubernetes 1" = bisa jadi
      // bagian nama versi → peringatan non-blocking.
      const hasUnitOrCurrency = /[%xkmb]$/i.test(canonical) || /[$€£]/.test(raw);
      const blocking =
        hasUnitOrCurrency || bare.replace(/\D/g, "").length >= 2 || bare.includes(".");
      violations.push({
        kind: "unknown_number",
        detail: `Angka "${raw}" tidak ada di fakta sumber.`,
        rejectedText: text.slice(0, 200),
        blocking,
      });
    }
  }

  // 2) Entitas ber-sufiks organisasi: harus ada sumbernya.
  for (const text of allTexts) {
    for (const m of text.matchAll(ORG_SUFFIX_RE)) {
      const entity = m[0].trim();
      if (factEntitySet.has(entity.toLowerCase()) || factsBlob.includes(entity.toLowerCase())) continue;
      if (allowlist.has(entity.toLowerCase())) continue;
      violations.push({
        kind: "unknown_entity",
        detail: `Entitas "${entity}" tidak ada di fakta sumber.`,
        rejectedText: text.slice(0, 200),
        blocking: true,
      });
    }
  }

  // 3) Inflasi senioritas: judul peran baru tidak boleh lebih tinggi dari sumbernya.
  const sourceRoles = facts.filter((f) => f.kind === "role");
  const maxSourceRank = sourceRoles.reduce(
    (max, f) => Math.max(max, seniorityRank(f.text)),
    Number.NEGATIVE_INFINITY,
  );
  for (const exp of tailored.experience) {
    const rank = seniorityRank(exp.title);
    if (Number.isFinite(maxSourceRank) && rank > maxSourceRank) {
      violations.push({
        kind: "seniority_inflation",
        detail: `Judul "${exp.title}" (tingkat ${SENIORITY_LADDER[rank]}) melebihi tingkat tertinggi di sumber (${SENIORITY_LADDER[maxSourceRank]}).`,
        rejectedText: exp.title,
        blocking: true,
      });
    }
  }

  return { violations, blocked: violations.some((v) => v.blocking) };
}
