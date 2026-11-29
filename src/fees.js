'use strict';
const { all, get, run, tx } = require('./db');
const { currentPeriod, addMonths, today, OPENING, UserError, classLabel } = require('./util');
const settings = require('./settings');

const MODES = ['Cash', 'UPI', 'Card', 'Bank transfer', 'Cheque'];

function classFee(classId, period) {
  const r = get('SELECT amount FROM class_fees WHERE class_id = ? AND effective_from <= ? ORDER BY effective_from DESC LIMIT 1', classId, period);
  return r ? r.amount : 0;
}
const feeFor = (s, period) => (s.fee_override != null ? s.fee_override : classFee(s.class_id, period));

// Create the monthly due for every billable month from fee_start up to `upTo`. Idempotent.
function ensureStudentDues(s, upTo = currentPeriod()) {
  if (s.status !== 'active' || !s.class_id) return 0;
  let created = 0;
  for (let p = s.fee_start, guard = 0; p <= upTo && guard < 600; p = addMonths(p, 1), guard++) {
    const amount = feeFor(s, p);
    if (amount > 0) {
      created += run('INSERT OR IGNORE INTO dues (student_id, period, amount, class_id) VALUES (?, ?, ?, ?)', s.id, p, amount, s.class_id).changes;
    }
  }
  return created;
}
function generateDues() {
  return tx(() => all("SELECT * FROM students WHERE status = 'active'").reduce((n, s) => n + ensureStudentDues(s), 0));
}

// Re-price dues that have no payment and no waiver yet (used when a fee changes).
const UNTOUCHED = 'waived = 0 AND id NOT IN (SELECT a.due_id FROM allocations a JOIN payments p ON p.id = a.payment_id AND p.voided = 0)';
function repriceStudentDues(s, fromPeriod = currentPeriod()) {
  for (const d of all(`SELECT id, period FROM dues WHERE student_id = ? AND period >= ? AND period <> ? AND ${UNTOUCHED}`, s.id, fromPeriod, OPENING)) {
    run('UPDATE dues SET amount = ? WHERE id = ?', feeFor(s, d.period), d.id);
  }
}
function setClassFee(classId, amount, effectiveFrom) {
  tx(() => {
    run(`INSERT INTO class_fees (class_id, amount, effective_from) VALUES (?, ?, ?)
         ON CONFLICT(class_id, effective_from) DO UPDATE SET amount = excluded.amount`, classId, amount, effectiveFrom);
    for (const s of all('SELECT * FROM students WHERE class_id = ? AND fee_override IS NULL', classId)) repriceStudentDues(s, effectiveFrom);
  });
}

function studentDues(studentId) {
  return all('SELECT * FROM v_dues WHERE student_id = ? ORDER BY period DESC', studentId);
}
// "Pending" = unpaid balance for months up to the current month (advance months excluded).
function studentPending(studentId) {
  return get(`SELECT COALESCE(SUM(balance), 0) AS amount, COALESCE(SUM(CASE WHEN balance > 0 THEN 1 ELSE 0 END), 0) AS months
              FROM v_dues WHERE student_id = ? AND period <= ?`, studentId, currentPeriod());
}

function nextReceiptNo(paidOn) {
  const year = paidOn.slice(0, 4);
  const name = `receipt-${year}`;
  run('INSERT INTO counters (name, value) VALUES (?, 1) ON CONFLICT(name) DO UPDATE SET value = value + 1', name);
  const v = get('SELECT value FROM counters WHERE name = ?', name).value;
  return `${settings.get('receipt_prefix') || 'RCPT'}-${year}-${String(v).padStart(5, '0')}`;
}

