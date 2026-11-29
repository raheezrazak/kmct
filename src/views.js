'use strict';
const settings = require('./settings');
const { num } = require('./util');

// ---- Safe HTML templating -------------------------------------------------
class Raw { constructor(s) { this.s = s; } toString() { return this.s; } }
const raw = (s) => new Raw(String(s));
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function render(v) {
  if (v === null || v === undefined || v === false) return '';
  if (v instanceof Raw) return v.s;
  if (Array.isArray(v)) return v.map(render).join('');
  return esc(v);
}
function html(strings, ...vals) {
  let out = strings[0];
  vals.forEach((v, i) => { out += render(v) + strings[i + 1]; });
  return new Raw(out);
}

// ---- Icons (inline SVG, stroke-based) ---------------------------------------
const icon = (d, size = 22) => raw(`<svg class="ic" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`);
const I = {
  home: '<path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V21h14V9.5"/>',
  users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.6-3.4 3.3-5.5 6.5-5.5s5.9 2.1 6.5 5.5"/><path d="M16 4.5a3.5 3.5 0 0 1 0 7"/><path d="M18 14.7c1.9.7 3.2 2.6 3.5 5.3"/>',
  check: '<rect x="3" y="4" width="18" height="17" rx="2"/><path d="M3 9h18M8 2v4M16 2v4"/><path d="m9 15 2 2 4-4"/>',
  chart: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  cog: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  back: '<path d="M15 18l-6-6 6-6"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  download: '<path d="M12 3v12M7 10l5 5 5-5M5 21h14"/>',
  share: '<circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="m8.6 13.5 6.8 4M15.4 6.5l-6.8 4"/>',
  phone: '<path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1.9.4 1.8.7 2.7a2 2 0 0 1-.5 2.1L8 9.8a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.7.7a2 2 0 0 1 1.7 2z"/>',
  chat: '<path d="M21 11.5a8.4 8.4 0 0 1-12.3 7.4L3 21l2.1-5.6A8.4 8.4 0 1 1 21 11.5z"/>',
  edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>',
  logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/>',
  wallet: '<rect x="2" y="6" width="20" height="14" rx="2"/><path d="M2 10h20M16 15h2"/><path d="M6 6V5a2 2 0 0 1 2-2h10"/>',
};

const money = (n) => settings.money(n);

// ---- Layout -----------------------------------------------------------------
function layout(req, { title, body, active = '', back = null, hideFab = false, wide = false }) {
  const user = req.user;
  const isAdmin = user && user.role === 'admin';
  const center = settings.get('center_name');
  const ok = req.query && req.query.ok;
  const err = req.query && req.query.err;
  const nav = !user ? [] : isAdmin
    ? [['/', 'Home', 'home', 'home'], ['/students', 'Students', 'users', 'students'], ['/attendance', 'Attendance', 'check', 'attendance'], ['/reports', 'Reports', 'chart', 'reports'], ['/settings', 'Settings', 'cog', 'settings']]
    : [['/attendance', 'Attendance', 'check', 'attendance'], ['/reports/attendance', 'Reports', 'chart', 'reports'], ['/account', 'Account', 'cog', 'settings']];

  return '<!doctype html>' + html`<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#ffffff">
<title>${title ? title + ' · ' : ''}${center}</title>
<link rel="manifest" href="/static/manifest.webmanifest">
<link rel="icon" href="/static/icon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="/static/icon-192.png">
<link rel="stylesheet" href="/static/app.css?v=1">
<script src="/static/app.js?v=1" defer></script>
</head>
<body class="${user ? 'has-nav' : ''}">
${user ? html`<header class="topbar">
  <div class="topbar-in ${wide ? 'wide' : ''}">
    ${back ? html`<a class="iconbtn" href="${back}" aria-label="Back">${icon(I.back)}</a>` : html`<a class="brand" href="${isAdmin ? '/' : '/attendance'}"><span class="logo">${center.slice(0, 1)}</span><span class="brand-name">${center}</span></a>`}
    ${back ? html`<h1 class="topbar-title">${title}</h1>` : ''}
    <nav class="topnav">${nav.map(([href, label, ic, key]) => html`<a href="${href}" class="${active === key ? 'on' : ''}">${label}</a>`)}</nav>
    <form method="post" action="/logout" class="logout"><input type="hidden" name="_csrf" value="${req.session.csrf}"><button class="iconbtn" title="Sign out (${user.name})" aria-label="Sign out">${icon(I.logout, 20)}</button></form>
  </div>
</header>` : ''}
<main class="page ${wide ? 'wide' : ''}">
${ok ? html`<div class="flash ok" role="status">${ok}</div>` : ''}
${err ? html`<div class="flash err" role="alert">${err}</div>` : ''}
${body}
</main>
${isAdmin && !hideFab ? html`<a class="fab" href="/collect" aria-label="Collect fee">${icon(I.wallet, 22)}<span>Collect fee</span></a>` : ''}
${user ? html`<nav class="tabbar">${nav.map(([href, label, ic, key]) => html`<a href="${href}" class="${active === key ? 'on' : ''}">${icon(I[ic])}<span>${label}</span></a>`)}</nav>` : ''}
${user ? html`<meta name="csrf" content="${req.session.csrf}">` : ''}
</body></html>`;
}

