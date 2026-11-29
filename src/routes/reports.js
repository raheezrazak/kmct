'use strict';
const express = require('express');
const { all, get } = require('../db');
const { requireAdmin } = require('../auth');
const fees = require('../fees');
const { html, layout, money, icon, I, waLink } = require('../views');
const { today, currentPeriod, daysInMonth, periodLabel, fmtDate, isDate, isPeriod, toInt, sendCsv, classLabel } = require('../util');
const settings = require('../settings');

const router = express.Router();
router.use('/reports/collections', requireAdmin);
router.use('/reports/dues', requireAdmin);

const classes = () => all('SELECT * FROM classes ORDER BY grade, division');
const classSelect = (classId, allLabel = 'All classes') => html`<select name="class" data-autosubmit aria-label="Class">
  <option value="">${allLabel}</option>${classes().map((c) => html`<option value="${c.id}" ${classId === c.id ? 'selected' : ''}>${classLabel(c)}</option>`)}</select>`;

router.get('/reports', requireAdmin, (req, res) => {
  const card = (href, title, desc) => html`<a class="card report-link" href="${href}"><h2>${title}</h2><p class="muted">${desc}</p><span class="link">Open →</span></a>`;
  const body = html`<div class="page-head"><div><h1>Reports</h1><p class="muted">Filter, view and export to CSV (opens in Excel / Google Sheets).</p></div></div>
  <div class="grid2">
    ${card('/reports/collections', 'Fee collections', 'Every receipt for a date range, with totals by payment mode and class.')}
    ${card('/reports/dues', 'Pending dues', 'Students with unpaid fees, months pending and a WhatsApp reminder link.')}
    ${card('/reports/attendance', 'Attendance', 'Monthly attendance per class: present, absent, late and percentage.')}
  </div>`;
  res.send(layout(req, { title: 'Reports', body, active: 'reports' }));
});

// ---- Collections ------------------------------------------------------------
router.get('/reports/collections', (req, res) => {
  const cur = currentPeriod();
  const from = isDate(req.query.from) ? req.query.from : `${cur}-01`;
  const to = isDate(req.query.to) ? req.query.to : today();
  const mode = fees.MODES.includes(req.query.mode) ? req.query.mode : '';
  const classId = toInt(req.query.class) || null;
  const showVoid = req.query.void === '1';
  const where = ['p.paid_on BETWEEN ? AND ?'];
  const params = [from, to];
  if (mode) { where.push('p.mode = ?'); params.push(mode); }
  if (classId) { where.push('p.class_label = ?'); params.push(classLabel(get('SELECT * FROM classes WHERE id = ?', classId))); }
  if (!showVoid) where.push('p.voided = 0');
  const rows = all(`SELECT p.*, s.name, s.adm_no, u.name AS collector,
      (SELECT group_concat(CASE d.period WHEN '0000-00' THEN 'Prev' ELSE d.period END, ' ') FROM allocations a JOIN dues d ON d.id = a.due_id WHERE a.payment_id = p.id) AS periods
    FROM payments p JOIN students s ON s.id = p.student_id LEFT JOIN users u ON u.id = p.collected_by
    WHERE ${where.join(' AND ')} ORDER BY p.paid_on DESC, p.id DESC`, ...params);

  if (req.query.format === 'csv') {
    return sendCsv(res, `collections_${from}_to_${to}.csv`, [
      ['Receipt No', 'Date', 'Student', 'Adm No', 'Class', 'Months', 'Amount', 'Mode', 'Reference', 'Collected by', 'Note', 'Status'],
      ...rows.map((p) => [p.receipt_no, p.paid_on, p.name, p.adm_no, p.class_label, p.periods, p.amount, p.mode, p.reference, p.collector, p.note, p.voided ? 'VOID: ' + (p.void_reason || '') : 'OK']),
    ]);
  }
  const valid = rows.filter((p) => !p.voided);
  const total = valid.reduce((t, p) => t + p.amount, 0);
  const byMode = {};
  for (const p of valid) byMode[p.mode] = (byMode[p.mode] || 0) + p.amount;
  const q = new URLSearchParams({ from, to, ...(mode && { mode }), ...(classId && { class: classId }), ...(showVoid && { void: '1' }) });

  const body = html`
  <div class="page-head"><div><h1>Fee collections</h1><p class="muted">${fmtDate(from)} – ${fmtDate(to)}</p></div>
    <a class="btn" href="/reports/collections?${q}&format=csv">${icon(I.download, 18)} CSV</a></div>
  <form class="card filters" method="get" action="/reports/collections">
    <label>From<input type="date" name="from" value="${from}" data-autosubmit></label>
    <label>To<input type="date" name="to" value="${to}" data-autosubmit></label>
    <label>Mode<select name="mode" data-autosubmit><option value="">All modes</option>${fees.MODES.map((m) => html`<option ${m === mode ? 'selected' : ''}>${m}</option>`)}</select></label>
    <label>Class${classSelect(classId)}</label>
    <label class="check"><input type="checkbox" name="void" value="1" ${showVoid ? 'checked' : ''} data-autosubmit> Show voided</label>
    <noscript><button class="btn">Apply</button></noscript>
  </form>
  <section class="stats">
    <div class="stat card accent"><span class="stat-label">Total collected</span><span class="stat-val">${money(total)}</span><span class="stat-sub">${valid.length} receipts</span></div>
    ${Object.entries(byMode).map(([m, v]) => html`<div class="stat card"><span class="stat-label">${m}</span><span class="stat-val">${money(v)}</span></div>`)}
  </section>
  <section class="card">
    ${rows.length ? html`<div class="table-wrap"><table class="table">
      <thead><tr><th>Date</th><th>Receipt</th><th>Student</th><th>Months</th><th>Mode</th><th class="num">Amount</th></tr></thead>
      <tbody>${rows.map((p) => html`<tr class="${p.voided ? 'voided' : ''}">
        <td>${fmtDate(p.paid_on)}</td><td><a href="/payments/${p.id}">${p.receipt_no}</a>${p.voided ? html` <span class="chip red">Void</span>` : ''}</td>
        <td><a href="/students/${p.student_id}">${p.name}</a> <span class="muted small">${p.class_label}</span></td>
        <td class="small">${(p.periods || '').split(' ').filter(Boolean).map((x) => (x === 'Prev' ? 'Prev. bal' : periodLabel(x))).join(', ')}</td>
        <td>${p.mode}</td><td class="num">${money(p.amount)}</td></tr>`)}</tbody>
      <tfoot><tr><td colspan="5"><strong>Total</strong></td><td class="num"><strong>${money(total)}</strong></td></tr></tfoot>
    </table></div>` : html`<p class="empty-sm">No receipts in this period.</p>`}
  </section>`;
  res.send(layout(req, { title: 'Collections', body, back: '/reports', active: 'reports', wide: true }));
});

