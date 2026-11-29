'use strict';
const { all, run, tx } = require('./db');

const DEFAULTS = {
  center_name: 'My Tuition Centre',
  center_address: '',
  center_phone: '',
  center_email: '',
  currency_symbol: '₹',
  currency_name: 'Rupees',
  country_code: '91',
  receipt_prefix: 'RCPT',
  receipt_footer: 'Thank you! This is a computer-generated receipt.',
};

let cache = null;
function load() {
  cache = { ...DEFAULTS };
  for (const r of all('SELECT key, value FROM settings')) cache[r.key] = r.value;
  return cache;
}
const getAll = () => cache || load();
const get = (key) => getAll()[key];
function set(values) {
  tx(() => {
    for (const [k, v] of Object.entries(values)) {
      if (!(k in DEFAULTS)) continue;
      run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', k, String(v ?? '').trim());
    }
  });
  load();
}

const money = (n) => get('currency_symbol') + Number(n || 0).toLocaleString('en-IN');

module.exports = { DEFAULTS, get, getAll, set, money };
