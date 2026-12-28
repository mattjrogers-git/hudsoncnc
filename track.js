// The order status page (/track). Asks worker/track.js for an order by its number, or by the id after the # in its link.
(() => {
  const $ = (id) => document.getElementById(id), form = $('tk-form'), input = $('tk-in'), out = $('tk-out'), msg = $('tk-msg'), wait = $('tk-wait');
  const REF = /^[a-f0-9-]{36}$/i;
  // Everything from the server goes in as text, never as HTML.
  const el = (tag, cls, ...kids) => { const n = document.createElement(tag); if (cls) n.className = cls; for (const k of kids) if (k != null && k !== '') n.append(k); return n; };
  const day = (iso, zone = 'America/New_York') => new Date(iso).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: zone });
  // Carrier times are shown as the carrier wrote them, at the place of the scan. Its delivery date has no real time.
  const scan = (s) => { const d = new Date(String(s).slice(0, 19) + 'Z'); return isNaN(d) ? '' : d.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'UTC' }); };
  const link = (text, href) => { const a = el('a', '', text); a.href = href; a.rel = 'noopener noreferrer'; a.target = '_blank'; return a; };
  const event = (e) => el('li', '', el('time', '', e.at ? scan(e.at) : ''), el('div', '', e.text, e.place ? el('span', '', e.place) : ''));

  function show(d) {
    const top = el('div', 'tk-card' + (d.tone === 'stop' ? ' tk-stop' : '')), h = el('h2', '', d.head);
    h.tabIndex = -1;
    top.append(el('div', 'tk-no', 'Order ' + d.number), h);
    if (d.text) top.append(el('p', 'tk-sub', d.text));
    const etas = d.packages.map((p) => p.eta).filter(Boolean).sort();
    if (etas.length) top.append(el('p', 'tk-exp', 'Estimated delivery: ' + day(String(etas[etas.length - 1]).slice(0, 10) + 'T12:00:00Z', 'UTC')));
    else if (d.expected) top.append(el('p', 'tk-exp', (d.freight ? 'Expected to be ready to ship ' : d.ship ? 'Expected to arrive ' : 'Expected to be ready ') + (d.expected[0] === d.expected[1] ? 'by ' : day(d.expected[0]) + ' to ') + day(d.expected[1])));
    if (d.to) top.append(el('p', 'tk-sub', 'Shipping to ' + d.to));
    const steps = el('ol', 'tk-steps');
    for (const s of d.steps) { const li = el('li', s.state, el('b', '', s.name), s.at ? el('span', '', day(s.at)) : ''); if (s.state === 'now') li.setAttribute('aria-current', 'step'); steps.append(li); }
    top.append(steps);
    const cards = [top];
    d.packages.forEach((p, i) => {
      const c = el('div', 'tk-card'), many = d.packages.length > 1;
      c.append(el('div', 'tk-pk', el('h3', '', many ? `Package ${i + 1} of ${d.packages.length}` : 'Your package'), el('div', '', (p.service || p.carrier || 'Tracking') + ' ', p.url ? link(p.tracking, p.url) : el('span', 'mono', p.tracking))));
      if (p.words) c.append(el('p', 'tk-st', p.words + (p.problem ? ` (${p.problem})` : '')));
      if (p.down) c.append(el('p', 'tk-sub', 'Live tracking isn’t answering right now. The tracking number opens the carrier’s own page.'));
      else if (!p.events.length && p.url) c.append(el('p', 'tk-sub', p.words ? 'No scans yet.' : 'The tracking number opens the carrier’s page.'));
      if (p.events.length) {
        const ul = el('ul', 'tk-ev'); p.events.slice(0, 3).forEach((e) => ul.append(event(e))); c.append(ul);
        if (p.events.length > 3) { const more = el('ul', 'tk-ev'); more.style.marginTop = 0; p.events.slice(3).forEach((e) => more.append(event(e))); c.append(el('details', '', el('summary', '', 'Earlier scans'), more)); }
      }
      cards.push(c);
    });
    if (d.parts) {
      const ul = el('ul', 'tk-parts'); d.parts.forEach((p) => ul.append(el('li', '', `${p.qty} × ${p.text}`)));
      const card = el('div', 'tk-card', el('h3', '', 'Your parts'), ul);
      if (REF.test(location.hash.slice(1))) { const a = el('a', 'btn light', 'Order these again '); a.href = 'custom-cut#again=' + location.hash.slice(1).toLowerCase(); a.append(el('span', 'arr', '→')); a.style.marginTop = '18px'; card.append(a); }
      cards.push(card);
    }
    out.replaceChildren(...cards); out.hidden = false; h.focus({ preventScroll: true });
  }

  let turn = 0;
  async function look(order, tries = 0) {
    const mine = tries ? turn : ++turn;
    msg.hidden = true; out.hidden = true; wait.hidden = false;
    let d;
    try { const r = await fetch('/api/track', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ order }) }); d = await r.json(); }
    catch { d = { error: 'We couldn’t reach the server. Check your connection and try again.' }; }
    if (mine !== turn) return;
    if (d.pending && tries < 6) { setTimeout(() => { if (mine === turn) look(order, tries + 1); }, 2500); return; }
    wait.hidden = true;
    if (d.number && REF.test(order)) input.value = d.number;
    if (d.pending) d = { error: `We have order ${d.number} but haven’t seen the payment yet. Check back in a few minutes.` };
    if (d.error || !d.steps) { msg.textContent = d.error || 'Something went wrong. Please try again.'; msg.hidden = false; return; }
    show(d);
  }
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const v = input.value.trim();
    if (!v) return;
    // An order number goes in the address, so the page can be reloaded or bookmarked.
    history.replaceState(null, '', '#' + encodeURIComponent(v)); look(v);
  });
  function fromLink() { let h = location.hash.slice(1); try { h = decodeURIComponent(h); } catch { /* as it is */ } if (!h || h === 'top') return; if (!REF.test(h)) input.value = h; look(h); }
  addEventListener('hashchange', fromLink);
  fromLink();
})();
