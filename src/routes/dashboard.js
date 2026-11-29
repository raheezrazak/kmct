'use strict';
const express = require('express');
const { all, get } = require('../db');
const { html, layout, barChart, progress, money, icon, I } = require('../views');
const { today, currentPeriod, addMonths, periodLabel, fmtDate, MONTHS, classLabel } = require('../util');

const router = express.Router();

router.get('/', (req, res) => {
  if (req.user.role !== 'admin') return res.redirect('/attendance');
  const t = today();
  const cur = currentPeriod();

  const collectedToday = get('SELECT COALESCE(SUM(amount),0) AS s, COUNT(*) AS n FROM payments WHERE voided = 0 AND paid_on = ?', t);
  const collectedMonth = get("SELECT COALESCE(SUM(amount),0) AS s, COUNT(*) AS n FROM payments WHERE voided = 0 AND substr(paid_on,1,7) = ?", cur);
  const monthDues = get('SELECT COALESCE(SUM(amount - waived),0) AS expected, COALESCE(SUM(paid),0) AS paid FROM v_dues WHERE period = ?', cur);
  const outstanding = get(`SELECT COALESCE(SUM(v.balance),0) AS s, COUNT(DISTINCT v.student_id) AS n FROM v_dues v
                           WHERE v.balance > 0 AND v.period <= ?`, cur);
  const activeStudents = get("SELECT COUNT(*) AS n FROM students WHERE status = 'active'").n;

  // Last 6 months of collections
  const from = addMonths(cur, -5);
  const byMonth = new Map(all(`SELECT substr(paid_on,1,7) AS p, SUM(amount) AS s FROM payments WHERE voided = 0 AND substr(paid_on,1,7) >= ? GROUP BY p`, from).map((r) => [r.p, r.s]));
  const trend = [];
  for (let p = from; p <= cur; p = addMonths(p, 1)) trend.push({ label: MONTHS[Number(p.slice(5)) - 1], value: byMonth.get(p) || 0, current: p === cur });

  const modes = all("SELECT mode, SUM(amount) AS s, COUNT(*) AS n FROM payments WHERE voided = 0 AND substr(paid_on,1,7) = ? GROUP BY mode ORDER BY s DESC", cur);

  const classes = all(`SELECT c.id, c.grade, c.division,
      (SELECT COUNT(*) FROM students s WHERE s.class_id = c.id AND s.status = 'active') AS students,
      (SELECT COALESCE(SUM(v.amount - v.waived),0) FROM v_dues v JOIN students s ON s.id = v.student_id WHERE s.class_id = c.id AND v.period = ?) AS expected,
      (SELECT COALESCE(SUM(v.paid),0) FROM v_dues v JOIN students s ON s.id = v.student_id WHERE s.class_id = c.id AND v.period = ?) AS paid,
      (SELECT COALESCE(SUM(v.balance),0) FROM v_dues v JOIN students s ON s.id = v.student_id WHERE s.class_id = c.id AND v.period <= ? AND v.balance > 0) AS pending
    FROM classes c ORDER BY c.grade, c.division`, cur, cur, cur);

  const defaulters = all(`SELECT s.id, s.name, s.phone, c.grade, c.division, SUM(v.balance) AS pending,
      SUM(CASE WHEN v.balance > 0 THEN 1 ELSE 0 END) AS months
    FROM v_dues v JOIN students s ON s.id = v.student_id LEFT JOIN classes c ON c.id = s.class_id
    WHERE v.balance > 0 AND v.period <= ? AND s.status = 'active'
    GROUP BY s.id ORDER BY pending DESC, s.name LIMIT 8`, cur);

  const att = all(`SELECT c.id, c.grade, c.division,
      (SELECT COUNT(*) FROM students s WHERE s.class_id = c.id AND s.status = 'active') AS total,
      (SELECT COUNT(*) FROM attendance a WHERE a.class_id = c.id AND a.date = ?) AS marked,
      (SELECT COUNT(*) FROM attendance a WHERE a.class_id = c.id AND a.date = ? AND a.status IN ('P','L')) AS present
    FROM classes c ORDER BY c.grade, c.division`, t, t);
  const attTotals = att.reduce((acc, c) => ({ marked: acc.marked + c.marked, present: acc.present + c.present, classes: acc.classes + (c.marked > 0 ? 1 : 0) }), { marked: 0, present: 0, classes: 0 });

  const recent = all(`SELECT p.id, p.receipt_no, p.amount, p.mode, p.paid_on, p.class_label, s.name FROM payments p JOIN students s ON s.id = p.student_id
                      WHERE p.voided = 0 ORDER BY p.id DESC LIMIT 6`);

  const rate = monthDues.expected > 0 ? Math.round((monthDues.paid / monthDues.expected) * 100) : 0;
  const monthName = periodLabel(cur);

  const body = html`
  <div class="page-head">
    <div><h1>Dashboard</h1><p class="muted">${fmtDate(t)} · ${activeStudents} active students</p></div>
    <a class="btn primary hide-sm" href="/collect">${icon(I.wallet, 18)} Collect fee</a>
  </div>

  <section class="stats">
    <div class="stat card accent"><span class="stat-label">Collected today</span><span class="stat-val">${money(collectedToday.s)}</span><span class="stat-sub">${collectedToday.n} receipt${collectedToday.n === 1 ? '' : 's'}</span></div>
    <div class="stat card"><span class="stat-label">Collected in ${monthName}</span><span class="stat-val">${money(collectedMonth.s)}</span><span class="stat-sub">${collectedMonth.n} receipts</span></div>
    <div class="stat card"><span class="stat-label">${monthName} fees</span><span class="stat-val">${rate}%</span><span class="stat-sub">${money(monthDues.paid)} of ${money(monthDues.expected)}</span>${progress(monthDues.paid, monthDues.expected)}</div>
    <a class="stat card warn" href="/reports/dues"><span class="stat-label">Outstanding</span><span class="stat-val">${money(outstanding.s)}</span><span class="stat-sub">${outstanding.n} student${outstanding.n === 1 ? '' : 's'} with dues →</span></a>
  </section>

  <div class="grid2">
    <section class="card">
      <div class="card-head"><h2>Collections</h2><a href="/reports/collections" class="link">Details</a></div>
      ${barChart(trend)}
      ${modes.length ? html`<div class="modes">${modes.map((m) => html`<div class="mode"><span>${m.mode}</span><strong>${money(m.s)}</strong></div>`)}</div>` : html`<p class="muted small">No collections yet this month.</p>`}
    </section>

    <section class="card">
      <div class="card-head"><h2>Top pending</h2><a href="/reports/dues" class="link">All dues</a></div>
      ${defaulters.length ? html`<ul class="list">${defaulters.map((d) => html`<li>
          <a class="list-main" href="/students/${d.id}"><strong>${d.name}</strong><span class="muted small">${classLabel(d)} · ${d.months} month${d.months === 1 ? '' : 's'}</span></a>
          <span class="amt red">${money(d.pending)}</span>
          <a class="btn sm" href="/collect/${d.id}">Collect</a>
        </li>`)}</ul>` : html`<p class="empty-sm">🎉 No pending dues.</p>`}
    </section>
  </div>

  <section class="card">
    <div class="card-head"><h2>Class-wise · ${monthName}</h2><a href="/reports/dues" class="link">Report</a></div>
    <div class="table-wrap"><table class="table">
      <thead><tr><th>Class</th><th class="num">Stu.</th><th class="hide-col">This month</th><th class="num">Collected</th><th class="num">Total pending</th></tr></thead>
      <tbody>${classes.map((c) => html`<tr>
        <td><a href="/students?class=${c.id}"><strong>${classLabel(c)}</strong></a></td>
        <td class="num">${c.students}</td>
        <td class="prog-cell hide-col">${progress(c.paid, c.expected)}</td>
        <td class="num">${money(c.paid)}<span class="muted small hide-col"> / ${money(c.expected)}</span></td>
        <td class="num ${c.pending > 0 ? 'red' : ''}">${money(c.pending)}</td>
      </tr>`)}</tbody>
    </table></div>
  </section>

  <div class="grid2">
    <section class="card">
      <div class="card-head"><h2>Today's attendance</h2><a href="/attendance" class="link">Mark</a></div>
      <p class="muted small">${attTotals.classes} of ${att.length} classes marked${attTotals.marked ? html` · ${attTotals.present}/${attTotals.marked} present (${Math.round((attTotals.present / attTotals.marked) * 100)}%)` : ''}</p>
      <div class="att-grid">${att.map((c) => html`<a href="/attendance/${c.id}" class="att-tile ${c.marked ? 'done' : ''}">
        <strong>${classLabel(c)}</strong><span>${c.marked ? `${c.present}/${c.marked}` : 'Not marked'}</span></a>`)}</div>
    </section>

    <section class="card">
      <div class="card-head"><h2>Recent receipts</h2><a href="/reports/collections" class="link">All</a></div>
      ${recent.length ? html`<ul class="list">${recent.map((p) => html`<li>
        <a class="list-main" href="/payments/${p.id}"><strong>${p.name}</strong><span class="muted small">${p.receipt_no} · ${p.class_label} · ${p.mode} · ${fmtDate(p.paid_on)}</span></a>
        <span class="amt green">${money(p.amount)}</span></li>`)}</ul>` : html`<p class="empty-sm">No receipts yet. Tap <strong>Collect fee</strong> to record the first one.</p>`}
    </section>
  </div>`;

  res.send(layout(req, { title: 'Dashboard', body, active: 'home', wide: true }));
});

module.exports = router;
