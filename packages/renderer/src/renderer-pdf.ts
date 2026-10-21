/**
 * PDF renderer: HTML template → Chromium (Playwright) → PDF.
 * Layout ATS-friendly: single column, no tables for content, DOM reading order.
 */
import type { MasterCv } from '@jh/core';
import { launchChromium } from '@jh/browser';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { lintCv } from './linter.ts';

function esc(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildHtml(cv: MasterCv): string {
  const parts: string[] = [];

  parts.push(`<!DOCTYPE html><html><head><meta charset="utf-8"><style>
*{box-sizing:border-box;margin:0;padding:0}
body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;font-size:10pt;line-height:1.26;color:#111;padding:28px;max-width:800px;margin:0 auto}
.section{margin-bottom:11px}
.section-title{font-size:11.5pt;font-weight:600;color:#222;border-bottom:1px solid #ddd;padding-bottom:3px;margin-bottom:7px;text-transform:uppercase;letter-spacing:.5px}
.contact-line{margin:1px 0}.contact-line a{color:inherit;text-decoration:none}
.experience-item,.education-item,.project-item,.cert-item{margin-bottom:8px;break-inside:avoid;page-break-inside:avoid}
.exp-header,.edu-header{display:flex;justify-content:space-between;gap:16px;flex-wrap:wrap}
.exp-title,.edu-degree{font-weight:600}.exp-company,.edu-institution{color:#444}
.exp-dates,.edu-dates{color:#666;font-size:9.5pt;white-space:nowrap}
.bullets{margin-top:5px;padding-left:16px}.bullets li{margin-bottom:2px}
.skills-list{display:flex;flex-wrap:wrap;gap:5px}
.skill-tag{background:#f0f0f0;padding:1px 7px;border-radius:3px;font-size:9.5pt}
.projects-list,.certs-list{display:flex;flex-direction:column;gap:6px}
.project-name,.cert-name{font-weight:600}
.project-desc,.cert-issuer{color:#444;font-size:10pt}
.project-links,.cert-date{font-size:9pt;color:#666}
@media print{body{padding:0}.section-title{border-bottom-color:#999}}
</style></head><body>`);

  // Contact
  parts.push('<div class="section"><div class="section-title">Contact</div>');
  parts.push(`<div class="contact-line">${esc(cv.contact.name)}</div>`);
  if (cv.contact.email)
    parts.push(`<div class="contact-line"><a href="mailto:${esc(cv.contact.email)}">${esc(cv.contact.email)}</a></div>`);
  if (cv.contact.phone) parts.push(`<div class="contact-line">${esc(cv.contact.phone)}</div>`);
  if (cv.contact.location) parts.push(`<div class="contact-line">${esc(cv.contact.location)}</div>`);
  for (const l of cv.contact.links ?? [])
    parts.push(`<div class="contact-line"><a href="${esc(l)}">${esc(l)}</a></div>`);
  parts.push('</div>');

  // Summary
  if (cv.summary) {
    parts.push('<div class="section"><div class="section-title">Summary</div>');
    parts.push(`<div>${esc(cv.summary)}</div></div>`);
  }

  // Experience
  parts.push('<div class="section"><div class="section-title">Experience</div>');
  for (const e of cv.experience ?? []) {
    const dates = `${esc(e.start ?? '')} – ${esc(e.end ?? 'Present')}`;
    const loc = e.location ? `${esc(e.location)} • ` : '';
    parts.push('<div class="experience-item"><div class="exp-header"><div>');
    parts.push(`<div class="exp-title">${esc(e.title)}</div>`);
    parts.push(`<div class="exp-company">${esc(e.company)}</div>`);
    parts.push(`</div><div class="exp-dates">${loc}${dates}</div></div>`);
    if ((e.bullets ?? []).length) {
      parts.push('<ul class="bullets">');
      for (const b of e.bullets ?? []) parts.push(`<li>${esc(b)}</li>`);
      parts.push('</ul>');
    }
    parts.push('</div>');
  }
  parts.push('</div>');

  // Education
  parts.push('<div class="section"><div class="section-title">Education</div>');
  for (const e of cv.education ?? []) {
    const dates = [e.start, e.end].filter((v): v is string => Boolean(v)).map(esc).join(' – ');
    parts.push('<div class="education-item"><div class="edu-header"><div>');
    parts.push(`<div class="edu-degree">${esc(e.degree ?? '')}</div>`);
    parts.push(`<div class="edu-institution">${esc(e.institution)}</div>`);
    parts.push(`</div><div class="edu-dates">${dates}</div></div>`);
    if (e.field) parts.push(`<div>${esc(e.field)}</div>`);
    parts.push('</div>');
  }
  parts.push('</div>');

  // Skills
  if ((cv.skills ?? []).length) {
    parts.push('<div class="section"><div class="section-title">Skills</div><div class="skills-list">');
    for (const s of cv.skills ?? []) parts.push(`<span class="skill-tag">${esc(s)}</span>`);
    parts.push('</div></div>');
  }

  // Projects
  if ((cv.projects ?? []).length) {
    parts.push('<div class="section"><div class="section-title">Projects</div><div class="projects-list">');
    for (const p of cv.projects ?? []) {
      parts.push('<div class="project-item">');
      parts.push(`<div class="project-name">${esc(p.name)}</div>`);
      parts.push(`<div class="project-desc">${esc(p.description)}</div>`);
      for (const l of p.links ?? [])
        parts.push(`<div class="project-links"><a href="${esc(l)}">${esc(l)}</a></div>`);
      parts.push('</div>');
    }
    parts.push('</div></div>');
  }

  // Certifications
  if ((cv.certifications ?? []).length) {
    parts.push('<div class="section"><div class="section-title">Certifications</div><div class="certs-list">');
    for (const c of cv.certifications ?? []) {
      parts.push('<div class="cert-item">');
      parts.push(`<div class="cert-name">${esc(c.name)}</div>`);
      if (c.issuer) parts.push(`<div class="cert-issuer">${esc(c.issuer)}</div>`);
      if (c.date) parts.push(`<div class="cert-date">${esc(c.date)}</div>`);
      parts.push('</div>');
    }
    parts.push('</div></div>');
  }

  parts.push('</body></html>');
  return parts.join('\n');
}

/**
 * Deterministic fallback used when Chromium is unavailable (e.g. a host without libglib).
 * Not a replacement for the HTML layout, but it still produces an ATS-friendly PDF with
 * extractable text.
 */
async function renderPdfWithPdfLib(cv: MasterCv): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);

  const pageWidth = 595.28;
  const pageHeight = 841.89;
  const margin = 48;
  const maxWidth = pageWidth - margin * 2;
  let page = doc.addPage([pageWidth, pageHeight]);
  let y = pageHeight - margin;

  const ascii = (value: string) =>
    value
      .replace(/[–—]/g, '-')
      .replace(/[•·]/g, '*')
      .replace(/[^\x20-\x7E]/g, ' ');

  const wrap = (text: string, size: number, useBold = false): string[] => {
    const selected = useBold ? bold : font;
    const lines: string[] = [];
    for (const paragraph of ascii(text).split('\n')) {
      const words = paragraph.split(/\s+/).filter(Boolean);
      let current = '';
      for (const word of words) {
        const candidate = current ? `${current} ${word}` : word;
        if (selected.widthOfTextAtSize(candidate, size) <= maxWidth) {
          current = candidate;
        } else {
          if (current) lines.push(current);
          current = word;
        }
      }
      lines.push(current);
    }
    return lines.length > 0 ? lines : [''];
  };

  const ensureSpace = (height: number) => {
    if (y - height < margin) {
      page = doc.addPage([pageWidth, pageHeight]);
      y = pageHeight - margin;
    }
  };

  const write = (text: string, size = 10, options: { bold?: boolean; gap?: number } = {}) => {
    const lineHeight = size * 1.35;
    for (const line of wrap(text, size, options.bold)) {
      ensureSpace(lineHeight);
      page.drawText(line, {
        x: margin,
        y: y - size,
        size,
        font: options.bold ? bold : font,
        color: rgb(0.07, 0.07, 0.07),
      });
      y -= lineHeight;
    }
    y -= options.gap ?? 0;
  };

  const heading = (text: string) => {
    ensureSpace(24);
    y -= 8;
    write(text.toUpperCase(), 11, { bold: true, gap: 2 });
    page.drawLine({
      start: { x: margin, y },
      end: { x: pageWidth - margin, y },
      thickness: 0.7,
      color: rgb(0.75, 0.75, 0.75),
    });
    y -= 6;
  };

  write(cv.contact.name, 18, { bold: true, gap: 2 });
  const contact = [cv.contact.email, cv.contact.phone, cv.contact.location, ...(cv.contact.links ?? [])]
    .filter((value): value is string => Boolean(value))
    .join(' | ');
  if (contact) write(contact, 9, { gap: 4 });

  if (cv.summary) {
    heading('Summary');
    write(cv.summary, 10, { gap: 4 });
  }

  if ((cv.experience ?? []).length > 0) {
    heading('Experience');
    for (const exp of cv.experience) {
      const dates = [exp.start, exp.end ?? 'Present'].filter(Boolean).join(' - ');
      write(`${exp.title} | ${exp.company}${exp.location ? ` | ${exp.location}` : ''} | ${dates}`, 10, {
        bold: true,
        gap: 1,
      });
      for (const bullet of exp.bullets ?? []) write(`- ${bullet}`, 10);
      y -= 4;
    }
  }

  if ((cv.education ?? []).length > 0) {
    heading('Education');
    for (const edu of cv.education) {
      const dates = [edu.start, edu.end].filter(Boolean).join(' - ');
      const degree = [edu.degree, edu.field].filter(Boolean).join(', ');
      write(`${degree || edu.institution}${degree ? ` | ${edu.institution}` : ''}${dates ? ` | ${dates}` : ''}`, 10, {
        bold: true,
        gap: 1,
      });
    }
  }

  if ((cv.skills ?? []).length > 0) {
    heading('Skills');
    write(cv.skills.join(', '), 10);
  }

  if ((cv.projects ?? []).length > 0) {
    heading('Projects');
    for (const project of cv.projects) {
      write(project.name, 10, { bold: true, gap: 1 });
      write(project.description, 10);
      for (const link of project.links ?? []) write(link, 9);
      y -= 3;
    }
  }

  if ((cv.certifications ?? []).length > 0) {
    heading('Certifications');
    for (const cert of cv.certifications) {
      const detail = [cert.issuer, cert.date].filter(Boolean).join(' | ');
      write(`${cert.name}${detail ? ` | ${detail}` : ''}`, 10);
    }
  }

  return doc.save();
}

export async function renderPdf(cv: MasterCv): Promise<Uint8Array> {
  const html = buildHtml(cv);

  try {
    const { browser } = await launchChromium();

    try {
      const page = await browser.newPage();
      await page.setContent(html, { waitUntil: 'load' });
      const pdf = await page.pdf({
        format: 'A4',
        printBackground: true,
        margin: { top: '11mm', right: '12mm', bottom: '11mm', left: '12mm' },
      });
      return new Uint8Array(pdf);
    } finally {
      await browser.close();
    }
  } catch (err) {
    console.warn(
      `[renderer] Chromium unavailable, using the pdf-lib fallback: ${
        err instanceof Error ? err.message.split('\n')[0] : String(err)
      }`,
    );
    return renderPdfWithPdfLib(cv);
  }
}

/** Renders the PDF then lints it (text proxy from the HTML for the round-trip check) */
export async function renderPdfAndLint(
  cv: MasterCv,
): Promise<{ pdf: Uint8Array; violations: string[] }> {
  const pdf = await renderPdf(cv);

  const html = buildHtml(cv);
  const textProxy = html
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const violations: string[] = [];
  lintCv(textProxy, violations);

  return { pdf, violations };
}
