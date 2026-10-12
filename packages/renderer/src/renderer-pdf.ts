/**
 * PDF renderer: HTML template → Puppeteer (Chromium) → PDF.
 * Layout ATS-friendly: single column, no tables for content, DOM reading order.
 */
import type { MasterCv } from '@jh/core';
import puppeteer from 'puppeteer';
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
body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;font-size:11pt;line-height:1.5;color:#111;padding:40px;max-width:800px;margin:0 auto}
.section{margin-bottom:24px}
.section-title{font-size:13pt;font-weight:600;color:#222;border-bottom:1px solid #ddd;padding-bottom:4px;margin-bottom:12px;text-transform:uppercase;letter-spacing:.5px}
.contact-line{margin:2px 0}.contact-line a{color:inherit;text-decoration:none}
.experience-item,.education-item,.project-item,.cert-item{margin-bottom:16px}
.exp-header,.edu-header{display:flex;justify-content:space-between;gap:16px;flex-wrap:wrap}
.exp-title,.edu-degree{font-weight:600}.exp-company,.edu-institution{color:#444}
.exp-dates,.edu-dates{color:#666;font-size:10pt;white-space:nowrap}
.bullets{margin-top:8px;padding-left:20px}.bullets li{margin-bottom:4px}
.skills-list{display:flex;flex-wrap:wrap;gap:6px}
.skill-tag{background:#f0f0f0;padding:2px 8px;border-radius:3px;font-size:10pt}
.projects-list,.certs-list{display:flex;flex-direction:column;gap:8px}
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
    const dates = `${esc(e.start)} – ${esc(e.end ?? 'Present')}`;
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
    const dates = [e.start, e.end].filter(Boolean).map(esc).join(' – ');
    parts.push('<div class="education-item"><div class="edu-header"><div>');
    parts.push(`<div class="edu-degree">${esc(e.degree)}</div>`);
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

export async function renderPdf(cv: MasterCv): Promise<Uint8Array> {
  const html = buildHtml(cv);

  const browser = await puppeteer.launch({
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox'],
  });

  try {
    const page = await browser.newPage();
    await page.setContent(html, { waitUntil: 'networkidle0' });
    const pdf = await page.pdf({
      format: 'A4',
      printBackground: true,
      margin: { top: '20mm', right: '20mm', bottom: '20mm', left: '20mm' },
    });
    return pdf;
  } finally {
    await browser.close();
  }
}

/** Render PDF lalu lint (text proxy dari HTML untuk round-trip check) */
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
