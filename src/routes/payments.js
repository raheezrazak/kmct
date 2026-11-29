'use strict';
const express = require('express');
const { all, get } = require('../db');
const { requireAdmin } = require('../auth');
const fees = require('../fees');
const { receiptPdf } = require('../receipt');
const { html, layout, csrfField, money, icon, I, waLink, errorPage } = require('../views');
const { today, currentPeriod, addMonths, periodLabel, fmtDate, isDate, toInt, classLabel } = require('../util');
const settings = require('../settings');
const { searchStudents } = require('./students');

const router = express.Router();
router.use('/collect', requireAdmin);
router.use('/payments', requireAdmin);

// ---- Step 1: find the student ---------------------------------------------
router.get('/collect', (req, res) => {
  const q = String(req.query.q || '').trim();
  const rows = q ? searchStudents({ q, limit: 30 }) : searchStudents({ duesOnly: true, limit: 12 });
  const item = (s) => html`<li><a class="list-main" href="/collect/${s.id}">
      <span class="avatar">${s.name.trim().slice(0, 1).toUpperCase()}</span>
      <span class="list-text"><strong>${s.name}</strong><span class="muted small">${classLabel(s)}${s.adm_no ? ' · ' + s.adm_no : ''}${s.parent_name ? ' · ' + s.parent_name : ''}</span></span></a>
      ${s.pending > 0 ? html`<span class="amt red">${money(s.pending)}</span>` : html`<span class="chip green">Paid up</span>`}</li>`;
  const body = html`
  <form class="searchbar big" method="get" action="/collect" role="search">
    <span class="search-ic">${icon(I.search, 20)}</span>
    <input type="search" name="q" value="${q}" placeholder="Student name, admission no or phone" autofocus autocomplete="off"
      data-live-search="/api/students" data-target="#results" aria-label="Find student">
  </form>
  <p class="muted small" id="results-label">${q ? `Results for “${q}”` : 'Students with pending fees'}</p>
  <ul class="list card" id="results">${rows.length ? rows.map(item) : html`<li class="empty-sm">${q ? 'No matching students.' : 'No pending fees. 🎉'}</li>`}</ul>`;
  res.send(layout(req, { title: 'Collect fee', body, back: '/', hideFab: true }));
});

