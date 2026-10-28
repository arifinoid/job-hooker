/**
 * DOCX renderer: MasterCv → docx library → .docx file.
 * ATS-friendly: single column, proper heading styles, no tables for content.
 */
import type { MasterCv } from '@jh/core';
import {
  Document,
  Packer,
  Paragraph,
  TextRun,
  HeadingLevel,
  AlignmentType,
  BorderStyle,
  ExternalHyperlink,
} from 'docx';
import { lintCv } from './linter.ts';

function hr(): Paragraph {
  return new Paragraph({
    border: { bottom: { color: '999999', space: 1, style: BorderStyle.SINGLE, size: 6 } },
    spacing: { before: 120, after: 120 },
  });
}

function heading(text: string): Paragraph {
  return new Paragraph({
    text,
    heading: HeadingLevel.HEADING_2,
    thematicBreak: true,
    spacing: { before: 240, after: 120 },
  });
}

function body(text: string, bold = false): Paragraph {
  return new Paragraph({
    children: [new TextRun({ text, bold, size: 22 })],
    spacing: { after: 80 },
  });
}

function bullet(text: string): Paragraph {
  return new Paragraph({
    text,
    bullet: { level: 0 },
    indent: { left: 720, hanging: 360 },
    spacing: { after: 60 },
  });
}

function link(url: string, text?: string): Paragraph {
  return new Paragraph({
    children: [new TextRun({ text: text ?? url, color: '0000EE', underline: { type: 'single' }, size: 22 })],
    spacing: { after: 60 },
  });
}

function expItem(exp: NonNullable<MasterCv['experience']>[0]): Paragraph[] {
  const paras: Paragraph[] = [];
  
  // Title + Company
  paras.push(new Paragraph({
    children: [
      new TextRun({ text: exp.title, bold: true, size: 24 }),
      new TextRun({ text: ' | ', size: 22, color: '666666' }),
      new TextRun({ text: exp.company, size: 22, color: '444444' }),
    ],
    spacing: { after: 40 },
  }));
  
  // Location + Dates
  const locDateParts: string[] = [];
  if (exp.location) locDateParts.push(exp.location);
  locDateParts.push(`${exp.start} – ${exp.end ?? 'Present'}`);
  paras.push(new Paragraph({
    children: [new TextRun({ text: locDateParts.join(' • '), size: 20, color: '666666' })],
    spacing: { after: 120 },
  }));
  
  // Bullets
  for (const b of exp.bullets ?? []) {
    paras.push(bullet(b));
  }
  
  return paras;
}

function eduItem(edu: NonNullable<MasterCv['education']>[0]): Paragraph[] {
  const paras: Paragraph[] = [];
  
  paras.push(new Paragraph({
    children: [
      new TextRun({ text: edu.degree, bold: true, size: 24 }),
      new TextRun({ text: ' | ', size: 22, color: '666666' }),
      new TextRun({ text: edu.institution, size: 22, color: '444444' }),
    ],
    spacing: { after: 40 },
  }));
  
  const dateParts: string[] = [];
  if (edu.start) dateParts.push(edu.start);
  if (edu.end) dateParts.push(edu.end);
  if (dateParts.length) {
    paras.push(new Paragraph({
      children: [new TextRun({ text: dateParts.join(' – '), size: 20, color: '666666' })],
      spacing: { after: 40 },
    }));
  }
  
  if (edu.field) {
    paras.push(new Paragraph({
      children: [new TextRun({ text: edu.field, size: 22, color: '444444' })],
      spacing: { after: 40 },
    }));
  }
  
  return paras;
}

function projectItem(p: NonNullable<MasterCv['projects']>[0]): Paragraph[] {
  const paras: Paragraph[] = [];
  
  paras.push(new Paragraph({
    children: [new TextRun({ text: p.name, bold: true, size: 24 })],
    spacing: { after: 40 },
  }));
  
  paras.push(new Paragraph({
    children: [new TextRun({ text: p.description, size: 22, color: '444444' })],
    spacing: { after: 40 },
  }));
  
  for (const l of p.links ?? []) {
    paras.push(link(l));
  }
  
  return paras;
}

