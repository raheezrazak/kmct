'use strict';
const express = require('express');
const { all, get, run, tx } = require('../db');
const { requireAdmin } = require('../auth');
const fees = require('../fees');
const { html, layout, csrfField, money, icon, I, statusChip, waLink, errorPage } = require('../views');
const { today, currentPeriod, addDays, periodLabel, fmtDate, isDate, isPeriod, toInt, UserError, classLabel, OPENING } = require('../util');
const settings = require('../settings');

const router = express.Router();
router.use('/students', requireAdmin);
router.use('/dues', requireAdmin);
router.use('/api/students', requireAdmin);

const classes = () => all('SELECT * FROM classes ORDER BY grade, division');
const PENDING_JOIN = `LEFT JOIN (SELECT student_id, SUM(balance) AS pending, SUM(CASE WHEN balance > 0 THEN 1 ELSE 0 END) AS months
                       FROM v_dues WHERE period <= ? AND balance > 0 GROUP BY student_id) pd ON pd.student_id = s.id`;

function searchStudents({ q = '', classId = null, status = 'active', duesOnly = false, limit = 500 }) {
  const where = [];
  const params = [currentPeriod()];
  if (status && status !== 'all') { where.push('s.status = ?'); params.push(status); }
  if (classId) { where.push('s.class_id = ?'); params.push(classId); }
  if (q) {
    where.push('(s.name LIKE ? OR s.adm_no LIKE ? OR s.phone LIKE ? OR s.parent_name LIKE ?)');
    const like = `%${q}%`; params.push(like, like, like, like);
  }
  if (duesOnly) where.push('COALESCE(pd.pending, 0) > 0');
  params.push(limit);
  return all(`SELECT s.*, c.grade, c.division, COALESCE(pd.pending, 0) AS pending, COALESCE(pd.months, 0) AS months
              FROM students s LEFT JOIN classes c ON c.id = s.class_id ${PENDING_JOIN}
              ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
              ORDER BY ${q ? "CASE WHEN s.name LIKE ? THEN 0 ELSE 1 END, " : ''}c.grade, c.division, s.name LIMIT ?`,
    ...(q ? [...params.slice(0, -1), `${q}%`, params[params.length - 1]] : params));
}

// ---- JSON search (used by the Collect fee screen) ---------------------------
router.get('/api/students', (req, res) => {
  const q = String(req.query.q || '').trim().slice(0, 60);
  const rows = searchStudents({ q, limit: 20, duesOnly: req.query.dues === '1' });
  res.json(rows.map((s) => ({ id: s.id, name: s.name, adm_no: s.adm_no, cls: classLabel(s), parent: s.parent_name, pending: s.pending, pending_fmt: money(s.pending), months: s.months })));
});

