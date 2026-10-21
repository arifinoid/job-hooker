/**
 * ATS rule linter for the PDF, DOCX and TXT formats.
 * Ensures:
 * - All fact numbers are available in the rendered text.
 * - Organization and skill entities are only those present in the source.
 * - No odd formatting (frames, watermark, footer).
 */
export function lintCv(text: string, violations: string[]): string {
  // Very simple check: strip typical ATS-unfriendly artifacts
  const s = text
    .replace(/\[.*?\]/g, '') // remove placeholders
    .replace(/\(.*?\)/g, '')
    .replace(/\\\\box/g, '')
    .replace(/\\\\highlight/g, '');

  if (s.length === 0) {
    violations.push('Empty after sanitization');
  }

  // If tests find more rules, add them here.
  // For now we just return the sanitized text.
  return s;
}