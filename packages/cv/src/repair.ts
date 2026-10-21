/**
 * Repair for CVs parsed before the wrapped-bullet fix (parser < 0.3.0).
 *
 * PDF extraction keeps the visual line breaks of a bullet, so an older parse
 * stored one bullet as two entries: the first cut off mid-sentence, the second a
 * stray fragment. This merges them back.
 */
import type { Experience, MasterCv } from "@jh/core";
import { endsSentence } from "./parse.ts";

export interface RepairResult {
  cv: MasterCv;
  /** How many bullets were merged back together. */
  merged: number;
}

/** Merges a bullet that does not end a sentence with the bullet that follows it. */
export function mergeSplitBullets(bullets: string[]): { bullets: string[]; merged: number } {
  const out: string[] = [];
  let merged = 0;

  for (const bullet of bullets) {
    const previous = out[out.length - 1];
    if (previous !== undefined && !endsSentence(previous)) {
      out[out.length - 1] = `${previous} ${bullet}`.trim();
      merged += 1;
      continue;
    }
    out.push(bullet);
  }

  return { bullets: out, merged };
}

function repairExperience(experience: Experience[]): { experience: Experience[]; merged: number } {
  let merged = 0;
  const repaired = experience.map((exp) => {
    const result = mergeSplitBullets(exp.bullets ?? []);
    merged += result.merged;
    return result.merged > 0 ? { ...exp, bullets: result.bullets } : exp;
  });
  return { experience: repaired, merged };
}

/** Returns a copy of the CV with split bullets merged back together. */
export function repairMasterCv(cv: MasterCv): RepairResult {
  const { experience, merged } = repairExperience(cv.experience ?? []);
  return {
    cv: merged > 0 ? { ...cv, experience } : cv,
    merged,
  };
}