// ---- List -------------------------------------------------------------------
router.get('/students', (req, res) => {
  const q = String(req.query.q || '').trim();
  const classId = toInt(req.query.class) || null;
  const status = ['active', 'left', 'completed', 'all'].includes(req.query.status) ? req.query.status : 'active';
  const duesOnly = req.query.dues === '1';
  const rows = searchStudents({ q, classId, status, duesOnly });
  const cls = classes();
  const totalPending = rows.reduce((t, s) => t + s.pending, 0);
  const qs = (over) => {
    const o = { q, class: classId || '', status: status !== 'active' ? status : '', dues: duesOnly ? '1' : '', ...over };
    if (o.status === 'active') o.status = '';
    return '/students?' + new URLSearchParams(Object.entries(o).filter(([, v]) => v !== '' && v != null)).toString();
  };

  const body = html`
  <div class="page-head"><div><h1>Students</h1><p class="muted">${rows.length} shown${totalPending ? html` · <span class="red">${money(totalPending)} pending</span>` : ''}</p></div>
    <a class="btn primary" href="/students/new">${icon(I.plus, 18)} Add student</a></div>
  <form class="searchbar" method="get" action="/students">
    ${classId ? html`<input type="hidden" name="class" value="${classId}">` : ''}
    ${status !== 'active' ? html`<input type="hidden" name="status" value="${status}">` : ''}
    ${duesOnly ? html`<input type="hidden" name="dues" value="1">` : ''}
    <span class="search-ic">${icon(I.search, 18)}</span>
    <input type="search" name="q" value="${q}" placeholder="Search name, admission no, phone" aria-label="Search students">
  </form>
  <div class="chips-row" role="group" aria-label="Filter by class">
    <a class="fchip ${!classId ? 'on' : ''}" href="${qs({ class: '' })}">All</a>
    ${cls.map((c) => html`<a class="fchip ${classId === c.id ? 'on' : ''}" href="${qs({ class: c.id })}">${classLabel(c)}</a>`)}
  </div>
  <div class="chips-row">
    ${['active', 'left', 'completed', 'all'].map((st) => html`<a class="fchip sm ${status === st ? 'on' : ''}" href="${qs({ status: st })}">${st[0].toUpperCase() + st.slice(1)}</a>`)}
    <a class="fchip sm ${duesOnly ? 'on red' : ''}" href="${qs({ dues: duesOnly ? '' : '1' })}">With dues</a>
  </div>
  ${rows.length ? html`<ul class="list card students">${rows.map((s) => html`<li>
    <a class="list-main" href="/students/${s.id}">
      <span class="avatar">${s.name.trim().slice(0, 1).toUpperCase()}</span>
      <span class="list-text"><strong>${s.name}</strong><span class="muted small">${classLabel(s)}${s.adm_no ? ' · ' + s.adm_no : ''}${s.parent_name ? ' · ' + s.parent_name : ''}${s.status !== 'active' ? ' · ' + s.status : ''}</span></span>
    </a>
    ${s.pending > 0 ? html`<span class="amt red">${money(s.pending)}</span>` : html`<span class="chip green">Paid up</span>`}
  </li>`)}</ul>` : html`<div class="card empty"><p>No students found.</p><a class="btn primary" href="/students/new">Add a student</a></div>`}`;
  res.send(layout(req, { title: 'Students', body, active: 'students' }));
});

// ---- Form -------------------------------------------------------------------
function studentForm(req, s, { isNew, error } = {}) {
  const cls = classes();
  const action = isNew ? '/students' : `/students/${s.id}`;
  const body = html`
  ${error ? html`<div class="flash err">${error}</div>` : ''}
  <form method="post" action="${action}" class="card stack form">
    ${csrfField(req)}
    <h2 class="form-h">Student</h2>
    <label>Full name *<input name="name" value="${s.name || ''}" required maxlength="100" autocomplete="off"></label>
    <div class="row2">
      <label>Class *<select name="class_id" required>
        <option value="">Select…</option>
        ${cls.map((c) => html`<option value="${c.id}" ${Number(s.class_id) === c.id ? 'selected' : ''}>${classLabel(c)}</option>`)}
      </select></label>
      <label>Admission no<input name="adm_no" value="${s.adm_no || ''}" maxlength="30" placeholder="${isNew ? 'Auto' : ''}"></label>
    </div>
    <h2 class="form-h">Parent / contact</h2>
    <label>Parent / guardian name<input name="parent_name" value="${s.parent_name || ''}" maxlength="100"></label>
    <div class="row2">
      <label>Phone (WhatsApp)<input name="phone" type="tel" inputmode="tel" value="${s.phone || ''}" maxlength="20"></label>
      <label>Alternate phone<input name="alt_phone" type="tel" inputmode="tel" value="${s.alt_phone || ''}" maxlength="20"></label>
    </div>
    <label>Address<textarea name="address" rows="2" maxlength="300">${s.address || ''}</textarea></label>
    <h2 class="form-h">Fees</h2>
    <div class="row2">
      <label>Joining date *<input name="join_date" type="date" value="${s.join_date || today()}" required></label>
      <label>Bill fees from (month) *<input name="fee_start" type="month" value="${s.fee_start || currentPeriod()}" required></label>
    </div>
    <label><span>Custom monthly fee <small class="muted">(leave empty to use the class fee — e.g. for a discount or scholarship)</small></span>
      <input name="fee_override" inputmode="numeric" value="${s.fee_override ?? ''}" placeholder="Class fee"></label>
    ${isNew ? html`<label><span>Previous pending amount <small class="muted">(unpaid balance from before using this app)</small></span>
      <input name="opening_balance" inputmode="numeric" value="${s.opening_balance || ''}" placeholder="0"></label>` : html`
    <label>Status<select name="status">
      ${['active', 'left', 'completed'].map((st) => html`<option value="${st}" ${s.status === st ? 'selected' : ''}>${st[0].toUpperCase() + st.slice(1)}</option>`)}
    </select></label>`}
    <label>Notes<textarea name="notes" rows="2" maxlength="500">${s.notes || ''}</textarea></label>
    <div class="form-actions"><a class="btn ghost" href="${isNew ? '/students' : `/students/${s.id}`}">Cancel</a><button class="btn primary">${isNew ? 'Add student' : 'Save changes'}</button></div>
  </form>
  ${!isNew ? html`<form method="post" action="/students/${s.id}/delete" class="danger-zone" data-confirm="Delete this student permanently? This is only possible when there are no receipts.">
    ${csrfField(req)}<button class="btn danger ghost sm">Delete student</button>
    <span class="muted small">Students with receipts can't be deleted — set status to "Left" instead.</span></form>` : ''}`;
  return layout(req, { title: isNew ? 'Add student' : 'Edit student', body, back: isNew ? '/students' : `/students/${s.id}`, active: 'students', hideFab: true });
}

