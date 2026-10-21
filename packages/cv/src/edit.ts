import type {
  Certification,
  Contact,
  Education,
  Experience,
  MasterCv,
  Project,
} from "@jh/core";

/** A safe patch for editing the master CV. */
export interface CvEditPatch {
  contact?: Partial<Contact>;
  summary?: string | null;
  experience?: Experience[];
  education?: Education[];
  skills?: string[];
  projects?: Project[];
  certifications?: Certification[];
}

export function hasCvEdit(patch: CvEditPatch): boolean {
  return Object.values(patch).some((value) => value !== undefined);
}

function normalizeSkills(skills: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const skill of skills) {
    const trimmed = skill.trim();
    if (!trimmed || seen.has(trimmed.toLowerCase())) continue;
    seen.add(trimmed.toLowerCase());
    result.push(trimmed);
  }
  return result;
}

/**
 * Apply a patch to the master CV without mutating the old object.
 * Fields that are not sent are preserved; contact is merged field by field.
 */
export function applyCvEdit(current: MasterCv, patch: CvEditPatch): MasterCv {
  const next: MasterCv = structuredClone(current);

  if (patch.contact) {
    next.contact = {
      ...next.contact,
      ...patch.contact,
      links: patch.contact.links ?? next.contact.links ?? [],
    };
  }

  if (patch.summary !== undefined) {
    const summary = patch.summary?.trim() ?? "";
    if (summary) next.summary = summary;
    else delete next.summary;
  }

  if (patch.experience !== undefined) next.experience = structuredClone(patch.experience);
  if (patch.education !== undefined) next.education = structuredClone(patch.education);
  if (patch.skills !== undefined) next.skills = normalizeSkills(patch.skills);
  if (patch.projects !== undefined) next.projects = structuredClone(patch.projects);
  if (patch.certifications !== undefined) {
    next.certifications = structuredClone(patch.certifications);
  }

  return next;
}
