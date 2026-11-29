'use strict';
const crypto = require('crypto');
const { get, run } = require('./db');

const SCRYPT = { N: 16384, r: 8, p: 1 };
const SESSION_MS = 30 * 24 * 60 * 60 * 1000;

function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(pw, salt, 64, SCRYPT);
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
}
function verifyPassword(pw, stored) {
  const [alg, salt, hash] = String(stored || '').split('$');
  if (alg !== 'scrypt' || !salt || !hash) return false;
  const expected = Buffer.from(hash, 'hex');
  const actual = crypto.scryptSync(String(pw), Buffer.from(salt, 'hex'), expected.length, SCRYPT);
  return crypto.timingSafeEqual(actual, expected);
}

function parseCookies(req) {
  const out = {};
  for (const part of (req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}
function setSessionCookie(req, res, value, maxAgeSec) {
  const parts = [`sid=${value}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${maxAgeSec}`];
  if (req.secure) parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}

function createSession(req, res, userId) {
  const id = crypto.randomBytes(32).toString('hex');
  const csrf = crypto.randomBytes(24).toString('hex');
  run('INSERT INTO sessions (id, user_id, csrf, expires_at) VALUES (?, ?, ?, ?)', id, userId, csrf, Date.now() + SESSION_MS);
  setSessionCookie(req, res, id, SESSION_MS / 1000);
}
function destroySession(req, res) {
  if (req.session) run('DELETE FROM sessions WHERE id = ?', req.session.id);
  setSessionCookie(req, res, '', 0);
}

function loadSession(req, res, next) {
  const sid = parseCookies(req).sid;
  if (sid && /^[a-f0-9]{64}$/.test(sid)) {
    const row = get(`SELECT s.id AS sid, s.csrf, s.expires_at, u.id, u.username, u.name, u.role
                     FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id = ? AND u.active = 1`, sid);
    if (row && row.expires_at > Date.now()) {
      req.user = { id: row.id, username: row.username, name: row.name, role: row.role };
      req.session = { id: row.sid, csrf: row.csrf };
    }
  }
  next();
}

const hasUsers = () => !!get('SELECT 1 FROM users LIMIT 1');

function requireLogin(req, res, next) {
  if (req.user) return next();
  if (!hasUsers()) return res.redirect('/setup');
  if (req.path.startsWith('/api/')) return res.status(401).json({ error: 'Not signed in' });
  res.redirect('/login?next=' + encodeURIComponent(req.originalUrl || req.url || '/'));
}
function requireAdmin(req, res, next) {
  if (req.user && req.user.role === 'admin') return next();
  res.status(403).send(require('./views').errorPage(req, 'Only admins can open this page.'));
}

function csrfCheck(req, res, next) {
  if (req.method !== 'POST') return next();
  const token = (req.body && req.body._csrf) || req.get('x-csrf-token');
  if (!req.session || !token || token.length !== req.session.csrf.length ||
      !crypto.timingSafeEqual(Buffer.from(token), Buffer.from(req.session.csrf))) {
    return res.status(403).send('Your session expired. Please go back, refresh the page and try again.');
  }
  next();
}

// Simple in-memory login throttle: 10 failures per IP per 15 minutes.
const failures = new Map();
function loginBlocked(ip) {
  const f = failures.get(ip);
  return f && f.count >= 10 && f.until > Date.now();
}
function loginFailed(ip) {
  const f = failures.get(ip);
  if (!f || f.until < Date.now()) failures.set(ip, { count: 1, until: Date.now() + 15 * 60 * 1000 });
  else f.count++;
}
const loginOk = (ip) => failures.delete(ip);

module.exports = {
  hashPassword, verifyPassword, createSession, destroySession, loadSession, hasUsers,
  requireLogin, requireAdmin, csrfCheck, loginBlocked, loginFailed, loginOk,
};
