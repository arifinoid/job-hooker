/**
 * Question keys for the answer bank (JH-089).
 *
 * Two wordings of the same question have to produce the same key, otherwise a
 * stored answer never matches the form in front of it: ATS labels differ by
 * punctuation, a trailing asterisk for "required", curly quotes and stray
 * whitespace.
 */

/** Lowercase, no punctuation, single spaces. Words and digits are kept. */
export function normalizeQuestion(text: string): string {
  return text
    .toLowerCase()
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/\*/g, " ")
    .replace(/[^a-z0-9' ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}
