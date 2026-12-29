// Did it get there? (Matt, 2026-12-29)
//
//   checkDeliveries   once an hour (worker/index.js, scheduled): a shipped order whose every box has the carrier's delivery scan
//                     is marked Picked up or delivered by itself, with the scan's time kept as order.delivered
//   shippedPage       /admin/shipped: what needs a look, what's on the way, and what was delivered in the last 30 days
//
// Scans come from EasyPost for labels bought on the order page, the same ones customers see on /track (worker/track.js). A tracking
// number typed by hand has no scans here: it links to the carrier, and has a Mark delivered button.
import { packagesOf } from './track.js';
import { arrived } from './customer-mail.js';
import { labelsOf } from './labels.js';

const DAY = 864e5;
export const NO_SCAN_DAYS = 3, SLOW_DAYS = 10, SHOW_DAYS = 30;
const DONE_TEXT = 'Status: Picked up or delivered';
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const day = (t, timeZone = 'America/New_York') => new Date(t).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone });
// A carrier's scan is the clock where the package was, though it's written as UTC (track.js shows them the same way).
const scanDay = (t) => day(t, 'UTC');
export const deliveredDay = (o) => (o.delivered ? scanDay(o.delivered) : day(deliveredAt(o)));
const BY_SCAN = /^Delivered .*by the carrier's scan$/;
const ships = (o) => !!(o.delivery && o.delivery.id !== 'pickup');
const siteOf = (env) => new URL(env.SITE_URL || 'https://hudsoncnc.com');
const last = (o, re) => { const x = (o.log || []).filter((l) => re.test(l.text)).pop(); return x ? Date.parse(x.at) : 0; };
export const shippedAt = (o) => last(o, /^Status: Shipped/) || Date.parse(o.created) || 0;
// The day it was delivered: the carrier's scan, or when the shop marked it. 0 when it hasn't been.
export const deliveredAt = (o) => (o.status !== 'done' ? 0 : Date.parse(o.delivered) || last(o, /^Status: (Picked up|Closed)/));

// ---------- the hourly check ----------
export async function checkDeliveries(env, now = Date.now()) {
  if (!env.FILES) return 0;
  const keys = [];
  let cursor, n = 0;
  do { const page = await env.FILES.list({ prefix: 'orders/paid/', cursor, limit: 1000 }); keys.push(...page.objects.map((x) => x.key)); cursor = page.truncated ? page.cursor : undefined; } while (cursor);
  for (const key of keys) {
    try {
      const f = await env.FILES.get(key), o = f && await f.json();
      if (!o || o.status !== 'shipped' || !ships(o) || !labelsOf(o).length || now - shippedAt(o) > 90 * DAY) continue;
      if ((o.log || []).some((l) => BY_SCAN.test(l.text))) continue;   // the shop set it back to Shipped (say it never turned up): theirs to close
      const got = await arrived(env, o);
      if (!got) continue;
      const at = new Date(now).toISOString();
      o.status = 'done'; o.delivered = new Date(got).toISOString();
      o.log = [...(o.log || []), { at, text: `Delivered ${scanDay(got)}, by the carrier's scan` }, { at, text: DONE_TEXT }];
      // Only if nobody changed the order in the meantime; otherwise the next hour gets it.
      if (await env.FILES.put(key, JSON.stringify(o), { onlyIf: { etagMatches: f.etag } })) n++;
    } catch (e) { console.log('delivery check', key, e && e.message); }
  }
  return n;
}

// ---------- the page ----------
// Why an order that's on its way needs a look, or ''.
export function trouble(o, ps, now = Date.now()) {
  const days = Math.floor((now - shippedAt(o)) / DAY), live = ps.filter((p) => p.bought);
  if (ps.some((p) => p.status === 'return_to_sender')) return 'Being returned to you';
  if (ps.some((p) => p.status === 'failure')) return 'The carrier reports a delivery problem';
  const odd = ps.find((p) => p.problem);
  if (odd) return `The carrier says: ${odd.problem}`;
  if (ps.some((p) => p.status === 'available_for_pickup')) return 'Held at the carrier for the customer to pick up';
  if (live.some((p) => p.status === 'pre_transit') && days >= NO_SCAN_DAYS) return `Label made ${days} days ago and never scanned`;
  if (days >= SLOW_DAYS && !(ps.length && ps.every((p) => p.status === 'delivered'))) return `Shipped ${days} days ago and not delivered`;
  return '';
}
const boxLine = (p) => {
  const e = (p.events || [])[0], hand = !p.bought;
  const code = p.url ? `<a class="mono" href="${esc(p.url)}" target="_blank" rel="noopener">${esc(p.tracking)}</a>` : `<span class="mono">${esc(p.tracking)}</span>`;
  const what = hand ? 'Typed by hand: check it on the carrier’s site' : p.down ? 'EasyPost didn’t answer: check it on the carrier’s site' : p.words;
  return `<div style="margin:0 0 8px"><b>${esc(what)}</b>${p.status === 'delivered' && p.arrived ? `, ${esc(scanDay(p.arrived))}` : p.eta ? `, expected ${esc(scanDay(p.eta))}` : ''}<div class="muted">${esc(p.service || p.carrier || '')} ${code}</div>${e ? `<div class="muted">Last scan: ${esc(e.text)}${e.place ? `, ${esc(e.place)}` : ''}</div>` : ''}</div>`;
};
export const boxLines = (ps) => (ps.length ? ps.map(boxLine).join('') : '<span class="muted">No tracking number on this order</span>');

