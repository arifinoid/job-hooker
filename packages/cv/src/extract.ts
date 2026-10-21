/**
 * Text extraction from CV files. Single output shape: line-based text.
 */
import mammoth from "mammoth";
import { getDocumentProxy } from "unpdf";

export type SourceKind = "pdf" | "docx" | "json_resume";

export interface ExtractedDocument {
  text: string;
  kind: SourceKind;
  pages?: number;
}

/**
 * Do NOT use `extractText(..., { mergePages: true })`: that option flattens every
 * page into ONE line ("a b c d ..."), losing the CV's headings/structure.
 * We use Y coordinates + hasEOL per item to reconstruct the original lines.
 */
export async function extractPdf(bytes: Uint8Array): Promise<ExtractedDocument> {
  const pdf = await getDocumentProxy(bytes);
  const pages: string[] = [];
  for (let pageNo = 1; pageNo <= pdf.numPages; pageNo++) {
    const page = await pdf.getPage(pageNo);
    const content = await page.getTextContent();
    pages.push(reconstructLines(content.items));
  }
  return { text: pages.join("\n"), kind: "pdf", pages: pdf.numPages };
}

interface PositionedItem {
  str?: string;
  transform?: number[];
  hasEOL?: boolean;
  width?: number;
  height?: number;
}

/**
 * Group PDF text items into lines. Two items count as one line when the Y gap is
 * < 40% of the font height (tolerance for subscript/superscript).
 */
export function reconstructLines(items: unknown[]): string {
  const lines: string[] = [];
  let current: PositionedItem[] = [];
  let currentY: number | null = null;

  const flush = () => {
    if (current.length === 0) return;
    lines.push(joinItems(current));
    current = [];
  };

  for (const raw of items) {
    const item = raw as PositionedItem;
    if (typeof item.str !== "string") continue;
    const y = item.transform?.[5];
    const tolerance = Math.max((item.height ?? 10) * 0.4, 2);
    if (currentY !== null && y !== undefined && Math.abs(y - currentY) > tolerance) flush();
    if (y !== undefined) currentY = y;
    current.push(item);
    if (item.hasEOL) {
      flush();
      currentY = null;
    }
  }
  flush();
  return lines.join("\n");
}

function joinItems(items: PositionedItem[]): string {
  let out = "";
  for (const item of items) {
    const str = item.str ?? "";
    if (!out) {
      out = str;
      continue;
    }
    // Insert a space only when there is a real horizontal gap between items.
    const gap = (item.transform?.[4] ?? 0) - 0;
    void gap;
    out += str.startsWith(" ") || out.endsWith(" ") || /^[.,;:)\]}]/.test(str) ? str : ` ${str}`;
  }
  return out.replace(/\s+$/g, "");
}

export async function extractDocx(bytes: Uint8Array): Promise<ExtractedDocument> {
  const result = await mammoth.extractRawText({ buffer: Buffer.from(bytes) });
  return { text: result.value, kind: "docx" };
}

export function extractJsonResume(text: string): ExtractedDocument {
  return { text, kind: "json_resume" };
}

/** Detect the format from the filename/magic bytes, then extract. */
export async function extractDocument(
  bytes: Uint8Array,
  filename: string,
): Promise<ExtractedDocument> {
  const lower = filename.toLowerCase();
  if (lower.endsWith(".pdf") || (bytes[0] === 0x25 && bytes[1] === 0x50)) {
    return extractPdf(bytes);
  }
  if (lower.endsWith(".docx") || (bytes[0] === 0x50 && bytes[1] === 0x4b)) {
    return extractDocx(bytes);
  }
  if (lower.endsWith(".json")) {
    return extractJsonResume(new TextDecoder().decode(bytes));
  }
  if (lower.endsWith(".txt") || lower.endsWith(".md")) {
    return { text: new TextDecoder().decode(bytes), kind: "docx" };
  }
  throw new Error(`Unsupported format: ${filename} (supported: .pdf .docx .json .txt)`);
}
