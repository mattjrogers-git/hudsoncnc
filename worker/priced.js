// Prices people saw on the price page or got from the connector, and whether they ordered (Matt, 2026-12-26: "track all items
// priced and not ordered and make a weekly report of those so we can adjust prices").
//
// The page (shop/priced.js) posts to /api/priced; the connector (worker/mcp.js) records its quotes with recordConnector. R2:
//   priced/<day>/<visit id>.json, schema "hvcnc-priced/1":
//     { schema, id, at, last, via: 'page' | 'connector', source, stage: 'priced' | 'cart' | 'checkout',
//       quotes: [saved quotes put in the order], own: [saved quotes this visit made], cart: { subtotal, way, ship },
//       groups: { <group>: { "<material> <thickness> <machine>": { material, thickness, process, def, cart, at, total, parts: [{ text, w, h, qty, unit, total, fileId }] } } } }
//     A group is one drawing or one shape. Each material it was tried in is an option in it.
//   priced/report.json   { week, at }: the last weekly report emailed
// Prices are worked out here, never taken from the browser. Deleted after 87 days (worker/cleanup.js).
//
// An order carries the ids of the visits before it (order.visits). A group is ordered when one of its options matches a line of
// such an order by material, thickness, and size. The report goes to ORDER_TO on Monday morning, for Monday to Sunday before.
import { normalize, priceItem, describe, MATERIALS } from '../shop/pricing.js';
import { cleanSource, sourceName } from './source.js';
import { isQuoteId } from './quotes.js';
import { mime } from './mail.js';

const SCHEMA = 'hvcnc-priced/1', LAST = 'priced/report.json', MAX_BODY = 260000;
const VISIT = /^(\d{4}-\d\d-\d\d)-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const STAGES = ['priced', 'cart', 'checkout'];
const r2 = (n) => Math.round(n * 100) / 100;
const pathOf = (id) => `priced/${id.slice(0, 10)}/${id}.json`;
export const cleanVisits = (v) => (Array.isArray(v) ? [...new Set(v.filter((x) => typeof x === 'string' && VISIT.test(x)))].slice(-20) : []);
const load = async (env, key) => { const f = await env.FILES.get(key); try { return f ? await f.json() : null; } catch { return null; } };
const put = (env, r) => env.FILES.put(pathOf(r.id), JSON.stringify(r), { httpMetadata: { contentType: 'application/json' } });
const fresh = (id, via) => ({ schema: SCHEMA, id, at: new Date().toISOString(), via, source: null, stage: 'priced', quotes: [], own: [], cart: null, groups: {} });

