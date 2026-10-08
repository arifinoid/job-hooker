/**
 * Normalisasi teks + hashing. Dipakai semua connector agar konsisten,
 * jadi ini nama domain yang stabil (bukan helper sekali pakai).
 */
import type { RawJob, NormalizedJob, Seniority } from "./types.ts";

const SENIORITY_RULES: { pattern: RegExp; level: Seniority }[] = [
  { pattern: /\b(intern|internship|trainee|apprentice)\b/i, level: "junior" },
  { pattern: /\b(entry[- ]level|graduate|fresh)\b/i, level: "junior" },
  { pattern: /\b(junior|jr\.?|sde\s?1|i{1}\b)\b/i, level: "junior" },
  { pattern: /\b(staff|principal|architect|distinguished)\b/i, level: "principal" },
  { pattern: /\b(head|director|vp|chief|cto|manager|lead|leader)\b/i, level: "lead" },
  { pattern: /\b(senior|sr\.?|sde\s?(3|4)|iii)\b/i, level: "senior" },
];

/** Nama perusahaan dari teks mentah; "Michael Page logo" → "michael page". */
export function normalizeCompany(value: string | undefined): string {
  if (!value) return "";
  return value
    .replace(/\s+logo$/i, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function normalizeTitle(value: string): string {
  return value
    .toLowerCase()
    .replace(/\([^)]*\)/g, " ") // buang "(m/f/d)", "(remote)"
    .replace(/\b(h\/f|m\/f\/d|m\/w\/d|f\/m\/d)\b/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** "Dubai, UAE" dan "Dubai" harus cocok saat dedupe → ambil segmen pertama. */
export function normalizeLocation(value: string | undefined): string {
  if (!value) return "";
  const firstSegment = value.split(",")[0] ?? "";
  return firstSegment
    .toLowerCase()
    .replace(/\b(metropolitan area|area|city)\b/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** Seniority dari judul; sumber boleh menimpa dengan nilai yang lebih akurat. */
export function inferSeniority(title: string): Seniority | undefined {
  for (const rule of SENIORITY_RULES) {
    if (rule.pattern.test(title)) return rule.level;
  }
  return undefined;
}

/** Map label level karier mentah (mis. Bayt "Management") → Seniority. */
export function mapCareerLevel(label: string | undefined): Seniority | undefined {
  if (!label) return undefined;
  const value = label.toLowerCase();
  if (value.includes("management") || value.includes("executive")) return "lead";
  if (value.includes("senior")) return "senior";
  if (value.includes("mid")) return "mid";
  if (value.includes("junior") || value.includes("entry") || value.includes("fresh")) return "junior";
  return undefined;
}

/** Teks deskripsi dinormalkan agar hash stabil terhadap perbedaan whitespace. */
export function descriptionHash(description: string | undefined): string {
  const normalized = (description ?? "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
  return new Bun.CryptoHasher("sha256").update(normalized).digest("hex");
}

const HTML_ENTITIES: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ",
  "#39": "'", "#x27": "'", "#x2F": "/", "#47": "/",
};

/** HTML → teks polos. Dipakai connector (Greenhouse mengirim konten ter-escape) dan renderer. */
export function htmlToText(html: string | undefined): string {
  if (!html) return "";
  return html
    .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(/<\/(p|div|li|h[1-6]|tr)>/gi, "\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<li[^>]*>/gi, "- ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&#?\w+;/g, (m) => HTML_ENTITIES[m.slice(1, -1).toLowerCase()] ?? m)
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * Kunci dedupe lintas sumber (FR-JOB-3).
 * Sengaja TIDAK memakai deskripsi: dua board sering memotong deskripsi berbeda
 * untuk lowongan yang sama, sedangkan perusahaan+judul+lokasi stabil.
 * Presisi diutamakan (AC2): judul mirip di perusahaan berbeda TIDAK dianggap sama.
 * Bila perusahaan tidak diketahui, kunci dibuat unik per sumber+id — kalau tidak,
 * semua lowongan tanpa nama perusahaan dengan judul sama akan tergabung keliru.
 */
export function dedupeKey(
  companyNorm: string,
  titleNorm: string,
  locationNorm: string,
  fallback?: { source: string; sourceJobId: string },
): string {
  const basis =
    companyNorm.length > 0
      ? `${companyNorm}|${titleNorm}|${locationNorm}`
      : `unknown|${fallback?.source ?? "?"}|${fallback?.sourceJobId ?? "?"}`;
  return new Bun.CryptoHasher("sha256").update(basis).digest("hex").slice(0, 32);
}

export function normalizeJob(input: RawJob): NormalizedJob {
  const companyNorm = normalizeCompany(input.company);
  const titleNorm = normalizeTitle(input.title);
  const locationNorm = normalizeLocation(input.location);
  return {
    ...input,
    titleNorm,
    companyNorm,
    locationNorm,
    descriptionHash: descriptionHash(input.description),
    dedupeKey: dedupeKey(companyNorm, titleNorm, locationNorm, {
      source: input.source,
      sourceJobId: input.sourceJobId,
    }),
    seniority: input.seniority ?? inferSeniority(input.title),
  };
}
