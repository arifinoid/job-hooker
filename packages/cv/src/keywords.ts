/**
 * ATS keyword engine (FR-ATS-1) + parseability linter (FR-ATS-3).
 * Sumber bobot: docs/02-tech-spec.md §7.3.
 *
 * Prinsip: engine TIDAK mengarang skill. Ia hanya memberi tahu apa yang disebut
 * lowongan dan apa yang TIDAK ada buktinya di master CV (gap report FR-ATS-2).
 */
import type { CoverageBucket, CoverageItem, CoverageReport, Keyword, LintFinding, MasterCv } from "@jh/core";

/** Stopword Inggris+Indonesia yang tidak pernah jadi keyword ATS. */
const STOPWORDS: Record<string, true> = {
  the: true, and: true, for: true, with: true, you: true, our: true, are: true, will: true,
  have: true, this: true, that: true, from: true, your: true, who: true, all: true, not: true,
  but: true, can: true, has: true, was: true, one: true, out: true, use: true, any: true,
  dan: true, atau: true, yang: true, untuk: true, dengan: true, pada: true, dari: true,
  adalah: true, akan: true, kami: true, anda: true, ini: true, itu: true, tidak: true,
  experience: true, work: true, team: true, teams: true, role: true, job: true, company: true,
  ability: true, strong: true, good: true, must: true, plus: true, etc: true, across: true,
  years: true, year: true, including: true, required: true, requirements: true, responsibilities: true,
  we: true, us: true, as: true, at: true, in: true, on: true, to: true, of: true, or: true, is: true,
};