export async function shippedPage(env, orders, now = Date.now()) {
  const going = orders.filter((o) => ships(o) && o.status === 'shipped').sort((a, b) => shippedAt(a) - shippedAt(b));
  const there = orders.filter((o) => ships(o) && now - deliveredAt(o) < SHOW_DAYS * DAY).sort((a, b) => deliveredAt(b) - deliveredAt(a));
  const rows = [];
  for (let i = 0; i < going.length; i += 6) rows.push(...await Promise.all(going.slice(i, i + 6).map(async (o) => { const ps = await packagesOf(env, siteOf(env), o); return { o, ps, bad: trouble(o, ps, now) }; })));
  const who = (o) => { const c = (o.paid && o.paid.customer) || {}; return `<td><a href="/admin/order/${esc(o.ref)}"><b>${esc(o.number)}</b></a>${o.livemode === false ? ' <span class="pill">Test</span>' : ''}</td><td>${esc((o.job && o.job.name) || c.name || c.email || '')}</td>`; };
  // Marking by hand is only for orders the hourly check can't finish.
  const byHand = (o, ps) => (ps.length && ps.every((p) => p.bought) && !ps.every((p) => p.status === 'delivered') ? '' : `<form method="post" action="/admin/shipped" onsubmit="return confirm('Mark this order delivered?')"><input type="hidden" name="ref" value="${esc(o.ref)}"><button class="light">Mark delivered</button></form>`);
  const table = (list) => `<table><tr><th>Order</th><th>Customer</th><th>Shipped</th><th>Tracking</th></tr>${list.map(({ o, ps, bad }) => `<tr>${who(o)}<td class="on">${esc(day(shippedAt(o)))}</td><td>${bad ? `<div style="margin:0 0 8px;color:#8a2b1d;font-weight:700">${esc(bad)}</div>` : ''}${boxLines(ps)}${byHand(o, ps)}</td></tr>`).join('')}</table>`;
  const bad = rows.filter((r) => r.bad), ok = rows.filter((r) => !r.bad);
  return `<style>@media(max-width:700px){#ships tr{display:block;padding:8px 0;border-bottom:1px solid #eceeea}#ships td{display:block;border:0;padding:4px 12px;overflow-wrap:anywhere}#ships th{display:none}#ships td.on::before{content:'Shipped '}}</style><div id="ships"><h1>Shipped</h1><p class="sub">Checked every hour. When the carrier scans every box as delivered, the order is marked delivered by itself.</p>
    ${bad.length ? `<h2>Needs a look: ${bad.length}</h2>${table(bad)}` : ''}
    <h2>On the way: ${ok.length}</h2>${ok.length ? table(ok) : '<div class="card">Nothing on the way.</div>'}
    <h2>Delivered in the last ${SHOW_DAYS} days: ${there.length}</h2>${there.length ? `<table><tr><th>Order</th><th>Customer</th><th>Shipped</th><th>Delivered</th></tr>${there.map((o) => `<tr>${who(o)}<td class="on">${esc(day(shippedAt(o)))}</td><td><b>✓ ${esc(deliveredDay(o))}</b><div class="muted">${o.delivered ? 'Carrier’s delivery scan' : 'Marked by you'}</div></td></tr>`).join('')}</table>` : '<div class="card">None yet.</div>'}</div>`;
}
// The order page's card.
export async function deliveryCard(env, o, now = Date.now()) {
  if (!ships(o) || !['shipped', 'done'].includes(o.status)) return '';
  const ps = await packagesOf(env, siteOf(env), o), got = deliveredAt(o), bad = got ? '' : trouble(o, ps, now);
  return `<div class="card noprint" id="delivery"><h2 style="margin-top:0">Delivery</h2><div style="font-size:20px;font-weight:700;margin:0 0 10px${bad ? ';color:#8a2b1d' : ''}">${got ? `✓ Delivered ${esc(deliveredDay(o))}` : esc(bad || 'Not delivered yet')}</div>${boxLines(ps)}</div>`;
}
