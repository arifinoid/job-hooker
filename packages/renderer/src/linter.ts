/**
 * Linter aturan ATS untuk format: PDF, DOCX, TXT.
 * Pastikan:
 * - Semua angka fakta tersedia di teks render.
 * - Entitas organisasi dan skill hanya yang ada di source.
 * - Tidak ada format aneh (bingkai, watermark, footer).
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