/** Frasa teknologi yang harus dipertahankan sebagai satu token (mis. "node.js", "ci/cd"). */
const TECH_PATTERNS: RegExp =
  /\b(?:node\.js|react\.js|next\.js|vue\.js|express\.js|ci\/cd|s3|ec2|gcp|aws|azure|k8s|graphql|rest|grpc|postgres(?:ql)?|mysql|mongodb|redis|kafka|rabbitmq|elasticsearch|docker|kubernetes|terraform|ansible|jenkins|github actions|typescript|javascript|python|golang|java|kotlin|swift|rust|scala|ruby|php|laravel|django|flask|fastapi|spring|rails|\.net|c\+\+|c#|html|css|tailwind|webpack|vite|jest|pytest|playwright|cypress|cypress\.io|spark|hadoop|airflow|dbt|snowflake|bigquery|redshift|tableau|power bi|figma|jira|confluence|agile|scrum|kanban|tdd|bdd)\b/gi;

export interface ExtractKeywordsOptions {
  /** Kata kunci "must" dari judul lowongan selalu masuk daftar wajib. */
  title?: string;
  /** Batas jumlah keyword agar UI tidak kebanjiran; terberat dulu. */
  limit?: number;
}

/**
 * Bobot: term di judul = 3, muncul ≥3x = 2, muncul 2x = 1.5, sekali = 1.
 * Frekuensi tinggi menandakan requirement inti, bukan sekadar sebutan lewat.
 */
/** Bersihkan sisa markup/atribut dari deskripsi mentah agar tidak jadi "keyword". */
export function sanitizeDescription(description: string): string {
  return description
    .replace(/<[^>]+>/g, " ")
    .replace(/\bdata-[a-z-]+="[^"]*"/gi, " ")
    .replace(/\b(?:aria|class|style|href|target|rel|role|tabindex|dir|lang)=("[^"]*"|\S+)/gi, " ")
    .replace(/&#?\w+;/g, " ")
    .replace(/[{}<>\[\]]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function extractKeywords(description: string, options: ExtractKeywordsOptions = {}): Keyword[] {
  const text = sanitizeDescription(description).toLowerCase();
  const titleText = (options.title ?? "").toLowerCase();
  const counts = new Map<string, { term: string; count: number }>();

  const record = (raw: string) => {
    const termNorm = raw.toLowerCase().trim();
    if (!termNorm || STOPWORDS[termNorm] || termNorm.length < 2 || /^\d+$/.test(termNorm)) return;
    if (termNorm.includes("=") || termNorm.startsWith("data-") || termNorm.startsWith("-")) return;
    const entry = counts.get(termNorm);
    if (entry) entry.count++;
    else counts.set(termNorm, { term: raw.trim(), count: 1 });
  };

  // 1) Frasa teknologi: prioritas tertinggi, dihitung sekali per kemunculan.
  for (const m of text.matchAll(TECH_PATTERNS)) record(m[0]);

  // 2) Kata tunggal bermakna (>=3 huruf), untuk skill lunak/domain.
  for (const m of text.matchAll(/\b[a-z][a-z0-9.+#/-]{2,}\b/g)) record(m[0]);

  const keywords: Keyword[] = [];
  for (const [termNorm, { term, count }] of counts) {
    const inTitle = titleText.includes(termNorm);
    const weight = inTitle ? 3 : count >= 3 ? 2 : count === 2 ? 1.5 : 1;
    keywords.push({ term, termNorm, weight, kind: inTitle || count >= 3 ? "must" : "nice" });
  }

  keywords.sort((a, b) => b.weight - a.weight || a.termNorm.localeCompare(b.termNorm));
  const limit = options.limit ?? 40;
  return keywords.slice(0, limit);
}

/** Indeks bukti dari master CV: term → kalimat yang mendukung. */
export function buildEvidenceIndex(masterCv: MasterCv): Map<string, string> {
  const index = new Map<string, string>();
  const add = (text: string) => {
    for (const m of text.matchAll(/[A-Za-z][A-Za-z0-9.+#/-]{1,}/g)) {
      const key = m[0].toLowerCase();
      if (!index.has(key)) index.set(key, text);
    }
  };
  if (masterCv.summary) add(masterCv.summary);
  for (const exp of masterCv.experience) {
    add(`${exp.title} @ ${exp.company}`);
    for (const b of exp.bullets) add(b);
  }
  for (const edu of masterCv.education) add([edu.degree, edu.field, edu.institution].join(" "));
  for (const s of masterCv.skills) add(s);
  for (const c of masterCv.certifications) add(c.name);
  return index;
}

/** Empuk (stemming kasar): cukup memangkas sufiks umum agar "caching" ≈ "cache". */
function stem(term: string): string {
  return term
    .replace(/(ing|ed|es|s)$/i, "")
    .replace(/(tion|sion)$/i, "t");
}

/**
 * Gap report (FR-ATS-2). Bucket:
 * - "cukup": bukti literal ditemukan
 * - "lemah": hanya akar katanya ditemukan (mis. CV bilang "cache", lowongan "caching")
 * - "kurang": tidak ada bukti — inilah gap yang harus ditutup atau diakui
 */
export function buildCoverageReport(
  masterCv: MasterCv,
  keywords: Keyword[],
): CoverageReport {
  const evidence = buildEvidenceIndex(masterCv);
  const stems = new Set<string>();
  for (const key of evidence.keys()) stems.add(stem(key));

  const items: CoverageItem[] = keywords.map((kw) => {
    const literal = evidence.get(kw.termNorm);
    if (literal) {
      return { term: kw.term, bucket: "cukup", weight: kw.weight, evidence: truncate(literal) };
    }
    const stemHit = stems.has(stem(kw.termNorm));
    if (stemHit) return { term: kw.term, bucket: "lemah", weight: kw.weight };
    return { term: kw.term, bucket: "kurang", weight: kw.weight };
  });

  const total = items.reduce((sum, i) => sum + i.weight, 0);
  const earned = items.reduce(
    (sum, i) => sum + i.weight * (i.bucket === "cukup" ? 1 : i.bucket === "lemah" ? 0.5 : 0),
    0,
  );
  const mustItems = items.filter((i) => i.weight >= 2);
  const mustTotal = mustItems.reduce((s, i) => s + i.weight, 0);
  const mustEarned = mustItems.reduce(
    (s, i) => s + i.weight * (i.bucket === "cukup" ? 1 : i.bucket === "lemah" ? 0.5 : 0),
    0,
  );

  return {
    score: total === 0 ? 0 : round2(earned / total),
    mustHaveScore: mustTotal === 0 ? 0 : round2(mustEarned / mustTotal),
    items,
  };
}

function truncate(text: string, max = 120): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export type BucketOf = (item: CoverageItem) => CoverageBucket;

/**
 * Parseability linter (FR-ATS-3). Cek yang benar-benar membuat ATS gagal membaca:
 * - tabel/kolom (teks berbaris jadi bercampur)
 * - header/footer menyimpang
 * - kontak tidak di area yang dibaca
 * - tanggal tidak konsisten
 * Ini bukan cek selera desain.
 */
export function lintCv(masterCv: MasterCv, rawText: string): LintFinding[] {
  const findings: LintFinding[] = [];

  // 1) Tabel/multi-kolom pada PDF membuat urutan baca kacau.
  if (/\t{2,}| {4,}\S+ {4,}\S+/.test(rawText)) {
    findings.push({
      severity: "warning",
      code: "MULTI_COLUMN",
      message:
        "Terdeteksi teks berkolom/tabel. Banyak ATS menggabungkan kolom sehingga urutan kalimat jadi salah.",
    });
  }

  // 2) Kontak harus ada dan tidak tersembunyi di footer.
  if (!masterCv.contact.email) {
    findings.push({
      severity: "error",
      code: "NO_EMAIL",
      message: "Email tidak terdeteksi. ATS hampir selalu membutuhkan email di badan dokumen (bukan header/footer).",
    });
  }
  if (!masterCv.contact.phone) {
    findings.push({
      severity: "warning",
      code: "NO_PHONE",
      message: "Telepon tidak terdeteksi. Isi bila lowongan mensyaratkan kontak langsung.",
    });
  }
  if (!masterCv.contact.name) {
    findings.push({
      severity: "error",
      code: "NO_NAME",
      message: "Nama tidak terdeteksi di bagian atas dokumen.",
    });
  }

  // 3) Konsistensi tanggal: adanya 'Present' tanpa rentang akan mengacaukan parsing durasi.
  for (const [i, exp] of masterCv.experience.entries()) {
    if (!exp.start) {
      findings.push({
        severity: "warning",
        code: "EXP_MISSING_DATE",
        message: `Pengalaman #${i + 1} (${exp.company}) tidak punya tanggal mulai.`,
        locator: { section: "experience", index: i },
      });
    }
  }

  // 4) Bullet terlalu panjang membuat ATS memotong konteks dan sulit dipindai manusia.
  for (const [i, exp] of masterCv.experience.entries()) {
    for (const [j, b] of exp.bullets.entries()) {
      if (b.length > 300) {
        findings.push({
          severity: "info",
          code: "BULLET_TOO_LONG",
          message: `Bullet ${j + 1} pada ${exp.company} panjangnya ${b.length} karakter (>300).`,
          locator: { section: "experience", index: i },
        });
      }
    }
  }

  // 5) Skill section yang hampir kosong = ATS tidak menemukan apa pun untuk dicocokkan.
  if (masterCv.skills.length < 5) {
    findings.push({
      severity: "warning",
      code: "SKILLS_THIN",
      message: `Hanya ${masterCv.skills.length} skill terdeteksi. ATS modern mencocokkan skill bagian ini.`,
    });
  }

  return findings;
}