// ---- Pending dues -----------------------------------------------------------
router.get('/reports/dues', (req, res) => {
  const cur = currentPeriod();
  const classId = toInt(req.query.class) || null;
  const rows = all(`SELECT s.id, s.name, s.adm_no, s.parent_name, s.phone, s.status, c.grade, c.division,
      SUM(v.balance) AS pending, SUM(CASE WHEN v.balance > 0 THEN 1 ELSE 0 END) AS months, MIN(v.period) AS oldest,
      group_concat(v.period, ' ') AS periods
    FROM v_dues v JOIN students s ON s.id = v.student_id LEFT JOIN classes c ON c.id = s.class_id
    WHERE v.balance > 0 AND v.period <= ? ${classId ? 'AND s.class_id = ?' : ''}
    GROUP BY s.id ORDER BY c.grade, c.division, pending DESC, s.name`, ...(classId ? [cur, classId] : [cur]));
  const total = rows.reduce((t, r) => t + r.pending, 0);
  const months = (r) => (r.periods || '').split(' ').sort().map((p) => (p === '0000-00' ? 'Prev. bal' : periodLabel(p)));

  if (req.query.format === 'csv') {
    return sendCsv(res, `pending_dues_${today()}.csv`, [
      ['Student', 'Adm No', 'Class', 'Parent', 'Phone', 'Status', 'Months pending', 'Months', 'Pending amount'],
      ...rows.map((r) => [r.name, r.adm_no, classLabel(r), r.parent_name, r.phone, r.status, r.months, months(r).join('; '), r.pending]),
    ]);
  }
  const center = settings.get('center_name');
  const body = html`
  <div class="page-head"><div><h1>Pending dues</h1><p class="muted">${rows.length} students · <span class="red">${money(total)}</span> as of ${periodLabel(cur)}</p></div>
    <a class="btn" href="/reports/dues?${classId ? 'class=' + classId + '&' : ''}format=csv">${icon(I.download, 18)} CSV</a></div>
  <form class="card filters" method="get" action="/reports/dues"><label>Class${classSelect(classId)}</label><noscript><button class="btn">Apply</button></noscript></form>
  ${rows.length ? html`<ul class="list card">${rows.map((r) => {
    const wa = waLink(r.phone, `Dear ${r.parent_name || 'Parent'}, this is a reminder from ${center} that the tuition fee of ${money(r.pending)} for ${r.name} (${classLabel(r)}) is pending (${months(r).join(', ')}). Kindly pay at the earliest. Thank you.`);
    return html`<li>
      <a class="list-main" href="/students/${r.id}"><span class="list-text"><strong>${r.name}</strong>
        <span class="muted small">${classLabel(r)} · ${r.months} month${r.months === 1 ? '' : 's'}: ${months(r).join(', ')}${r.status !== 'active' ? ' · ' + r.status : ''}</span></span></a>
      <span class="amt red">${money(r.pending)}</span>
      <span class="row-actions">${wa ? html`<a class="btn sm ghost" href="${wa}" target="_blank" rel="noopener" aria-label="WhatsApp reminder">${icon(I.chat, 16)}</a>` : ''}<a class="btn sm" href="/collect/${r.id}">Collect</a></span>
    </li>`;
  })}</ul>` : html`<div class="card empty"><p>🎉 No pending dues${classId ? ' in this class' : ''}.</p></div>`}`;
  res.send(layout(req, { title: 'Pending dues', body, back: '/reports', active: 'reports' }));
});

