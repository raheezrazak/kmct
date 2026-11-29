'use strict';
// SQLite via Node's built-in driver (node:sqlite) — no native build step on the server.
const { DatabaseSync } = require('node:sqlite');
const fs = require('fs');
const path = require('path');

const DB_PATH = process.env.DB_PATH || path.join(__dirname, '..', 'data', 'tuition.db');
fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });

const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; PRAGMA synchronous = NORMAL;');

const cache = new Map();
function stmt(sql) {
  let s = cache.get(sql);
  if (!s) { s = db.prepare(sql); cache.set(sql, s); }
  return s;
}
// node:sqlite cannot bind undefined/boolean — normalise params.
const norm = (params) => params.map((v) => (v === undefined ? null : typeof v === 'boolean' ? (v ? 1 : 0) : v));
const all = (sql, ...p) => stmt(sql).all(...norm(p));
const get = (sql, ...p) => stmt(sql).get(...norm(p));
const run = (sql, ...p) => stmt(sql).run(...norm(p));

let depth = 0;
function tx(fn) {
  if (depth > 0) return fn();
  db.exec('BEGIN IMMEDIATE');
  depth++;
  try {
    const r = fn();
    db.exec('COMMIT');
    return r;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  } finally {
    depth--;
  }
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin','teacher')),
  password_hash TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  csrf TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS classes (
  id INTEGER PRIMARY KEY,
  grade INTEGER NOT NULL,
  division TEXT NOT NULL,
  UNIQUE (grade, division)
);

-- Fee history: the fee that applies to a month is the latest row with effective_from <= month.
CREATE TABLE IF NOT EXISTS class_fees (
  id INTEGER PRIMARY KEY,
  class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  amount INTEGER NOT NULL CHECK (amount >= 0),
  effective_from TEXT NOT NULL,
  UNIQUE (class_id, effective_from)
);

CREATE TABLE IF NOT EXISTS students (
  id INTEGER PRIMARY KEY,
  adm_no TEXT UNIQUE,
  name TEXT NOT NULL,
  class_id INTEGER REFERENCES classes(id),
  parent_name TEXT,
  phone TEXT,
  alt_phone TEXT,
  address TEXT,
  join_date TEXT NOT NULL,
  fee_start TEXT NOT NULL,           -- first month (YYYY-MM) billed
  fee_override INTEGER,              -- custom monthly fee (discount/scholarship), NULL = class fee
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','left','completed')),
  left_date TEXT,
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- One row per student per month. period '0000-00' = opening (previous) balance.
CREATE TABLE IF NOT EXISTS dues (
  id INTEGER PRIMARY KEY,
  student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  period TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK (amount >= 0),
  waived INTEGER NOT NULL DEFAULT 0,
  waive_reason TEXT,
  class_id INTEGER,
  UNIQUE (student_id, period)
);

CREATE TABLE IF NOT EXISTS payments (
  id INTEGER PRIMARY KEY,
  receipt_no TEXT NOT NULL UNIQUE,
  student_id INTEGER NOT NULL REFERENCES students(id),
  class_label TEXT,
  amount INTEGER NOT NULL CHECK (amount > 0),
  mode TEXT NOT NULL,
  reference TEXT,
  paid_on TEXT NOT NULL,
  note TEXT,
  collected_by INTEGER REFERENCES users(id),
  voided INTEGER NOT NULL DEFAULT 0,
  void_reason TEXT,
  voided_by INTEGER REFERENCES users(id),
  voided_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS allocations (
  payment_id INTEGER NOT NULL REFERENCES payments(id) ON DELETE CASCADE,
  due_id INTEGER NOT NULL REFERENCES dues(id) ON DELETE CASCADE,
  amount INTEGER NOT NULL CHECK (amount > 0),
  PRIMARY KEY (payment_id, due_id)
);

CREATE TABLE IF NOT EXISTS attendance (
  student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('P','A','L','E')),
  class_id INTEGER NOT NULL,
  marked_by INTEGER REFERENCES users(id),
  marked_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (student_id, date)
);

CREATE TABLE IF NOT EXISTS counters (name TEXT PRIMARY KEY, value INTEGER NOT NULL);

CREATE INDEX IF NOT EXISTS idx_payments_paid_on ON payments(paid_on);
CREATE INDEX IF NOT EXISTS idx_payments_student ON payments(student_id);
CREATE INDEX IF NOT EXISTS idx_dues_period ON dues(period);
CREATE INDEX IF NOT EXISTS idx_alloc_due ON allocations(due_id);
CREATE INDEX IF NOT EXISTS idx_att_date_class ON attendance(date, class_id);
CREATE INDEX IF NOT EXISTS idx_students_class ON students(class_id, status);

-- Each due with the amount paid (non-voided payments only) and remaining balance.
CREATE VIEW IF NOT EXISTS v_dues AS
SELECT d.id, d.student_id, d.period, d.amount, d.waived, d.waive_reason, d.class_id,
       COALESCE(x.paid, 0) AS paid,
       d.amount - d.waived - COALESCE(x.paid, 0) AS balance
FROM dues d
LEFT JOIN (
  SELECT a.due_id, SUM(a.amount) AS paid
  FROM allocations a JOIN payments p ON p.id = a.payment_id AND p.voided = 0
  GROUP BY a.due_id
) x ON x.due_id = d.id;
`;

function init() {
  db.exec(SCHEMA);
  // Seed classes 8–10, divisions A–D, default fee 2500 (only on a fresh database).
  const count = get('SELECT COUNT(*) AS n FROM classes').n;
  if (count === 0) {
    tx(() => {
      for (const grade of [8, 9, 10]) {
        for (const division of ['A', 'B', 'C', 'D']) {
          const id = run('INSERT INTO classes (grade, division) VALUES (?, ?)', grade, division).lastInsertRowid;
          run("INSERT INTO class_fees (class_id, amount, effective_from) VALUES (?, 2500, '2000-01')", id);
        }
      }
    });
  }
  run('DELETE FROM sessions WHERE expires_at < ?', Date.now());
}

module.exports = { db, all, get, run, tx, init, DB_PATH };
