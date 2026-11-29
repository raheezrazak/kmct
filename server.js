'use strict';
// Tuition centre manager — fees & attendance.
process.env.TZ = process.env.TZ || 'Asia/Kolkata';

const path = require('path');
const express = require('express');
const db = require('./src/db');
const auth = require('./src/auth');
const fees = require('./src/fees');
const { errorPage } = require('./src/views');

db.init();
fees.generateDues();

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1); // HTTPS ends at the reverse proxy in front of the app

app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('Content-Security-Policy',
    "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'self'");
  next();
});

app.use('/static', express.static(path.join(__dirname, 'public'), { maxAge: '7d' }));
app.get('/healthz', (req, res) => res.json({ ok: true }));

app.use(express.urlencoded({ extended: false, limit: '200kb' }));
app.use(express.json({ limit: '100kb' }));
app.use(auth.loadSession);
app.use((req, res, next) => { if (req.user) res.setHeader('Cache-Control', 'private, no-store'); next(); });

app.use(require('./src/routes/auth'));   // login, logout, first-run setup
app.use(auth.requireLogin);
app.use(auth.csrfCheck);
app.use(require('./src/routes/dashboard'));
app.use(require('./src/routes/students'));
app.use(require('./src/routes/payments'));
app.use(require('./src/routes/attendance'));
app.use(require('./src/routes/reports'));
app.use(require('./src/routes/settings'));

app.use((req, res) => res.status(404).send(errorPage(req, "That page doesn't exist.", 'Not found')));
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  console.error(err);
  if (res.headersSent) return;
  res.status(err.status || 500).send(errorPage(req, err.userMessage || 'An unexpected error occurred. Please try again.'));
});

// Bill each new month automatically (checked hourly; idempotent).
setInterval(() => { try { fees.generateDues(); } catch (e) { console.error('generateDues failed', e); } }, 60 * 60 * 1000).unref();

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '127.0.0.1';
app.listen(PORT, HOST, () => console.log(`Tuition manager running at http://${HOST}:${PORT} (DB: ${db.DB_PATH})`));
