/**
 * Deterministic match scoring. No LLM: every component can be recomputed from
 * the master CV, job row, and extracted keywords.
 */
import type { CoverageReport, Keyword, MasterCv } from "@jh/core";
import { buildCoverageReport } from "@jh/cv";
import type { MatchSubscores } from "@jh/db";

export type SeniorityLevel = "junior" | "mid" | "senior" | "lead" | "principal";

export interface MatchJobInput {
  id: string;
  title: string;
  description?: string | null;
  seniority?: string | null;
  remote?: boolean | null;
  location?: string | null;
  postedAt?: string | Date | null;
  firstSeenAt?: string | Date | null;
}

export interface MatchScoreInput {
  masterCv: MasterCv;
  job: MatchJobInput;
  keywords: Keyword[];
  now?: Date;
}

export interface MatchScoreResult {
  score: number;
  subscores: MatchSubscores;
  reasons: string[];
  coverage: CoverageReport;
  model: string;
}

export const MATCH_MODEL = "deterministic-v1";

export const MATCH_WEIGHTS = {
  skill: 0.55,
  seniority: 0.2,
  location: 0.15,
  recency: 0.1,
} as const;

const SENIORITY_RANK: Record<SeniorityLevel, number> = {
  junior: 0,
  mid: 1,
  senior: 2,
  lead: 3,
  principal: 4,
};

const VALID_SENIORITY = new Set<SeniorityLevel>([
  "junior",
  "mid",
  "senior",
  "lead",
  "principal",
]);

export function inferSeniority(text: string | null | undefined): SeniorityLevel | null {
  const value = text?.toLowerCase() ?? "";
  if (!value) return null;
  if (/\b(principal|staff|distinguished|architect)\b/.test(value)) return "principal";
  if (/\b(head|lead|manager|supervisor|director|vp|vice president)\b/.test(value)) return "lead";
  if (/\b(senior|sr\.?)\b/.test(value)) return "senior";
  if (/\b(junior|jr\.?|intern|internship|entry|graduate|trainee)\b/.test(value)) return "junior";
  if (/\b(mid|intermediate|associate)\b/.test(value)) return "mid";
  return null;
}

function cvSeniority(masterCv: MasterCv): SeniorityLevel | null {
  for (const experience of masterCv.experience) {
    const level = inferSeniority(experience.title);
    if (level) return level;
  }
  return null;
}

function jobSeniority(job: MatchJobInput): SeniorityLevel | null {
  const explicit = job.seniority?.toLowerCase();
  if (explicit && VALID_SENIORITY.has(explicit as SeniorityLevel)) {
    return explicit as SeniorityLevel;
  }
  return inferSeniority(job.title);
}

function scoreSeniority(
  masterCv: MasterCv,
  job: MatchJobInput,
): { value: number; reason: string } {
  const cvLevel = cvSeniority(masterCv);
  const jobLevel = jobSeniority(job);
  if (!cvLevel || !jobLevel) {
    return {
      value: 0.6,
      reason: "Seniority tidak terdeteksi di CV atau lowongan — skor netral.",
    };
  }
  const distance = Math.abs(SENIORITY_RANK[cvLevel] - SENIORITY_RANK[jobLevel]);
  const value = Math.max(0, 1 - distance * 0.25);
  const label = distance === 0 ? "cocok" : `selisih ${distance} level`;
  return {
    value,
    reason: `Seniority: CV ${cvLevel}, lowongan ${jobLevel} — ${label}.`,
  };
}

const LOCATION_STOPWORDS = new Set([
  "remote",
  "hybrid",
  "onsite",
  "on-site",
  "anywhere",
  "worldwide",
  "global",
]);

function locationTokens(value: string | null | undefined): Set<string> {
  if (!value) return new Set();
  return new Set(
    value
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((token) => token.length >= 3 && !LOCATION_STOPWORDS.has(token)),
  );
}