function option(items, more) {
  const parts = [];
  for (const raw of items.slice(0, 40)) {
    const n = normalize(raw);
    if (!n.ok) return null;
    const p = priceItem(n.item);
    parts.push({ text: describe(n.item).slice(0, 200), w: n.item.width, h: n.item.height, qty: n.item.qty, unit: p.unit, total: p.total, ...(n.item.fileId ? { fileId: n.item.fileId } : {}) });
  }
  if (!parts.length) return null;
  const { material, thickness } = items[0], process = normalize(items[0]).item.process;
  return { material, thickness, process, at: new Date().toISOString(), total: r2(parts.reduce((t, p) => t + p.total, 0)), parts, ...more };
}
export async function pricedApi(request, env) {
  const done = new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } });
  if (!env.FILES || +request.headers.get('content-length') > MAX_BODY) return done;
  const raw = await request.text();
  let b;
  try { b = raw.length <= MAX_BODY ? JSON.parse(raw) : null; } catch { b = null; }
  const id = b && typeof b.id === 'string' ? b.id : '', m = id.match(VISIT);
  if (!m || Math.abs(Date.now() - Date.parse(`${m[1]}T12:00:00Z`)) > 2 * 864e5 || !Array.isArray(b.tries)) return done;
  const r = (await load(env, pathOf(id))) || fresh(id, 'page');
  for (const t of b.tries.slice(0, 40)) {
    if (!t || typeof t.g !== 'string' || !/^[a-z0-9-]{1,20}$/.test(t.g) || !Array.isArray(t.items)) continue;
    const o = option(t.items, { def: !!t.def, cart: !!t.cart });
    if (!o) continue;
    const k = `${o.material} ${o.thickness} ${o.process}`, g = r.groups[t.g] || (Object.keys(r.groups).length < 40 ? (r.groups[t.g] = {}) : null), was = g && g[k];
    if (!g || (!was && Object.keys(g).length >= 15)) continue;
    // Sent again with nothing changed: keep when it was first seen, so the last one tried stays the last.
    g[k] = was && JSON.stringify(was.parts) === JSON.stringify(o.parts) ? { ...o, at: was.at, cart: o.cart || was.cart } : { ...o, cart: o.cart || !!(was && was.cart) };
  }
  if (!Object.keys(r.groups).length) return done;
  if (STAGES.indexOf(b.stage) > STAGES.indexOf(r.stage)) r.stage = b.stage;
  r.quotes = [...new Set([...r.quotes, ...(Array.isArray(b.quotes) ? b.quotes : []).filter(isQuoteId)])].slice(0, 20);
  const c = b.cart, num = (v) => (typeof v === 'number' && v >= 0 && v < 1e6 ? r2(v) : null);
  if (c && num(c.subtotal)) r.cart = { subtotal: num(c.subtotal), way: ['pickup', 'ups', 'freight'].includes(c.way) ? c.way : 'pickup', ship: num(c.ship) };
  r.source = cleanSource(b.source) || r.source;
  r.last = new Date().toISOString();
  await put(env, r);
  return done;
}
// A quote the connector saved. from: the quote it was added to, which it replaces.
export async function recordConnector(env, quote, items, from) {
  try {
    const r = fresh(`${new Date().toISOString().slice(0, 10)}-${quote}`, 'connector');
    if (!VISIT.test(r.id)) return;
    r.own = [quote]; r.quotes = isQuoteId(from) ? [from] : []; r.source = { last: { source: 'connector' } }; r.last = r.at;
    items.forEach((it, i) => { const o = option([it], { def: false, cart: false }); if (o) r.groups[`q-${i + 1}`] = { [`${o.material} ${o.thickness} ${o.process}`]: o }; });
    if (Object.keys(r.groups).length) await put(env, r);
  } catch (e) { console.log('priced', e && e.message); }
}
// "Email yourself this price": the quote belongs to the visits that made it.
export async function recordEmailed(env, visits, quote) {
  try { const id = cleanVisits(visits).pop(), r = id && isQuoteId(quote) && await load(env, pathOf(id)); if (r) { r.own = [...new Set([...(r.own || []), quote])]; await put(env, r); } } catch (e) { console.log('priced', e && e.message); }
}

