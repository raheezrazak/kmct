'use strict';
const express = require('express');
const { get, run } = require('../db');
const auth = require('../auth');
const settings = require('../settings');
const { html, layout } = require('../views');
const { safeNext } = require('../util');

const router = express.Router();

const authPage = (req, title, inner) => layout(req, {
  title,
  body: html`<div class="auth"><div class="auth-card card">
    <div class="auth-logo">${settings.get('center_name').slice(0, 1)}</div>
    <h1>${title}</h1>
    <p class="muted">${settings.get('center_name')}</p>
    ${inner}
  </div></div>`,
});

router.get('/login', (req, res) => {
  if (!auth.hasUsers()) return res.redirect('/setup');
  if (req.user) return res.redirect('/');
  res.send(authPage(req, 'Sign in', loginForm(req.query.next)));
});

const loginForm = (next, error, username = '') => html`
  ${error ? html`<div class="flash err">${error}</div>` : ''}
  <form method="post" action="/login" class="stack">
    <input type="hidden" name="next" value="${safeNext(next)}">
    <label>Username<input name="username" value="${username}" autocomplete="username" autocapitalize="none" required autofocus></label>
    <label>Password<input name="password" type="password" autocomplete="current-password" required></label>
    <button class="btn primary block">Sign in</button>
  </form>`;

router.post('/login', (req, res) => {
  const b = req.body || {};
  const ip = req.ip || 'unknown';
  if (auth.loginBlocked(ip)) {
    return res.status(429).send(authPage(req, 'Sign in', loginForm(b.next, 'Too many attempts. Please wait 15 minutes and try again.', b.username)));
  }
  const user = get('SELECT * FROM users WHERE username = ? AND active = 1', String(b.username || '').trim());
  if (!user || !auth.verifyPassword(String(b.password || ''), user.password_hash)) {
    auth.loginFailed(ip);
    return res.status(401).send(authPage(req, 'Sign in', loginForm(b.next, 'Wrong username or password.', b.username)));
  }
  auth.loginOk(ip);
  auth.createSession(req, res, user.id);
  const next = safeNext(b.next);
  res.redirect(user.role === 'admin' ? next : next === '/' ? '/attendance' : next);
});

router.post('/logout', (req, res) => {
  if (req.session && (req.body || {})._csrf === req.session.csrf) auth.destroySession(req, res);
  res.redirect('/login');
});

// First run: create the admin account.
router.get('/setup', (req, res) => {
  if (auth.hasUsers()) return res.redirect('/login');
  res.send(authPage(req, 'Welcome — set up', setupForm()));
});
// Optional one-time code (SETUP_CODE in the server's env file) so a stranger can't claim the admin account first.
const SETUP_CODE = (process.env.SETUP_CODE || '').trim();
const codeOk = (given) => !SETUP_CODE || (typeof given === 'string' && given.length === SETUP_CODE.length &&
  require('crypto').timingSafeEqual(Buffer.from(given), Buffer.from(SETUP_CODE)));

const setupForm = (error, b = {}) => html`
  <p>Create the admin account and enter your centre's name. You can change these later in Settings.</p>
  ${error ? html`<div class="flash err">${error}</div>` : ''}
  <form method="post" action="/setup" class="stack">
    ${SETUP_CODE ? html`<label><span>Setup code <small class="muted">(from the server's settings file)</small></span><input name="setup_code" autocomplete="off" autocapitalize="none" required></label>` : ''}
    <label>Tuition centre name<input name="center_name" value="${b.center_name || ''}" required></label>
    <label>Your name<input name="name" value="${b.name || ''}" required></label>
    <label>Username<input name="username" value="${b.username || 'admin'}" autocapitalize="none" required pattern="[A-Za-z0-9._-]{3,32}"></label>
    <label><span>Password <small class="muted">(at least 8 characters)</small></span><input name="password" type="password" minlength="8" autocomplete="new-password" required></label>
    <button class="btn primary block">Create admin account</button>
  </form>`;

router.post('/setup', (req, res) => {
  if (auth.hasUsers()) return res.redirect('/login');
  const b = req.body || {};
  if (!codeOk(String(b.setup_code || '').trim())) return res.status(403).send(authPage(req, 'Welcome — set up', setupForm('Wrong setup code.', b)));
  const username = String(b.username || '').trim();
  if (!/^[A-Za-z0-9._-]{3,32}$/.test(username)) return res.status(400).send(authPage(req, 'Welcome — set up', setupForm('Username: 3–32 letters, numbers, dot, dash or underscore.', b)));
  if (String(b.password || '').length < 8) return res.status(400).send(authPage(req, 'Welcome — set up', setupForm('Password must be at least 8 characters.', b)));
  if (!String(b.name || '').trim()) return res.status(400).send(authPage(req, 'Welcome — set up', setupForm('Enter your name.', b)));
  const id = run("INSERT INTO users (username, name, role, password_hash) VALUES (?, ?, 'admin', ?)",
    username, String(b.name).trim(), auth.hashPassword(String(b.password))).lastInsertRowid;
  if (String(b.center_name || '').trim()) settings.set({ center_name: b.center_name });
  auth.createSession(req, res, Number(id));
  res.redirect('/?ok=' + encodeURIComponent('Welcome! Add your students to get started.'));
});

module.exports = router;