// ---- Step 2: amount + mode --------------------------------------------------
function collectForm(req, s, { error, values = {} } = {}) {
  const open = all('SELECT * FROM v_dues WHERE student_id = ? AND balance > 0 ORDER BY period', s.id);
  const total = open.reduce((t, d) => t + d.balance, 0);
  const cur = currentPeriod();
  // Fees for upcoming months (for the "pay in advance" option).
  const last = get("SELECT MAX(period) AS p FROM dues WHERE student_id = ? AND period <> '0000-00'", s.id).p;
  let next = addMonths(cur, 1);
  if (last && last >= next) next = addMonths(last, 1);
  if (s.fee_start > next) next = s.fee_start;
  const advance = [];
  for (let i = 0, p = next; i < 6; i++, p = addMonths(p, 1)) advance.push({ p, fee: fees.feeFor(s, p) });
  const amount = values.amount ?? (total || '');
  const mode = values.mode || 'Cash';

  const body = html`
  <section class="card collect-head">
    <a class="list-main" href="/students/${s.id}"><span class="avatar">${s.name.trim().slice(0, 1).toUpperCase()}</span>
      <span class="list-text"><strong>${s.name}</strong><span class="muted small">${classLabel(s)} · ${s.adm_no || ''}${s.parent_name ? ' · ' + s.parent_name : ''}</span></span></a>
  </section>
  ${error ? html`<div class="flash err">${error}</div>` : ''}
  <form method="post" action="/collect/${s.id}" class="stack" id="collect-form" data-pending="${total}" data-symbol="${settings.get('currency_symbol')}">
    ${csrfField(req)}
    <section class="card">
      <div class="card-head"><h2>Pending</h2><strong class="${total ? 'red' : 'green'}">${money(total)}</strong></div>
      ${open.length ? html`<ul class="ledger compact">${open.map((d) => html`<li><div class="ledger-main"><strong>${periodLabel(d.period)}</strong>
          ${d.paid || d.waived ? html`<span class="muted small">of ${money(d.amount - d.waived)}</span>` : ''}</div>
          <div class="ledger-side"><span class="amt">${money(d.balance)}</span>${d.period > cur ? html`<span class="chip blue">Advance</span>` : ''}</div></li>`)}</ul>`
        : html`<p class="empty-sm">Nothing pending right now.</p>`}
      <label class="advance">Also pay in advance
        <select name="advance" id="advance">
          <option value="0" data-add="0">No advance</option>
          ${advance.map((a, i) => {
            const add = advance.slice(0, i + 1).reduce((t, x) => t + x.fee, 0);
            return html`<option value="${i + 1}" data-add="${add}" ${Number(values.advance) === i + 1 ? 'selected' : ''}>${i + 1} month${i ? 's' : ''} — till ${periodLabel(a.p)} (+${money(add)})</option>`;
          })}
        </select></label>
    </section>

    <section class="card stack">
      <label class="amount-field">Amount received
        <span class="amount-input"><span class="cur">${settings.get('currency_symbol')}</span>
        <input name="amount" id="amount" inputmode="numeric" pattern="[0-9,]*" value="${amount}" required autocomplete="off"></span></label>
      <div class="quick-amts" id="quick-amts">
        ${total ? html`<button type="button" class="fchip" data-amount="${total}">Full ${money(total)}</button>` : ''}
        ${open.length > 1 ? html`<button type="button" class="fchip" data-amount="${open[0].balance}">Oldest month ${money(open[0].balance)}</button>` : ''}
      </div>
      <fieldset class="modes-pick"><legend>Payment mode</legend>
        ${fees.MODES.map((m) => html`<label class="mode-opt"><input type="radio" name="mode" value="${m}" ${mode === m ? 'checked' : ''}><span>${m}</span></label>`)}
      </fieldset>
      <div class="row2">
        <label><span>Reference <small class="muted">(UPI / cheque no.)</small></span><input name="reference" value="${values.reference || ''}" maxlength="60"></label>
        <label>Date<input name="paid_on" type="date" value="${values.paid_on || today()}" max="${today()}" required></label>
      </div>
      <label><span>Note <small class="muted">(optional)</small></span><input name="note" value="${values.note || ''}" maxlength="200"></label>
    </section>
    <button class="btn primary block xl" id="collect-btn">Collect ${money(amount || 0)}</button>
  </form>`;
  return layout(req, { title: 'Collect fee', body, back: '/collect', hideFab: true });
}

const loadStudent = (id) => get('SELECT s.*, c.grade, c.division FROM students s LEFT JOIN classes c ON c.id = s.class_id WHERE s.id = ?', toInt(id));

router.get('/collect/:id', (req, res) => {
  const s = loadStudent(req.params.id);
  if (!s) return res.status(404).send(errorPage(req, 'Student not found.', 'Not found'));
  fees.ensureStudentDues(s);
  res.send(collectForm(req, s));
});

router.post('/collect/:id', (req, res) => {
  const s = loadStudent(req.params.id);
  if (!s) return res.status(404).send(errorPage(req, 'Student not found.', 'Not found'));
  const b = req.body || {};
  try {
    const paidOn = isDate(b.paid_on) && b.paid_on <= today() ? b.paid_on : null;
    if (!paidOn) throw Object.assign(new Error(), { userMessage: 'Enter a valid date (not in the future)' });
    const id = fees.collectPayment({
      studentId: s.id, amount: toInt(b.amount), mode: b.mode, reference: String(b.reference || '').trim(),
      paidOn, note: String(b.note || '').trim(), userId: req.user.id, advanceMonths: Math.max(0, Math.min(6, toInt(b.advance) || 0)),
    });
    res.redirect(`/payments/${id}?new=1`);
  } catch (e) {
    if (!e.userMessage) throw e;
    res.status(400).send(collectForm(req, s, { error: e.userMessage, values: b }));
  }
});

