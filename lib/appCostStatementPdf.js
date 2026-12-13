// lib/appCostStatementPdf.js
// Server-side only. The monthly app-cost statement (migration 264) as a
// one- or two-page PDF, same look as lib/donationStatementPdf.js.
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { readFile } from 'fs/promises';
import path from 'path';
import { sanitizeForFont } from '@/lib/pdfTextSafety';

const PAGE_WIDTH = 595.28;
const PAGE_HEIGHT = 841.89;
const MARGIN = 50;
const PINK = rgb(0.902, 0.094, 0.427);
const INK = rgb(0.125, 0.125, 0.125);
const GREY = rgb(0.4, 0.4, 0.4);
const RULE = rgb(0.85, 0.85, 0.85);
const money = (n) => Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export async function buildAppCostStatementPdf({ statement, clinic }) {
  const pdfDoc = await PDFDocument.create();
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const bold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  let logo = null;
  try {
    logo = await pdfDoc.embedPng(await readFile(path.join(process.cwd(), 'public', 'logo.png')));
  } catch {}

  let page = pdfDoc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
  let y = PAGE_HEIGHT - MARGIN;
  const text = (s, x, { size = 9.5, f = font, color = INK } = {}) =>
    page.drawText(sanitizeForFont(f, s ?? ''), { x, y, size, font: f, color });
  const right = (s, edge, opts = {}) => {
    const f = opts.f || font;
    const safe = sanitizeForFont(f, s ?? '');
    text(safe, edge - f.widthOfTextAtSize(safe, opts.size || 9.5), opts);
  };
  const rule = () => {
    page.drawLine({ start: { x: MARGIN, y }, end: { x: PAGE_WIDTH - MARGIN, y }, thickness: 1, color: RULE });
    y -= 12;
  };
  const END = PAGE_WIDTH - MARGIN;
  const COL_ORIG = END - 95;
  const COL_DETAIL = MARGIN + 250;
  const ensure = (needed) => {
    if (y - needed > MARGIN) return;
    page = pdfDoc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
    y = PAGE_HEIGHT - MARGIN;
    text(`App costs, ${statement.label} (continued)`, MARGIN, { size: 9, color: GREY });
    y -= 20;
  };

  const top = y;
  if (logo) {
    const w = 44;
    page.drawImage(logo, { x: MARGIN, y: top - w * (logo.height / logo.width), width: w, height: w * (logo.height / logo.width) });
  }
  right('APP COSTS', END, { size: 14, f: bold, color: PINK });
  y -= 16;
  right(statement.label, END, { size: 10, f: bold });
  y = top;
  text(clinic?.legal_name || 'Europets Veterinary Clinic', MARGIN + 58, { size: 13, f: bold });
  y -= 14;
  text([clinic?.phone, clinic?.email].filter(Boolean).join('  ·  '), MARGIN + 58, { size: 8.5, color: GREY });
  y = top - 56;
  rule();
  y -= 4;
  text('Software and app running costs for the month', MARGIN, { size: 9, color: GREY });
  y -= 18;
  text(`Total AED ${money(statement.totalAed)}`, MARGIN, { size: 16, f: bold });
  y -= 22;
  rule();

  if (statement.groups.length === 0) {
    text('No costs recorded for this month.', MARGIN, { color: GREY });
    y -= 15;
  }
  for (const g of statement.groups) {
    ensure(40 + g.lines.length * 14);
    y -= 4;
    text(g.name, MARGIN, { size: 10.5, f: bold });
    right(`AED ${money(g.aed)}`, END, { size: 10.5, f: bold });
    y -= 16;
    for (const l of g.lines) {
      ensure(14);
      let name = sanitizeForFont(font, l.name);
      while (name.length > 3 && font.widthOfTextAtSize(name, 9.5) > COL_DETAIL - MARGIN - 20) name = `${name.slice(0, -2)}…`;
      text(name, MARGIN + 10);
      text(l.detail, COL_DETAIL, { size: 8.5, color: GREY });
      if (l.currency === 'USD') right(`USD ${money(l.amount)}`, COL_ORIG, { size: 8.5, color: GREY });
      right(money(l.aed), END);
      y -= 14;
    }
    y -= 4;
    rule();
  }

  ensure(60);
  y -= 6;
  const notes = [
    `USD amounts converted at ${statement.usdAed} AED per USD.`,
    'Claude AI, voice transcription and WhatsApp messages are counted by the clinic app itself, request by request.',
    'Subscriptions and hosting are the monthly plans as entered under Accounting, App Costs.',
  ];
  for (const n of notes) {
    text(n, MARGIN, { size: 8, color: GREY });
    y -= 12;
  }

  return pdfDoc.save();
}
