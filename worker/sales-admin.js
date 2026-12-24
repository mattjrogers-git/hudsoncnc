// Two shop pages for finding out what brings in work (Matt, 2026-12-23):
//   /admin/quotes    prices customers emailed to themselves (worker/quote-mail.js), and whether they ordered since
//   /admin/sources   where orders, emailed quotes, project requests, and unpaid checkouts came from (worker/source.js)
import { listQuoteMail } from './quote-mail.js';
import { listRequests } from './requests.js';
import { sourceName, sourceDetail, FOUND } from './source.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = (n) => '$' + (+n || 0).toFixed(2);
const when = (iso) => new Date(iso).toLocaleString('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const emailOf = (o) => String((o.paid && o.paid.customer && o.paid.customer.email) || '').trim().toLowerCase();

export async function quotesPage(env, orders, site) {
  const quotes = await listQuoteMail(env);
  const rows = quotes.map((q) => {
    const o = orders.filter((x) => emailOf(x) === q.email.toLowerCase() && (x.created || '') > q.at).pop();
    const link = `${site}/custom-cut?quote=${q.id}&utm_source=hvcnc`;
    const body = `Hi,\n\nYou priced some parts with us on ${new Date(q.at).toLocaleDateString('en-US', { month: 'long', day: 'numeric', timeZone: 'America/New_York' })}. Do you have any questions about them, or is there anything you'd like changed?\n\nYour quote is here: ${link}\n\nMatt Rogers\nHudson Valley CNC\n845-384-2994`;
    return `<tr><td><b>${esc(q.number)}</b><div class="muted">${esc(when(q.at))}</div></td><td>${esc(q.email)}<div class="muted">${esc(sourceDetail(q.source))}</div></td>
      <td>${q.parts.map((p) => `<div>${esc(p)}</div>`).join('')}</td><td class="mono">${money(q.total)}<div class="muted">${q.zip ? `shipped to ${esc(q.zip)}` : 'without shipping'}</div></td>
      <td>${o ? `<a class="pill s-cut" href="/admin/order/${o.ref}">Ordered ${esc(o.number)}</a>` : q.state === 'failed' ? `<span class="pill s-cancelled">Email failed</span><div class="muted">${esc(q.error || '')}</div>` : `<span class="pill s-new">Not ordered</span><div style="margin-top:6px"><a href="mailto:${encodeURIComponent(q.email)}?subject=${encodeURIComponent(`Your quote ${q.number}`)}&body=${encodeURIComponent(body)}">Write to them</a> · <a href="${esc(link)}" target="_blank">Open it</a></div>`}</td></tr>`;
  }).join('');
  return `<h1>Quotes</h1><p class="sub">Prices customers emailed to themselves from the price page. Newest first, kept for 90 days. The links stop working after 30.</p>
    ${quotes.length ? `<div style="overflow-x:auto"><table><tr><th>Quote</th><th>Customer</th><th>Parts</th><th>Total</th><th>Since then</th></tr>${rows}</table></div>` : '<div class="card">None yet.</div>'}`;
}

async function unpaid(env, since) {
  const out = [];
  let cursor;
  do {
    const page = await env.FILES.list({ prefix: 'orders/pending/', cursor, limit: 1000 });
    for (const x of page.objects) if (+new Date(x.uploaded) >= since) { const f = await env.FILES.get(x.key); try { if (f) out.push(await f.json()); } catch { /* skip it */ } }
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return out;
}
export async function sourcesPage(env, orders, url, now = Date.now()) {
  const days = [7, 30, 90, 365].includes(+url.searchParams.get('days')) ? +url.searchParams.get('days') : 30, since = now - days * 864e5, fresh = (iso) => Date.parse(iso) >= since;
  const by = new Map(), at = (name) => { if (!by.has(name)) by.set(name, { orders: 0, sales: 0, quotes: 0, requests: 0, unpaid: 0 }); return by.get(name); };
  const paid = orders.filter((o) => fresh(o.created) && o.status !== 'cancelled' && o.livemode !== false), said = new Map();
  for (const o of paid) { const r = at(sourceName(o.source)); r.orders++; r.sales += (o.paid && o.paid.amount) || 0; if (o.found) said.set(o.found, (said.get(o.found) || 0) + 1); }
  for (const q of await listQuoteMail(env)) if (fresh(q.at)) at(sourceName(q.source)).quotes++;
  for (const r of await listRequests(env)) if (fresh(r.created) && r.status !== 'spam') at(r.from || 'Direct or unknown').requests++;
  for (const o of await unpaid(env, since)) at(sourceName(o.source)).unpaid++;
  const rows = [...by].sort((a, b) => b[1].sales - a[1].sales || b[1].orders - a[1].orders || (b[1].requests + b[1].quotes) - (a[1].requests + a[1].quotes));
  const sum = (k) => rows.reduce((n, [, r]) => n + r[k], 0), cell = (n) => `<td class="mono">${n || '–'}</td>`;
  const line = (name, r, b = 'span') => `<tr><td><${b}>${esc(name)}</${b}></td>${cell(r.orders)}<td class="mono">${r.sales ? money(r.sales) : '–'}</td>${cell(r.unpaid)}${cell(r.quotes)}${cell(r.requests)}</tr>`;
  return `<h1>Where work comes from</h1><p class="sub">The last outside site, ad, or AI tool before each one. ${[7, 30, 90, 365].map((d) => (d === days ? `<b>${d} days</b>` : `<a href="/admin/sources?days=${d}">${d} days</a>`)).join(' · ')}</p>
    ${rows.length ? `<div style="overflow-x:auto"><table><tr><th>Source</th><th>Paid orders</th><th>Sales</th><th>Checkouts not paid</th><th>Quotes emailed</th><th>Project requests</th></tr>${rows.map(([n, r]) => line(n, r, 'b')).join('')}${line('Total', Object.fromEntries(['orders', 'sales', 'quotes', 'requests', 'unpaid'].map((k) => [k, sum(k)])))}</table></div>` : '<div class="card">Nothing in this time.</div>'}
    ${said.size ? `<h2>What customers said at checkout</h2><div class="card">${[...said].sort((a, b) => b[1] - a[1]).map(([k, n]) => `${esc(FOUND[k] || k)}: <b>${n}</b>`).join('<br>')}</div>` : ''}
    <p class="muted" style="margin-top:18px">Orders and requests from before this was added show as "Direct or unknown", and so does anyone whose browser or app doesn’t say where they came from. Sales include shipping and tax. Work quoted from a project request isn’t counted in sales here.</p>`;
}
