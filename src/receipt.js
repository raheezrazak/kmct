'use strict';
// PDF fee receipt (A5) built with pdf-lib — pure JavaScript, no headless browser.
const { PDFDocument, StandardFonts, rgb, degrees } = require('pdf-lib');
const settings = require('./settings');
const { periodLabel, fmtDate, inWords } = require('./util');

// Standard PDF fonts only cover Latin-1; replace anything else.
function safe(text) {
  return String(text ?? '').replace(/₹/g, 'Rs.').replace(/[‘’]/g, "'").replace(/[“”]/g, '"')
    .replace(/[–—]/g, '-').replace(/[^\x20-\x7E\xA0-\xFF]/g, '?');
}
function pdfMoney(n) {
  const sym = settings.get('currency_symbol') || '';
  const s = safe(sym === '₹' ? 'Rs.' : sym);
  return `${s}${s && !s.endsWith(' ') ? ' ' : ''}${Number(n).toLocaleString('en-IN')}.00`;
}

async function receiptPdf(p) {
  const doc = await PDFDocument.create();
  doc.setTitle(`Receipt ${p.receipt_no}`);
  doc.setAuthor(safe(settings.get('center_name')));
  const page = doc.addPage([420, 595]); // A5 portrait
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const ink = rgb(0.11, 0.13, 0.17), muted = rgb(0.42, 0.45, 0.5), line = rgb(0.86, 0.88, 0.91);
  const accent = rgb(0.15, 0.39, 0.92), soft = rgb(0.95, 0.97, 1);
  const W = 420, M = 30;
  let y = 595 - M;

  const text = (t, x, yy, { f = font, size = 10, color = ink, align = 'left', maxW } = {}) => {
    let s = safe(t);
    if (maxW && f.widthOfTextAtSize(s, size) > maxW) {
      while (s.length > 1 && f.widthOfTextAtSize(s + '...', size) > maxW) s = s.slice(0, -1);
      s += '...';
    }
    const w = f.widthOfTextAtSize(s, size);
    const xx = align === 'right' ? x - w : align === 'center' ? x - w / 2 : x;
    page.drawText(s, { x: xx, y: yy, size, font: f, color });
  };
  const hr = (yy, c = line) => page.drawLine({ start: { x: M, y: yy }, end: { x: W - M, y: yy }, thickness: 0.8, color: c });

  // Header
  page.drawRectangle({ x: 0, y: 595 - 92, width: W, height: 92, color: soft });
  page.drawRectangle({ x: 0, y: 595 - 4, width: W, height: 4, color: accent });
  y -= 14;
  text(settings.get('center_name'), W / 2, y, { f: bold, size: 16, align: 'center', maxW: W - 2 * M });
  y -= 15;
  const addr = settings.get('center_address');
  if (addr) { text(addr.replace(/\s*\n\s*/g, ', '), W / 2, y, { size: 8.5, color: muted, align: 'center', maxW: W - 2 * M }); y -= 12; }
  const contact = [settings.get('center_phone'), settings.get('center_email')].filter(Boolean).join('  |  ');
  if (contact) { text(contact, W / 2, y, { size: 8.5, color: muted, align: 'center' }); }
  y = 595 - 92 - 24;
  text('FEE RECEIPT', W / 2, y, { f: bold, size: 12, color: accent, align: 'center' });
  y -= 24;

  // Details grid
  const pair = (label, value, x, yy) => { text(label, x, yy, { size: 7.5, color: muted }); text(value || '-', x, yy - 12, { f: bold, size: 10, maxW: 170 }); };
  pair('RECEIPT NO', p.receipt_no, M, y); pair('DATE', fmtDate(p.paid_on), W / 2 + 10, y); y -= 32;
  pair('STUDENT', p.student_name, M, y); pair('ADMISSION NO', p.adm_no, W / 2 + 10, y); y -= 32;
  pair('CLASS', p.class_label, M, y); pair('PARENT / GUARDIAN', p.parent_name, W / 2 + 10, y); y -= 26;

  // Items table
  hr(y); y -= 15;
  text('DESCRIPTION', M, y, { f: bold, size: 8, color: muted });
  text('AMOUNT', W - M, y, { f: bold, size: 8, color: muted, align: 'right' });
  y -= 8; hr(y); y -= 15;
  const items = p.items.length > 16 ? [...p.items.slice(0, 15), { period: null, amount: p.items.slice(15).reduce((t, i) => t + i.amount, 0), more: p.items.length - 15 }] : p.items;
  for (const it of items) {
    const label = it.more ? `Tuition fee - ${it.more} more month(s)` : it.period === '0000-00' ? 'Previous balance' : `Tuition fee - ${periodLabel(it.period)}`;
    const partial = !it.more && it.amount < it.due_amount ? ' (part)' : '';
    text(label + partial, M, y, { size: 10 });
    text(pdfMoney(it.amount), W - M, y, { size: 10, align: 'right' });
    y -= 17;
  }
  y += 4; hr(y); y -= 18;
  text('TOTAL PAID', M, y, { f: bold, size: 11 });
  text(pdfMoney(p.amount), W - M, y, { f: bold, size: 12, align: 'right', color: accent });
  y -= 16;
  text(`${settings.get('currency_name') || ''} ${inWords(p.amount)} Only`.trim(), M, y, { size: 8.5, color: muted, maxW: W - 2 * M });
  y -= 24;

  text('PAYMENT MODE', M, y, { size: 7.5, color: muted });
  if (p.reference) text('REFERENCE', W / 2 + 10, y, { size: 7.5, color: muted });
  y -= 12;
  text(p.mode, M, y, { f: bold, size: 10 });
  if (p.reference) text(p.reference, W / 2 + 10, y, { f: bold, size: 10, maxW: 170 });
  y -= 18;
  if (p.note) { text(`Note: ${p.note}`, M, y, { size: 8.5, color: muted, maxW: W - 2 * M }); y -= 14; }

  // Footer
  const fy = 70;
  text(`Collected by: ${p.collector || '-'}`, M, fy + 18, { size: 8.5, color: muted });
  page.drawLine({ start: { x: W - M - 120, y: fy + 22 }, end: { x: W - M, y: fy + 22 }, thickness: 0.6, color: muted });
  text('Authorised signature', W - M - 60, fy + 10, { size: 7.5, color: muted, align: 'center' });
  hr(fy - 4);
  text(settings.get('receipt_footer'), W / 2, fy - 20, { size: 8, color: muted, align: 'center', maxW: W - 2 * M });

  if (p.voided) {
    page.drawText('VOID', { x: 95, y: 220, size: 120, font: bold, color: rgb(0.86, 0.15, 0.15), opacity: 0.18, rotate: degrees(30) });
    text(`Voided: ${p.void_reason || ''}`, W / 2, fy - 34, { size: 8, color: rgb(0.8, 0.1, 0.1), align: 'center', maxW: W - 2 * M });
  }
  return Buffer.from(await doc.save());
}

module.exports = { receiptPdf };