function parseStudent(b, isNew) {
  const s = {
    name: String(b.name || '').trim().replace(/\s+/g, ' '),
    class_id: toInt(b.class_id),
    adm_no: String(b.adm_no || '').trim() || null,
    parent_name: String(b.parent_name || '').trim() || null,
    phone: String(b.phone || '').trim() || null,
    alt_phone: String(b.alt_phone || '').trim() || null,
    address: String(b.address || '').trim() || null,
    join_date: String(b.join_date || ''),
    fee_start: String(b.fee_start || ''),
    fee_override: toInt(b.fee_override),
    status: isNew ? 'active' : String(b.status || 'active'),
    notes: String(b.notes || '').trim() || null,
    opening_balance: isNew ? toInt(b.opening_balance) : null,
  };
  if (!s.name) throw new UserError('Enter the student name');
  if (!s.class_id || !get('SELECT 1 FROM classes WHERE id = ?', s.class_id)) throw new UserError('Choose a class');
  if (!isDate(s.join_date)) throw new UserError('Enter a valid joining date');
  if (!isPeriod(s.fee_start)) throw new UserError('Enter the month to start billing from');
  if (Number.isNaN(s.fee_override) || (s.fee_override != null && s.fee_override < 0)) throw new UserError('Custom fee must be a whole number');
  if (Number.isNaN(s.opening_balance) || (s.opening_balance != null && s.opening_balance < 0)) throw new UserError('Previous pending must be a whole number');
  if (!['active', 'left', 'completed'].includes(s.status)) throw new UserError('Invalid status');
  for (const p of [s.phone, s.alt_phone]) if (p && !/^[+\d][\d\s-]{5,19}$/.test(p)) throw new UserError('Enter a valid phone number');
  return s;
}

function nextAdmNo() {
  run("INSERT INTO counters (name, value) VALUES ('adm', 1) ON CONFLICT(name) DO UPDATE SET value = value + 1");
  for (;;) {
    const v = get("SELECT value FROM counters WHERE name = 'adm'").value;
    const no = `S${String(v).padStart(4, '0')}`;
    if (!get('SELECT 1 FROM students WHERE adm_no = ?', no)) return no;
    run("UPDATE counters SET value = value + 1 WHERE name = 'adm'");
  }
}

router.get('/students/new', (req, res) => res.send(studentForm(req, { class_id: toInt(req.query.class) }, { isNew: true })));

