/**
 * TXT renderer: just the raw fields, minimal formatting.
 */
import type { MasterCv } from '@jh/core';

export function renderTxt(cv: MasterCv): string {
  const lines = [];

  lines.push('CONTACT');
  lines.push(cv.contact.name);
  lines.push('');
  lines.push('SKILLS');
  lines.push((cv.skills ?? []).join(', '));
  lines.push('');
  lines.push('EXPERIENCE');
  for (const exp of cv.experience ?? []) {
    lines.push(`${exp.title} at ${exp.company}`);
    for (const bullet of exp.bullets ?? []) {
      lines.push(`- ${bullet}`);
    }
    lines.push('');
  }
  lines.push('EDUCATION');
  for (const edu of cv.education ?? []) {
    lines.push(`${edu.degree} at ${edu.institution}`);
  }

  return lines.join('\\n');
}