function cvLocation(masterCv: MasterCv): string | null {
  if (masterCv.contact.location?.trim()) return masterCv.contact.location.trim();
  const experience = masterCv.experience.find((item) => item.location?.trim());
  return experience?.location?.trim() ?? null;
}

function scoreLocation(
  masterCv: MasterCv,
  job: MatchJobInput,
): { value: number; reason: string } {
  const location = job.location?.trim() ?? "";
  if (job.remote === true || /\b(remote|anywhere|worldwide)\b/i.test(location)) {
    return { value: 1, reason: "Lowongan remote — cocok." };
  }

  const userLocation = cvLocation(masterCv);
  if (!userLocation || !location) {
    return {
      value: 0.5,
      reason: "Lokasi CV atau lowongan tidak tersedia — skor netral.",
    };
  }

  const userTokens = locationTokens(userLocation);
  const jobTokens = locationTokens(location);
  const overlap = [...userTokens].some((token) => jobTokens.has(token));
  if (overlap) {
    return {
      value: 1,
      reason: `Lokasi cocok: CV ${userLocation}, lowongan ${location}.`,
    };
  }
  return {
    value: 0.2,
    reason: `Lokasi berbeda: CV ${userLocation}, lowongan ${location}.`,
  };
}

function scoreRecency(
  job: MatchJobInput,
  now: Date,
): { value: number; reason: string } {
  const raw = job.postedAt ?? job.firstSeenAt;
  const date = raw ? new Date(raw) : null;
  if (!date || Number.isNaN(date.getTime())) {
    return { value: 0.5, reason: "Tanggal lowongan tidak tersedia — skor netral." };
  }

  const days = Math.max(0, Math.floor((now.getTime() - date.getTime()) / 86_400_000));
  if (days <= 7) return { value: 1, reason: `Lowongan baru (${days} hari).` };
  if (days <= 30) return { value: 0.8, reason: `Lowongan berumur ${days} hari.` };
  if (days <= 60) return { value: 0.6, reason: `Lowongan berumur ${days} hari.` };
  if (days <= 90) return { value: 0.4, reason: `Lowongan berumur ${days} hari.` };
  return { value: 0.2, reason: `Lowongan sudah lama (${days} hari).` };
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

export function scoreMatch(input: MatchScoreInput): MatchScoreResult {
  const coverage = buildCoverageReport(input.masterCv, input.keywords);
  const skill = input.keywords.length > 0 ? coverage.score : 0.5;
  const skillReason =
    input.keywords.length === 0
      ? "Keyword lowongan tidak tersedia — skor skill netral."
      : (() => {
          const missing = coverage.items
            .filter((item) => item.bucket === "kurang")
            .sort((a, b) => b.weight - a.weight)
            .slice(0, 6)
            .map((item) => item.term);
          const base =
            `Keyword: ${Math.round(coverage.score * 100)}% cocok ` +
            `(must-have ${Math.round(coverage.mustHaveScore * 100)}%).`;
          return missing.length > 0 ? `${base} Kekurangan: ${missing.join(", ")}.` : base;
        })();

  const seniority = scoreSeniority(input.masterCv, input.job);
  const location = scoreLocation(input.masterCv, input.job);
  const recency = scoreRecency(input.job, input.now ?? new Date());

  const weighted =
    skill * MATCH_WEIGHTS.skill +
    seniority.value * MATCH_WEIGHTS.seniority +
    location.value * MATCH_WEIGHTS.location +
    recency.value * MATCH_WEIGHTS.recency;

  return {
    score: Math.max(0, Math.min(100, Math.round(weighted * 100))),
    subscores: {
      skill: round2(skill),
      seniority: round2(seniority.value),
      location: round2(location.value),
      recency: round2(recency.value),
    },
    reasons: [skillReason, seniority.reason, location.reason, recency.reason],
    coverage,
    model: MATCH_MODEL,
  };
}