function certItem(c: NonNullable<MasterCv['certifications']>[0]): Paragraph[] {
  const paras: Paragraph[] = [];
  
  paras.push(new Paragraph({
    children: [new TextRun({ text: c.name, bold: true, size: 24 })],
    spacing: { after: 40 },
  }));
  
  if (c.issuer) {
    paras.push(new Paragraph({
      children: [new TextRun({ text: c.issuer, size: 22, color: '444444' })],
      spacing: { after: 40 },
    }));
  }
  
  if (c.date) {
    paras.push(new Paragraph({
      children: [new TextRun({ text: c.date, size: 20, color: '666666' })],
      spacing: { after: 40 },
    }));
  }
  
  return paras;
}

function skillTags(skills: string[]): Paragraph {
  return new Paragraph({
    children: skills.map((s, i) => 
      new TextRun({ 
        text: s + (i < skills.length - 1 ? ' · ' : ''), 
        size: 20, 
        color: '444444',
        shading: { fill: 'F0F0F0' },
      })
    ),
    spacing: { after: 120 },
  });
}

export async function renderDocx(cv: MasterCv): Promise<Uint8Array> {
  const children: Paragraph[] = [];
  
  // Contact
  children.push(heading('Contact'));
  children.push(body(cv.contact.name, true));
  if (cv.contact.email) children.push(link(`mailto:${cv.contact.email}`, cv.contact.email));
  if (cv.contact.phone) children.push(body(cv.contact.phone));
  if (cv.contact.location) children.push(body(cv.contact.location));
  for (const l of cv.contact.links ?? []) {
    children.push(link(l));
  }
  children.push(hr());
  
  // Summary
  if (cv.summary) {
    children.push(heading('Summary'));
    children.push(body(cv.summary));
    children.push(hr());
  }
  
  // Experience
  children.push(heading('Experience'));
  for (const e of cv.experience ?? []) {
    children.push(...expItem(e));
  }
  children.push(hr());
  
  // Education
  children.push(heading('Education'));
  for (const e of cv.education ?? []) {
    children.push(...eduItem(e));
  }
  children.push(hr());
  
  // Skills
  if ((cv.skills ?? []).length) {
    children.push(heading('Skills'));
    children.push(skillTags(cv.skills ?? []));
    children.push(hr());
  }
  
  // Projects
  if ((cv.projects ?? []).length) {
    children.push(heading('Projects'));
    for (const p of cv.projects ?? []) {
      children.push(...projectItem(p));
    }
    children.push(hr());
  }
  
  // Certifications
  if ((cv.certifications ?? []).length) {
    children.push(heading('Certifications'));
    for (const c of cv.certifications ?? []) {
      children.push(...certItem(c));
    }
    children.push(hr());
  }
  
  const doc = new Document({
    sections: [{ properties: {}, children }],
    styles: {
      default: {
        document: { run: { font: 'Calibri', size: 22 } },
      },
    },
  });
  
  return Packer.toBuffer(doc);
}

/**
 * Render DOCX and run the round-trip lint.
 *
 * Limitation: the DOCX round-trip lint is NOT implemented. Unlike the PDF path
 * (which re-extracts text with Playwright), DOCX has no text extractor in the
 * dependency tree, so `violations` is always empty here. Callers must not treat
 * an empty list as "the DOCX passed the lint" — only the PDF and TXT paths
 * actually verify their output. Implementing this needs a DOCX text extractor
 * (e.g. mammoth or unpdf) added to this package.
 */
export async function renderDocxAndLint(cv: MasterCv): Promise<{ docx: Uint8Array; violations: string[] }> {
  const docx = await renderDocx(cv);
  return { docx, violations: [] };
}