const csrfField = (req) => html`<input type="hidden" name="_csrf" value="${req.session ? req.session.csrf : ''}">`;

function errorPage(req, message, status = 'Something went wrong') {
  return layout(req, { title: status, body: html`<div class="card empty"><h2>${status}</h2><p class="muted">${message}</p><p><a class="btn" href="/">Go home</a></p></div>` });
}

// Horizontal-free vertical bar chart rendered as SVG (no JS library needed).
function barChart(items, { height = 230 } = {}) {
  const w = 600, h = height, pad = 34, top = 30;
  const max = Math.max(1, ...items.map((i) => i.value));
  const bw = (w - pad * 2) / items.length;
  const bars = items.map((it, i) => {
    const bh = Math.round(((h - top - pad) * it.value) / max);
    const x = pad + i * bw + bw * 0.18;
    const y = h - pad - bh;
    const short = it.value >= 100000 ? (it.value / 100000).toFixed(it.value >= 1000000 ? 0 : 1) + 'L' : it.value >= 1000 ? (it.value / 1000).toFixed(it.value >= 10000 ? 0 : 1) + 'k' : String(it.value);
    return `<g><title>${esc(it.label)}: ${esc(money(it.value))}</title>
      <rect x="${x}" y="${y}" width="${bw * 0.64}" height="${Math.max(bh, it.value ? 2 : 0)}" rx="4" class="${it.current ? 'bar cur' : 'bar'}"/>
      <text x="${x + bw * 0.32}" y="${y - 6}" text-anchor="middle" class="bar-val">${it.value ? esc(short) : ''}</text>
      <text x="${x + bw * 0.32}" y="${h - 6}" text-anchor="middle" class="bar-lbl">${esc(it.label)}</text></g>`;
  }).join('');
  return raw(`<svg class="chart" viewBox="0 0 ${w} ${h}" role="img" aria-label="Collections by month"><line x1="${pad}" x2="${w - pad}" y1="${h - pad}" y2="${h - pad}" class="axis"/>${bars}</svg>`);
}

const progress = (value, total) => {
  const pct = total > 0 ? Math.min(100, Math.round((value / total) * 100)) : 0;
  return html`<div class="progress" title="${pct}%"><span style="width:${pct}%"></span></div>`;
};

function statusChip(d, current) {
  if (d.balance <= 0 && d.waived > 0 && d.paid === 0) return html`<span class="chip gray">Waived</span>`;
  if (d.balance <= 0) return html`<span class="chip green">Paid</span>`;
  if (d.period > current) return html`<span class="chip blue">Advance</span>`;
  if (d.paid > 0 || d.waived > 0) return html`<span class="chip amber">Partial</span>`;
  return html`<span class="chip red">Due</span>`;
}

function waLink(phone, text) {
  let d = String(phone || '').replace(/\D/g, '');
  if (!d) return null;
  if (d.length === 10) d = (settings.get('country_code') || '91') + d;
  return `https://wa.me/${d}?text=${encodeURIComponent(text)}`;
}

const pager = (base, page, hasMore) => (page > 1 || hasMore) ? html`<div class="pager">
  ${page > 1 ? html`<a class="btn ghost" href="${base}${base.includes('?') ? '&' : '?'}page=${page - 1}">← Previous</a>` : html`<span></span>`}
  ${hasMore ? html`<a class="btn ghost" href="${base}${base.includes('?') ? '&' : '?'}page=${page + 1}">Next →</a>` : ''}
</div>` : '';

module.exports = { html, raw, esc, icon, I, layout, csrfField, errorPage, barChart, progress, statusChip, waLink, money, num, pager };
