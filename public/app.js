// Small progressive enhancements. Every page also works without JavaScript.
(function () {
  'use strict';
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => Array.from(el.querySelectorAll(s));
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // Confirm before destructive form submits
  $$('form[data-confirm]').forEach((f) => f.addEventListener('submit', (e) => {
    if (!window.confirm(f.dataset.confirm)) e.preventDefault();
  }));

  // Prevent double submit
  $$('form[method="post"]').forEach((f) => f.addEventListener('submit', (e) => {
    if (e.defaultPrevented) return;
    const b = f.querySelector('button:not([type="button"])');
    if (b) setTimeout(() => { b.disabled = true; }, 0);
  }));

  // Auto-submit filters
  $$('[data-autosubmit]').forEach((el) => el.addEventListener('change', () => el.form && el.form.submit()));

  // Live student search on the Collect screen
  const search = $('[data-live-search]');
  if (search) {
    const target = $(search.dataset.target);
    const label = $('#results-label');
    let timer, seq = 0;
    search.closest('form').addEventListener('submit', (e) => e.preventDefault());
    search.addEventListener('input', () => {
      clearTimeout(timer);
      timer = setTimeout(async () => {
        const q = search.value.trim();
        const my = ++seq;
        const url = search.dataset.liveSearch + '?q=' + encodeURIComponent(q) + (q ? '' : '&dues=1');
        try {
          const rows = await (await fetch(url, { headers: { Accept: 'application/json' } })).json();
          if (my !== seq) return;
          label.textContent = q ? `Results for “${q}”` : 'Students with pending fees';
          target.innerHTML = rows.length ? rows.map((s) => `<li><a class="list-main" href="/collect/${s.id}">
              <span class="avatar">${esc(s.name.trim().charAt(0).toUpperCase())}</span>
              <span class="list-text"><strong>${esc(s.name)}</strong><span class="muted small">${esc(s.cls)}${s.adm_no ? ' · ' + esc(s.adm_no) : ''}${s.parent ? ' · ' + esc(s.parent) : ''}</span></span></a>
              ${s.pending > 0 ? `<span class="amt red">${esc(s.pending_fmt)}</span>` : '<span class="chip green">Paid up</span>'}</li>`).join('')
            : `<li class="empty-sm">${q ? 'No matching students.' : 'No pending fees. 🎉'}</li>`;
        } catch (_) { /* offline: keep previous results */ }
      }, 180);
    });
  }

  // Collect form: amount, advance months, button label
  const cf = $('#collect-form');
  if (cf) {
    const amount = $('#amount'), btn = $('#collect-btn'), adv = $('#advance');
    const sym = cf.dataset.symbol, pending = Number(cf.dataset.pending);
    const fmt = (n) => sym + Number(n || 0).toLocaleString('en-IN');
    const val = () => Number(String(amount.value).replace(/[^\d]/g, '')) || 0;
    const sync = () => { btn.textContent = 'Collect ' + fmt(val()); };
    amount.addEventListener('input', sync);
    amount.addEventListener('focus', () => amount.select());
    adv && adv.addEventListener('change', () => {
      amount.value = pending + Number(adv.selectedOptions[0].dataset.add || 0);
      sync();
    });
    $$('[data-amount]', cf).forEach((b) => b.addEventListener('click', () => { if (adv) adv.value = '0'; amount.value = b.dataset.amount; sync(); }));
    cf.addEventListener('submit', () => { amount.value = val(); });
    sync();
  }

  // Attendance: live counts + mark all
  const af = $('#att-form');
  if (af) {
    const counts = $('#att-counts');
    const update = () => {
      const c = { P: 0, A: 0, L: 0, E: 0 };
      $$('input[type=radio]:checked', af).forEach((r) => { c[r.value]++; });
      counts.innerHTML = `<span class="green">P ${c.P}</span><span class="red">A ${c.A}</span>${c.L ? `<span>L ${c.L}</span>` : ''}${c.E ? `<span>E ${c.E}</span>` : ''}`;
    };
    af.addEventListener('change', update);
    $$('[data-mark-all]', af).forEach((b) => b.addEventListener('click', () => {
      $$(`input[type=radio][value="${b.dataset.markAll}"]`, af).forEach((r) => { r.checked = true; });
      update();
    }));
    update();
  }

  // Share the PDF receipt (Android/iOS share sheet → WhatsApp etc.)
  $$('[data-share-pdf]').forEach(async (b) => {
    if (!navigator.canShare) return;
    try {
      const probe = new File([''], 'x.pdf', { type: 'application/pdf' });
      if (!navigator.canShare({ files: [probe] })) return;
    } catch (_) { return; }
    b.hidden = false;
    b.addEventListener('click', async () => {
      try {
        const blob = await (await fetch(b.dataset.sharePdf)).blob();
        const file = new File([blob], b.dataset.file, { type: 'application/pdf' });
        await navigator.share({ files: [file], text: b.dataset.text, title: b.dataset.file });
      } catch (_) { /* user cancelled */ }
    });
  });
})();