// Record a payment and allocate it to the oldest unpaid dues first.
function collectPayment({ studentId, amount, mode, reference, paidOn, note, userId, advanceMonths = 0 }) {
  return tx(() => {
    const s = get('SELECT s.*, c.grade, c.division FROM students s LEFT JOIN classes c ON c.id = s.class_id WHERE s.id = ?', studentId);
    if (!s) throw new UserError('Student not found');
    if (!Number.isInteger(amount) || amount <= 0) throw new UserError('Enter a valid amount');
    if (!MODES.includes(mode)) throw new UserError('Choose a payment mode');
    paidOn = paidOn || today();

    // Optional advance: bill upcoming months now so the payment can cover them.
    const created = [];
    if (advanceMonths > 0 && s.class_id) {
      const last = get('SELECT MAX(period) AS p FROM dues WHERE student_id = ? AND period <> ?', s.id, OPENING).p;
      let p = addMonths(currentPeriod(), 1);
      if (last && last >= p) p = addMonths(last, 1);
      if (s.fee_start > p) p = s.fee_start;
      for (let i = 0; i < Math.min(advanceMonths, 12); i++, p = addMonths(p, 1)) {
        const r = run('INSERT OR IGNORE INTO dues (student_id, period, amount, class_id) VALUES (?, ?, ?, ?)', s.id, p, feeFor(s, p), s.class_id);
        if (r.changes) created.push(Number(r.lastInsertRowid));
      }
    }

    const open = all('SELECT id, balance FROM v_dues WHERE student_id = ? AND balance > 0 ORDER BY period', s.id);
    const total = open.reduce((t, d) => t + d.balance, 0);
    if (total === 0) throw new UserError('Nothing is pending for this student');
    if (amount > total) throw new UserError(`Amount is more than the pending total (${settings.money(total)})`);

    const receiptNo = nextReceiptNo(paidOn);
    const paymentId = Number(run(`INSERT INTO payments (receipt_no, student_id, class_label, amount, mode, reference, paid_on, note, collected_by)
                                  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      receiptNo, s.id, classLabel(s), amount, mode, reference || null, paidOn, note || null, userId).lastInsertRowid);

    let left = amount;
    for (const d of open) {
      if (left <= 0) break;
      const a = Math.min(left, d.balance);
      run('INSERT INTO allocations (payment_id, due_id, amount) VALUES (?, ?, ?)', paymentId, d.id, a);
      left -= a;
    }
    // Drop advance months that this payment did not touch.
    for (const id of created) {
      if (!get('SELECT 1 FROM allocations WHERE due_id = ?', id)) run('DELETE FROM dues WHERE id = ?', id);
    }
    return paymentId;
  });
}

function voidPayment(paymentId, reason, userId) {
  if (!reason || !reason.trim()) throw new UserError('A reason is required to void a receipt');
  const r = run("UPDATE payments SET voided = 1, void_reason = ?, voided_by = ?, voided_at = datetime('now') WHERE id = ? AND voided = 0",
    reason.trim(), userId, paymentId);
  if (!r.changes) throw new UserError('Receipt not found or already void');
}

function waiveDue(dueId, waived, reason) {
  const d = get('SELECT * FROM v_dues WHERE id = ?', dueId);
  if (!d) throw new UserError('Due not found');
  if (!Number.isInteger(waived) || waived < 0 || waived > d.amount - d.paid) {
    throw new UserError(`Waiver must be between 0 and ${settings.money(d.amount - d.paid)}`);
  }
  run('UPDATE dues SET waived = ?, waive_reason = ? WHERE id = ?', waived, waived ? (reason || '').trim() || null : null, dueId);
  return d;
}

function paymentDetails(paymentId) {
  const p = get(`SELECT p.*, s.name AS student_name, s.adm_no, s.parent_name, s.phone, u.name AS collector, v.name AS voider
                 FROM payments p JOIN students s ON s.id = p.student_id
                 LEFT JOIN users u ON u.id = p.collected_by LEFT JOIN users v ON v.id = p.voided_by
                 WHERE p.id = ?`, paymentId);
  if (!p) return null;
  p.items = all(`SELECT d.period, d.amount AS due_amount, a.amount FROM allocations a JOIN dues d ON d.id = a.due_id
                 WHERE a.payment_id = ? ORDER BY d.period`, paymentId);
  return p;
}

module.exports = {
  MODES, classFee, feeFor, ensureStudentDues, generateDues, repriceStudentDues, setClassFee,
  studentDues, studentPending, collectPayment, voidPayment, waiveDue, paymentDetails,
};