// ---------- adding it up ----------
const nyDay = (t) => new Date(t).toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
const plus = (day, n) => new Date(Date.parse(`${day}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
// The Monday to Sunday before the week this moment is in.
export function lastWeek(now = Date.now()) { const d = nyDay(now), wd = (new Date(`${d}T12:00:00Z`).getUTCDay() + 6) % 7; return { from: plus(d, -wd - 7), to: plus(d, -wd - 1) }; }

const MOST = 1500;
export async function loadPriced(env, from, to) {
  const keys = [];
  for (let d = plus(from, -1); d <= plus(to, 1); d = plus(d, 1)) {
    let cursor;
    do { const page = await env.FILES.list({ prefix: `priced/${d}/`, cursor, limit: 1000 }); keys.push(...page.objects.map((o) => o.key)); cursor = page.truncated ? page.cursor : undefined; } while (cursor);
  }
  const out = [], use = keys.slice(-MOST);
  for (let i = 0; i < use.length; i += 40) out.push(...await Promise.all(use.slice(i, i + 40).map((k) => load(env, k))));
  const list = out.filter((r) => r && r.schema === SCHEMA && nyDay(r.at) >= from && nyDay(r.at) <= to);
  return { list, left: keys.length - use.length };
}
const same = (a, b) => Math.abs(a - b) < 0.02;
const sizeIs = (p, it) => (same(p.w, it.width) && same(p.h, it.height)) || (same(p.w, it.height) && same(p.h, it.width));
export function summarize(records, orders) {
  // A saved quote opened and put in an order (or added to in the connector) carries on in that later record.
  const taken = new Set(records.flatMap((r) => (r.quotes || []).filter((q) => !(r.own || []).includes(q))));
  const paid = orders.filter((o) => o.livemode !== false && o.status !== 'cancelled'), byVisit = new Map();
  for (const o of paid) for (const v of o.visits || []) byVisit.set(v, [...(byVisit.get(v) || []), o]);
  const lost = [], stats = new Map(), stops = { priced: 0, cart: 0, checkout: 0 }, ship = [];
  let items = 0, ordered = 0, value = 0;
  for (const r of records) {
    if ((r.own || []).some((q) => taken.has(q))) continue;
    const mine = byVisit.get(r.id) || [], lines = mine.flatMap((o) => (o.lines || []).map((l) => l.item).filter(Boolean)), gone = [];
    for (const g of Object.values(r.groups || {})) {
      let opts = Object.values(g).filter((o) => MATERIALS[o.material] && MATERIALS[o.material].thicknesses[o.thickness]);
      // The material the page starts on counts only when nothing else was picked.
      if (opts.some((o) => !o.def)) opts = opts.filter((o) => !o.def);
      if (!opts.length) continue;
      opts.sort((a, b) => (a.cart - b.cart) || String(a.at).localeCompare(String(b.at)));
      const got = opts.filter((o) => o.parts.some((p) => lines.some((it) => it.material === o.material && it.thickness === o.thickness && sizeIs(p, it))));
      items++;
      if (got.length) ordered++; else { const last = opts[opts.length - 1]; value += last.total; gone.push({ last, tried: opts.slice(0, -1).reverse() }); }
      for (const o of opts) {
        const k = `${o.material}/${o.thickness}`, s = stats.get(k) || { material: o.material, thickness: o.thickness, priced: 0, ordered: 0, lost: 0, rate: [], won: [] };
        const sqft = o.parts.reduce((t, p) => t + p.w * p.h * p.qty, 0) / 144, hit = got.includes(o);
        s.priced++; if (hit) s.ordered++; else if (!got.length && o === opts[opts.length - 1]) s.lost += o.total;
        if (sqft > 0) (hit ? s.won : s.rate).push(o.total / sqft);
        stats.set(k, s);
      }
    }
    if (!gone.length) continue;
    const total = r2(gone.reduce((t, g) => t + g.last.total, 0));
    if (!mine.length) { stops[r.stage] = (stops[r.stage] || 0) + 1; if (r.cart && r.cart.ship > 0) ship.push(r.cart.ship / r.cart.subtotal); }
    lost.push({ id: r.id, at: r.at, via: r.via, stage: r.stage, source: sourceName(r.source), emailed: r.via === 'page' && !!(r.own || []).length, bought: mine.map((o) => o.number || o.ref), cart: r.cart, total, items: gone });
  }
  lost.sort((a, b) => b.total - a.total);
  const table = [...stats.values()].sort((a, b) => b.lost - a.lost || b.priced - a.priced);
  return { items, ordered, value: r2(value), lost, table, stops, ship };
}
const median = (a) => { const s = [...a].sort((x, y) => x - y), n = s.length; return !n ? null : n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2; };
export const FEW = 5;   // fewer prices than this say little about a material
const money = (n) => '$' + (+n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const whole = (n) => '$' + Math.round(+n || 0).toLocaleString('en-US');
const matName = (s) => `${MATERIALS[s.material].thicknesses[s.thickness].label.split(' ')[0]} ${MATERIALS[s.material].short}`;
const pct = (n, of) => (of ? `${Math.round((n / of) * 100)}%` : '–');
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const STOP = { priced: 'Saw a price, added nothing', cart: 'Added parts, didn’t check out', checkout: 'Opened checkout, didn’t pay' };
const BANDS = [[50, 'Under $50'], [150, '$50 to $150'], [500, '$150 to $500'], [Infinity, 'Over $500']];
const bands = (s) => BANDS.map(([top, name], i) => [name, s.lost.filter((l) => l.total < top && l.total >= (i ? BANDS[i - 1][0] : 0)).length]);
const shipLine = (s) => (s.ship.length ? `In ${plural(s.ship.length, 'unpaid cart')} with a UPS or USPS price showing, shipping was typically ${Math.round(median(s.ship) * 100)}% of the parts total.` : '');
const span = (from, to) => { const f = (d, o) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric', ...o }); return `${f(from)} to ${f(to, { year: 'numeric' })}`; };

async function ordersOf(env, from) {
  const out = [], keys = [];
  let cursor;
  do { const page = await env.FILES.list({ prefix: 'orders/paid/', cursor, limit: 1000 }); keys.push(...page.objects.filter((o) => +new Date(o.uploaded) >= Date.parse(`${from}T00:00:00Z`) - 864e5).map((o) => o.key)); cursor = page.truncated ? page.cursor : undefined; } while (cursor);
  for (let i = 0; i < keys.length; i += 40) out.push(...await Promise.all(keys.slice(i, i + 40).map((k) => load(env, k))));
  return out.filter((o) => o && !o.job);   // jobs the shop added itself aren't sales (worker/jobs.js)
}
export async function reportFor(env, from, to) {
  const { list, left } = await loadPriced(env, from, to);
  return { from, to, left, ...summarize(list, await ordersOf(env, from)) };
}
export function reportMail(r, before, site) {
  const top = r.table.filter((s) => s.priced), judge = top.filter((s) => s.priced >= FEW && s.lost > 0), rate = (a) => (a.length ? `${money(median(a))}/sq ft` : 'none');
  const list = r.lost.slice(0, 15), was = before ? ` The week before: ${before.items} priced, ${before.ordered} ordered, ${whole(before.value)} not ordered.` : '';
  const text = [
    `Prices seen ${span(r.from, r.to)}`, '',
    `${plural(r.items, 'item')} priced, ${r.ordered} ordered (${pct(r.ordered, r.items)}). Not ordered: ${plural(r.items - r.ordered, 'item')}, worth ${money(r.value)}.${was}`,
    'An item is one drawing or one shape, however many materials it was tried in. Values are parts only, at the last price seen.', '',
    ...(!r.items ? ['Nobody got a price this week.', ''] : [
      'WHERE A PRICE CHANGE MIGHT MATTER',
      ...(judge.length ? judge.slice(0, 6).map((s) => `- ${matName(s)}: priced ${s.priced} times, ordered ${s.ordered} (${pct(s.ordered, s.priced)}). ${whole(s.lost)} not ordered. Typical price not ordered ${rate(s.rate)}, ordered ${rate(s.won)}.`) : [`- Nothing was priced ${FEW} times or more, so one week says too little. The 30 and 90 day views on the page add it up.`]), '',
      'EVERY MATERIAL PRICED', ...top.map((s) => `- ${matName(s)}: ${s.priced} priced, ${s.ordered} ordered, ${whole(s.lost)} not ordered`), '',
      'WHERE THEY STOPPED', ...Object.entries(STOP).map(([k, w]) => `- ${w}: ${r.stops[k] || 0}`), ...(shipLine(r) ? [`- ${shipLine(r)}`] : []), '',
      'SIZE OF THE ORDERS THAT DIDN’T HAPPEN', ...bands(r).map(([n, c]) => `- ${n}: ${c}`), '',
      `BIGGEST ONES NOT ORDERED${r.lost.length > list.length ? ` (${list.length} of ${r.lost.length})` : ''}`,
      ...list.flatMap((l) => [`- ${money(l.total)}, ${new Date(l.at).toLocaleDateString('en-US', { timeZone: 'America/New_York', weekday: 'short', month: 'short', day: 'numeric' })}, from ${l.source}. ${l.bought.length ? `Ordered other parts (${l.bought.join(', ')})` : STOP[l.stage]}${l.emailed ? ', emailed themselves the price' : ''}${l.cart && l.cart.ship ? `, shipping shown ${money(l.cart.ship)}` : ''}`,
        ...l.items.slice(0, 6).flatMap((g) => [...g.last.parts.slice(0, 6).map((p) => `    ${p.qty} × ${p.text}: ${money(p.total)}`), ...(g.last.parts.length > 6 ? [`    and ${g.last.parts.length - 6} more parts`] : []), ...(g.tried.length ? [`    also tried: ${g.tried.slice(0, 4).map((o) => `${matName(o)} ${money(o.total)}`).join(', ')}`] : [])]), ...(l.items.length > 6 ? [`    and ${l.items.length - 6} more items`] : [])]), '']),
    ...(r.left ? [`${r.left} visits were too many to read and are left out.`, ''] : []),
    'Some of these may still order later. People who wrote in for a quote aren’t counted here.',
    `The full list, and longer spans: ${site}/admin/priced`, `Change prices: ${site}/admin/prices`,
  ].join('\n');
  return { subject: `Priced, not ordered, ${span(r.from, r.to)}: ${whole(r.value)} in ${plural(r.items - r.ordered, 'item')}`, text };
}
async function sendReport(env, week) {
  const site = (env.SITE_URL || 'https://hudsoncnc.com').replace(/\/$/, ''), r = await reportFor(env, week.from, week.to), b = await reportFor(env, plus(week.from, -7), plus(week.to, -7));
  const m = reportMail(r, b.items ? b : null, site), { EmailMessage } = await import('cloudflare:email');
  await env.MAILER.send(new EmailMessage(env.ORDER_FROM, env.ORDER_TO, mime(env.ORDER_FROM, env.ORDER_TO, m.subject, m.text, [], '', 'Hudson Valley CNC reports')));
  return m;
}
// Runs with the daily jobs: sends on Monday, and tries again on later days when that failed.
export async function weeklyReport(env, now = Date.now(), send = sendReport) {
  if (!env.FILES || !env.MAILER || !env.ORDER_TO || !env.ORDER_FROM) return null;
  const week = lastWeek(now), last = await load(env, LAST), monday = nyDay(now) === plus(week.to, 1);
  if (last ? last.week >= week.from : !monday) return null;
  try { const m = await send(env, week); await env.FILES.put(LAST, JSON.stringify({ week: week.from, at: new Date(now).toISOString() })); return m; }
  catch (e) { console.log('weekly report', e && e.message); if (!last) await env.FILES.put(LAST, JSON.stringify({ week: plus(week.from, -7), at: new Date(now).toISOString(), error: String(e && e.message).slice(0, 200) })); return null; }
}

// ---------- /admin/priced ----------
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export async function pricedPage(env, url) {
  const days = [7, 30, 87].includes(+url.searchParams.get('days')) ? +url.searchParams.get('days') : 7, today = nyDay(Date.now()), r = await reportFor(env, plus(today, 1 - days), today);
  const when = (t) => new Date(t).toLocaleString('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  const rate = (a) => (a.length ? money(median(a)) : '–'), msg = url.searchParams.get('msg');
  const mats = r.table.map((s) => `<tr><td><b>${esc(matName(s))}</b>${s.priced < FEW ? '<div class="muted">Too few to judge</div>' : ''}</td><td class="mono">${s.priced}</td><td class="mono">${s.ordered}</td><td class="mono">${pct(s.ordered, s.priced)}</td><td class="mono">${money(s.lost)}</td><td class="mono">${rate(s.rate)}</td><td class="mono">${rate(s.won)}</td></tr>`).join('');
  const part = (p) => `<div>${esc(p.qty)} × ${esc(p.text)} <span class="mono">${money(p.total)}</span>${p.fileId ? ` · <a href="/admin/file/${esc(p.fileId)}">drawing</a>` : ''}</div>`;
  const rows = r.lost.slice(0, 200).map((l) => `<tr><td>${esc(when(l.at))}<div class="muted">${esc(l.source)}</div></td><td>${l.items.map((g) => `${g.last.parts.map(part).join('')}${g.tried.length ? `<div class="muted">Also tried: ${g.tried.map((o) => `${esc(matName(o))} ${money(o.total)}`).join(', ')}</div>` : ''}`).join('<div style="height:8px"></div>')}</td><td class="mono">${money(l.total)}${l.cart && l.cart.ship ? `<div class="muted">shipping ${money(l.cart.ship)}</div>` : ''}</td><td>${l.bought.length ? `Ordered other parts: ${esc(l.bought.join(', '))}` : l.via === 'connector' ? 'Priced in Claude or ChatGPT' : esc(STOP[l.stage])}${l.emailed ? '<div class="muted">Emailed themselves the price: see <a href="/admin/quotes">Quotes</a></div>' : ''}</td></tr>`).join('');
  return `${msg ? `<div class="card" style="background:#e3f5e8;border-color:#bfe3c9">${esc(msg)}</div>` : ''}<h1>Priced, not ordered</h1>
    <p class="sub">Every price seen on the price page or given by the Claude and ChatGPT connector. ${[[7, '7 days'], [30, '30 days'], [87, '87 days']].map(([d, t]) => (d === days ? `<b>${t}</b>` : `<a href="/admin/priced?days=${d}">${t}</a>`)).join(' · ')}</p>
    <div class="grid"><div class="card"><h2 style="margin-top:0">${r.items ? `${r.ordered} of ${plural(r.items, 'item')} ordered` : 'Nothing priced yet'}</h2><p style="margin:0">Not ordered: <b>${money(r.value)}</b> in ${plural(r.items - r.ordered, 'item')}. An item is one drawing or shape, however many materials it was tried in, at the last price seen, parts only.</p></div>
    <div class="card"><h2 style="margin-top:0">Where they stopped</h2>${Object.entries(STOP).map(([k, w]) => `<div>${w}: <b>${r.stops[k] || 0}</b></div>`).join('')}${shipLine(r) ? `<p class="muted" style="margin:8px 0 0">${esc(shipLine(r))}</p>` : ''}</div></div>
    ${r.left ? `<div class="card">Too many visits to read them all: the oldest ${r.left} are left out.</div>` : ''}
    ${mats ? `<h2>By material</h2><div style="overflow-x:auto"><table><tr><th>Material</th><th>Priced</th><th>Ordered</th><th>Rate</th><th>Not ordered</th><th>$ / sq ft not ordered</th><th>$ / sq ft ordered</th></tr>${mats}</table></div>` : ''}
    ${rows ? `<h2>Not ordered${r.lost.length > 200 ? ', the 200 biggest' : ', biggest first'}</h2><div style="overflow-x:auto"><table><tr><th>When</th><th>Parts</th><th>Parts total</th><th>How far they got</th></tr>${rows}</table></div>` : ''}
    <form method="post" action="/admin/priced" class="row" style="margin-top:18px"><button class="light">Email me last week’s report now</button><span class="muted">It also comes by itself every Monday morning.</span></form>
    <p class="muted" style="margin-top:14px">Started December 26, 2026, and kept for 87 days. Prices you look up yourself in a browser signed in here aren’t counted. Someone who orders from a different phone or computer than the one they priced on shows as not ordered. A drawing link shows once it was added to the order.</p>`;
}
export async function pricedPost(env) {
  const w = lastWeek();
  try { const m = await sendReport(env, w); return `Sent: ${m.subject}`; } catch (e) { return `The report didn’t go out: ${(e && e.message) || e}`; }
}
