'use strict';
const express = require('express');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { db, all, get, run, tx } = require('../db');
const auth = require('../auth');
const fees = require('../fees');
const settings = require('../settings');
const { html, layout, csrfField, money } = require('../views');
const { today, currentPeriod, periodLabel, isPeriod, toInt, classLabel } = require('../util');

const router = express.Router();
router.use('/settings', auth.requireAdmin);

const back = (res, ok, err, hash = '') => res.redirect('/settings?' + (ok ? 'ok=' + encodeURIComponent(ok) : 'err=' + encodeURIComponent(err)) + hash);

router.get('/settings', (req, res) => {
  const s = settings.getAll();
  const cur = currentPeriod();
  const cls = all('SELECT * FROM classes ORDER BY grade, division').map((c) => ({ ...c, fee: fees.classFee(c.id, cur),
    students: get("SELECT COUNT(*) AS n FROM students WHERE class_id = ? AND status = 'active'", c.id).n }));
  const users = all('SELECT id, username, name, role, active FROM users ORDER BY role, name');
  const f = (key, label, extra = '') => html`<label>${label}<input name="${key}" value="${s[key] || ''}" ${extra}></label>`;

  const body = html`
  <div class="page-head"><div><h1>Settings</h1></div></div>

  <section class="card" id="center">
    <h2>Centre details <small class="muted">(shown on receipts)</small></h2>
    <form method="post" action="/settings/center" class="stack">${csrfField(req)}
      ${f('center_name', 'Centre name', 'required maxlength="80"')}
      <label>Address<textarea name="center_address" rows="2" maxlength="200">${s.center_address || ''}</textarea></label>
      <div class="row2">${f('center_phone', 'Phone', 'maxlength="40"')}${f('center_email', 'Email', 'type="email" maxlength="80"')}</div>
      <div class="row3">${f('currency_symbol', 'Currency symbol', 'maxlength="5" required')}${f('currency_name', 'Currency in words', 'maxlength="20"')}${f('country_code', 'WhatsApp country code', 'maxlength="4" inputmode="numeric"')}</div>
      <div class="row2">${f('receipt_prefix', 'Receipt number prefix', 'maxlength="10" pattern="[A-Za-z0-9-]+" required')}${f('receipt_footer', 'Receipt footer', 'maxlength="120"')}</div>
      <div class="form-actions"><button class="btn primary">Save details</button></div>
    </form>
  </section>

  <section class="card" id="fees">
    <h2>Monthly fees</h2>
    <p class="muted small">A new fee applies from the month you choose. Unpaid months from then on are updated; paid months never change. Students with a custom fee are not affected.</p>
    <form method="post" action="/settings/fees" class="stack">${csrfField(req)}
      <div class="row2">
        <label>Apply from month<input type="month" name="effective_from" value="${cur}" required></label>
        <label><span>Set every class to <small class="muted">(optional)</small></span><input name="all_fee" inputmode="numeric" placeholder="e.g. 2500"></label>
      </div>
      <div class="fee-grid">${cls.map((c) => html`<label class="fee-cell"><span><strong>${classLabel(c)}</strong> <small class="muted">${c.students} students</small></span>
        <input name="fee_${c.id}" inputmode="numeric" value="${c.fee}" aria-label="Fee for ${classLabel(c)}"></label>`)}</div>
      <div class="form-actions"><button class="btn primary">Save fees</button></div>
    </form>
    <details class="sub"><summary class="link">Add a class or division</summary>
      <form method="post" action="/settings/classes" class="inline-form">${csrfField(req)}
        <input name="grade" inputmode="numeric" placeholder="Class (e.g. 11)" required aria-label="Class">
        <input name="division" placeholder="Division (e.g. E)" maxlength="3" required aria-label="Division">
        <input name="fee" inputmode="numeric" placeholder="Monthly fee" required aria-label="Monthly fee">
        <button class="btn sm">Add</button></form></details>
  </section>

  <section class="card" id="users">
    <h2>Users</h2>
    <p class="muted small"><strong>Admins</strong> can do everything. <strong>Teachers</strong> can only mark attendance and see attendance reports — not fees.</p>
    <ul class="list">${users.map((u) => html`<li class="${u.active ? '' : 'voided'}">
      <span class="list-main"><span class="list-text"><strong>${u.name}</strong><span class="muted small">@${u.username} · ${u.role}${u.active ? '' : ' · disabled'}</span></span></span>
      <details class="user-actions"><summary class="btn sm ghost">Manage</summary>
        <form method="post" action="/settings/users/${u.id}/password" class="inline-form">${csrfField(req)}
          <input name="password" type="password" minlength="8" placeholder="New password" required autocomplete="new-password" aria-label="New password"><button class="btn sm">Set password</button></form>
        ${u.id !== req.user.id ? html`<form method="post" action="/settings/users/${u.id}/toggle" class="inline-form">${csrfField(req)}<button class="btn sm ${u.active ? 'danger ghost' : ''}">${u.active ? 'Disable user' : 'Enable user'}</button></form>` : ''}
      </details></li>`)}</ul>
    <details class="sub"><summary class="link">Add a user</summary>
      <form method="post" action="/settings/users" class="stack">${csrfField(req)}
        <div class="row2"><label>Name<input name="name" required maxlength="60"></label>
          <label>Username<input name="username" required pattern="[A-Za-z0-9._-]{3,32}" autocapitalize="none"></label></div>
        <div class="row2"><label>Role<select name="role"><option value="teacher">Teacher (attendance only)</option><option value="admin">Admin (full access)</option></select></label>
          <label>Password<input name="password" type="password" minlength="8" required autocomplete="new-password"></label></div>
        <div class="form-actions"><button class="btn primary">Add user</button></div>
      </form></details>
  </section>

  <section class="card" id="promote">
    <h2>Year-end promotion</h2>
    <p class="muted small">Moves every active student up one class in the same division (8A → 9A, 9A → 10A). Students in the top class are marked <strong>Completed</strong>. Pending dues stay on their profiles. Do this once at the start of the new academic year.</p>
    <form method="post" action="/settings/promote" class="inline-form" data-confirm="Promote all students to the next class now?">${csrfField(req)}
      <input name="confirm" placeholder="Type PROMOTE" required pattern="PROMOTE" autocapitalize="characters" aria-label="Type PROMOTE to confirm"><button class="btn danger sm">Promote students</button></form>
  </section>

  <section class="card" id="backup">
    <h2>Backup</h2>
    <p class="muted small">Download a complete copy of the database. Automatic nightly backups are also set up on the server (see README).</p>
    <a class="btn" href="/settings/backup">Download backup</a>
  </section>

  <p class="center"><a class="link" href="/account">Change my password</a></p>`;
  res.send(layout(req, { title: 'Settings', body, active: 'settings' }));
});