router.post('/students', (req, res) => {
  let s;
  try {
    s = parseStudent(req.body || {}, true);
    const id = tx(() => {
      if (s.adm_no && get('SELECT 1 FROM students WHERE adm_no = ?', s.adm_no)) throw new UserError('That admission number is already used');
      const adm = s.adm_no || nextAdmNo();
      const id = Number(run(`INSERT INTO students (adm_no, name, class_id, parent_name, phone, alt_phone, address, join_date, fee_start, fee_override, notes)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, adm, s.name, s.class_id, s.parent_name, s.phone, s.alt_phone, s.address, s.join_date, s.fee_start, s.fee_override, s.notes).lastInsertRowid);
      if (s.opening_balance > 0) run('INSERT INTO dues (student_id, period, amount, class_id) VALUES (?, ?, ?, ?)', id, OPENING, s.opening_balance, s.class_id);
      fees.ensureStudentDues(get('SELECT * FROM students WHERE id = ?', id));
      return id;
    });
    res.redirect(`/students/${id}?ok=` + encodeURIComponent('Student added'));
  } catch (e) {
    if (!e.userMessage) throw e;
    res.status(400).send(studentForm(req, { ...(req.body || {}) }, { isNew: true, error: e.userMessage }));
  }
});

const loadStudent = (id) => get('SELECT s.*, c.grade, c.division FROM students s LEFT JOIN classes c ON c.id = s.class_id WHERE s.id = ?', toInt(id));

router.get('/students/:id/edit', (req, res) => {
  const s = loadStudent(req.params.id);
  if (!s) return res.status(404).send(errorPage(req, 'Student not found.', 'Not found'));
  res.send(studentForm(req, s));
});

router.post('/students/:id', (req, res) => {
  const old = loadStudent(req.params.id);
  if (!old) return res.status(404).send(errorPage(req, 'Student not found.', 'Not found'));
  try {
    const s = parseStudent(req.body || {}, false);
    tx(() => {
      if (s.adm_no && get('SELECT 1 FROM students WHERE adm_no = ? AND id <> ?', s.adm_no, old.id)) throw new UserError('That admission number is already used');
      let leftDate = old.left_date;
      let feeStart = s.fee_start;
      if (s.status !== 'active' && old.status === 'active') leftDate = today();
      if (s.status === 'active' && old.status !== 'active') {
        leftDate = null;
        if (feeStart < currentPeriod()) feeStart = currentPeriod(); // don't bill the months they were away
      }
      run(`UPDATE students SET adm_no = ?, name = ?, class_id = ?, parent_name = ?, phone = ?, alt_phone = ?, address = ?, join_date = ?, fee_start = ?,
           fee_override = ?, status = ?, left_date = ?, notes = ? WHERE id = ?`,
      s.adm_no || old.adm_no, s.name, s.class_id, s.parent_name, s.phone, s.alt_phone, s.address, s.join_date, feeStart,
      s.fee_override, s.status, leftDate, s.notes, old.id);
      const updated = get('SELECT * FROM students WHERE id = ?', old.id);
      if (s.fee_override !== old.fee_override || s.class_id !== old.class_id) fees.repriceStudentDues(updated);
      fees.ensureStudentDues(updated);
    });
    res.redirect(`/students/${old.id}?ok=` + encodeURIComponent('Saved'));
  } catch (e) {
    if (!e.userMessage) throw e;
    res.status(400).send(studentForm(req, { ...old, ...(req.body || {}), id: old.id }, { error: e.userMessage }));
  }
});

router.post('/students/:id/delete', (req, res) => {
  const s = loadStudent(req.params.id);
  if (!s) return res.redirect('/students');
  if (get('SELECT 1 FROM payments WHERE student_id = ?', s.id)) {
    return res.redirect(`/students/${s.id}/edit?err=` + encodeURIComponent('This student has receipts and cannot be deleted. Set status to "Left" instead.'));
  }
  run('DELETE FROM students WHERE id = ?', s.id);
  res.redirect('/students?ok=' + encodeURIComponent(`${s.name} deleted`));
});

// ---- Profile ----------------------------------------------------------------
router.get('/students/:id', (req, res) => {
  const s = loadStudent(req.params.id);
  if (!s) return res.status(404).send(errorPage(req, 'Student not found.', 'Not found'));
  const cur = currentPeriod();
  const dues = fees.studentDues(s.id);
  const pending = fees.studentPending(s.id);
  const payments = all(`SELECT p.*, u.name AS collector FROM payments p LEFT JOIN users u ON u.id = p.collected_by WHERE p.student_id = ? ORDER BY p.paid_on DESC, p.id DESC`, s.id);
  const paidTotal = payments.filter((p) => !p.voided).reduce((t, p) => t + p.amount, 0);
  const monthlyFee = fees.feeFor(s, cur);

  const att = get(`SELECT COUNT(*) AS total, SUM(CASE WHEN status IN ('P','L') THEN 1 ELSE 0 END) AS present,
      SUM(CASE WHEN substr(date,1,7) = ? THEN 1 ELSE 0 END) AS m_total,
      SUM(CASE WHEN substr(date,1,7) = ? AND status IN ('P','L') THEN 1 ELSE 0 END) AS m_present
    FROM attendance WHERE student_id = ?`, cur, cur, s.id);
  const since = addDays(today(), -29);
  const recentAtt = new Map(all('SELECT date, status FROM attendance WHERE student_id = ? AND date >= ?', s.id, since).map((r) => [r.date, r.status]));
  const days = [];
  for (let d = since; d <= today(); d = addDays(d, 1)) days.push({ d, st: recentAtt.get(d) });
  const pct = (a, b) => (b ? Math.round((a / b) * 100) + '%' : '—');

  const reminder = waLink(s.phone, `Dear ${s.parent_name || 'Parent'}, this is a reminder from ${settings.get('center_name')} that the tuition fee of ${money(pending.amount)} for ${s.name} (${classLabel(s)}) is pending. Kindly pay at the earliest. Thank you.`);

  const body = html`
  <section class="card profile">
    <div class="profile-top">
      <span class="avatar lg">${s.name.trim().slice(0, 1).toUpperCase()}</span>
      <div class="profile-id">
        <h1>${s.name}</h1>
        <p class="muted">${classLabel(s)} · ${s.adm_no || 'No adm. no'}${s.status !== 'active' ? html` · <span class="chip gray">${s.status}</span>` : ''}</p>
      </div>
      <a class="iconbtn" href="/students/${s.id}/edit" aria-label="Edit student">${icon(I.edit, 20)}</a>
    </div>
    <div class="pending-box ${pending.amount > 0 ? 'due' : 'clear'}">
      <div><span class="stat-label">Pending</span><span class="pending-amt">${money(pending.amount)}</span>
        <span class="muted small">${pending.months ? `${pending.months} month${pending.months === 1 ? '' : 's'} unpaid` : 'All paid up'} · Monthly fee ${money(monthlyFee)}${s.fee_override != null ? ' (custom)' : ''}</span></div>
      <a class="btn primary" href="/collect/${s.id}">${icon(I.wallet, 18)} Collect</a>
    </div>
    <div class="contact-row">
      ${s.parent_name ? html`<span>${s.parent_name}</span>` : ''}
      ${s.phone ? html`<a class="btn sm ghost" href="tel:${s.phone.replace(/[^\d+]/g, '')}">${icon(I.phone, 16)} Call</a>` : ''}
      ${reminder && pending.amount > 0 ? html`<a class="btn sm ghost" href="${reminder}" target="_blank" rel="noopener">${icon(I.chat, 16)} Send reminder</a>` : ''}
    </div>
  </section>

  <section class="card">
    <div class="card-head"><h2>Fee ledger</h2><span class="muted small">Paid so far ${money(paidTotal)}</span></div>
    ${dues.length ? html`<ul class="ledger">${dues.map((d) => html`<li>
      <div class="ledger-main"><strong>${periodLabel(d.period)}</strong>
        <span class="muted small">Fee ${money(d.amount)}${d.paid ? ` · Paid ${money(d.paid)}` : ''}${d.waived ? ` · Waived ${money(d.waived)}${d.waive_reason ? ' (' + d.waive_reason + ')' : ''}` : ''}</span></div>
      <div class="ledger-side">${d.balance > 0 ? html`<span class="amt red">${money(d.balance)}</span>` : ''}${statusChip(d, cur)}</div>
      ${d.balance > 0 || d.waived > 0 ? html`<details class="waive"><summary class="link small">Waive</summary>
        <form method="post" action="/dues/${d.id}/waive" class="inline-form">${csrfField(req)}
          <input name="waived" inputmode="numeric" value="${d.waived || d.amount - d.paid}" aria-label="Waive amount">
          <input name="reason" value="${d.waive_reason || ''}" placeholder="Reason (e.g. sibling discount)" aria-label="Reason">
          <button class="btn sm">Save</button></form></details>` : ''}
    </li>`)}</ul>` : html`<p class="empty-sm">No fees billed yet. Billing starts ${periodLabel(s.fee_start)}.</p>`}
  </section>

  <section class="card">
    <div class="card-head"><h2>Receipts</h2><span class="muted small">${payments.length}</span></div>
    ${payments.length ? html`<ul class="list">${payments.map((p) => html`<li class="${p.voided ? 'voided' : ''}">
      <a class="list-main" href="/payments/${p.id}"><strong>${money(p.amount)} ${p.voided ? html`<span class="chip red">Void</span>` : ''}</strong>
        <span class="muted small">${p.receipt_no} · ${fmtDate(p.paid_on)} · ${p.mode}</span></a>
      <a class="btn sm ghost" href="/payments/${p.id}/pdf" aria-label="Download PDF receipt">${icon(I.download, 16)} PDF</a>
    </li>`)}</ul>` : html`<p class="empty-sm">No receipts yet.</p>`}
  </section>

  <section class="card">
    <div class="card-head"><h2>Attendance</h2><a class="link" href="/reports/attendance?class=${s.class_id}">Class report</a></div>
    <div class="mini-stats">
      <div><span class="stat-label">This month</span><strong>${pct(att.m_present, att.m_total)}</strong><span class="muted small">${att.m_present || 0}/${att.m_total || 0} days</span></div>
      <div><span class="stat-label">Overall</span><strong>${pct(att.present, att.total)}</strong><span class="muted small">${att.present || 0}/${att.total || 0} days</span></div>
    </div>
    <div class="dots" aria-label="Last 30 days">${days.map((x) => html`<span class="dot ${x.st || 'none'}" title="${fmtDate(x.d)}: ${({ P: 'Present', A: 'Absent', L: 'Late', E: 'Excused' })[x.st] || 'Not marked'}"></span>`)}</div>
    <p class="legend small muted"><span class="dot P"></span>Present <span class="dot L"></span>Late <span class="dot A"></span>Absent <span class="dot E"></span>Excused · last 30 days</p>
  </section>

  ${s.address || s.alt_phone || s.notes ? html`<section class="card details">
    <h2>Details</h2>
    <dl>
      <dt>Joined</dt><dd>${fmtDate(s.join_date)}</dd>
      ${s.phone ? html`<dt>Phone</dt><dd>${s.phone}</dd>` : ''}
      ${s.alt_phone ? html`<dt>Alt. phone</dt><dd>${s.alt_phone}</dd>` : ''}
      ${s.address ? html`<dt>Address</dt><dd>${s.address}</dd>` : ''}
      ${s.notes ? html`<dt>Notes</dt><dd>${s.notes}</dd>` : ''}
    </dl></section>` : ''}`;

  res.send(layout(req, { title: s.name, body, back: '/students', active: 'students', hideFab: true }));
});

router.post('/dues/:id/waive', (req, res) => {
  const b = req.body || {};
  try {
    const d = fees.waiveDue(toInt(req.params.id), toInt(b.waived) ?? 0, b.reason);
    res.redirect(`/students/${d.student_id}?ok=` + encodeURIComponent('Waiver saved'));
  } catch (e) {
    if (!e.userMessage) throw e;
    const d = get('SELECT student_id FROM dues WHERE id = ?', toInt(req.params.id));
    res.redirect((d ? `/students/${d.student_id}` : '/students') + '?err=' + encodeURIComponent(e.userMessage));
  }
});

module.exports = router;
module.exports.searchStudents = searchStudents;
