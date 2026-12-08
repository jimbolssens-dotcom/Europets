// lib/donationStatementPdf.js
// Server-side only. Every payment made through a client's personal payment
// link (migration 213; stored as Online Payments, the donations table) as
// one PDF, for a rescuer or owner whose supporters pay towards the bills
// (Jim, 8 Dec): date, reference, who paid, amount, how much went to bills,
// and the credit left. Same look as lib/statementOfAccountsPdf.js.
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { readFile } from 'fs/promises';
import path from 'path';
import { sanitizeForFont } from '@/lib/pdfTextSafety';
import { donationStatementRows } from '@/lib/donationStatement';

const PAGE_WIDTH = 595.28;
const PAGE_HEIGHT = 841.89;
const MARGIN = 50;
const PINK = rgb(0.902, 0.094, 0.427);
const INK = rgb(0.125, 0.125, 0.125);
const GREY = rgb(0.4, 0.4, 0.4);
const RULE = rgb(0.85, 0.85, 0.85);
const money = (n) => Number(n || 0).toFixed(2);
const day = (d) => (d ? new Date(/^\d{4}-\d{2}-\d{2}$/.test(d) ? `${d}T12:00:00Z` : d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Dubai' }) : '');

export async function buildDonationStatementPdf({ client, clinic, donations, allocated }) {
  const { rows, totals } = donationStatementRows({ client, donations, allocated });
  const pdfDoc = await PDFDocument.create();
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const bold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  let logo = null;
  try {
    logo = await pdfDoc.embedPng(await readFile(path.join(process.cwd(), 'public', 'logo.png')));
  } catch {}

  let page = pdfDoc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
  let y = PAGE_HEIGHT - MARGIN;
  const text = (s, x, { size = 9.5, f = font, color = INK } = {}) => page.drawText(sanitizeForFont(f, s ?? ''), { x, y, size, font: f, color });
  const right = (s, edge, opts = {}) => {
    const f = opts.f || font;
    const safe = sanitizeForFont(f, s ?? '');
    text(safe, edge - f.widthOfTextAtSize(safe, opts.size || 9.5), opts);
  };
  const rule = () => {
    page.drawLine({ start: { x: MARGIN, y }, end: { x: PAGE_WIDTH - MARGIN, y }, thickness: 1, color: RULE });
    y -= 12;
  };
  const cols = { date: MARGIN, ref: MARGIN + 72, from: MARGIN + 140, amount: MARGIN + 280, bills: MARGIN + 370, credit: PAGE_WIDTH - MARGIN };
  const header = () => {
    text('Date', cols.date, { size: 8.5, f: bold, color: GREY });
    text('Reference', cols.ref, { size: 8.5, f: bold, color: GREY });
    text('From', cols.from, { size: 8.5, f: bold, color: GREY });
    right('Amount', cols.amount + 50, { size: 8.5, f: bold, color: GREY });
    right('To bills', cols.bills + 45, { size: 8.5, f: bold, color: GREY });
    right('Credit', cols.credit, { size: 8.5, f: bold, color: GREY });
    y -= 14;
    rule();
  };

  // Header: logo and clinic left, title right.
  const top = y;
  if (logo) {
    const w = 44;
    page.drawImage(logo, { x: MARGIN, y: top - w * (logo.height / logo.width), width: w, height: w * (logo.height / logo.width) });
  }
  right('PAYMENTS & DONATIONS', PAGE_WIDTH - MARGIN, { size: 14, f: bold, color: PINK });
  y -= 16;
  right(`As of ${day(new Date().toISOString())}`, PAGE_WIDTH - MARGIN, { size: 9, color: GREY });
  y = top;
  text(clinic?.legal_name || 'Europets Veterinary Clinic', MARGIN + 58, { size: 13, f: bold });
  y -= 14;
  text([clinic?.phone, clinic?.email].filter(Boolean).join('  ·  '), MARGIN + 58, { size: 8.5, color: GREY });
  y = top - 56;
  rule();
  y -= 4;
  text(`${client.full_name}${client.client_number ? `  (Client #${client.client_number})` : ''}`, MARGIN, { size: 12, f: bold });
  y -= 15;
  text("Every payment made through this client's personal payment link, by the client and by supporters.", MARGIN, { size: 9, color: GREY });
  y -= 18;
  rule();

  // Summary.
  const colW = (PAGE_WIDTH - MARGIN * 2) / 4;
  const sums = [
    ['Received', totals.received],
    [`From supporters (${totals.supporterCount})`, totals.fromSupporters],
    ['Paid towards bills', totals.toBills],
    ['Credit left', totals.credit],
  ];
  sums.forEach(([label], i) => text(label, MARGIN + colW * i, { size: 8.5, color: GREY }));
  y -= 15;
  sums.forEach(([, v], i) => text(`AED ${money(v)}`, MARGIN + colW * i, { size: 12, f: bold }));
  y -= 22;
  rule();
  y -= 2;

  header();
  if (rows.length === 0) {
    text('No payments through the payment link yet.', MARGIN, { color: GREY });
    y -= 15;
  }
  for (const r of rows) {
    if (y < MARGIN + 40) {
      page = pdfDoc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
      y = PAGE_HEIGHT - MARGIN;
      text(`Payments & donations: ${client.full_name} (continued)`, MARGIN, { size: 9, color: GREY });
      y -= 20;
      header();
    }
    text(day(r.date), cols.date);
    text(r.ref || '', cols.ref, { size: 8.5, color: GREY });
    const from = r.byClient ? `${r.from} (client)` : r.from;
    const maxW = cols.amount - cols.from - 10;
    let shown = sanitizeForFont(font, from);
    while (shown.length > 3 && font.widthOfTextAtSize(shown, 9.5) > maxW) shown = `${shown.slice(0, -2)}…`;
    text(shown, cols.from);
    right(money(r.amount), cols.amount + 50, { f: bold });
    right(money(r.toBills), cols.bills + 45);
    right(r.credit > 0.004 ? money(r.credit) : '', cols.credit);
    y -= 15;
  }
  y -= 4;
  rule();
  right(`Total received: AED ${money(totals.received)}`, PAGE_WIDTH - MARGIN, { size: 11, f: bold });

  const pages = pdfDoc.getPages();
  pages.forEach((pg, i) => {
    const footer = sanitizeForFont(font, `${clinic?.legal_name || 'Europets Veterinary Clinic'}  ·  Page ${i + 1} of ${pages.length}`);
    pg.drawText(footer, { x: (PAGE_WIDTH - font.widthOfTextAtSize(footer, 8)) / 2, y: 24, size: 8, font, color: GREY });
  });
  return pdfDoc.save();
}