// ---- Attendance (admins and teachers) -------------------------------------
router.get('/reports/attendance', (req, res) => {
  const cls = classes();
  const classId = toInt(req.query.class) || (cls[0] && cls[0].id);
  const month = isPeriod(req.query.month) ? req.query.month : currentPeriod();
  const c = cls.find((x) => x.id === classId);
  const rows = c ? all(`SELECT s.id, s.name, s.adm_no,
      SUM(CASE WHEN a.status = 'P' THEN 1 ELSE 0 END) AS P, SUM(CASE WHEN a.status = 'A' THEN 1 ELSE 0 END) AS A,
      SUM(CASE WHEN a.status = 'L' THEN 1 ELSE 0 END) AS L, SUM(CASE WHEN a.status = 'E' THEN 1 ELSE 0 END) AS E,
      COUNT(a.status) AS total
    FROM students s LEFT JOIN attendance a ON a.student_id = s.id AND substr(a.date,1,7) = ? AND a.class_id = ?
    WHERE (s.class_id = ? AND s.status = 'active') OR a.class_id = ?
    GROUP BY s.id ORDER BY s.name`, month, c.id, c.id, c.id) : [];
  const days = c ? all("SELECT DISTINCT date FROM attendance WHERE class_id = ? AND substr(date,1,7) = ? ORDER BY date", c.id, month).map((r) => r.date) : [];
  const pct = (r) => (r.total ? Math.round(((r.P + r.L) / r.total) * 100) : null);

  if (req.query.format === 'csv' && c) {
    const grid = new Map(all("SELECT student_id, date, status FROM attendance WHERE class_id = ? AND substr(date,1,7) = ?", c.id, month).map((r) => [`${r.student_id}|${r.date}`, r.status]));
    const allDays = Array.from({ length: daysInMonth(month) }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`);
    return sendCsv(res, `attendance_${classLabel(c)}_${month}.csv`, [
      ['Student', 'Adm No', ...allDays.map((d) => d.slice(8)), 'Present', 'Late', 'Absent', 'Excused', 'Days marked', 'Attendance %'],
      ...rows.map((r) => [r.name, r.adm_no, ...allDays.map((d) => grid.get(`${r.id}|${d}`) || ''), r.P, r.L, r.A, r.E, r.total, pct(r) ?? '']),
    ]);
  }
  const low = rows.filter((r) => pct(r) !== null && pct(r) < 75).length;
  const body = html`
  <div class="page-head"><div><h1>Attendance report</h1><p class="muted">${c ? classLabel(c) : ''} · ${periodLabel(month)} · ${days.length} day${days.length === 1 ? '' : 's'} marked${low ? html` · <span class="red">${low} below 75%</span>` : ''}</p></div>
    ${c ? html`<a class="btn" href="/reports/attendance?class=${c.id}&month=${month}&format=csv">${icon(I.download, 18)} CSV</a>` : ''}</div>
  <form class="card filters" method="get" action="/reports/attendance">
    <label>Class<select name="class" data-autosubmit>${cls.map((x) => html`<option value="${x.id}" ${x.id === classId ? 'selected' : ''}>${classLabel(x)}</option>`)}</select></label>
    <label>Month<input type="month" name="month" value="${month}" data-autosubmit></label>
    <noscript><button class="btn">Apply</button></noscript>
  </form>
  <section class="card">${rows.length ? html`<div class="table-wrap"><table class="table">
    <thead><tr><th>Student</th><th class="num">P</th><th class="num">L</th><th class="num">A</th><th class="num">E</th><th class="num">%</th></tr></thead>
    <tbody>${rows.map((r) => { const p = pct(r); return html`<tr>
      <td>${req.user.role === 'admin' ? html`<a href="/students/${r.id}">${r.name}</a>` : r.name}</td>
      <td class="num">${r.P}</td><td class="num">${r.L}</td><td class="num ${r.A ? 'red' : ''}">${r.A}</td><td class="num">${r.E}</td>
      <td class="num"><strong class="${p !== null && p < 75 ? 'red' : ''}">${p === null ? '—' : p + '%'}</strong></td></tr>`; })}</tbody>
  </table></div>` : html`<p class="empty-sm">No students in this class.</p>`}</section>`;
  res.send(layout(req, { title: 'Attendance report', body, back: req.user.role === 'admin' ? '/reports' : null, active: 'reports' }));
});

module.exports = router;