// ---- Receipt ----------------------------------------------------------------
router.get('/payments/:id', (req, res) => {
  const p = fees.paymentDetails(toInt(req.params.id));
  if (!p) return res.status(404).send(errorPage(req, 'Receipt not found.', 'Not found'));
  const pending = fees.studentPending(p.student_id);
  const shareText = `${settings.get('center_name')}: Fee receipt ${p.receipt_no} — ${money(p.amount)} received for ${p.student_name} (${p.class_label}) on ${fmtDate(p.paid_on)} via ${p.mode}. Thank you!`;
  const wa = waLink(p.phone, shareText);
  const fileName = `${p.receipt_no}.pdf`;
  const body = html`
  ${req.query.new && !p.voided ? html`<div class="success-hero"><div class="tick">✓</div><h1>${money(p.amount)} collected</h1><p class="muted">${p.student_name} · ${p.receipt_no}</p></div>` : ''}
  <section class="card receipt ${p.voided ? 'is-void' : ''}">
    ${p.voided ? html`<div class="flash err">This receipt was voided${p.voider ? ' by ' + p.voider : ''}: ${p.void_reason}</div>` : ''}
    <div class="card-head"><h2>Receipt ${p.receipt_no}</h2><span class="muted small">${fmtDate(p.paid_on)}</span></div>
    <dl class="kv">
      <dt>Student</dt><dd><a href="/students/${p.student_id}">${p.student_name}</a> · ${p.class_label}</dd>
      <dt>Mode</dt><dd>${p.mode}${p.reference ? ' · ' + p.reference : ''}</dd>
      ${p.note ? html`<dt>Note</dt><dd>${p.note}</dd>` : ''}
      <dt>Collected by</dt><dd>${p.collector || '—'}</dd>
    </dl>
    <ul class="ledger compact">${p.items.map((it) => html`<li><div class="ledger-main">${periodLabel(it.period)}${it.amount < it.due_amount ? html` <span class="muted small">(part)</span>` : ''}</div><div class="ledger-side">${money(it.amount)}</div></li>`)}
      <li class="total"><div class="ledger-main"><strong>Total</strong></div><div class="ledger-side"><strong>${money(p.amount)}</strong></div></li></ul>
    <p class="muted small">Balance now pending for this student: <strong class="${pending.amount ? 'red' : 'green'}">${money(pending.amount)}</strong></p>
  </section>
  <div class="action-grid">
    <a class="btn primary" href="/payments/${p.id}/pdf" download="${fileName}">${icon(I.download, 18)} Download PDF</a>
    <button type="button" class="btn" data-share-pdf="/payments/${p.id}/pdf" data-file="${fileName}" data-text="${shareText}" hidden>${icon(I.share, 18)} Share PDF</button>
    ${wa ? html`<a class="btn" href="${wa}" target="_blank" rel="noopener">${icon(I.chat, 18)} WhatsApp parent</a>` : ''}
    <a class="btn ghost" href="/collect">${icon(I.wallet, 18)} Collect another</a>
    <a class="btn ghost" href="/students/${p.student_id}">Student profile</a>
  </div>
  ${!p.voided ? html`<details class="card void-box"><summary>Void this receipt</summary>
    <p class="muted small">Use this only for mistakes. The receipt stays on record marked VOID and the months become pending again.</p>
    <form method="post" action="/payments/${p.id}/void" class="inline-form" data-confirm="Void receipt ${p.receipt_no}? This cannot be undone.">${csrfField(req)}
      <input name="reason" placeholder="Reason (required)" required maxlength="200"><button class="btn danger sm">Void receipt</button></form></details>` : ''}`;
  res.send(layout(req, { title: 'Receipt', body, back: `/students/${p.student_id}` }));
});

router.get('/payments/:id/pdf', async (req, res) => {
  const p = fees.paymentDetails(toInt(req.params.id));
  if (!p) return res.status(404).send('Receipt not found');
  const pdf = await receiptPdf(p);
  res.set('Content-Type', 'application/pdf');
  res.set('Content-Disposition', `${req.query.inline ? 'inline' : 'attachment'}; filename="${p.receipt_no}.pdf"`);
  res.set('Cache-Control', 'private, no-store');
  res.send(pdf);
});

router.post('/payments/:id/void', (req, res) => {
  const id = toInt(req.params.id);
  try {
    fees.voidPayment(id, (req.body || {}).reason, req.user.id);
    res.redirect(`/payments/${id}?ok=` + encodeURIComponent('Receipt voided'));
  } catch (e) {
    if (!e.userMessage) throw e;
    res.redirect(`/payments/${id}?err=` + encodeURIComponent(e.userMessage));
  }
});

module.exports = router;