router.post('/settings/center', (req, res) => {
  const b = req.body || {};
  if (!String(b.center_name || '').trim()) return back(res, null, 'Centre name is required');
  if (b.receipt_prefix && !/^[A-Za-z0-9-]{1,10}$/.test(b.receipt_prefix)) return back(res, null, 'Receipt prefix: letters, numbers and dashes only');
  const vals = {};
  for (const k of Object.keys(settings.DEFAULTS)) if (k in b) vals[k] = b[k];
  if (vals.country_code) vals.country_code = String(vals.country_code).replace(/\D/g, '');
  settings.set(vals);
  back(res, 'Centre details saved');
});

router.post('/settings/fees', (req, res) => {
  const b = req.body || {};
  const eff = String(b.effective_from || '');
  if (!isPeriod(eff)) return back(res, null, 'Choose the month the fee applies from');
  const allFee = toInt(b.all_fee);
  if (Number.isNaN(allFee) || (allFee != null && allFee < 0)) return back(res, null, 'Fee must be a whole number');
  let changed = 0;
  try {
    tx(() => {
      for (const c of all('SELECT * FROM classes')) {
        const v = allFee != null ? allFee : toInt(b[`fee_${c.id}`]);
        if (v == null) continue;
        if (Number.isNaN(v) || v < 0) throw Object.assign(new Error(), { userMessage: `Invalid fee for ${classLabel(c)}` });
        if (v !== fees.classFee(c.id, eff)) { fees.setClassFee(c.id, v, eff); changed++; }
      }
    });
  } catch (e) {
    if (!e.userMessage) throw e;
    return back(res, null, e.userMessage);
  }
  fees.generateDues();
  back(res, changed ? `Fees updated for ${changed} class${changed === 1 ? '' : 'es'} from ${periodLabel(eff)}` : 'No fee changes');
});

router.post('/settings/classes', (req, res) => {
  const b = req.body || {};
  const grade = toInt(b.grade), fee = toInt(b.fee);
  const division = String(b.division || '').trim().toUpperCase();
  if (!grade || grade < 1 || grade > 20 || !/^[A-Z0-9]{1,3}$/.test(division) || fee == null || Number.isNaN(fee) || fee < 0) {
    return back(res, null, 'Enter a class number, division and fee');
  }
  if (get('SELECT 1 FROM classes WHERE grade = ? AND division = ?', grade, division)) return back(res, null, 'That class already exists');
  tx(() => {
    const id = run('INSERT INTO classes (grade, division) VALUES (?, ?)', grade, division).lastInsertRowid;
    run("INSERT INTO class_fees (class_id, amount, effective_from) VALUES (?, ?, '2000-01')", id, fee);
  });
  back(res, `Class ${grade}${division} added`);
});

