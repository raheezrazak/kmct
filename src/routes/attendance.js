'use strict';
const express = require('express');
const { all, get, run, tx } = require('../db');
const { html, layout, csrfField, errorPage } = require('../views');
const { today, addDays, fmtDate, isDate, toInt, classLabel } = require('../util');

const router = express.Router();
const STATUS = { P: 'Present', A: 'Absent', L: 'Late', E: 'Excused' };
const pickDate = (d) => (isDate(d) && d <= today() ? d : today());

router.get('/attendance', (req, res) => {
  const date = pickDate(req.query.date);
  const rows = all(`SELECT c.id, c.grade, c.division,
      (SELECT COUNT(*) FROM students s WHERE s.class_id = c.id AND s.status = 'active') AS total,
      (SELECT COUNT(*) FROM attendance a WHERE a.class_id = c.id AND a.date = ?) AS marked,
      (SELECT COUNT(*) FROM attendance a WHERE a.class_id = c.id AND a.date = ? AND a.status = 'A') AS absent
    FROM classes c ORDER BY c.grade, c.division`, date, date);
  const grades = [...new Set(rows.map((r) => r.grade))];
  const body = html`
  <div class="page-head"><div><h1>Attendance</h1><p class="muted">${fmtDate(date)}${date === today() ? ' · Today' : ''}</p></div></div>
  <form class="date-nav card" method="get" action="/attendance">
    <a class="btn ghost sm" href="/attendance?date=${addDays(date, -1)}" aria-label="Previous day">‹</a>
    <input type="date" name="date" value="${date}" max="${today()}" data-autosubmit aria-label="Date">
    ${date < today() ? html`<a class="btn ghost sm" href="/attendance?date=${addDays(date, 1)}" aria-label="Next day">›</a>` : html`<span class="btn ghost sm disabled">›</span>`}
  </form>
  ${grades.map((g) => html`<h2 class="section-h">Class ${g}</h2>
  <div class="att-grid big">${rows.filter((r) => r.grade === g).map((c) => html`<a class="att-tile ${c.marked ? 'done' : ''}" href="/attendance/${c.id}?date=${date}">
    <strong>${classLabel(c)}</strong>
    <span>${c.marked ? (c.absent ? `${c.absent} absent` : 'All present') : `${c.total} students`}</span>
    <em>${c.marked ? '✓ Marked' : 'Mark now'}</em></a>`)}</div>`)}`;
  res.send(layout(req, { title: 'Attendance', body, active: 'attendance' }));
});

router.get('/attendance/:classId', (req, res) => {
  const c = get('SELECT * FROM classes WHERE id = ?', toInt(req.params.classId));
  if (!c) return res.status(404).send(errorPage(req, 'Class not found.', 'Not found'));
  const date = pickDate(req.query.date);
  const students = all(`SELECT s.id, s.name, s.adm_no, a.status FROM students s
      LEFT JOIN attendance a ON a.student_id = s.id AND a.date = ?
      WHERE (s.class_id = ? AND s.status = 'active') OR a.class_id = ? AND a.date = ?
      ORDER BY s.name`, date, c.id, c.id, date);
  const marked = students.some((s) => s.status);
  const body = html`
  <form class="date-nav card" method="get" action="/attendance/${c.id}">
    <a class="btn ghost sm" href="/attendance/${c.id}?date=${addDays(date, -1)}" aria-label="Previous day">‹</a>
    <input type="date" name="date" value="${date}" max="${today()}" data-autosubmit aria-label="Date">
    ${date < today() ? html`<a class="btn ghost sm" href="/attendance/${c.id}?date=${addDays(date, 1)}" aria-label="Next day">›</a>` : html`<span class="btn ghost sm disabled">›</span>`}
  </form>
  ${students.length ? html`
  <form method="post" action="/attendance/${c.id}" id="att-form">
    ${csrfField(req)}<input type="hidden" name="date" value="${date}">
    <div class="att-bar card">
      <div class="att-counts" id="att-counts" aria-live="polite"></div>
      <button type="button" class="btn sm ghost" data-mark-all="P">All present</button>
    </div>
    <p class="muted small">${marked ? 'Already marked — change anything and save again.' : 'Everyone starts as Present. Tap A for absentees.'}</p>
    <ul class="att-list card">${students.map((s) => {
      const st = s.status || 'P';
      return html`<li><span class="att-name"><strong>${s.name}</strong>${s.adm_no ? html`<span class="muted small">${s.adm_no}</span>` : ''}</span>
        <span class="seg" role="radiogroup" aria-label="${s.name}">${Object.keys(STATUS).map((k) => html`<label class="seg-${k}" title="${STATUS[k]}"><input type="radio" name="s_${s.id}" value="${k}" ${st === k ? 'checked' : ''}><span>${k}</span></label>`)}</span></li>`;
    })}</ul>
    <div class="sticky-save"><button class="btn primary block xl">Save attendance</button></div>
  </form>` : html`<div class="card empty"><p>No active students in ${classLabel(c)}.</p>${req.user.role === 'admin' ? html`<a class="btn primary" href="/students/new?class=${c.id}">Add student</a>` : ''}</div>`}`;
  res.send(layout(req, { title: `${classLabel(c)} · ${fmtDate(date)}`, body, back: `/attendance?date=${date}`, active: 'attendance', hideFab: true }));
});

router.post('/attendance/:classId', (req, res) => {
  const c = get('SELECT * FROM classes WHERE id = ?', toInt(req.params.classId));
  if (!c) return res.status(404).send(errorPage(req, 'Class not found.', 'Not found'));
  const b = req.body || {};
  const date = String(b.date || '');
  if (!isDate(date) || date > today()) return res.redirect(`/attendance/${c.id}?err=` + encodeURIComponent('Invalid date'));
  let n = 0;
  tx(() => {
    for (const [key, val] of Object.entries(b)) {
      const m = /^s_(\d+)$/.exec(key);
      if (!m || !STATUS[val]) continue;
      const sid = Number(m[1]);
      if (!get('SELECT 1 FROM students WHERE id = ?', sid)) continue;
      run(`INSERT INTO attendance (student_id, date, status, class_id, marked_by) VALUES (?, ?, ?, ?, ?)
           ON CONFLICT(student_id, date) DO UPDATE SET status = excluded.status, class_id = excluded.class_id, marked_by = excluded.marked_by, marked_at = datetime('now')`,
      sid, date, val, c.id, req.user.id);
      n++;
    }
  });
  res.redirect(`/attendance?date=${date}&ok=` + encodeURIComponent(`${classLabel(c)} attendance saved (${n} students)`));
});

module.exports = router;