router.post('/settings/users', (req, res) => {
  const b = req.body || {};
  const username = String(b.username || '').trim();
  if (!/^[A-Za-z0-9._-]{3,32}$/.test(username)) return back(res, null, 'Username: 3–32 letters, numbers, dot, dash or underscore');
  if (!String(b.name || '').trim()) return back(res, null, 'Enter a name');
  if (String(b.password || '').length < 8) return back(res, null, 'Password must be at least 8 characters');
  if (get('SELECT 1 FROM users WHERE username = ?', username)) return back(res, null, 'That username is taken');
  run('INSERT INTO users (username, name, role, password_hash) VALUES (?, ?, ?, ?)', username, String(b.name).trim(),
    b.role === 'admin' ? 'admin' : 'teacher', auth.hashPassword(String(b.password)));
  back(res, `User ${username} added`);
});

router.post('/settings/users/:id/password', (req, res) => {
  const pw = String((req.body || {}).password || '');
  if (pw.length < 8) return back(res, null, 'Password must be at least 8 characters');
  const id = toInt(req.params.id);
  run('UPDATE users SET password_hash = ? WHERE id = ?', auth.hashPassword(pw), id);
  if (id !== req.user.id) run('DELETE FROM sessions WHERE user_id = ?', id);
  back(res, 'Password updated');
});

router.post('/settings/users/:id/toggle', (req, res) => {
  const id = toInt(req.params.id);
  if (id === req.user.id) return back(res, null, "You can't disable yourself");
  const u = get('SELECT * FROM users WHERE id = ?', id);
  if (!u) return back(res, null, 'User not found');
  if (u.active && u.role === 'admin' && get("SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND active = 1").n <= 1) return back(res, null, 'Keep at least one active admin');
  run('UPDATE users SET active = ? WHERE id = ?', u.active ? 0 : 1, id);
  if (u.active) run('DELETE FROM sessions WHERE user_id = ?', id);
  back(res, `${u.name} ${u.active ? 'disabled' : 'enabled'}`);
});

router.post('/settings/promote', (req, res) => {
  if ((req.body || {}).confirm !== 'PROMOTE') return back(res, null, 'Type PROMOTE to confirm');
  const result = tx(() => {
    const cls = all('SELECT * FROM classes ORDER BY grade DESC');
    const byKey = new Map(cls.map((c) => [`${c.grade}|${c.division}`, c]));
    let moved = 0, completed = 0;
    // Highest grade first so nobody is promoted twice.
    for (const c of cls) {
      const next = byKey.get(`${c.grade + 1}|${c.division}`);
      if (next) {
        moved += run("UPDATE students SET class_id = ? WHERE class_id = ? AND status = 'active'", next.id, c.id).changes;
      } else {
        completed += run("UPDATE students SET status = 'completed', left_date = ? WHERE class_id = ? AND status = 'active'", today(), c.id).changes;
      }
    }
    for (const s of all("SELECT * FROM students WHERE status = 'active' AND fee_override IS NULL")) fees.repriceStudentDues(s);
    return { moved, completed };
  });
  back(res, `Promoted ${result.moved} students; ${result.completed} marked completed`);
});

router.get('/settings/backup', (req, res) => {
  const file = path.join(os.tmpdir(), `tuition-backup-${crypto.randomBytes(6).toString('hex')}.db`);
  db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
  const buf = fs.readFileSync(file);
  fs.unlinkSync(file);
  res.set('Content-Type', 'application/octet-stream');
  res.set('Content-Disposition', `attachment; filename="tuition-backup-${today()}.db"`);
  res.send(buf);
});

// ---- Own account (all users) -----------------------------------------------
router.get('/account', (req, res) => {
  const body = html`<div class="page-head"><div><h1>My account</h1><p class="muted">${req.user.name} · @${req.user.username} · ${req.user.role}</p></div></div>
  <form method="post" action="/account" class="card stack">${csrfField(req)}
    <h2>Change password</h2>
    <label>Current password<input name="current" type="password" required autocomplete="current-password"></label>
    <label><span>New password <small class="muted">(at least 8 characters)</small></span><input name="password" type="password" minlength="8" required autocomplete="new-password"></label>
    <div class="form-actions"><button class="btn primary">Update password</button></div>
  </form>`;
  res.send(layout(req, { title: 'My account', body, active: 'settings' }));
});

router.post('/account', (req, res) => {
  const b = req.body || {};
  const u = get('SELECT * FROM users WHERE id = ?', req.user.id);
  if (!auth.verifyPassword(String(b.current || ''), u.password_hash)) return res.redirect('/account?err=' + encodeURIComponent('Current password is wrong'));
  if (String(b.password || '').length < 8) return res.redirect('/account?err=' + encodeURIComponent('New password must be at least 8 characters'));
  run('UPDATE users SET password_hash = ? WHERE id = ?', auth.hashPassword(String(b.password)), u.id);
  run('DELETE FROM sessions WHERE user_id = ? AND id <> ?', u.id, req.session.id);
  res.redirect('/account?ok=' + encodeURIComponent('Password updated'));
});

module.exports = router;
