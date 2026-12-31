// The shop's private pages: every paid order on its own page, and the weekly batch that groups open
// orders by material and hands back one cut file per material.
//
//   /admin                  open orders (add ?all=1 for every order), with "Add to the weekly batch" for the shop's own jobs and parts
//   /admin/job...           adding, changing, and closing those jobs (worker/jobs.js)
//   /admin/shipped          shipped orders: what needs a look, what's on the way, what was delivered (worker/delivery.js)
//   /admin/order/<ref>      one order: customer, parts, drawings, notes, status, and email templates
//   /admin/batch            open parts grouped by material, thickness, and machine, with sheet layouts
//   /admin/batch/sign?ref=&i=  one ColorCore or ColorBoard sign's DXF, centered on its blank
//   /admin/batch/dxf?g=...  one DXF for a group: every copy laid out, layers by cut type and pocket depth
//   /admin/batch/finish?g=  "Mark all cut": first asks "Anything to recut?" (tap bad parts on the sheet picture or type
//                           their labels) and makes recut files; then ticks the group's parts, uses up its offcuts,
//                           and stores the new ones
//   /admin/batch/together (POST)  keep a drawing's parts together in one block, or nest them one by one again
//   /admin/batch/recut?g=&round=N  one recut's DXF;  /admin/batch/unlock (POST) lays a locked group out again
//   /admin/batch/lbrn2?g=&sheet=N (or &round=N)  a laser sheet (or recut) as a LightBurn project
//   /admin/offcuts          the offcut inventory: view, mark used or discarded, add by hand (?all=1 for old ones)
//   /admin/offcuts.json     the inventory as stored (R2 offcuts/inventory.json)
//   /admin/prices           every pricing number: sheet prices, markups, minimum, rates, sales (worker/prices.js)
//   /admin/prices/add       add a material or a thickness; /admin/prices/remove?key=... deletes a material or removes a thickness you added
//   /admin/prices/rename?mat=...  rename a material; /admin/prices/restore (POST) brings a deleted material back
//   /admin/stock            full sheets on the shelf per material and thickness, what open orders need, and what's free
//   /admin/priced           prices people saw and didn't order, also emailed every Monday (worker/priced.js)
//   /admin/quotes           carts customers emailed to themselves, and whether they ordered (worker/sales-admin.js)
//   /admin/sources          where orders, quotes and requests came from, with sales for each (?days=30)
//   /admin/requests         project requests from the contact page; /admin/request/<ref> is one (worker/requests-admin.js)
//   /admin/file/<id>        an uploaded drawing, as the customer sent it
//
// Sign-in is one password (the ADMIN_PASSWORD secret), kept in a signed cookie for 30 days.
import { actualThickness, minCorner, MATERIALS, SHOP, LASER, ROUTER_BITS, describe, profileName, fmtFrac, fmtBit, vDepth, bevelOf, bevelClear, shown, stockSize, SHIPPING, rushDay, shopToday } from '../shop/pricing.js';
import { pricesPage, savePrices, addPage, saveAdd, removePage, saveRemove, saveRestore, renamePage, saveRename } from './prices.js';
import { lastCleanup } from './cleanup.js';
import { loadStock, saveStock, quarter } from './stock.js';
import { countRush } from './rush.js';
import { usePricing } from './settings.js';
import { labelCard, labelPost, printPdf, manyBoxes, labelsOf } from './labels.js';
import { itemGeometry, piecesIn, pocketLayer, mmText, layout, nest, fromPlan, NEST, toDxf, partSvg, layoutSvg, sheetFor, onBlank, LAYERS, marginFor, spacingFor, zonesUsed, ZONES, offcutArea, recutSheet, stockCuts } from './nest.js';
import { totalParts, lineParts, eachOf, partsWord, knowParts } from './parts.js';
import { toLbrn2 } from './lbrn2.js';
import { trackLink } from './track.js';
import { mailCustomer, mailOnStatus, mailCard, mailPost } from './customer-mail.js';
import { shippedPage, deliveryCard, deliveredDay } from './delivery.js';
import { requestsAdmin } from './requests-admin.js';
import { pricedPage, pricedPost } from './priced.js';
import { quotesPage, sourcesPage } from './sales-admin.js';
import { sourceDetail, FOUND } from './source.js';
import { termsDay } from '../shop/terms.js';
import { isJob, emailed, jobEmail, whose, JOB_STATUS, jobForm, requestChoices, addJob, changePart } from './jobs.js';
import { isEmail } from './requests.js';
import { loadInventory, saveInventory, available, keeper, offcutMin, makeOffcut, setStatus, blankSizes, KEEP_WHOLE, pieceRects, laserFit } from './offcuts.js';
import { exemptPill, exemptCard, exemptPost, isOnFile, openCert, fixWords } from './exempt.js';

const COOKIE = 'hv_admin';
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = (n) => '$' + (+n || 0).toFixed(2);
const html = (body, status = 200, headers = {}) => new Response(body, { status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex', ...headers } });
const redirect = (to, headers = {}) => new Response(null, { status: 303, headers: { location: to, ...headers } });

export const STATUS = {
  new: 'Paid, waiting to cut',
  hold: 'On hold: waiting on the customer',
  cut: 'Cut, ready to ship',
  ready: 'Ready for pickup',
  shipped: 'Shipped',
  done: 'Picked up or delivered',
  cancelled: 'Cancelled or refunded',
};
const OPEN = ['new', 'hold', 'cut', 'ready'];
const statusOf = (o, s = o.status) => (isJob(o) && JOB_STATUS[s]) || STATUS[s] || s;

// ---------- sign-in ----------
async function hmac(key, msg) {
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return [...new Uint8Array(await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(msg)))].map((b) => b.toString(16).padStart(2, '0')).join('');
}
function cookieOf(request) {
  const m = (request.headers.get('cookie') || '').match(new RegExp(`(?:^|; )${COOKIE}=([^;]+)`));
  return m ? decodeURIComponent(m[1]) : '';
}
async function signedIn(request, env) {
  const [exp, sig] = cookieOf(request).split('.');
  if (!exp || !sig || +exp < Date.now() / 1000) return false;
  const want = await hmac(env.ADMIN_PASSWORD, `admin.${exp}`);
  return want.length === sig.length && [...want].every((c, i) => c === sig[i]);
}
async function login(request, env, url) {
  const form = await request.formData();
  const pw = String(form.get('password') || '');
  const want = env.ADMIN_PASSWORD;
  await new Promise((r) => setTimeout(r, 400));   // slows down guessing
  if (!want || pw.length !== want.length || ![...pw].every((c, i) => c === want[i])) return html(loginPage('That password didn’t work.'), 401);
  const exp = Math.floor(Date.now() / 1000) + 30 * 86400;
  const val = `${exp}.${await hmac(want, `admin.${exp}`)}`;
  const next = String(form.get('next') || '/admin');
  return redirect(next.startsWith('/admin') ? next : '/admin', { 'set-cookie': `${COOKIE}=${encodeURIComponent(val)}; Path=/admin; Max-Age=${30 * 86400}; HttpOnly; Secure; SameSite=Strict` });
}

// ---------- storage ----------
async function listOrders(env) {
  const out = [];
  let cursor;
  do {
    const page = await env.FILES.list({ prefix: 'orders/paid/', cursor, limit: 1000 });
    for (const o of page.objects) out.push(o.key);
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor && out.length < 3000);
  const orders = await Promise.all(out.slice(-1000).map(async (k) => { const o = await env.FILES.get(k); return o ? o.json() : null; }));
  return orders.filter(Boolean).map(fill).sort((a, b) => (b.created || '').localeCompare(a.created || ''));
}
async function getOrder(env, ref) {
  if (!/^[a-f0-9-]{36}$/.test(ref)) return null;
  const o = await env.FILES.get(`orders/paid/${ref}.json`);
  return o ? knowParts(fill(await o.json()), fileText(env)) : null;
}
const saveOrder = (env, o) => env.FILES.put(`orders/paid/${o.ref}.json`, JSON.stringify(o));
function fill(o) {
  o.status = o.status || 'new';
  o.number = o.number || `HV-${(o.created || '').slice(2, 10).replace(/-/g, '')}-${o.ref.slice(0, 4).toUpperCase()}`;
  o.log = o.log || [];
  return o;
}
const fileText = (env) => async (id) => { if (!id) return null; const f = await env.FILES.get(`uploads/${id}`); return f ? f.text() : null; };
const customer = (o) => (o.paid && o.paid.customer) || {};
const shipping = (o) => o.delivery && o.delivery.id !== 'pickup';
const freight = (o) => !!(o.delivery && o.delivery.id === 'freight');

// After parts are marked cut, move the order along.
function advance(o) {
  if (['new', 'hold'].includes(o.status) && o.lines.length && o.lines.every((l) => l.cut)) {
    o.status = shipping(o) || !emailed(o) ? 'cut' : 'ready';   // a job with nobody to tell is just "Cut", until it's closed
    o.log.push({ at: new Date().toISOString(), text: `All parts cut: ${statusOf(o)}` });
  }
}

// ---------- pages ----------
const CSS = `
*{box-sizing:border-box}body{margin:0;font:15px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Inter,sans-serif;color:#0f1316;background:#f4f4f1}
a{color:#1d4fd0}header{display:flex;gap:18px;align-items:center;padding:14px 24px;background:#0f1316;color:#fff;flex-wrap:wrap}
header b{font-size:16px;margin-right:auto}header a{color:#fff;text-decoration:none;opacity:.8}header a.on,header a:hover{opacity:1;text-decoration:underline}
main{max-width:1180px;margin:0 auto;padding:24px}h1{font-size:26px;margin:0 0 4px;letter-spacing:-.02em}h2{font-size:18px;margin:28px 0 10px}
.sub{color:#545c63;margin:0 0 18px}.card{background:#fff;border:1px solid #e1e3df;border-radius:14px;padding:18px;margin:0 0 16px}
table{width:100%;border-collapse:collapse;background:#fff;border:1px solid #e1e3df;border-radius:12px;overflow:hidden}th,td{text-align:left;padding:10px 12px;border-bottom:1px solid #eceeea;vertical-align:top}
th{font:600 11px/1 ui-monospace,monospace;letter-spacing:.08em;text-transform:uppercase;color:#6b737a;background:#fafaf8}tr:last-child td{border-bottom:0}
.pill{display:inline-block;padding:3px 9px;border-radius:999px;font-size:12px;font-weight:600;background:#eef1f6;color:#2a3a5a;white-space:nowrap}
.s-new{background:#e8f0ff;color:#1d4fd0}.s-hold{background:#fff1dc;color:#8a5a12}.s-cut,.s-ready{background:#e3f5e8;color:#1f7a3d}.s-shipped,.s-done{background:#eceeea;color:#545c63}.s-cancelled{background:#fdeceb;color:#8a2b1d}.s-rush{background:#b3261e;color:#fff}
.mono{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:13px}.muted{color:#6b737a}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:16px}
.part{display:grid;grid-template-columns:230px 1fr;gap:18px;align-items:start}.part svg{background:#fafaf8;border:1px solid #eceeea;border-radius:10px;max-width:100%;height:auto}
@media(max-width:700px){.part{grid-template-columns:1fr}main{padding:14px}}
button,.btn{display:inline-flex;align-items:center;gap:6px;padding:9px 14px;border-radius:999px;border:1px solid #0f1316;background:#0f1316;color:#fff;font:600 14px/1 inherit;cursor:pointer;text-decoration:none}
.btn.light,button.light{background:#fff;color:#0f1316}select,input[type=text],input[type=password],textarea{font:inherit;padding:8px 10px;border:1px solid #cfd3cf;border-radius:9px;background:#fff;width:100%}
textarea{min-height:70px}label{display:grid;gap:4px;font-size:13px;color:#545c63}.row{display:flex;gap:10px;flex-wrap:wrap;align-items:center}
.legend span{display:inline-flex;align-items:center;gap:6px;margin-right:14px;font-size:13px}.legend i{width:18px;height:0;border-top:2px solid}
.kv{display:grid;grid-template-columns:140px 1fr;gap:4px 12px}.kv dt{color:#6b737a}.kv dd{margin:0}
.total{font-size:20px;font-weight:700;line-height:1.2;margin:0 0 4px;white-space:nowrap}.totalbig{display:inline-block;margin:12px 0 18px;padding:8px 16px;border:2px solid #0f1316;border-radius:12px;background:#fff;font-size:24px;font-weight:700;line-height:1.2}
.cutdown{margin:12px 0 0;padding:12px 14px;background:#fff7e0;border:1px solid #f0dca8;border-radius:10px}.cutdown ul{margin:6px 0 0;padding-left:20px}.cutdown li{margin:4px 0}
.waiting{margin:14px 0 0;padding:18px 20px;background:#ffe08a;border:3px solid #c47a00;border-radius:12px;color:#0f1316;font-size:17px}.waiting h3{margin:0 0 6px;font-size:22px;line-height:1.25}.waiting p{margin:8px 0 0}.waiting ul{margin:0;padding-left:22px}.waiting button{font-size:17px;padding:13px 22px}
@media print{header,form,.noprint{display:none!important}body{background:#fff}.card{border:0;padding:0}}`;

function shell(title, body, on = '') {
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${esc(title)} · HVCNC orders</title><style>${CSS}</style></head><body>
<header><b>Hudson Valley CNC · Orders</b><a href="/admin" class="${on === 'orders' ? 'on' : ''}">Open orders</a><a href="/admin?all=1" class="${on === 'all' ? 'on' : ''}">All orders</a><a href="/admin/shipped" class="${on === 'shipped' ? 'on' : ''}">Shipped</a><a href="/admin/requests" class="${on === 'requests' ? 'on' : ''}">Requests</a><a href="/admin/quotes" class="${on === 'quotes' ? 'on' : ''}">Quotes</a><a href="/admin/priced" class="${on === 'priced' ? 'on' : ''}">Not ordered</a><a href="/admin/batch" class="${on === 'batch' ? 'on' : ''}">Weekly batch</a><a href="/admin/offcuts" class="${on === 'offcuts' ? 'on' : ''}">Offcuts</a><a href="/admin/stock" class="${on === 'stock' ? 'on' : ''}">Stock</a><a href="/admin/prices" class="${on === 'prices' ? 'on' : ''}">Prices</a><a href="/admin/sources" class="${on === 'sources' ? 'on' : ''}">Sources</a><a href="/admin/logout">Sign out</a></header>
<main>${body}</main><script>try{localStorage.setItem('hvcnc-shop','1')}catch(e){}</script></body></html>`;   // the shop's own browser: its prices aren't counted (shop/priced.js)
}
function loginPage(msg = '', next = '/admin') {
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Sign in · HVCNC orders</title><style>${CSS}</style></head><body>
<main style="max-width:380px;padding-top:12vh"><div class="card"><h1>Shop orders</h1><p class="sub">Hudson Valley CNC</p>
${msg ? `<p style="color:#8a2b1d">${esc(msg)}</p>` : ''}
<form method="post" action="/admin/login" style="display:grid;gap:12px"><input type="hidden" name="next" value="${esc(next)}"><label>Password<input type="password" name="password" autofocus autocomplete="current-password"></label><button>Sign in</button></form></div></main></body></html>`;
}

const pill = (o) => `<span class="pill s-${esc(o.status)}">${esc(o.delivered && o.status === 'done' ? `Delivered ${deliveredDay(o)}` : statusOf(o))}</span>`;
const jobPill = (o) => (isJob(o) ? '<span class="pill">Added by you</span>' : '');
const ago = (iso) => { const d = Math.floor((Date.now() - Date.parse(iso)) / 86400000); return d <= 0 ? 'today' : d === 1 ? 'yesterday' : `${d} days ago`; };
const leadOf = (o) => exemptPill(o) + (o.rush ? rushPill(o) : o.lead && o.lead.label === 'Ordered in' ? '<span class="pill s-hold">Order material</span>' : '');
// A rush order (Matt, 2026-12-27): red until its parts are cut. dueFirst: open rush orders before the rest, soonest first.
const rushOpen = (o) => !!o.rush && ['new', 'hold'].includes(o.status);
// The date was missed: the first time the shop said it was cut or ready, or today while it still waits. Not while it's on hold for the
// customer. The rush charge is then theirs again (Matt, 2026-12-27).
function rushMissed(o) {
  if (!o.rush || ['hold', 'cancelled'].includes(o.status)) return false;
  const x = o.log.find((l) => /^(All parts cut|Status: (Cut|Ready|Shipped|Picked))/.test(l.text));
  return shopToday(x ? new Date(x.at) : new Date()) > o.rush.by;
}
const rushPill = (o) => (o.rush ? `<span class="pill${rushOpen(o) ? ' s-rush' : ''}">Rush: ${rushOpen(o) && rushMissed(o) ? 'was due' : 'ready by'} ${esc(rushDay(o.rush.by))}</span>` : '');
const dueFirst = (list, of = (x) => x) => list.slice().sort((a, b) => { const x = of(a), y = of(b); return rushOpen(y) - rushOpen(x) || (rushOpen(x) ? x.rush.by.localeCompare(y.rush.by) : 0); });

// What the daily cleanup (worker/cleanup.js) last did, in red when it had trouble or hasn't run for 3 days.
function cleanupLine(c) {
  if (!c) return '';
  const n = (x, one) => `${x} ${one}${x === 1 ? '' : 's'}`, late = !(Date.now() - Date.parse(c.at) < 3 * 86400000);
  const bad = c.error ? `The daily cleanup had trouble (${c.error}). Files that should be gone after 90 days may still be there: tell Claude.` : late ? 'The daily cleanup hasn’t run for 3 days or more: tell Claude.' : '';
  return `<p class="${bad ? 'err' : 'muted'}" style="margin-top:18px${bad ? ';color:#b3261e' : ''}">${bad ? esc(bad) : `Daily cleanup, ${esc(c.at.slice(0, 10))}: removed ${n(c.drawings, 'unordered drawing')}, ${n(c.unpaid, 'unpaid order')}, and ${n(c.quotes, 'old quote')}. Paid orders are never touched.`}</p>`;
}

async function ordersPage(env, all, msg = '') {
  const every = await listOrders(env), orders = all ? every : dueFirst(every.filter((o) => OPEN.includes(o.status)));
  await Promise.all(orders.filter((o) => OPEN.includes(o.status)).map((o) => knowParts(o, fileText(env))));
  const jobs = orders.filter(isJob).length, paid = orders.length - jobs, n = (x, one) => `${x} ${one}${x === 1 ? '' : 's'}`;
  const close = (o) => (isJob(o) && ['cut', 'ready'].includes(o.status) ? `<form method="post" action="/admin/job/${o.ref}/close" style="margin-top:6px"><button class="light" style="padding:6px 12px;font-size:13px">Close job</button></form>` : '');
  const rows = orders.map((o) => {
    const c = customer(o);
    return `<tr><td><a href="/admin/order/${o.ref}"><b>${esc(o.number)}</b></a><div class="muted mono">${esc((o.created || '').slice(0, 10))} · ${ago(o.created)}</div></td>
      <td>${esc(whose(o))}<div class="muted">${esc(c.email || '')}</div>${jobPill(o)}</td>
      <td><div class="total">${partsWord(totalParts(o))}</div>${o.lines.map((l) => `<div>${l.cut ? '✓ ' : ''}${esc(l.item.qty)} × ${esc(l.text)}${eachOf(l.item) > 1 ? ` <b>(${partsWord(lineParts(l))})</b>` : ''}</div>`).join('')}</td>
      <td>${!emailed(o) ? '' : freight(o) ? 'Freight' : shipping(o) ? 'Ship' : 'Pickup'}</td><td class="mono">${isJob(o) ? '' : money(o.paid ? o.paid.amount : o.subtotal)}</td><td>${pill(o)} ${leadOf(o)}${close(o)}</td></tr>`;
  }).join('');
  return shell(all ? 'All orders' : 'Open orders', `${msg ? `<div class="card" style="background:#e3f5e8;border-color:#bfe3c9">${esc(msg)}</div>` : ''}<h1>${all ? 'All orders' : 'Open orders'}</h1><p class="sub">${paid || !jobs ? n(paid, 'order') : ''}${paid && jobs ? ' and ' : ''}${jobs ? `${n(jobs, 'job')} you added` : ''}. ${!all && orders.some(rushOpen) ? 'Rush orders, then newest first' : 'Newest first'}.</p>
    ${all ? '' : jobForm(every)}
    ${orders.length ? `<table><tr><th>Order</th><th>Customer</th><th>Parts</th><th>Getting it</th><th>Paid</th><th>Status</th></tr>${rows}</table>` : '<div class="card">No orders here yet.</div>'}
    ${cleanupLine(await lastCleanup(env))}`, all ? 'all' : 'orders');
}

function opsSummary(it) {
  if (it.kind !== 'file' || !it.groups || !it.groups.length) return '';
  const rows = it.groups.map((g, i) => {
    const op = (it.ops || [])[i];
    const what = typeof op === 'number' ? (op >= actualThickness(it.material, it.thickness) - 1e-3 ? 'Pocket all the way through' : `Pocket ${fmtFrac(op)} deep`) : op === 'e' ? 'Engrave line' : bevelOf(op) ? `Bevel ${bevelOf(op)}° (${2 * bevelOf(op)}° ${bevelClear(op) ? `edge bit, with a ${bevelClear(op)}″ strip pocketed through beside it first` : 'V bit'})` : vDepth(op) ? `V-carve, up to ${fmtFrac(vDepth(op))} deep` : 'Cut through';
    return `<tr><td>${g.n} × ${g.closed ? 'shape' : 'line'}</td><td class="mono">${g.closed ? `${g.w}″ × ${g.h}″` : `${g.len}″ long`}</td><td>${what}</td></tr>`;
  }).join('');
  return `<table style="margin-top:8px"><tr><th>Features</th><th>Size</th><th>Do</th></tr>${rows}</table>`;
}

// What to know when packing a box that isn't one of the stocked ones (SHIPPING.ups.wrap and over).
const packNote = (b) => (b.over ? '<div class="muted">Pack it to this size or smaller: the price depends on it. If it comes out bigger or heavier, check the label price below before buying. Over 108″ long, 165″ length plus girth, or 150 lb, UPS charges about $1,900 more.</div>'
  : b.cut ? '<div class="muted">Cut a cardboard sheet to fit. Keep the outside to 48″ long, 30″ wide, 105″ length plus girth, and 50 lb, or UPS adds a handling fee.</div>' : '');

async function orderPage(env, o, site, msg = '', labelHtml = '', mailHtml = '', deliveryHtml = '', taxHtml = '') {
  const c = customer(o), job = isJob(o), tell = emailed(o);
  const locked = job ? await lockedLines(env, o) : [];
  const parts = await Promise.all(o.lines.map(async (l, i) => {
    const it = l.item, mat = MATERIALS[it.material], th = mat.thicknesses[it.thickness];
    let pic = '<div class="muted">Drawing missing</div>';
    try { const g = await itemGeometry(it, fileText(env)); if (g) pic = partSvg(g, 230); } catch (e) { pic = `<div class="muted">Couldn't draw this part: ${esc(e.message)}</div>`; }
    const pl = l.plan;
    return `<div class="card part"><div>${pic}</div><div>
      <div class="row" style="justify-content:space-between"><h2 style="margin:0">Part ${i + 1}: ${esc(it.qty)} × ${esc(it.kind === 'file' ? it.fileName : 'simple shape')}${eachOf(it) > 1 ? ` = ${partsWord(lineParts(l))}` : ''}</h2>
        <label class="row" style="color:#0f1316;font-size:14px"><input type="checkbox" name="cut${i}" form="f" ${l.cut ? 'checked' : ''}> Cut</label>${l.recut && !l.cut ? `<div class="muted">${esc(l.recut.qty)} to recut in the next batch (${esc(WHY[l.recut.reason] || l.recut.reason)})</div>` : ''}</div>
      <p style="margin:6px 0">${esc(l.text)}</p>
      <dl class="kv"><dt>Material</dt><dd>${esc(mat.name)}, ${esc(th.label)}${th.measured ? ', measured' : ''}${it.color ? `, ${esc(it.color)}` : ''}</dd>
      <dt>Machine</dt><dd>${it.process === 'laser' ? 'Laser' : `Router${pl ? `: ${fmtBit(pl.bit)} bit, ${pl.passes} passes${pl.secondBit ? `, then ${fmtBit(pl.secondBit)} for tight corners` : ''}${pl.tabs ? ', tabs' : ''}` : ''}`}</dd>
      <dt>Size</dt><dd class="mono">${esc(it.width)}″ × ${esc(it.height)}″${it.kind === 'file' ? ` · ${esc(it.cutLength)}″ of cutting · ${esc(it.pierces)} paths${it.insideRadius != null ? ` · tightest inside corner ${esc(it.insideRadius)}″` : ''}` : ''}</dd>
      ${eachOf(it) > 1 ? `<dt>Parts</dt><dd>${eachOf(it)} separate parts in the drawing × ${esc(it.qty)} = <b>${lineParts(l)}</b></dd>` : ''}
      <dt>Edges</dt><dd>${esc(it.edge)}${it.profile ? `<br><b>${esc(profileName(it.profile))}${it.profileIn ? ', cutouts too' : ', outside edge only'}</b>` : ''}</dd>${job ? '' : `<dt>Price</dt><dd class="mono">${esc(it.qty)} × ${money(l.unit)} = ${money(l.total)}</dd>`}
      ${it.note ? `<dt>${job ? 'Note' : 'Customer note'}</dt><dd><b>${esc(it.note)}</b></dd>` : ''}
      ${it.kind === 'file' && it.fileId ? `<dt>Drawing</dt><dd><a href="/admin/file/${esc(it.fileId)}">Download ${esc(it.fileName)}</a> (units: ${esc(it.units)})</dd>` : ''}</dl>
      ${opsSummary(it)}${job && !l.cut && ['new', 'hold'].includes(o.status) ? partForm(o, l, i, locked) : ''}</div></div>`;
  }));
  const addr = o.ship ? o.ship : '';
  const first = (c.name || '').split(' ')[0] || 'there';
  const mail = (subject, body) => `mailto:${encodeURIComponent(c.email || '')}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  const sig = '\n\nThanks,\nHudson Valley CNC\n30 Crispell Lane, New Paltz, NY';
  const sent = labelsOf(o);
  const link = trackLink(site, o), follow = `\n\nCheck your order any time: ${link}`;
  const templates = [
    ['Ready for pickup', mail(`Your order ${o.number} is ready for pickup`, `Hi ${first},\n\nYour parts are cut and ready for pickup at 30 Crispell Lane, New Paltz. Let us know when you'd like to come by.${follow}${sig}`)],
    ['Shipped', mail(`Your order ${o.number} has shipped`, `Hi ${first},\n\nYour parts are on the way by ${sent[0] ? sent[0].carrier : freight(o) ? 'freight' : 'UPS'}${manyBoxes(o) ? ` in ${manyBoxes(o).length} boxes` : ''}. Tracking: ${o.tracking || '(add tracking number)'}\n\nFollow it here: ${link}${sig}`)],
    ...(freight(o) ? [['Freight price', mail(`Freight for your order ${o.number}`, `Hi ${first},\n\nThank you for your order. Your parts are too big for UPS, so here is the price to send them by freight:\n\nPallet and packing: $__\nFreight to your address: $__\nTotal: $__\n\nYou can pay it here: (payment link)\n\nWe'll ship once it's paid. You can also pick up at the shop for free, or cancel for a full refund any time before we cut.${sig}`)]] : []),
    ['File needs fixing', mail(`A question about your drawing for ${o.number}`, `Hi ${first},\n\nWe checked your drawing before cutting and found something that needs fixing:\n\n(describe the problem)\n\nYou can reply with a fixed file, or we can redraw it for you for $__. If you'd rather not go ahead, we'll cancel the order and refund it in full.${sig}`)],
    ...(o.exempt && o.exempt.status !== 'ok' ? [['Tax form needs fixing', mail(`Your tax exemption form for ${o.number}`, `Hi ${first},\n\n${fixWords(o)}${sig}`)]] : []),
    ['Material ordered', mail(`Your order ${o.number}: material on order`, `Hi ${first},\n\nWe've ordered the material for your parts. We'll cut them as soon as it arrives, usually within 2–3 weeks of your order, and email you when they're ready.${follow}${sig}`)],
  ];
  return shell(o.number, `${msg ? `<div class="card" style="background:#e3f5e8;border-color:#bfe3c9">${esc(msg)}</div>` : ''}
    <div class="row" style="justify-content:space-between"><div><h1>${esc(job ? o.job.name : o.number)}</h1><p class="sub">${job ? `${esc(o.number)} · Added` : 'Paid'} ${esc((o.created || '').slice(0, 10))} (${ago(o.created)}) · ${pill(o)} ${leadOf(o)}${job && o.job.request ? ` · from request <a href="/admin/request/${esc(o.job.request)}">${esc(o.job.requestNumber)}</a>` : ''}</p></div>
      <div class="row noprint">${tell ? `<a class="btn light" href="${esc(link)}" target="_blank">Customer's status page</a><button class="light" data-link="${esc(link)}" onclick="navigator.clipboard.writeText(this.dataset.link).then(()=>{this.textContent='Copied'})">Copy its link</button>` : ''}<button class="light" onclick="print()">Print job sheet</button></div></div>
    <div class="totalbig">${partsWord(totalParts(o))} in this ${job ? 'job' : 'order'}</div>
    ${job ? jobCards(o) : `<div class="grid">
      <div class="card"><h2 style="margin-top:0">Customer</h2><dl class="kv"><dt>Name</dt><dd>${esc(c.name || '')}</dd><dt>Email</dt><dd><a href="mailto:${esc(c.email || '')}">${esc(c.email || '')}</a></dd><dt>Phone</dt><dd>${esc(c.phone || '')}</dd>${o.notes ? `<dt>Order notes</dt><dd><b>${esc(o.notes)}</b></dd>` : ''}<dt>Came from</dt><dd>${esc(sourceDetail(o.source))}${o.found ? `<br>They say: ${esc(FOUND[o.found] || o.found)}` : ''}</dd></dl></div>
      <div class="card"><h2 style="margin-top:0">${freight(o) ? 'Freight' : shipping(o) ? 'Shipping' : 'Pickup'}</h2><dl class="kv">
        ${freight(o) ? `<dt>Weight</dt><dd>Parts weigh about ${Math.max(1, Math.ceil(o.weightLb || 0))} lb, before the pallet and packing</dd><dt>Freight</dt><dd><b>Not paid at checkout.</b> Email the price: ${money(SHIPPING.freight.perPallet)} per pallet plus the carrier’s charge.</dd><dt>Address</dt><dd style="white-space:pre-line">${esc(addr)}</dd><dt>Tracking</dt><dd>${esc(o.tracking || '–')}</dd>`
        : shipping(o) ? `${manyBoxes(o) ? `<dt>Boxes</dt><dd>${manyBoxes(o).map((b, i) => `<b>${i + 1}.</b> ${esc(b.name)} (${b.l}″ × ${b.w}″ × ${b.h}″), about ${Math.ceil(b.packedLb)} lb packed<div class="muted">${esc((b.contents || []).join(', '))}</div>`).join('')}${packNote(manyBoxes(o).find((b) => b.over) || manyBoxes(o).find((b) => b.cut) || {})}</dd>` : `<dt>Box</dt><dd>${o.delivery.box ? `${esc(o.delivery.box.name)} (${o.delivery.box.l}″ × ${o.delivery.box.w}″${o.delivery.box.h ? ` × ${o.delivery.box.h}″` : ''})${packNote(o.delivery.box)}` : esc(o.delivery.label)}</dd><dt>Weight</dt><dd>About ${Math.max(1, Math.ceil((o.delivery.box && o.delivery.box.packedLb) || o.weightLb || 0))} lb${o.delivery.box && o.delivery.box.packedLb ? ' packed' : ''}</dd>`}<dt>Paid service</dt><dd>${o.delivery.live ? `${esc(o.delivery.live.label)}. EasyPost priced it at ${money(o.delivery.live.rate)} to ZIP ${esc(o.delivery.live.zip)}, plus ${money(o.delivery.live.packing)} packing.` : 'Flat box price'}${o.delivery.flatFallback ? '<br><b>Check the label price: EasyPost didn’t answer at checkout, so this was charged at the flat box price.</b>' : ''}${o.zipFlag ? `<br><b>Check the label price: priced to ZIP ${esc(o.zipFlag.quoted)}, but the address is ZIP ${esc(o.zipFlag.address)}.</b>` : ''}</dd><dt>Paid for shipping</dt><dd>${money(o.delivery.amount)}</dd><dt>Address</dt><dd style="white-space:pre-line">${esc(addr)}</dd><dt>Tracking</dt><dd>${esc(o.tracking || '–')}</dd>`
        : '<dt>Where</dt><dd>30 Crispell Lane, New Paltz</dd>'}
        <dt>Promised</dt><dd>${esc(o.lead ? o.lead.text : '')}</dd></dl></div>
      <div class="card"><h2 style="margin-top:0">Money</h2><dl class="kv"><dt>Parts</dt><dd class="mono">${money(o.subtotal)}${o.rush ? `, with ${money(o.rush.fee)} for rush` : ''}</dd>${o.discount ? `<dt>Discount${o.code ? `, ${esc(o.code.name)}` : ''}</dt><dd class="mono">-${money(o.discount)}</dd>` : ''}${rushMissed(o) ? `<dt>Rush date missed</dt><dd style="color:#8a2b1d"><b>Refund the rush charge: ${money(o.rush.fee)}, plus any sales tax on it.</b> It was due ${esc(rushDay(o.rush.by))}. If you were waiting on the customer, the date moved by that long.</dd>` : ''}<dt>Paid in total</dt><dd class="mono">${money(o.paid ? o.paid.amount : 0)}</dd>${o.paid && o.paid.payment_intent ? `<dt>Stripe</dt><dd><a href="https://dashboard.stripe.com/payments/${esc(o.paid.payment_intent)}">Payment and refunds</a></dd>` : ''}${o.terms ? `<dt>Terms</dt><dd>Agreed to the ${esc(termsDay(o.terms.version))} terms, ${esc(String(o.terms.agreed || '').slice(0, 16).replace('T', ' '))} UTC</dd>` : ''}</dl></div>
    </div>`}
    ${taxHtml}${deliveryHtml}${labelHtml}
    <h2>Parts: ${totalParts(o)} in total</h2>${parts.join('')}
    <form id="f" method="post" class="card"><h2 style="margin-top:0">Update</h2><div class="grid">
      <label>Status<select name="status">${Object.entries(STATUS).map(([k, v]) => `<option value="${k}"${k === o.status ? ' selected' : ''}>${esc(statusOf(o, k) || v)}</option>`).join('')}</select></label>
      ${job ? jobFields(o) : ''}${shipping(o) ? `<label>Tracking number<input type="text" name="tracking" value="${esc(o.tracking || '')}"></label>` : ''}
      <label style="grid-column:1/-1">Shop notes (only you see these)<textarea name="shopnote">${esc(o.shopnote || '')}</textarea></label></div>
      <div class="row" style="margin-top:12px"><button>Save</button><span class="muted">Tick "Cut" on each part above, then save. When every part is cut, the status moves on by itself.</span></div></form>
    ${tell ? mailHtml : ''}
    ${!tell ? '' : `<div class="card noprint"><h2 style="margin-top:0">Email the customer</h2><p class="sub">Opens a ready-written email in your mail app. Edit it before sending.</p><div class="row">${(job ? templates.slice(0, 2) : templates).map(([l, h]) => `<a class="btn light" href="${esc(h)}">${esc(l)}</a>`).join('')}</div></div>`}
    ${o.log.length ? `<div class="card"><h2 style="margin-top:0">History</h2>${o.log.slice().reverse().map((x) => `<div class="mono muted">${esc(x.at.slice(0, 16).replace('T', ' '))} UTC · ${esc(x.text)}</div>`).join('')}</div>` : ''}`, 'orders');
}

// ---------- a job's page: the parts of it a paid order doesn't have ----------
function jobCards(o) {
  if (!emailed(o)) return '';
  const c = customer(o), ship = shipping(o);
  return `<div class="card"><h2 style="margin-top:0">Customer</h2><dl class="kv">${c.name ? `<dt>Name</dt><dd>${esc(c.name)}</dd>` : ''}<dt>Email</dt><dd><a href="mailto:${esc(c.email)}">${esc(c.email)}</a></dd><dt>Getting it</dt><dd>${ship ? `Shipping. Weighs about ${Math.max(1, Math.ceil(o.weightLb || 0))} lb. Buy the label with your carrier, then put its tracking number below and set the status to Shipped.` : 'Pickup, 30 Crispell Lane, New Paltz'}</dd></dl></div>`;
}
const jobFields = (o) => `<label>Job name<input type="text" name="jobname" maxlength="80" value="${esc(o.job.name)}"></label>
      <label>Customer email (blank for no emails)<input type="text" inputmode="email" name="jobemail" maxlength="200" value="${esc(jobEmail(o))}"></label>
      <label>Customer name for emails<input type="text" name="jobperson" maxlength="80" value="${esc(customer(o).name || '')}"></label>
      <label>Getting it<select name="jobway"><option value="pickup">Pickup</option><option value="ship"${shipping(o) ? ' selected' : ''}>Shipping</option></select></label>`;
function partForm(o, l, i, locked) {
  if (locked.includes(i)) return '<p class="muted noprint">In a cut file that was already downloaded.</p>';
  const head = `<form method="post" action="/admin/job/${o.ref}/part" class="row noprint"`, id = `<input type="hidden" name="i" value="${i}">`;
  return `<div class="row noprint" style="margin-top:12px">${head}>${id}<label class="row" style="font-size:14px;color:#0f1316">Quantity <input type="text" inputmode="numeric" name="qty" value="${esc(l.item.qty)}" style="width:80px"></label><button class="light">Change</button></form>
      ${head} onsubmit="return confirm('Take this part out of the job?${o.lines.length === 1 ? ' It’s the only one, so the job will be cancelled.' : ''}')">${id}<input type="hidden" name="remove" value="1"><button class="light" style="color:#8a2b1d;border-color:#e3b9b2">Take it out</button></form></div>`;
}
// Which of an order's lines are in a cut file that was already downloaded.
const lockedLines = async (env, o) => (await loadLocks(env)).flatMap((k) => k.entries.filter((x) => x.ref === o.ref).map((x) => x.i));
// Returns what couldn't be saved, or ''.
function saveJobFields(form, o) {
  if (!isJob(o) || !form.has('jobname')) return '';
  const word = (k, n) => String(form.get(k) || '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, n), name = word('jobname', 80), email = word('jobemail', 200), was = jobEmail(o);
  if (name) o.job.name = name;
  if (email && !isEmail(email)) return 'Saved, except the email address: it doesn’t look right.';
  o.paid = { ...(o.paid || { amount: 0 }), customer: email ? { name: word('jobperson', 80), email } : null };
  o.delivery = email && form.get('jobway') === 'ship' ? { id: 'ups', label: 'Shipping' } : { id: 'pickup', label: 'Pickup' };
  if (email !== was) o.log.push({ at: new Date().toISOString(), text: email ? `Customer email: ${email}` : 'Customer email taken off: no more emails' });
  return '';
}
async function saveOrderForm(request, env, o) {
  const form = await request.formData();
  const before = o.status, trouble = saveJobFields(form, o);
  o.lines.forEach((l, i) => {
    const want = form.get(`cut${i}`) === 'on';
    if (want && !l.cut) { l.cut = new Date().toISOString(); delete l.recut; o.log.push({ at: l.cut, text: `Part ${i + 1} marked cut` }); }
    if (!want && l.cut) { delete l.cut; o.log.push({ at: new Date().toISOString(), text: `Part ${i + 1} marked not cut` }); }
  });
  const st = String(form.get('status') || o.status);
  if (STATUS[st] && st !== before) { o.status = st; delete o.delivered; o.log.push({ at: new Date().toISOString(), text: `Status: ${statusOf(o)}` }); }
  else advance(o);
  if (form.has('tracking')) { const t = String(form.get('tracking')).trim().slice(0, 300); if (t !== (o.tracking || '')) { o.tracking = t; if (t) o.log.push({ at: new Date().toISOString(), text: `Tracking: ${t}` }); } }
  o.shopnote = String(form.get('shopnote') || '').slice(0, 4000);
  await saveOrder(env, o);
  if (o.rush && o.status !== before) await countRush(env, o);   // a cancelled rush order gives its spot back
  return trouble;
}

// ---------- weekly batch ----------
const groupKey = (it) => `${it.material}~${it.thickness}~${it.process || 'router'}${it.wide ? '~5x5' : ''}`;   // wide: birch parts that need a 5' x 5' sheet
// Each entry is one order line: label, and qty, the pieces to cut (only the ones still to recut, when a recut didn't
// fit last time). A drawing with several separate parts in it is nested part by part (Matt, 2026-12-24), and each part's
// label gets a letter: 1A2F-1a. pieces: { letter: how many }, when only some of those are still to recut. together: keep the
// drawing in one block, as the customer laid it out (line.together, set on the batch page).
const entryOf = (o, l, i, was) => {
  const x = was || { qty: (l.recut && l.recut.qty) || l.item.qty, pieces: l.recut && l.recut.pieces, together: l.together };
  return { o, l, i, qty: x.qty, ...(x.pieces ? { pieces: x.pieces } : {}), ...(x.together ? { together: true } : {}), label: `${o.number.slice(-4)}-${i + 1}` };
};
async function openGroups(env, statuses = ['new'], all = null) {
  const orders = (all || await listOrders(env)).filter((o) => statuses.includes(o.status));
  const groups = new Map();
  for (const o of orders) o.lines.forEach((l, i) => {
    if (l.cut) return;
    if (MATERIALS[l.item.material] && MATERIALS[l.item.material].sign) return;   // sign blanks: their own list (signList)
    const k = groupKey(l.item);
    if (!groups.has(k)) groups.set(k, { key: k, item: l.item, entries: [] });
    groups.get(k).entries.push(entryOf(o, l, i));
  });
  return [...groups.values()].sort((a, b) => a.key.localeCompare(b.key));
}
// ---------- batch locks and recuts ----------
// A group's layout is locked the first time one of its DXFs is downloaded (Matt, 2026-12-13): the parts and the
// offcuts it was laid out with are saved, so the cut file, the recut files and Mark all cut all see the same sheets,
// and parts paid for after that wait for the next batch. R2 batch/locks/<group key>.json:
//   { schema, key, item, at, entries: [{ ref, i, qty, pieces, together }], offcuts: [inventory pieces as they were], plan, recuts: [round] }
//   plan: where every part goes (nest.js), so a locked layout never changes, even when the nesting does. A lock without one
//   is from before 2026-12-24 and keeps the older rectangle layout it was cut with.
//   round: { at, sheet (index), reason ('flaw' or 'cut'), items: [{ label, n }] }: copies to cut again, nested into
//   what's left of that sheet where it sits (nest.js recutSheet). Rounds replay in order.
const LOCKS = 'batch/locks/';
const WHY = { flaw: 'material flaw', cut: 'cut went wrong' };
const lockPath = (key) => `${LOCKS}${encodeURIComponent(key)}.json`;
async function loadLocks(env) {
  const keys = [];
  let cursor;
  do {
    const page = await env.FILES.list({ prefix: LOCKS, cursor });
    for (const o of page.objects) keys.push(o.key);
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return (await Promise.all(keys.map(async (k) => { const f = await env.FILES.get(k); return f ? f.json() : null; }))).filter(Boolean);
}
const saveLock = (env, lock) => env.FILES.put(lockPath(lock.key), JSON.stringify(lock));
const dropLock = (env, key) => env.FILES.delete(lockPath(key));
// The weekly batch: open parts grouped as usual, except that a locked group is what it was locked with. g.lock is the
// lock; g.waiting, the open parts that came in after it (they go in the next batch).
async function batchGroups(env) {
  const [orders, locks] = await Promise.all([listOrders(env), loadLocks(env)]);
  const byRef = new Map(orders.map((o) => [o.ref, o]));
  const out = new Map((await openGroups(env, ['new'], orders)).map((g) => [g.key, g]));
  for (const lock of locks) {
    const entries = lock.entries.map((x) => { const o = byRef.get(x.ref), l = o && o.lines[x.i]; return l ? entryOf(o, l, x.i, x) : null; }).filter(Boolean);
    const inLock = new Set(lock.entries.map((x) => `${x.ref}:${x.i}`)), open = out.get(lock.key);
    out.set(lock.key, { key: lock.key, item: lock.item, entries, lock, waiting: open ? open.entries.filter((e) => !inLock.has(`${e.o.ref}:${e.i}`)) : [] });
  }
  return [...out.values()].sort((a, b) => a.key.localeCompare(b.key));
}
// Locking a group is when its orders go into process: each is marked, and its customer emailed once (Matt, 2026-12-23).
async function ensureLock(env, g, inv, site) {
  if (g.lock) return g.lock;
  const { lay, sh } = await groupLayout(env, g, inv);
  g.lock = { schema: 'hvcnc-batch/1', key: g.key, item: g.item, at: new Date().toISOString(), entries: g.entries.map(({ o, i, qty, pieces, together }) => ({ ref: o.ref, i, qty, pieces, together })), offcuts: available(inv, g.item.material, g.item.thickness), plan: lay.plan, margin: sh.margin, recuts: [] };
  g.waiting = [];
  await saveLock(env, g.lock);
  const orders = [...new Map(g.entries.map((e) => [e.o.ref, e.o])).values()].filter((o) => !o.batched);
  await Promise.all(orders.map(async (o) => {
    o.batched = g.lock.at;
    o.log.push({ at: g.lock.at, text: `In process: in the weekly batch (${groupTitle(g.item)})` });
    await saveOrder(env, o);
    await mailCustomer(env, o, 'cutting', site);
  }));
  return g.lock;
}
// One recut as its own sheet, for its DXF and picture: the copies to cut, and on DONE_NOCUT what was cut before it.
// When the sheet had been kept whole, it also carries what's left now (and any new trim cuts or blanks to cut).
function recutView(s, res, round, n) {
  const prev = s.recut.slice(0, s.recut.length - res.placed.length);
  return {
    W: s.W, H: s.H, offcut: s.offcut, outline: s.outline, cutouts: s.cutouts, grainX: s.grainX,
    title: `recut ${n} (${WHY[round.reason] || round.reason}) on sheet ${round.sheet + 1}`,
    placed: res.placed, done: [...s.placed, ...prev], doneLines: res.before.trims,
    doneRects: [...res.before.keep, ...res.before.blanks.map((b) => ({ x: b.x, y: b.y, w: b.size, h: b.size }))],
    trims: res.fresh ? s.trims : [], keep: res.fresh ? s.keep : [], blanks: res.fresh ? s.blanks : [], remnant: res.fresh ? s.remnant : null,
  };
}
// Router and laser groups cut from matching offcuts first, then full sheets, and end each sheet with square-off cuts
// that leave keepable pieces (or keep the rest whole). inv is the offcut inventory (loadInventory). Laser groups
// (Matt, 2026-12-14) nest on 1000 x 800 mm sheets: offcuts cut down to that size or smaller (offcuts.js laserFit), then
// blanks cut from full sheets (nest.js stockCuts, kept as lay.stockCuts).
const OFFCUT_TOP_SINCE = '2026-12-21T12:38:45Z';   // when offcuts started filling from the upper left (nest.js)
async function groupLayout(env, g, inv, { quick = false } = {}) {
  const sh = sheetFor(g.item.material, g.item.thickness, g.item.process || 'router', !!g.item.wide), older = !!(g.lock && !g.lock.plan);
  const parts = [], missing = [];
  for (const e of g.entries) {
    const it = e.l.item, second = !sh.laser && e.l.plan && e.l.plan.secondBit ? e.l.plan.secondBit : 0;
    const add = (geo, label, qty) => {
      // Small router parts are held with tabs. (The older layout also gave them SHOP.tabExtra of room; now every part is
      // one spacing apart, so tabs on neighbors line up across the gap.)
      const own = geo.own || geo, tabs = !sh.laser && Math.max(own.w, own.h) < SHOP.tabsUnder;
      parts.push({ label, line: e.label, w: geo.w, h: geo.h, contours: geo.contours, qty, gap: tabs && older ? SHOP.tabExtra : 0, tabs, second, grain: older ? olderGrain(g.item.material, own) : needsGrain(g.item.material, own), tight: !!it.tight, work: it.profile ? `${profileName(it.profile).replace('″', '"')}${it.profileIn ? ', cutouts too' : ', outside edge only'}` : '' });
    };
    const apart = older ? null : await piecesIn2(env, it).catch(() => null);
    e.apart = apart && apart.map((p) => ({ letter: p.letter, n: e.pieces ? e.pieces[p.letter] || 0 : p.n * e.qty })).filter((p) => p.n);
    if (apart && (!e.together || e.pieces)) { for (const p of apart) { const x = e.apart.find((q) => q.letter === p.letter); if (x) add(p, `${e.label}${p.letter}`, x.n); } continue; }
    const geo = await itemGeometry(it, fileText(env)).catch(() => null);
    if (geo) add(geo, e.label, e.qty); else missing.push(e.label);
  }
  if (!sh.laser) sh.spacing = spacingFor(sh, parts, g.item.material, g.item.thickness);
  // A locked group keeps the margin it was laid out with.
  sh.margin = g.lock ? g.lock.margin || sh.margin : marginFor(sh, parts);
  const mat = g.item.material, fitOpts = { bit: sh.cutBit, keep: keeper(mat), side: offcutMin(mat).side };
  const base = inv ? { offcuts: g.lock ? g.lock.offcuts : available(inv, mat, g.item.thickness), keep: keeper(mat), blanks: blankSizes(mat), keepWhole: KEEP_WHOLE } : null;
  const opts = !base ? {} : sh.laser
    ? { ...base, bit: 0, tabGap: sh.spacing, fit: (o) => laserFit(o, sh.bed, fitOpts), fresh: { grainX: sh.freshGrainX }, landscape: true, trimExt: 0 }
    : { ...base, bit: sh.bit, tabGap: SHOP.tabExtra };
  // A group locked (DXF downloaded) before offcuts filled from the top keeps the layout it was downloaded with.
  if (g.lock && g.lock.at < OFFCUT_TOP_SINCE) opts.offcutTop = false;
  const size = [sh.W, sh.H, sh.spacing, sh.margin];
  const lay = older ? layout(parts, ...size, undefined, opts) : g.lock ? fromPlan(g.lock.plan, parts, ...size, opts) : await nestSaved(env, g.key, parts, size, opts, quick);
  lay.zones = !sh.laser;
  if (sh.laser) lay.stockCuts = stockCuts(lay, sh, fitOpts);
  // Recuts, in order, each into what's left of its sheet.
  const rounds = ((g.lock && g.lock.recuts) || []).map((r, k) => {
    const ps = r.items.map((x) => { const q = parts.find((y) => y.label === x.label); return q && { ...q, qty: x.n }; }).filter(Boolean);
    const s = lay.sheets[r.sheet];
    if (!s) return { ...r, placed: [], missed: ps.flatMap((q) => Array.from({ length: q.qty }, () => ({ part: q }))), view: null };
    const res = recutSheet(s, ps, sh.spacing, sh.margin, opts);
    return { ...r, placed: res.placed, missed: res.missed, view: recutView(s, res, r, k + 1) };
  });
  return { lay, missing, sh, rounds, parts };
}
const piecesIn2 = async (env, it) => { if (it.kind !== 'file') return null; const t = await fileText(env)(it.fileId); return t ? piecesIn(it, t) : null; };
// Parts that must run with the grain (Matt, 2026-12-24): plywood longer than 12" and more than 2.5 times as long as wide. In
// 18 and 24 mm the difference in strength is 15% or less, so anything else turns to whatever nests best. Solid wood (the
// pine boards) keeps the older rule, more than twice as long as wide: across the grain it breaks.
function needsGrain(material, { w, h }) {
  const mat = MATERIALS[material], long = Math.max(w, h), wide = Math.min(w, h);
  return mat.grain ? long > 2 * wide : /plywood/i.test(mat.name) && long > 12 && long > 2.5 * wide;
}
const olderGrain = (material, { w, h }) => (MATERIALS[material].grain || /plywood/i.test(MATERIALS[material].name)) && Math.max(w, h) > 2 * Math.min(w, h);
// Nesting takes a second or two, so each group's layouts are kept in R2 (batch/plans/<group key>.json, the last few) under a
// fingerprint of everything they depend on: the parts, the offcuts, the sheet, and the nesting's own settings.
// quick: a short search for the stock count, which only needs the number of sheets; it isn't kept.
async function nestSaved(env, key, parts, size, opts, quick) {
  const off = (opts.offcuts || []).map((o) => [o.id, o.xIn, o.yIn, o.cutouts || 0, o.grain]);
  const text = JSON.stringify([NEST, size, opts.bit, opts.keepWhole, opts.blanks, opts.fresh, !!opts.fit, opts.trimExt, off, parts.map((p) => [p.label, p.qty, p.w, p.h, !!p.grain, p.contours])]);
  const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 32);
  const path = `batch/plans/${encodeURIComponent(key)}.json`, f = await env.FILES.get(path), list = (f && (await f.json().catch(() => null)) || {}).plans || [];
  const hit = list.find((x) => x.hash === hash);
  if (hit) return fromPlan(hit.plan, parts, ...size, opts);
  const lay = nest(parts, ...size, quick ? { ...opts, effort: NEST.effort / 10 } : opts);
  if (!quick) await env.FILES.put(path, JSON.stringify({ schema: 'hvcnc-plans/1', plans: [{ hash, at: new Date().toISOString(), plan: lay.plan }, ...list].slice(0, 4) }));
  return lay;
}
// ---------- sheet stock ----------
// What a group takes from stock: the full sheets its layout uses (offcuts go first, so those aren't counted). For a
// laser group, the full sheets its blanks are cut from (Matt, 2026-12-14: what's left of each goes back as an offcut).
const stockKey = (it) => `${it.material}/${it.thickness}${it.wide ? '/5x5' : ''}`;   // wide parts come off the 5' x 5' count
function sheetsUsed(g, lay) {
  if ((g.item.process || 'router') === 'laser') return (lay.stockCuts || []).length;
  return lay.sheets.filter((x) => !x.offcut).length;
}
// The rectangles a stock offcut can still give: the whole piece, or for a shaped one (the rest of a sheet) every
// biggest rectangle that fits in it, whichever side its missing corners are on.
const offcutRects = (o) => pieceRects(o).map((r) => [r.w, r.h]).filter(([w, h]) => w >= 3 && h >= 3);
// Work out what's free for every tracked material and thickness: open orders (paid and waiting to cut, or on hold) are
// laid out the way the weekly batch will cut them, offcuts first. Saves stock.avail, which the quote page reads.
export async function recomputeStock(env) {
  if (!env.FILES) return null;
  await usePricing(env, true);
  const st = await loadStock(env, true);
  if (!Object.keys(st.counts || {}).length) return st;   // nothing tracked: nothing to work out
  const inv = await loadInventory(env);
  const groups = await openGroups(env, ['new', 'hold']);
  const need = {}, usedOffcuts = new Set();
  for (const g of groups) {
    const k = stockKey(g.item);
    if (!MATERIALS[g.item.material] || !MATERIALS[g.item.material].thicknesses[g.item.thickness]) continue;
    const { lay } = await groupLayout(env, g, inv, { quick: true });
    lay.sheets.forEach((x) => { if (x.offcut) usedOffcuts.add(x.offcut); });
    need[k] = (need[k] || 0) + sheetsUsed(g, lay);
  }
  const avail = {};
  for (const [k, count] of Object.entries(st.counts || {})) {
    const [mk, tk, five] = k.split('/');
    const free = quarter((+count || 0) - (need[k] || 0));
    const offcuts = five ? [] : available(inv, mk, tk).filter((o) => !usedOffcuts.has(o.id)).flatMap(offcutRects).map(([w, h]) => [Math.round(w * 8) / 8, Math.round(h * 8) / 8]);
    avail[k] = { free, reserved: quarter(need[k] || 0), offcuts };
  }
  const next = await saveStock(env, { ...st, avail, need: Object.fromEntries(Object.entries(need).map(([k, v]) => [k, quarter(v)])) });
  await usePricing(env, true);
  return next;
}
// Recompute without letting a problem stop the page that triggered it.
export const refreshStock = (env) => recomputeStock(env).catch((e) => console.log('stock', e && e.message));

async function stockPage(env, msg = '') {
  const st = await loadStock(env, true);
  const inv = await loadInventory(env);
  const need = st.need || {};
  const rows = Object.entries(MATERIALS).filter(([, m]) => !m.deleted).map(([mk, m]) => Object.entries(m.thicknesses).flatMap(([tk, th]) => (th.wide ? [[tk, th], [tk, th, true]] : [[tk, th]])).map(([tk, th, five]) => {
    const k = `${mk}/${tk}${five ? '/5x5' : ''}`, tracked = k in (st.counts || {}), a = (st.avail || {})[k] || {};
    const offs = five ? [] : available(inv, mk, tk), offArea = offs.reduce((t, o) => t + offcutArea(o), 0) / 144;
    const free = tracked ? a.free ?? st.counts[k] : null;
    const out = tracked && free <= 0.001 && !(a.offcuts || []).some(([w, h]) => Math.min(w, h) >= 6);
    const state = five && (!tracked || free <= 0.001) ? '<span class="pill s-hold">Ordered in</span><div class="muted">Parts over 47.5″ wide show 2–3 weeks</div>' : !tracked ? '<span class="muted">Not tracked: always in stock</span>' : out ? `<span class="pill s-cancelled">Out of stock</span><div class="muted">${st.mode === 'block' ? 'Can’t be ordered' : 'Orders show 2–3 weeks'}</div>` : free <= 0.001 ? '<span class="pill s-hold">Offcuts only</span><div class="muted">Parts that fit a free offcut</div>' : free < 1 ? '<span class="pill s-hold">Low</span>' : '<span class="pill s-ready">In stock</span>';
    return `<tr class="${!shown(m) || th.hidden ? 'off' : ''}"><td><b>${esc(m.name)}</b><div>${esc(th.label)}</div><div class="muted">${five ? `<b>5′ × 5′ sheets</b>, for parts over 47.5″ wide` : `${stockSize(th)}s`}${!five && th.laserSheet ? ` (laser: ${th.laserSheet[0] / 12}′ × ${th.laserSheet[1] / 12}′)` : ''}${th.hidden || !shown(m) ? ' · hidden on the quote page' : ''}</div></td>
      <td><input type="text" inputmode="decimal" name="c:${esc(k)}" value="${tracked ? esc(st.counts[k]) : ''}" placeholder="not tracked" style="width:110px;text-align:right"></td>
      <td><span class="row" style="flex-wrap:nowrap">+ <input type="text" inputmode="decimal" name="r:${esc(k)}" value="" placeholder="0" style="width:70px;text-align:right"></span></td>
      <td class="mono">${need[k] ? `${need[k]} sheet${need[k] === 1 ? '' : 's'}` : '—'}</td>
      <td class="mono">${tracked ? `<b>${free}</b>` : '—'}</td>
      <td class="mono">${offs.length ? `${offs.length} (${offArea.toFixed(1)} sq ft)<div><a href="/admin/offcuts">See them</a></div>` : '—'}</td>
      <td>${state}</td></tr>`;
  }).join('')).join('');
  const logRows = (st.log || []).slice(0, 30).map((l) => `<tr><td class="mono">${esc((l.at || '').slice(0, 10))}</td><td>${esc(stockName(l.key))}</td><td class="mono">${esc(l.from ?? 'not tracked')} → ${esc(l.to ?? 'not tracked')}</td><td>${esc(l.why || '')}</td></tr>`).join('');
  return shell('Stock', `${msg ? `<div class="card" style="background:#e3f5e8;border-color:#bfe3c9">${esc(msg)}</div>` : ''}<style>.off{opacity:.55}td input{font:inherit}</style>
    <h1>Sheet stock</h1>
    <p class="sub">Type how many full sheets you have of each material you want to track, and use <b>Received</b> to add sheets when an order of stock comes in. Leave a box blank to stop tracking it (it then never shows out of stock). Paid orders that haven't been cut, and orders on hold, are laid out the way the weekly batch will cut them, offcuts first, and the full sheets they need are held for them. <b>Mark all cut</b> on the weekly batch takes the full sheets it used off the shelf. Laser groups cut their 1000 × 800 mm sheets from offcuts first, then from full sheets: each full sheet they start counts as one, and what's left of it goes back as an offcut. When nothing is free and no offcut fits a part, the quote page shows it out of stock.</p>
    <form method="post" action="/admin/stock">
      <div class="card row" style="justify-content:space-between"><label style="display:flex;gap:10px;align-items:center;color:#0f1316;font-size:15px">When something runs out
        <select name="mode" style="width:auto"><option value="order"${st.mode !== 'block' ? ' selected' : ''}>Still take orders, with the ordered-in lead time (2–3 weeks)</option><option value="block"${st.mode === 'block' ? ' selected' : ''}>Show it out of stock: it can't be ordered</option></select></label>
        <button>Save stock</button></div>
      <table><tr><th>Material</th><th>Full sheets on the shelf</th><th>Received</th><th>Open orders need</th><th>Free</th><th>Offcuts</th><th>Quote page</th></tr>${rows}</table>
      <div class="row" style="margin-top:14px"><button>Save stock</button><span class="muted">Free = on the shelf minus what open orders need. Updated after every paid order, batch, and offcut change.</span></div>
    </form>
    ${logRows ? `<h2>Recent changes</h2><table><tr><th>When</th><th>Material</th><th>Sheets</th><th>Why</th></tr>${logRows}</table>` : ''}`, 'stock');
}
const stockName = (k) => { const [mk, tk, five] = String(k || '').split('/'); const m = MATERIALS[mk]; return m && m.thicknesses[tk] ? `${sizeName(mk, tk)} ${m.short}${five ? ', 5′ × 5′' : ''}` : k; };
async function saveStockForm(request, env) {
  const form = await request.formData();
  const st = await loadStock(env, true);
  const counts = { ...(st.counts || {}) }, log = [...(st.log || [])], at = new Date().toISOString(), errs = [];
  let n = 0;
  const mode = form.get('mode') === 'block' ? 'block' : 'order';
  if (mode !== (st.mode || 'order')) { n++; log.unshift({ at, key: 'mode', from: st.mode || 'order', to: mode, why: 'when something runs out' }); }
  for (const [mk, m] of Object.entries(MATERIALS)) for (const [t0, th] of Object.entries(m.thicknesses)) for (const k of th.wide ? [`${mk}/${t0}`, `${mk}/${t0}/5x5`] : [`${mk}/${t0}`]) {
    if (!form.has(`c:${k}`)) continue;
    const raw = String(form.get(`c:${k}`) || '').trim(), rec = String(form.get(`r:${k}`) || '').trim();
    const before = k in counts ? counts[k] : null;
    let v = raw === '' ? null : Number(raw);
    if (v !== null && !(v >= 0 && v < 10000)) { errs.push(`${stockName(k)}: sheets must be a number, 0 or more.`); continue; }
    if (rec) {
      const add = Number(rec);
      if (!(add > 0 && add < 10000)) { errs.push(`${stockName(k)}: received must be a number of sheets.`); continue; }
      v = quarter((v ?? 0) + add);
    }
    if (v !== null) v = quarter(v);
    if (v === before) continue;
    if (v === null) delete counts[k]; else counts[k] = v;
    log.unshift({ at, key: k, from: before, to: v, why: rec ? `received ${rec} sheet${+rec === 1 ? '' : 's'}` : 'set by hand' });
    n++;
  }
  if (errs.length) return `Nothing saved. ${errs.join(' ')}`;
  if (!n) return 'Nothing changed.';
  await saveStock(env, { ...st, mode, counts, log });
  await recomputeStock(env);
  return `Saved ${n} change${n > 1 ? 's' : ''}. The quote page uses them now.`;
}

// What each layer means, written beside the sheet in the DXF. In mm, like the DXF (Matt, 2026-12-27).
const sz = (v) => mmText(v, 1);
function batchNotes(it, lay, sh, only = 0) {
  const sheets = only ? [lay.sheets[only - 1]] : lay.sheets;
  const mat = MATERIALS[it.material], th = mat.thicknesses[it.thickness], thick = actualThickness(it.material, it.thickness), t = `${mmText(thick)} mm`;
  const layers = new Set();
  for (const s of sheets) for (const c of s.placed) for (const k of c.part.contours) layers.add(k.layer);
  const tabbed = [...new Set(sheets.flatMap((s) => s.placed.filter((c) => c.part.tabs).map((c) => c.part.label)))];
  const n = [
    `${sizeLabel(it.material, it.thickness)} ${mat.name}, ${t} thick${th.measured ? ' (measured)' : ''}. Units: mm.`,
    ...(sh.laser ? laserSheetNote(lay, only ? sheets[0] : null) : only && sheets[0].offcut ? [`Offcut ${sheets[0].offcut}: ${sz(sheets[0].W)} (X) x ${sz(sheets[0].H)} mm (Y). Origin 0,0 at its bottom left corner. Parts start at its upper left corner.`] : [`Sheet ${sz(lay.W)} (X) x ${sz(lay.H)} mm (Y). Origin 0,0 at the bottom left corner of the sheet.`]),
    sh.laser ? `Laser: drawn true size. Set kerf offset (about ${/\(([^)]*)\)/.exec(LASER.kerf)[1]}) in the laser software.`
      : `Router: ${fmtBit(sh.plan.bit).replace('\u00a0', ' ').replace('″', '"')} bit, ${sh.plan.passes} pass${sh.plan.passes === 1 ? "" : "es"} through. Parts ${sz(sh.spacing)} mm apart${lay.shapes ? ', fitted together by shape' : ` (${sz(SHOP.tabExtra)} mm around tabbed parts)`}.`,
    '',
    `CUT_OUTSIDE: cut through ${t}, outside the line.${tabbed.length ? ` Add tabs to ${tabbed.join(', ')} (under ${sz(SHOP.tabsUnder)} mm).` : ''}`,
  ];
  if (layers.has('CUT_INSIDE')) n.push(`CUT_INSIDE: cut through ${t}, inside the line (holes and cutouts).`);
  for (const l of [...layers].filter((x) => x.startsWith('POCKET_')).sort()) n.push(`${l}: pocket ${l.slice(7).replace('mm', ' mm')} deep${l === pocketLayer(thick) ? ', all the way through' : ''}.`);
  for (const l of [...layers].filter((x) => x.startsWith('VCARVE_')).sort()) n.push(`${l}: V-carve, no deeper than ${l.slice(11).replace('mm', ' mm')}.`);
  for (const a of [...layers].filter((x) => x.startsWith('BEVEL_')).map((x) => +x.slice(6)).sort()) if (bevelClear(`b${a}`)) n.push(`BEVEL_${a}: ${2 * a} degree edge cutting bit, ${t} deep, after the ${sz(bevelClear(`b${a}`))} mm strip beside the line is pocketed all the way through (${pocketLayer(thick)}). The line is the edge of the bottom face; the slope runs up into the part.`);
    else n.push(`BEVEL_${a}: ${2 * a} degree V bit, tip on the line, ${t} deep. The line is the edge of the bottom face; the slope runs up into the part.`);
  if (layers.has('ENGRAVE')) n.push(sh.laser ? 'ENGRAVE: score on the line.' : 'ENGRAVE: engrave on the line, shallow.');
  const second = [...new Set(sheets.flatMap((s) => s.placed.filter((c) => c.part.second).map((c) => `${c.part.label} (${fmtBit(c.part.second).replace('″', '"')}${c.part.tight ? ', customer asked for tight corners' : ''})`)))];
  if (!sh.laser) n.push(`Inside corners: the ${fmtBit(sh.plan.bit).replace('″', '"')} bit's own radius unless listed below.`);
  if (second.length) n.push(`Second, smaller bit for holes narrower than the main bit, or tight corners: ${second.join(', ')}. Tightest corner: ${sz(minCorner(th))} mm radius.`);
  const work = [...new Set(sheets.flatMap((s) => s.placed.filter((c) => c.part.work).map((c) => `${c.part.label} (${c.part.work})`)))];
  if (work.length) n.push(`EDGE WORK after cutting: ${work.join('; ')}.`);
  const grain = [...new Set(sheets.flatMap((s) => s.placed.filter((c) => c.part.grain).map((c) => c.part.label)))];
  const across = sheets.map((s, i) => (s.grainX ? (only || i + 1) : 0)).filter(Boolean);
  if (grain.length) n.push(`Grain runs along ${across.length === sheets.length ? 'X' : `Y${across.length ? ` (along X on sheet ${across.join(', ')})` : ''}`}. Kept lengthwise with the grain (${!lay.shapes || mat.grain ? 'over 2:1' : 'over 305 mm long and 2.5:1'}): ${grain.join(', ')}.`);
  if (sheets.some((s) => s.placed.some((c) => c.part.line && c.part.line !== c.part.label))) n.push('Labels ending in a letter (1A2F-1a) are the separate parts of one drawing. Parts with the same label are the same.');
  if (!sh.laser) n.push(`Vacuum: ${(only ? [only] : lay.sheets.map((_, i) => i + 1)).map((k) => `sheet ${k} uses zones 1-${zonesUsed(lay.sheets[k - 1])}`).join(', ')} (of ${ZONES.count}, zone 1 at the origin).`);
  if (sheets.some((s) => s.offcut)) n.push(`Offcuts used first: ${sheets.filter((s) => s.offcut).map((s) => `${s.offcut} (${sz(s.W)} x ${sz(s.H)} mm)`).join(', ')}. Their outline is on SHEET_OFFCUT_<id>.`);
  const nb = sheets.flatMap((s) => s.blanks || []);
  if (nb.length) n.push(`CUT_BLANK: ${nb.length} square blank${nb.length > 1 ? 's' : ''} from the waste (${[...new Set(nb.map((b) => b.size))].map((z) => `${nb.filter((b) => b.size === z).length} x ${sz(z)} mm`).join(', ')}). Cut through, outside the line, after the parts${sh.laser ? '' : `; tabs on blanks under ${sz(SHOP.tabsUnder)} mm`}. They go into Offcuts.`);
  if (sheets.some((s) => s.trims && s.trims.length)) n.push(`TRIM: square-off cuts, cut last, on the line, ${sh.laser ? 'all the way through' : 'down to the onion skin'}. OFFCUT_NEW: the pieces to keep. Print their labels after Mark all cut.`);
  if (sheets.some((s) => s.remnant)) n.push(`No square-off cuts on ${only ? 'this sheet' : `sheet ${sheets.map((s, i) => (s.remnant ? i + 1 : 0)).filter(Boolean).join(', ')}`}: more than ${(KEEP_WHOLE.area * 0.00064516).toFixed(2)} sq m is left with a section at least ${sz(KEEP_WHOLE.side)} mm wide, so the rest of the sheet goes back whole. OFFCUT_NEW is its shape; it is stored turned so the bulk of it starts at 0,0.${sheets.some((s) => s.remnant && s.remnant.trims.length) ? ' A short TRIM line cuts off the narrow strip beside the parts, so the rest keeps a real corner at 0,0.' : ''} Print its label after Mark all cut.`);
  n.push('LABELS, SHEET, OFFCUT_NEW, and NOTES: for reference only. Do not cut.');
  return n;
}
const n2 = (v) => +(+v).toFixed(2), mm = (v) => Math.round(v * 25.4);
const frac8 = (v) => fmtFrac(Math.floor(v * 8 + 1e-6) / 8).replace(' ', '\u00a0');
// The sheet line of a laser DXF: where its sheet came from and where 0,0 is.
function laserSheetNote(lay, s) {
  const where = 'Origin 0,0 at the front left corner of the laser bed (1000 x 800 mm), as in LightBurn.';
  if (!s) return [`Laser sheets ${mm(lay.W)} x ${mm(lay.H)} mm or smaller, cut down on the CNC first. ${where}`];
  if (s.offcut) return [`Offcut ${s.offcut}: ${sz(s.W)} (X) x ${sz(s.H)} mm (Y) on the laser${s.fit && s.fit.cut ? ', cut down on the CNC from its 0,0 corner first' : ''}${s.fit && s.fit.turned ? ', turned a quarter turn clockwise' : ''}. Parts start at its upper (back) left corner. ${where}`];
  return [`Laser sheet ${mm(s.W)} x ${mm(s.H)} mm${s.from ? `, blank ${s.from.blank} cut from full sheet ${s.from.sheet}` : ''}. ${where}`];
}
// For a laser group: what to cut down on the CNC before lasering (Matt, 2026-12-14: his 1000 x 800 mm file cuts any
// sheet or offcut down from its 0,0 corner).
function cutDownList(lay, sh) {
  const items = [], name = `${n2(sh.stock[0] / 12)}′ × ${n2(sh.stock[1] / 12)}′`, list = (a) => (a.length > 2 ? `${a[0]}–${a[a.length - 1]}` : a.join(' and '));
  const size = (r) => `${frac8(Math.min(r.w, r.h))}\u00a0× ${frac8(Math.max(r.w, r.h))}${r.cutouts.length ? ', shaped' : ''}`;
  const rest = (rs) => (rs.length ? `What's left goes back as ${rs.length > 1 ? `${rs.length} offcuts` : 'an offcut'}: ${rs.map(size).join(' and ')}.` : 'Nothing worth keeping is left.');
  for (const c of lay.stockCuts || []) {
    const nums = c.blanks.map((i) => i + 1);
    items.push([c.blanks[0], `<li><b>Full ${name} sheet${lay.stockCuts.length > 1 ? ` ${c.n}` : ''}</b>: cut ${c.blanks.length} blank${c.blanks.length > 1 ? 's' : ''} of ${mm(lay.W)}\u00a0× ${mm(lay.H)}\u00a0mm, one at a time from the 0,0 corner, for sheet${nums.length > 1 ? 's' : ''} ${list(nums)}. ${rest(c.rests)}</li>`]);
  }
  lay.sheets.forEach((s, i) => {
    if (!s.fit || !(s.fit.cut || s.fit.turned)) return;
    const f = s.fit, was = `${frac8(f.piece[0])}\u00a0× ${frac8(f.piece[1])}`;
    if (!f.cut) { items.push([i, `<li><b>Offcut ${esc(s.offcut)}</b> (${was}) fits as it is: it goes on the laser turned a quarter turn clockwise, for sheet ${i + 1}.</li>`]); return; }
    items.push([i, `<li><b>Offcut ${esc(s.offcut)}</b> (${was}): cut ${n2(f.cut[0])}″\u00a0× ${n2(f.cut[1])}″ (${mm(f.cut[0])}\u00a0× ${mm(f.cut[1])}\u00a0mm) from its 0,0 corner, for sheet ${i + 1}${f.turned ? '. It goes on the laser turned a quarter turn clockwise' : ''}. ${rest(f.rests)}</li>`]);
  });
  return items.length ? `<div class="cutdown"><b>Cut down on the CNC first</b> (your 1000 × 800 mm file):<ul>${items.sort((a, b) => a[0] - b[0]).map((x) => x[1]).join('')}</ul></div>` : '';
}
// Baltic birch goes by its nominal size in mm in the shop (Matt, 2026-12-27): 9 mm, not 3/8″. His 1/4″ stays 6.35 mm, so it isn't mixed up with
// the 6 mm sheets. The price page still shows customers both. '' for other materials, which keep their names.
const BIRCH_MM = [3, 6, 6.35, 9, 12, 15, 18, 21, 24, 30];
const birchMm = (mk, tk) => {
  if (!/^baltic-birch/.test(mk)) return '';
  const v = parseFloat(tk) * 25.4, near = BIRCH_MM.reduce((a, b) => (Math.abs(b - v) < Math.abs(a - v) ? b : a));
  return `${Math.abs(near - v) <= 0.6 ? near : +v.toFixed(1)}`;
};
const sizeName = (mk, tk) => { const n = birchMm(mk, tk); return n ? `${n} mm` : MATERIALS[mk].thicknesses[tk].label.split(' ')[0]; };
const sizeLabel = (mk, tk) => { const n = birchMm(mk, tk); return n ? `${n} mm` : MATERIALS[mk].thicknesses[tk].label; };
// The thickness in a cut file's name.
const fileMm = (it) => `${birchMm(it.material, it.thickness) || sz(actualThickness(it.material, it.thickness))}mm`;
function groupTitle(it) {
  const mat = MATERIALS[it.material];
  return `${sizeName(it.material, it.thickness)} ${mat.name}${(it.process || 'router') === 'laser' ? ' · laser' : ' · router'}${it.wide ? ' · 5′ × 5′ sheets' : ''}`;
}
const inchD = (n) => `${+n.toFixed(3)}″`;
function sheetSummary(lay, laser) {
  const off = lay.sheets.filter((s) => s.offcut), full = lay.sheets.length - off.length;
  const parts = [];
  if (off.length) parts.push(`${off.length} offcut${off.length > 1 ? 's' : ''} (${off.map((s) => esc(s.offcut)).join(', ')})`);
  const stock = (lay.stockCuts || []).length;
  if (full) parts.push(laser ? `${full} laser sheet${full > 1 ? 's' : ''} of ${mm(lay.W)} × ${mm(lay.H)} mm from ${stock} full sheet${stock > 1 ? 's' : ''}` : `${full} sheet${full > 1 ? 's' : ''} of ${lay.W}″ × ${lay.H}″`);
  const keep = lay.sheets.flatMap((s) => s.keep || []);
  const bl = lay.sheets.flatMap((s) => s.blanks || []);
  if (bl.length) parts.push(`${bl.length} blank${bl.length > 1 ? 's' : ''} from the waste`);
  const rem = lay.sheets.filter((s) => s.remnant);
  if (rem.length) parts.push(`keeps the rest of ${rem.length > 1 ? `${rem.length} sheets` : 'the sheet'} whole (${rem.map((s) => `${(s.remnant.area / 144).toFixed(1)} sq ft`).join(', ')}, shaped)`);
  if (keep.length) parts.push(`leaves ${keep.length} offcut${keep.length > 1 ? 's' : ''} to keep (${keep.map((k) => `${inchD(Math.min(k.w, k.h))} × ${inchD(Math.max(k.w, k.h))}`).join(', ')})`);
  return parts.join(' · ');
}
// Sign blanks (ColorCore, ColorBoard; Matt, 2026-12-16): bought one per sign, so they skip nesting. The batch page lists
// what to order (color, thickness, blank) and each sign's size and drawing; tick them cut on the order page.
async function signList(env) {
  const orders = (await listOrders(env)).filter((o) => o.status === 'new');
  const rows = [];
  for (const o of orders) o.lines.forEach((l, i) => { if (!l.cut && MATERIALS[l.item.material] && MATERIALS[l.item.material].sign) rows.push({ o, l, i, label: `${o.number.slice(-4)}-${i + 1}` }); });
  if (!rows.length) return '';
  const buy = new Map();
  for (const r of rows) { const it = r.l.item, k = `${MATERIALS[it.material].short} ${it.color} · ${MATERIALS[it.material].thicknesses[it.thickness].label} · ${it.blank.replace('x', '″ × ')}″`; buy.set(k, (buy.get(k) || 0) + it.qty); }
  return `<div class="card"><h2 style="margin:0">Sign blanks to order and cut</h2><p class="sub" style="margin:4px 0 8px">One blank per sign, bought for the order. Each DXF has the sign centered on its blank, in millimeters, with 0,0 at the blank's bottom left corner. Cut it, then tick the part cut on its order page.</p>
    <p><b>To order:</b> ${[...buy].map(([k, n]) => `${n} × ${esc(k)}`).join(' · ')}</p>
    <table><tr><th>Label</th><th>Order</th><th>Part</th><th>Qty</th><th>Notes</th><th></th></tr>${rows.map((r) => `<tr><td class="mono"><b>${esc(r.label)}</b></td><td><a href="/admin/order/${r.o.ref}">${esc(r.o.number)}</a><div class="muted">${byLine(r.o)}</div></td><td>${esc(r.l.text)}</td><td class="mono">${esc(r.l.item.qty)}</td><td>${esc(r.l.item.note || '')}</td><td><a class="btn" href="/admin/batch/sign?ref=${encodeURIComponent(r.o.ref)}&amp;i=${r.i}">DXF</a></td></tr>`).join('')}</table></div>`;
}
// One sign's cut file: the design centered on its blank.
async function signDxf(env, ref, i) {
  const o = /^[a-f0-9-]{36}$/.test(ref) ? await getOrder(env, ref) : null, l = o && o.lines[parseInt(i, 10)], it = l && l.item;
  const g = it && MATERIALS[it.material] && MATERIALS[it.material].sign ? await itemGeometry(it, fileText(env)).catch(() => null) : null;
  if (!g) return html(shell('Not found', '<div class="card">There’s no drawing for that sign.</div>', 'batch'), 404);
  const label = `${o.number.slice(-4)}-${parseInt(i, 10) + 1}`, lay = onBlank(g, it.blank, label, it.qty);
  const notes = [`Colors: ${it.color}.`, ...batchNotes(it, lay, sheetFor(it.material, it.thickness, 'router'), 1)];
  return new Response(toDxf(lay, groupTitle(it), notes, 1), { headers: { 'content-type': 'application/dxf', 'content-disposition': `attachment; filename="sign-${label}-${it.material}_mm.dxf"`, 'cache-control': 'no-store' } });
}
// Under an order's number in the batch tables: who it's for, how it leaves, and how long it has waited.
const byLine = (o) => (isJob(o) ? `<b style="color:#0f1316">${esc(whose(o))}</b> · added ${ago(o.created)}` : `${esc(whose(o))} · ${shipping(o) ? 'ship' : 'pickup'} · ${ago(o.created)}`);
async function batchPage(env, msg = '') {
  const groups = await batchGroups(env);
  const signs = await signList(env);
  const inv = await loadInventory(env);
  const legend = `<div class="legend card"><b>Layers in each DXF:</b><br><span><i style="border-color:#c0392b"></i>CUT_OUTSIDE (red)</span><span><i style="border-color:#8e44ad"></i>CUT_INSIDE (magenta)</span><span><i style="border-color:#27ae60"></i>POCKET_… one layer per depth (green)</span><span><i style="border-color:#1d4fd0;border-top-style:dashed"></i>ENGRAVE (blue)</span><span><i style="border-color:#00a5b8"></i>VCARVE_MAX_… (cyan)</span><span><i style="border-color:#d47c17"></i>CUT_BLANK square blanks from the waste (orange)</span><span><i style="border-color:#d4a017;border-top-style:dashed"></i>TRIM square-off cuts (yellow, cut last, to the onion skin; all the way through on the laser)</span><span><i style="border-color:#9aa1a6"></i>SHEET or SHEET_OFFCUT_&lt;id&gt;, OFFCUT_NEW, LABELS, and NOTES (gray, don't cut)</span><span><i style="border-color:#b5bbc0"></i>DONE_NOCUT, in recut files: what was already cut (don't cut)</span>
    <p class="muted" style="margin:8px 0 0">Each sheet is its own DXF, in millimeters (set the VCarve job to mm), with 0,0 at the sheet's bottom left corner. Parts fill a full sheet from the bottom up, so a small batch only needs the vacuum zones nearest the origin. On an offcut they start at its upper left corner and fill down, and what's left is at the bottom. Notes beside the sheet give each layer's depth, the bit, and which parts need tabs. Router and laser groups use matching offcuts first (fewest left over), then full sheets, and each sheet ends with square-off cuts that leave pieces worth keeping, or, when more than ${KEEP_WHOLE.area / 144} sq ft is left with a section at least ${KEEP_WHOLE.side}″ wide, goes back whole as one shaped offcut, stored turned so the bulk of it starts at 0,0. Blanks are cut only from sheets too small to keep whole. Labels like 1A2F-1 are the last four of the order number and the part number; a drawing with several parts in it is nested part by part, 1A2F-1a, 1b and so on. Parts are fitted together by shape, ${Math.round(sheetFor('baltic-birch', '0.709', 'router').spacing * 25.4)} mm apart with an 8 mm bit. Plywood parts longer than 12″ and over 2.5 times as long as wide run with the grain. Downloading a DXF or LightBurn file locks that group's layout and emails its customers that their order is in process (once per order), so parts paid for or added after that wait for the next batch. <b>Mark all cut</b> first asks if anything needs recutting: tap the bad parts and it makes a recut file that nests them into what's left of the sheet, right where it sits. Then it uses up the offcuts and adds the new ones to <a href="/admin/offcuts">Offcuts</a>.</p>
    <p class="muted" style="margin:8px 0 0"><b>Laser groups</b> nest on 1000 × 800 mm sheets, 5 mm in from the edges, with 0,0 at the front left of the bed. Offcuts go first: one that fits goes on as it is, and a bigger one is cut down on the CNC from its 0,0 corner. Then blanks are cut from full sheets, one at a time from the corner. What's left of each piece goes back as an offcut. Each laser sheet also comes as a <b>LightBurn file</b> (mm, bed outline on T1). Its cut settings are low-power placeholders: set each layer from your material library before you run it.</p></div>`;
  const blocks = await Promise.all(groups.map(async (g) => {
    const { lay, missing, sh, rounds, parts } = await groupLayout(env, g, inv);
    const orders = new Set(g.entries.map((e) => e.o.ref)).size;
    const pieces = parts.reduce((t, p) => t + p.qty, 0) || g.entries.reduce((t, e) => t + e.qty, 0);
    const rushed = dueFirst([...g.entries, ...(g.waiting || [])], (e) => e.o).map((e) => e.o).filter(rushOpen);
    const on = (e) => lay.sheets.map((s, i) => (s.placed.some((c) => c.part.line === e.label) ? i + 1 : 0)).filter(Boolean);
    const ordered = MATERIALS[g.item.material].lead === 'order';
    const k = encodeURIComponent(g.key);
    const waiting = g.waiting || [];
    const people = g.lock ? 0 : new Set(g.entries.filter((e) => !e.o.batched && emailed(e.o)).map((e) => e.o.ref)).size;
    const go = people && env.CUSTOMER_MAILER ? ` onclick="return confirm('This starts the batch and emails ${people} customer${people > 1 ? 's' : ''} that their order is in process. Download the cut file?')"` : '';
    const lb = (i, one) => (sh.laser ? `<a class="btn"${go} href="/admin/batch/lbrn2?g=${k}&amp;sheet=${i + 1}">${one ? 'LightBurn file' : `Sheet ${i + 1} LightBurn`}</a>` : '');
    return `<div class="card"><div class="row" style="justify-content:space-between"><div><h2 style="margin:0">${esc(groupTitle(g.item))}${rushed.length ? ` ${rushPill(rushed[0])}` : ''}</h2>
        <p class="sub" style="margin:4px 0 0">${pieces} piece${pieces > 1 ? 's' : ''} from ${orders} order${orders > 1 ? 's' : ''} · ${sheetSummary(lay, sh.laser)}${g.item.wide ? ' · <b>from 5′ × 5′ sheets: check they’re on the shelf</b>' : ordered ? ' · <b>ordered-in material: check it has arrived</b>' : ''}</p></div>
        <div class="row">${lay.sheets.length > 1 ? lay.sheets.map((_, i) => `<a class="btn"${go} href="/admin/batch/dxf?g=${k}&amp;sheet=${i + 1}">Sheet ${i + 1} DXF</a>${lb(i)}`).join('') + `<a class="btn light"${go} href="/admin/batch/dxf?g=${k}">All sheets</a>` : `<a class="btn"${go} href="/admin/batch/dxf?g=${k}&amp;sheet=1">Download DXF</a>${lb(0, true)}`}
        <a class="btn light" href="/admin/batch/finish?g=${k}">Mark all cut…</a></div></div>
      ${waiting.length ? waitingCard(g, waiting, rounds.length) : ''}
      ${g.lock ? `<div class="row muted" style="margin-top:8px">Layout locked ${esc(g.lock.at.slice(0, 16).replace('T', ' '))} UTC, when its DXF was downloaded.
        ${waiting.length && !rounds.length ? '' : `<form method="post" action="/admin/batch/unlock" onsubmit="return confirm('Lay this group out again with every open part? Only do this before cutting it.${rounds.length ? ' Its recuts are dropped too.' : ''}')"><input type="hidden" name="g" value="${esc(g.key)}"><button class="light">Start over</button></form>`}</div>` : ''}
      ${rounds.length ? `<div style="margin-top:8px">${rounds.map((r, i) => recutLine(g, r, i)).join('')}</div>` : ''}
      ${sh.laser ? cutDownList(lay, sh) : ''}
      ${missing.length ? `<p style="color:#8a2b1d">Drawings missing for ${esc(missing.join(', '))}.</p>` : ''}
      ${lay.warnings.map((w) => `<p style="color:#8a2b1d">${esc(w)}</p>`).join('')}
      <div style="margin:12px 0">${layoutSvg(lay)}</div>
      <table><tr><th>Label</th><th>Order</th><th>Part</th><th>Qty</th><th>Notes</th></tr>${g.entries.map((e) => `<tr><td class="mono"><b>${esc(e.label)}</b>${lay.sheets.length > 1 && on(e).length ? `<div class="muted">sheet${on(e).length > 1 ? 's' : ''} ${on(e).join(', ')}</div>` : ''}</td><td><a href="/admin/order/${e.o.ref}">${esc(e.o.number)}</a> ${rushPill(e.o)}<div class="muted">${byLine(e.o)}</div></td><td>${esc(e.l.text)}${apartLine(g, e)}</td><td class="mono">${esc(e.qty)}${e.l.recut && !g.lock ? ` <span class="muted">(recut${e.pieces ? '' : ` of ${esc(e.l.item.qty)}`})</span>` : ''}</td><td>${esc(e.l.item.note || '')}</td></tr>`).join('')}</table></div>`;
  }));
  // Groups with a rush order in them come first, the soonest at the top.
  const soonest = groups.map((g) => dueFirst([...g.entries, ...(g.waiting || [])], (e) => e.o).map((e) => e.o)[0] || {});
  blocks.splice(0, blocks.length, ...dueFirst(blocks.map((b, i) => ({ b, o: soonest[i] })), (x) => x.o).map((x) => x.b));
  return shell('Weekly batch', `${msg ? `<div class="card" style="background:#e3f5e8;border-color:#bfe3c9">${esc(msg)}</div>` : ''}<div class="row" style="justify-content:space-between"><div><h1>Weekly batch</h1><p class="sub">Every part not yet cut, from paid orders and jobs you added, grouped by material, thickness, and machine. Orders on hold are left out.</p></div><a class="btn light noprint" href="/admin#add-job">Add your own parts</a></div>
    ${signs}${groups.length ? legend + blocks.join('') : signs ? '' : '<div class="card">Nothing waiting to be cut.</div>'}`, 'batch');
}
// Under a drawing with several parts in it: what they are, and the button to keep them together or take them apart.
function apartLine(g, e) {
  if (!e.apart || !e.apart.length) return '';
  const n = e.apart.reduce((t, p) => t + p.n, 0), list = e.apart.map((p) => `${p.letter}${p.n > 1 ? ` ×${p.n}` : ''}`).join(', ');
  const button = g.lock || e.pieces ? '' : ` <form method="post" action="/admin/batch/together" style="display:inline"><input type="hidden" name="ref" value="${esc(e.o.ref)}"><input type="hidden" name="i" value="${e.i}"><input type="hidden" name="on" value="${e.together ? 0 : 1}"><button class="light" style="padding:5px 10px;font-size:12px">${e.together ? 'Nest its parts one by one' : 'Keep together'}</button></form>`;
  return `<div class="muted" style="margin-top:4px">${e.together && !e.pieces ? `${n} parts, kept together as drawn.` : `${n} parts: ${esc(list)}.`}${button}</div>`;
}
// Orders paid for (and jobs added) after a group was locked, big enough to see from across the shop (Matt, 2026-12-24). The button lays the
// group out again with them in it, the same as Start over; a group with recuts is already being cut, so it has no button.
function waitingCard(g, waiting, cutting) {
  const byOrder = new Map();
  for (const e of waiting) byOrder.set(e.o.ref, [...(byOrder.get(e.o.ref) || []), e]);
  const n = byOrder.size, them = n > 1 ? 'them' : 'it', os = [...byOrder.values()].map((es) => es[0].o), one = os.every(isJob) ? 'job' : os.some(isJob) ? 'order or job' : 'order';
  const kind = (k) => (one === 'order or job' ? 'orders and jobs' : `${one === 'order' ? 'paid order' : one}${k > 1 ? 's' : ''}`), these = n > 1 ? (one === 'order or job' ? 'these' : `these ${one}s`) : `this ${one}`;
  return `<div class="waiting"><h3>${n} ${kind(n)}${n > 1 ? ' are' : ' is'} not in this batch</h3>
        <ul>${[...byOrder.values()].map((es) => `<li><b>${esc(whose(es[0].o) || 'No name')}</b>, <a href="/admin/order/${es[0].o.ref}">${esc(es[0].o.number)}</a>: ${es.map((e) => `${esc(e.label)}${e.qty > 1 ? ` ×${e.qty}` : ''}`).join(', ')}, ${isJob(es[0].o) ? 'added' : 'paid'} ${ago(es[0].o.created)} ${rushPill(es[0].o)}</li>`).join('')}</ul>
        ${cutting ? `<p>This group has recuts, so it’s already being cut. Press <b>Mark all cut</b> when it’s done, and ${these} ${n > 1 ? 'become' : 'becomes'} the next batch.</p>`
    : `<p><b>Not cut yet?</b> Add ${them}, then download the new cut file. The layout changes, so don’t use the old one.<br><b>Already cut?</b> Press <b>Mark all cut</b>, and ${these} ${n > 1 ? 'become' : 'becomes'} the next batch.</p>
        <form method="post" action="/admin/batch/unlock" style="margin-top:14px" onsubmit="return confirm('Lay this group out again with ${these} in it? Only do this before cutting it.')"><input type="hidden" name="g" value="${esc(g.key)}"><button>Add to this batch</button></form>`}</div>`;
}
// One recut, as a line: when, why, which parts, its DXF, and what didn't fit.
function recutLine(g, r, i) {
  const count = (list) => { const m = new Map(); for (const c of list) m.set(c.part.label, (m.get(c.part.label) || 0) + 1); return [...m].map(([l, n]) => `${l}${n > 1 ? ` ×${n}` : ''}`).join(', '); };
  return `<div class="row" style="margin:4px 0"><b>Recut ${i + 1}</b><span class="muted">${esc(r.at.slice(0, 16).replace('T', ' '))} UTC · ${esc(WHY[r.reason] || r.reason)} · sheet ${r.sheet + 1}</span>
    ${r.placed.length ? `<span>${esc(count(r.placed))}</span><a class="btn" href="/admin/batch/recut?g=${encodeURIComponent(g.key)}&amp;round=${i + 1}">Recut ${i + 1} DXF</a>${(g.item.process || 'router') === 'laser' ? `<a class="btn" href="/admin/batch/lbrn2?g=${encodeURIComponent(g.key)}&amp;round=${i + 1}">Recut ${i + 1} LightBurn</a>` : ''}` : ''}
    ${r.missed.length ? `<span style="color:#8a2b1d">No room on the sheet for ${esc(count(r.missed))}: ${r.missed.length > 1 ? 'they go' : 'it goes'} in the next batch.</span>` : ''}</div>`;
}
async function batchDxf(env, key, sheet, site) {
  const g = (await batchGroups(env)).find((x) => x.key === key);
  if (!g) return html(shell('Not found', '<div class="card">That group has nothing left to cut.</div>', 'batch'), 404);
  const inv = await loadInventory(env);
  await ensureLock(env, g, inv, site);
  const { lay, sh } = await groupLayout(env, g, inv);
  const n = Math.max(0, Math.min(lay.sheets.length, parseInt(sheet, 10) || 0));
  const it = g.item, name = `batch-${new Date().toISOString().slice(0, 10)}-${it.material}-${fileMm(it)}-${it.process || 'router'}${n ? `-sheet${n}of${lay.sheets.length}` : '-all'}.dxf`;
  // The sheets as first cut: recuts change what's left of a sheet, not the first cut file.
  const first = g.lock.recuts.length ? (await groupLayout(env, { ...g, lock: { ...g.lock, recuts: [] } }, inv)).lay : lay;
  return new Response(toDxf(first, groupTitle(it), batchNotes(it, first, sh, n), n), { headers: { 'content-type': 'application/dxf', 'content-disposition': `attachment; filename="${name}"`, 'cache-control': 'no-store' } });
}
async function recutDxf(env, key, round) {
  const g = (await batchGroups(env)).find((x) => x.key === key);
  const { sh, rounds } = g ? await groupLayout(env, g, await loadInventory(env)) : {};
  const r = rounds && rounds[(parseInt(round, 10) || 0) - 1];
  if (!r || !r.placed.length) return html(shell('Not found', '<div class="card">No such recut. <a href="/admin/batch">Back to the weekly batch</a></div>', 'batch'), 404);
  const it = g.item, n = rounds.indexOf(r) + 1, v = r.view, vlay = { W: sh.W, H: sh.H, spacing: sh.spacing, sheets: [v], zones: !sh.laser, warnings: [], shapes: !!g.lock.plan };
  const notes = [`RECUT ${n} (${WHY[r.reason] || r.reason}): put what's left of sheet ${r.sheet + 1} back exactly where it was cut, 0,0 at the same corner.`, 'DONE_NOCUT: what was already cut, for reference only. Do not cut it.', '',
    ...batchNotes(it, vlay, sh, 1).map((l) => (l.startsWith('Vacuum:') ? `Vacuum: the same zones as the first cut, 1-${zonesUsed({ placed: [...v.done, ...v.placed] })} (of ${ZONES.count}, zone 1 at the origin).` : l))];
  const name = `recut-${new Date().toISOString().slice(0, 10)}-${it.material}-${fileMm(it)}-${it.process || 'router'}-sheet${r.sheet + 1}-recut${n}.dxf`;
  return new Response(toDxf(vlay, groupTitle(it), notes, 1), { headers: { 'content-type': 'application/dxf', 'content-disposition': `attachment; filename="${name}"`, 'cache-control': 'no-store' } });
}
// A laser sheet (sheet=N, as first cut) or recut (round=N) as a LightBurn project. Downloading it locks the group, like a DXF.
async function batchLbrn2(env, key, sheet, round, site) {
  const g = (await batchGroups(env)).find((x) => x.key === key);
  if (!g || (g.item.process || 'router') !== 'laser') return html(shell('Not found', '<div class="card">That laser group has nothing left to cut. <a href="/admin/batch">Back to the weekly batch</a></div>', 'batch'), 404);
  const inv = await loadInventory(env);
  await ensureLock(env, g, inv, site);
  const it = g.item, day = new Date().toISOString().slice(0, 10), base = `${it.material}-${fileMm(it)}-laser`, mat = MATERIALS[it.material], th = mat.thicknesses[it.thickness];
  let s, name, head;
  if (round) {
    const { sh, rounds } = await groupLayout(env, g, inv), r = rounds[(parseInt(round, 10) || 0) - 1];
    if (!r || !r.placed.length) return html(shell('Not found', '<div class="card">No such recut. <a href="/admin/batch">Back to the weekly batch</a></div>', 'batch'), 404);
    const n = rounds.indexOf(r) + 1;
    s = r.view; name = `recut-${day}-${base}-sheet${r.sheet + 1}-recut${n}.lbrn2`;
    head = [`Recut ${n} (${WHY[r.reason] || r.reason}): put what's left of sheet ${r.sheet + 1} back exactly where it was cut, 0,0 at the same corner.`, 'The REFERENCE layer shows what was already cut. It has output off.', ...laserSheetNote({ W: sh.W, H: sh.H }, r.view)];
  } else {
    const { lay } = await groupLayout(env, { ...g, lock: { ...g.lock, recuts: [] } }, inv);
    const n = parseInt(sheet, 10) || 1;
    if (n < 1 || n > lay.sheets.length) return html(shell('Not found', `<div class="card">This group has ${lay.sheets.length} sheet${lay.sheets.length > 1 ? 's' : ''}. <a href="/admin/batch">Back to the weekly batch</a></div>`, 'batch'), 404);
    s = lay.sheets[n - 1]; name = `batch-${day}-${base}-sheet${n}of${lay.sheets.length}.lbrn2`;
    head = [`Sheet ${n} of ${lay.sheets.length}.`, ...laserSheetNote(lay, s)];
  }
  const labels = [...new Set([...s.placed].map((c) => c.part.label))].join(', ');
  const notes = [`${sizeLabel(it.material, it.thickness)} ${mat.name}, laser. Weekly batch ${day}.`, ...head, `Parts: ${labels}. Labels are in the DXF and on the batch page.`];
  return new Response(toLbrn2(s, { bed: LASER.bedMm, notes }), { headers: { 'content-type': 'application/octet-stream', 'content-disposition': `attachment; filename="${name}"`, 'cache-control': 'no-store' } });
}
// "Anything to recut?": the group's sheets as cut (and any recuts so far), each part tappable; or type labels.
async function finishPage(env, key, msg = '', made = 0) {
  const g = (await batchGroups(env)).find((x) => x.key === key);
  if (!g) return shell('Not found', '<div class="card">That group has nothing left to cut. <a href="/admin/batch">Back to the weekly batch</a></div>', 'batch');
  const { lay, sh, rounds } = await groupLayout(env, g, await loadInventory(env));
  const k = encodeURIComponent(g.key), last = lay.sheets.length - 1, r = made ? rounds[made - 1] : null;
  const boxes = lay.sheets.flatMap((s, si) => [...s.placed, ...(s.recut || [])].map((c, n) => `<input type="checkbox" name="p" value="${si}:${n}" id="p${si}-${n}">`)).join('');
  return shell('Anything to recut?', `<p><a href="/admin/batch">← Weekly batch</a></p><h1>Anything to recut?</h1>
    <p class="sub">${esc(groupTitle(g.item))} · ${sheetSummary(lay, sh.laser)}. Tap any part that came out bad, or type its label. The recut file nests those parts into what's left of the sheet, right where it sits on the table, with what you already cut on a DONE_NOCUT layer for reference. Recut parts are marked R.</p>
    ${msg ? `<div class="card" style="background:#fdecea;border-color:#f5c6c0">${esc(msg)}</div>` : ''}
    ${r ? `<div class="card" style="background:#e3f5e8;border-color:#bfe3c9"><div class="row" style="justify-content:space-between"><b>Recut ${made} is ready.</b>${r.placed.length ? `<span class="row"><a class="btn" href="/admin/batch/recut?g=${k}&amp;round=${made}">Download recut ${made} DXF</a>${sh.laser ? `<a class="btn" href="/admin/batch/lbrn2?g=${k}&amp;round=${made}">LightBurn file</a>` : ''}</span>` : ''}</div>
      ${r.view && r.placed.length ? `<div style="margin:10px 0;max-width:420px">${layoutSvg({ W: sh.W, H: sh.H, sheets: [r.view], zones: false }, 420, 520)}</div>` : ''}
      ${r.missed.length ? `<p style="color:#8a2b1d;margin:6px 0 0">No room on sheet ${r.sheet + 1} for ${esc([...new Set(r.missed.map((c) => c.part.label))].map((l) => `${l} ×${r.missed.filter((c) => c.part.label === l).length}`).join(', '))}: it goes in the next batch when you mark this group cut.</p>` : ''}
      <p class="muted" style="margin:6px 0 0">Cut it, then check those parts too: anything else to recut, tap it below. When it's all good, mark it all cut.</p></div>` : ''}
    ${rounds.length && !r ? `<div class="card">${rounds.map((x, i) => recutLine(g, x, i)).join('')}</div>` : ''}
    <form method="post" action="/admin/batch/finish" class="card"><input type="hidden" name="g" value="${esc(g.key)}">
      <div class="pick">${layoutSvg(lay, 900, 620, { pick: true })}</div>
      <p id="picked" class="muted" style="margin:8px 0">Nothing checked. Tap a part on the sheet to check it.</p>
      <div hidden>${boxes}</div>
      <div class="grid">
        <label>Or type labels and counts<input type="text" name="typed" placeholder="1A2F-3 x2, 7C10-1a" autocomplete="off"></label>
        ${lay.sheets.length > 1 ? `<label>Nest the recuts into<select name="sheet">${lay.sheets.map((s, i) => `<option value="${i}"${i === last ? ' selected' : ''}>Sheet ${i + 1}${i === last ? ' (cut last)' : ''}${s.offcut ? `, offcut ${esc(s.offcut)}` : ''}</option>`).join('')}</select></label>` : '<input type="hidden" name="sheet" value="0">'}
      </div>
      <div class="row" style="margin:12px 0"><b>Why:</b><label class="row"><input type="radio" name="reason" value="flaw" required> Material flaw</label><label class="row"><input type="radio" name="reason" value="cut" required> Cut went wrong</label></div>
      <div class="row"><button name="action" value="recut">Make recut file</button>
        <button name="action" value="done" class="light" formnovalidate onclick="return confirm('Mark every part in this group as cut? Offcuts it used are marked used, and the pieces it leaves are added to the inventory.')">${rounds.length ? 'Nothing else to recut' : 'Nothing to recut'}: mark all cut</button>
        ${rounds.length ? '<button name="action" value="undo" class="light" formnovalidate>Undo the last recut</button>' : ''}</div>
    </form>
    <style>.pick svg{touch-action:manipulation}.pk{cursor:pointer}.pk.on .hit{fill:rgba(192,57,43,.38)}</style>
    <script>
      const picked = document.getElementById('picked');
      const show = () => {
        const on = [...document.querySelectorAll('.pk.on')].map((g) => g.dataset.label), n = {};
        for (const l of on) n[l] = (n[l] || 0) + 1;
        picked.textContent = on.length ? 'To recut: ' + Object.entries(n).map(([l, c]) => c > 1 ? l + ' x' + c : l).join(', ') : 'Nothing checked. Tap a part on the sheet to check it.';
      };
      document.querySelectorAll('.pk').forEach((g) => g.addEventListener('click', () => {
        const box = document.getElementById('p' + g.dataset.id.replace(':', '-'));
        box.checked = !box.checked; g.classList.toggle('on', box.checked); show();
      }));
    </script>`, 'batch');
}
async function finishPost(request, env) {
  const form = await request.formData(), key = String(form.get('g') || ''), action = String(form.get('action') || '');
  const back = (q = '') => redirect(`/admin/batch/finish?g=${encodeURIComponent(key)}${q}`);
  const g = (await batchGroups(env)).find((x) => x.key === key);
  if (!g) return redirect('/admin/batch');
  const inv = await loadInventory(env);
  if (action === 'done') return markGroupCut(env, g, inv);
  if (action === 'undo') {
    if (g.lock && g.lock.recuts.length) { g.lock.recuts.pop(); await saveLock(env, g.lock); }
    return back();
  }
  // A recut: tapped parts, and typed labels like "1A2F-3 x2, 7C10-1a".
  const { lay, parts } = await groupLayout(env, g, inv);
  const want = new Map(), add = (l, n) => want.set(l, (want.get(l) || 0) + n);
  for (const id of form.getAll('p')) {
    const [si, n] = String(id).split(':').map(Number), sh = lay.sheets[si], c = sh && [...sh.placed, ...(sh.recut || [])][n];
    if (c) add(c.part.label, 1);
  }
  const typed = String(form.get('typed') || ''), unknown = [], LABEL = /([0-9a-z]{4}-\d+)([a-z]{0,2}?)(?:\s*[x×*]\s*(\d+))?(?![0-9a-z])/gi;
  for (const m of typed.matchAll(LABEL)) {
    const label = m[1].toUpperCase() + m[2].toLowerCase();
    if (parts.some((p) => p.label === label)) add(label, Math.max(1, parseInt(m[3] || '1', 10))); else unknown.push(label);
  }
  const junk = typed.replace(LABEL, '').replace(/[\s,;]+/g, '');
  const fail = async (msg) => html(await finishPage(env, key, msg), 400);
  const several = unknown.map((l) => parts.filter((p) => p.line === l).map((p) => p.label)).find((x) => x.length);
  if (several) return fail(`${unknown.find((l) => parts.some((p) => p.line === l))} is a drawing with ${several.length} different parts. Say which: ${several.join(', ')}.`);
  if (unknown.length) return fail(`No part ${unknown.join(', ')} in this group. Labels look like 1A2F-3: the last four of the order number and the part number, with a letter when a drawing has several parts.`);
  if (junk) return fail(`Couldn't read "${typed.trim()}". Type labels like 1A2F-3, with a count after an x if it's more than one: 1A2F-3 x2, 7C10-1a.`);
  if (!want.size) return fail('Tap a part on the sheet, or type its label, to recut it.');
  for (const [label, n] of want) { const e = parts.find((x) => x.label === label); if (e && n > e.qty) return fail(`${label} has ${e.qty} piece${e.qty > 1 ? 's' : ''}: recut at most that many at a time.`); }
  const lock = await ensureLock(env, g, inv);
  const sheet = Math.max(0, Math.min(lay.sheets.length - 1, Number.isFinite(parseInt(form.get('sheet'), 10)) ? parseInt(form.get('sheet'), 10) : lay.sheets.length - 1));
  lock.recuts.push({ at: new Date().toISOString(), sheet, reason: form.get('reason') === 'cut' ? 'cut' : 'flaw', items: [...want].map(([label, n]) => ({ label, n })) });
  await saveLock(env, lock);
  return back(`&made=${lock.recuts.length}`);
}
// Mark all cut: uses up the offcuts the group used, adds what's left of each sheet (after any recuts) to the
// inventory, takes the full sheets off the shelf, and ticks the parts. A part whose recut didn't fit on its sheet stays
// open with just those pieces to cut (line.recut), so it comes back in the next batch.
async function markGroupCut(env, g, inv) {
  const { lay, rounds } = await groupLayout(env, g, inv);
  const day = new Date().toISOString().slice(0, 10), title = groupTitle(g.item), added = [];
  const m = { material: g.item.material, thickness: g.item.thickness };
  lay.sheets.forEach((s, si) => {
    if (s.offcut) setStatus(inv, s.offcut, 'used', `batch ${day} ${title}`);
    // A laser sheet cut down from a bigger offcut: the rest of that offcut goes back.
    for (const r of (s.fit && s.fit.rests) || []) added.push(makeOffcut(inv, { ...m, w: r.w, h: r.h, shape: r, grainX: s.fit.pieceGrainX, from: `rest of offcut ${s.offcut}, cut down for the laser, batch ${day} ${title}` }).id);
    for (const b of s.blanks || []) added.push(makeOffcut(inv, { material: g.item.material, thickness: g.item.thickness, w: b.size, h: b.size, grainX: !!s.grainX, from: `blank from batch ${day} ${title}, sheet ${si + 1}` }).id);
    if (s.remnant) added.push(makeOffcut(inv, { material: g.item.material, thickness: g.item.thickness, w: s.remnant.piece.w, h: s.remnant.piece.h, shape: s.remnant.piece, grainX: !!s.grainX, from: `rest of sheet, batch ${day} ${title}, sheet ${si + 1}${s.offcut ? ` (offcut ${s.offcut})` : ''}` }).id);
    for (const k of s.keep || []) added.push(makeOffcut(inv, { material: g.item.material, thickness: g.item.thickness, w: k.w, h: k.h, grainX: !!s.grainX, from: `batch ${day} ${title}, sheet ${si + 1}${s.offcut ? ` (offcut ${s.offcut})` : ''}` }).id);
  });
  // Laser blanks cut from full sheets: what's left of each sheet goes back.
  for (const c of lay.stockCuts || []) for (const r of c.rests) added.push(makeOffcut(inv, { ...m, w: r.w, h: r.h, shape: r, grainX: c.restGrainX, from: `rest of a full sheet after ${c.blanks.length} laser blank${c.blanks.length > 1 ? 's' : ''}, batch ${day} ${title}` }).id);
  if (lay.sheets.some((s) => s.offcut) || added.length) await saveInventory(env, inv);
  // Take the full sheets this group used off the shelf (only for tracked stock).
  const st = await loadStock(env, true), sk = stockKey(g.item);
  if (sk in (st.counts || {})) {
    const used = sheetsUsed(g, lay), before = st.counts[sk], after = Math.max(0, quarter(before - used));
    if (used > 0) await saveStock(env, { ...st, counts: { ...st.counts, [sk]: after }, log: [{ at: new Date().toISOString(), key: sk, from: before, to: after, why: `batch ${day} ${title}: ${used} sheet${used === 1 ? '' : 's'} used` }, ...(st.log || [])] });
  }
  // Recut pieces per label: cut in this batch, and the ones that didn't fit (with the last reason given).
  const tally = (pick) => { const m = new Map(); for (const r of rounds) for (const c of r[pick]) { const { label, line } = c.part, t = m.get(line) || { n: 0, why: new Set(), pieces: {} }; t.n++; t.why.add(r.reason); t.reason = r.reason; if (label !== line) { const k = label.slice(line.length); t.pieces[k] = (t.pieces[k] || 0) + 1; } m.set(line, t); } return m; };
  const recut = tally('placed'), missed = tally('missed'), why = (t) => [...t.why].map((x) => WHY[x] || x).join(', ');
  const touched = new Map();
  for (const e of g.entries) {
    if (e.l.cut) continue;
    const at = new Date().toISOString(), rc = recut.get(e.label), ms = missed.get(e.label);
    if (rc) e.o.log.push({ at, text: `Part ${e.i + 1}: ${rc.n} piece${rc.n > 1 ? 's' : ''} recut in the batch (${why(rc)})` });
    if (ms) {
      e.l.recut = { qty: ms.n, reason: ms.reason, at, ...(Object.keys(ms.pieces).length ? { pieces: ms.pieces } : {}) };
      e.o.log.push({ at, text: `Part ${e.i + 1}: ${ms.n} piece${ms.n > 1 ? 's' : ''} to recut in the next batch (${why(ms)}), the rest cut in batch (${title})` });
    } else {
      e.l.cut = at; delete e.l.recut;
      e.o.log.push({ at, text: `Part ${e.i + 1} cut in batch (${title})` });
    }
    touched.set(e.o.ref, e.o);
  }
  for (const o of touched.values()) { const was = o.status; advance(o); await saveOrder(env, o); await mailOnStatus(env, o, was, env.SITE_URL); }
  if (g.lock) await dropLock(env, g.key);
  await refreshStock(env);
  if (added.length) return redirect(`/admin/offcuts?added=${encodeURIComponent(added.join(','))}`);
  return redirect('/admin/batch');
}
async function batchCut(request, env) {
  const form = await request.formData();
  const g = (await batchGroups(env)).find((x) => x.key === String(form.get('g') || ''));
  return g ? markGroupCut(env, g, await loadInventory(env)) : redirect('/admin/batch');
}
// Keep a drawing's parts together in one block, or nest them one by one. Not while its group is locked.
async function keepTogether(request, env) {
  const form = await request.formData(), o = await getOrder(env, String(form.get('ref') || '')), i = parseInt(form.get('i'), 10), l = o && o.lines[i];
  if (!l || l.cut || (await loadLocks(env)).some((k) => k.entries.some((x) => x.ref === o.ref && x.i === i))) return redirect('/admin/batch');
  const on = form.get('on') === '1';
  if (on) l.together = true; else delete l.together;
  o.log.push({ at: new Date().toISOString(), text: `Part ${i + 1}: ${on ? 'kept together as drawn' : 'its separate parts nested one by one'}` });
  await saveOrder(env, o);
  return redirect('/admin/batch');
}
async function unlockGroup(request, env) {
  const form = await request.formData(), key = String(form.get('g') || '');
  if (key) await dropLock(env, key);
  return redirect('/admin/batch');
}

// ---------- offcuts ----------
const matOptions = (sel = '') => Object.entries(MATERIALS).flatMap(([mk, m]) => Object.entries(m.thicknesses).map(([tk, t]) => {
  const v = `${mk}~${tk}`;
  return `<option value="${esc(v)}"${v === sel ? ' selected' : ''}>${esc(m.name)}, ${esc(t.label)}</option>`;
})).join('');
const matLabel = (o) => { const m = MATERIALS[o.material], t = m && m.thicknesses[o.thickness]; return m ? `${m.name}, ${t ? sizeLabel(o.material, o.thickness) : o.thickness}` : `${o.material} ${o.thickness}`; };
async function offcutsPage(env, url, msg = '') {
  const inv = await loadInventory(env), all = url.searchParams.has('all');
  const added = new Set((url.searchParams.get('added') || '').split(',').filter(Boolean));
  const list = inv.offcuts.filter((o) => all || o.status === 'available').sort((a, b) => a.material.localeCompare(b.material) || a.thickness.localeCompare(b.thickness) || offcutArea(a) - offcutArea(b));
  const btn = (o, st, label) => `<form method="post" style="display:inline"><input type="hidden" name="id" value="${esc(o.id)}"><input type="hidden" name="status" value="${st}"><button class="light">${label}</button></form>`;
  const rows = list.map((o) => `<tr${added.has(o.id) ? ' style="background:#fff7e0"' : ''}><td class="mono"><b>${esc(o.id)}</b></td><td>${esc(matLabel(o))}</td><td class="mono"><div class="row" style="flex-wrap:nowrap;align-items:flex-start">${shapeSvg(o, 54)}<div>${esc(o.xIn)}″ × ${esc(o.yIn)}″${o.cutouts && o.cutouts.length ? ' shaped' : ''}<div class="muted">${(offcutArea(o) / 144).toFixed(1)} sq ft</div><div><a href="/admin/offcuts/labels?ids=${encodeURIComponent(o.id)}">Label</a> · <a href="/admin/offcuts/dxf?id=${encodeURIComponent(o.id)}">DXF</a></div></div></div></td>
    <td>${esc(o.from || '')}${o.note ? `<div class="muted">${esc(o.note)}</div>` : ''}<div class="muted mono">${esc((o.added || '').slice(0, 10))}</div>${o.reoriented && o.status === 'available' ? `<div class="muted">Turned ${esc(o.reoriented)} so it starts at 0,0: reprint its label</div>` : ''}</td>
    <td>${o.status === 'available' ? 'Available' : `${o.status === 'used' ? 'Used' : 'Discarded'} ${esc((o.usedOn || '').slice(0, 10))}${o.usedFor ? `<div class="muted">${esc(o.usedFor)}</div>` : ''}`}</td>
    <td class="row">${o.status === 'available' ? btn(o, 'used', 'Used') + btn(o, 'discarded', 'Discard') : btn(o, 'available', 'Back in stock')}</td></tr>`).join('');
  const mins = ['12″ × 12″ in every material'];
  // Shaped pieces stored the old way are turned when the inventory loads (offcuts.js orientStored): their printed labels
  // are drawn the other way round, so offer to reprint them for a month.
  const turned = inv.offcuts.filter((o) => o.status === 'available' && o.reoriented && Date.now() - Date.parse(o.reoriented) < 31 * 864e5).map((o) => o.id);
  return shell('Offcuts', `${msg ? `<div class="card" style="background:#e3f5e8;border-color:#bfe3c9">${esc(msg)}</div>` : ''}
    ${turned.length ? `<div class="card" style="background:#fff7e0;border-color:#f0dca8">${turned.length} shaped piece${turned.length > 1 ? 's were' : ' was'} turned around so the bulk of ${turned.length > 1 ? 'each' : 'it'} starts at 0,0 (${esc(turned.join(', '))}). The labels on ${turned.length > 1 ? 'them' : 'it'} show the old way round. <a class="btn" href="/admin/offcuts/labels?ids=${encodeURIComponent(turned.join(','))}">Print ${turned.length} new label${turned.length > 1 ? 's' : ''}</a></div>` : ''}
    ${added.size ? `<div class="card" style="background:#fff7e0;border-color:#f0dca8">${added.size} new piece${added.size > 1 ? "s" : ""} to keep, highlighted below. <a class="btn" href="/admin/offcuts/labels?ids=${encodeURIComponent([...added].join(','))}">Print ${added.size} label${added.size > 1 ? 's' : ''}</a> and stick one on each piece so the next batch can find it.</div>` : ''}
    <h1>Offcuts</h1><p class="sub">${all ? 'Every offcut, including used and discarded ones.' : 'Pieces in stock.'} The weekly batch cuts from these before it takes a new sheet. Sizes are X × Y with the long side on Y; a shaped piece is the rest of a sheet, turned so the bulk of it starts at 0,0 (its missing corner is usually at the top right), and its DXF is its outline. Each piece has a number (OC-0001 and up): print its label for the 4″ × 6″ label printer. <a href="/admin/offcuts${all ? '' : '?all=1'}">${all ? 'Show only available' : 'Show used and discarded too'}</a> · <a href="/admin/offcuts.json">JSON</a></p>
    ${list.length ? `<table><tr><th>Id</th><th>Material</th><th>Size</th><th>From</th><th>Status</th><th></th></tr>${rows}</table>` : '<div class="card">No offcuts here yet. They are added when you mark a batch cut, or by hand below.</div>'}
    <form method="post" class="card" style="margin-top:16px"><h2 style="margin-top:0">Add a piece by hand</h2><input type="hidden" name="add" value="1"><div class="grid">
      <label>Material<select name="mat">${matOptions(url.searchParams.get('mat') || '')}</select></label>
      <label>Width (inches)<input type="text" name="w" inputmode="decimal" placeholder="24"></label>
      <label>Length (inches)<input type="text" name="h" inputmode="decimal" placeholder="48"></label>
      <label>Note<input type="text" name="note" placeholder="optional"></label></div>
      <div class="row" style="margin-top:12px"><button>Add</button><span class="muted">Measure the clean, square part of the piece. Keep at least: ${esc(mins.join('; '))}.</span></div></form>
    <form method="post" class="card" id="bulk"><h2 style="margin-top:0">Add several pieces</h2><input type="hidden" name="bulk" value="1"><input type="hidden" name="token" value="${esc(url.searchParams.get('token') || crypto.randomUUID())}">
      <p class="muted" style="margin-top:0">One piece per line, in inches. <span class="mono">21 x 96</span> is a rectangle. <span class="mono">48 x 96 minus 26.29 x 80.99</span> is the rest of a sheet after one part was cut from its corner: it is kept whole, as one L-shaped piece turned so its full-width end is at 0,0 (the missing corner goes to the top right), and we allow ${'1/2″'} from the sheet edge plus the bit around the part, the way the weekly batch lays parts out. Add a note after a comma: <span class="mono">21 x 96, panel D01</span>. Any other shape with straight edges along X and Y: give its corners in order, either way round, starting with <span class="mono">mm</span> or <span class="mono">in</span>, like <span class="mono">mm 0,0 0,1830 530,1830 530,1705 800,1705 800,1850 1220,1850 1220,0</span>, and a note after a semicolon.</p>
      <div class="grid"><label>Material<select name="mat">${matOptions(url.searchParams.get('mat') || '')}</select></label>
      <label>From (job or source)<input type="text" name="from" value="${esc(url.searchParams.get('from') || '')}" placeholder="e.g. Berta Ribaudi job"></label></div>
      <label style="margin-top:10px">Pieces<textarea name="lines" rows="8" class="mono" placeholder="21 x 96">${esc(url.searchParams.get('lines') || '')}</textarea></label>
      <div class="row" style="margin-top:12px"><button>Add these pieces</button><span class="muted">Then print their labels from the yellow box.</span></div></form>`, 'offcuts');
}
// The piece's outline, long side up, for the list and the labels.
function shapeSvg(o, px, grain = false) {
  const pts = Array.isArray(o.outline) && o.outline.length > 2 ? o.outline : [[0, 0], [o.xIn, 0], [o.xIn, o.yIn], [0, o.yIn]];
  const k = px / Math.max(o.xIn, o.yIn), W = o.xIn * k, H = o.yIn * k;
  const d = 'M' + pts.map(([x, y]) => `${(1 + x * k).toFixed(1)},${(1 + H - y * k).toFixed(1)}`).join('L') + 'Z';
  const arrow = grain && o.grain ? (o.grain === 'x' ? `<path d="M${(W * 0.2).toFixed(1)},${(H / 2).toFixed(1)}H${(W * 0.8).toFixed(1)}" stroke="#000" stroke-width="1.5" marker-end="url(#a)" marker-start="url(#a)"/>` : `<path d="M${(W / 2).toFixed(1)},${(H * 0.2).toFixed(1)}V${(H * 0.8).toFixed(1)}" stroke="#000" stroke-width="1.5" marker-end="url(#a)" marker-start="url(#a)"/>`) : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${(W + 2).toFixed(0)}" height="${(H + 2).toFixed(0)}" viewBox="0 0 ${(W + 2).toFixed(1)} ${(H + 2).toFixed(1)}" style="flex:none">${arrow ? '<defs><marker id="a" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse"><path d="M0,0L10,5L0,10Z"/></marker></defs>' : ''}<path d="${d}" fill="${grain ? '#fff' : '#f3ead2'}" stroke="#000" stroke-width="${grain ? 2 : 1}"/>${arrow}</svg>`;
}
// 4" x 6" labels, one per page, for the shipping label printer (print from the browser, actual size, no margins).
async function offcutLabels(env, ids) {
  const inv = await loadInventory(env);
  const list = ids.map((id) => inv.offcuts.find((o) => o.id === id)).filter(Boolean);
  if (!list.length) return html(shell('Labels', '<div class="card">No offcuts with those numbers.</div>', 'offcuts'), 404);
  const plywood = (o) => /plywood/i.test((MATERIALS[o.material] || {}).name || '');
  const css = `@page{size:4in 6in;margin:0}*{box-sizing:border-box}body{margin:0;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Inter,sans-serif;color:#000;background:#ddd}
.bar{padding:12px;text-align:center;font-size:14px}.bar button{font:600 15px/1 inherit;padding:10px 18px;border-radius:999px;border:0;background:#0f1316;color:#fff;cursor:pointer}
.l{width:4in;height:6in;margin:12px auto;background:#fff;padding:.25in;display:flex;flex-direction:column;gap:.08in;overflow:hidden;page-break-after:always;break-after:page}
.top{font:700 10pt/1 ui-monospace,Menlo,monospace;letter-spacing:.12em;text-transform:uppercase;border-bottom:2px solid #000;padding-bottom:.06in}
.id{font:800 50pt/1 ui-monospace,Menlo,monospace;letter-spacing:-.02em}.mat{font-size:15pt;font-weight:700;line-height:1.15}.id.long{font-size:30pt}.size{font:700 12pt/1.2 ui-monospace,Menlo,monospace}
.pic{flex:1;display:flex;align-items:center;justify-content:center;min-height:0}.pic svg{max-height:100%}.foot{font-size:9pt;line-height:1.3;border-top:1px solid #000;padding-top:.06in}
@media print{body{background:#fff}.bar{display:none}.l{margin:0}}`;
  const label = (o) => `<div class="l"><div class="top">Hudson Valley CNC · offcut</div><div class="id${o.id.length > 8 ? ' long' : ''}">${esc(o.id)}</div><div class="mat">${esc(matLabel(o))}</div>
    <div class="size">${esc(o.xIn)}″ × ${esc(o.yIn)}″${o.cutouts && o.cutouts.length ? ` · shaped, ${(offcutArea(o) / 144).toFixed(1)} sq ft` : ''}</div>
    <div class="pic">${shapeSvg(o, 190, plywood(o))}</div>
    <div class="foot">${plywood(o) ? 'Arrow: face grain. ' : ''}Long side on Y, corner 0,0 at the bottom left as drawn.<br>Added ${esc((o.added || '').slice(0, 10))} · ${esc(o.from || '')}</div></div>`;
  return html(`<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="robots" content="noindex"><title>Offcut labels</title><style>${css}</style></head><body>
<div class="bar"><button onclick="print()">Print ${list.length} label${list.length > 1 ? 's' : ''}</button><div style="margin-top:6px;color:#545c63">Pick the 4″ × 6″ label printer, paper size 4 × 6, scale 100% (actual size), margins none. <a href="/admin/offcuts">Back to offcuts</a></div></div>
${list.map(label).join('')}</body></html>`);
}
// One offcut's shape as a DXF, 0,0 at its bottom left corner, long side on Y: import it in VCarve as the stock outline.
async function offcutDxf(env, id) {
  const o = (await loadInventory(env)).offcuts.find((x) => x.id === id);
  if (!o) return new Response('Not found', { status: 404 });
  const sheet = { W: o.xIn, H: o.yIn, offcut: o.id, outline: o.outline, placed: [] };
  const notes = [`Offcut ${o.id}: ${matLabel(o)}.`, `${sz(o.xIn)} (X) x ${sz(o.yIn)} mm (Y), ${(offcutArea(o) * 0.00064516).toFixed(2)} sq m. Units: mm. Origin 0,0 at its bottom left corner.`, `Outline on SHEET_OFFCUT_${o.id}. Do not cut.`];
  return new Response(toDxf({ sheets: [sheet], W: o.xIn, H: o.yIn }, `Offcut ${o.id}`, notes, 1), { headers: { 'content-type': 'application/dxf', 'content-disposition': `attachment; filename="offcut-${o.id}.dxf"`, 'cache-control': 'no-store' } });
}
// "Add several pieces": one line each, "W x L" or "W x L minus w x l" (the rest of a sheet after one corner part), ", note".
const BULK_LINE = /^\s*([\d.]+)\s*[x×*]\s*([\d.]+)(?:\s*(?:minus|-)\s*([\d.]+)\s*[x×*]\s*([\d.]+))?\s*(?:,\s*(.*))?$/i;
// "mm 0,0 0,1830 530,1830 ... ; note" (or "in ..."): a piece by its corners, in order around it, either way round
// (Matt, 2026-12-21). Every edge must run along X or Y. Returns { w, h, shape } in inches, or { error }.
const POINTS_LINE = /^\s*(?:points?\s+)?(mm|in|inch|inches)\b\s*:?\s*(.*?)\s*(?:;\s*(.*))?$/i;
export function pointsPiece(line) {
  const m = POINTS_LINE.exec(line);
  if (!m) return null;
  const k = /^mm$/i.test(m[1]) ? 1 / 25.4 : 1, r = (n) => Math.round(n * 1000) / 1000;
  const pairs = m[2].split(/\s+/).filter(Boolean).map((t) => t.split(','));
  if (pairs.length < 4 || pairs.some((p) => p.length !== 2 || p.some((v) => !/^-?[\d.]+$/.test(v)))) return { error: 'write the corners as x,y pairs with a space between them, like mm 0,0 0,1830 1220,1830 1220,0.' };
  let pts = pairs.map(([x, y]) => [+x * k, +y * k]);
  pts = pts.filter((p, i) => { const q = pts[(i + 1) % pts.length]; return Math.abs(p[0] - q[0]) > 1e-6 || Math.abs(p[1] - q[1]) > 1e-6; });   // drop a repeated closing point
  const n = pts.length;
  if (n < 4) return { error: 'a piece needs at least 4 corners.' };
  for (let i = 0; i < n; i++) { const [a, b] = [pts[i], pts[(i + 1) % n]]; if (Math.abs(a[0] - b[0]) > 1e-6 && Math.abs(a[1] - b[1]) > 1e-6) return { error: 'every edge has to run straight along X or Y (no angled edges).' }; }
  const x0 = Math.min(...pts.map((p) => p[0])), y0 = Math.min(...pts.map((p) => p[1]));
  pts = pts.map(([x, y]) => [r(x - x0), r(y - y0)]);
  const W = Math.max(...pts.map((p) => p[0])), H = Math.max(...pts.map((p) => p[1]));
  // Counterclockwise, like the other stored outlines.
  const area2 = pts.reduce((t, p, i) => { const q = pts[(i + 1) % n]; return t + p[0] * q[1] - q[0] * p[1]; }, 0);
  if (area2 < 0) pts.reverse();
  const inside = (x, y) => { let c = false; for (let i = 0, j = n - 1; i < n; j = i++) { const [xi, yi] = pts[i], [xj, yj] = pts[j]; if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c; } return c; };
  // The cutouts: the cells of the box (on a grid through every corner) that are outside the outline, joined along X
  // into rows and then down Y where a row matches the one below.
  const xs = [...new Set(pts.map((p) => p[0]))].sort((a, b) => a - b), ys = [...new Set(pts.map((p) => p[1]))].sort((a, b) => a - b);
  let open = [], cutouts = [];
  for (let j = 0; j < ys.length - 1; j++) {
    const row = [];
    for (let i = 0; i < xs.length - 1; i++) {
      if (inside((xs[i] + xs[i + 1]) / 2, (ys[j] + ys[j + 1]) / 2)) continue;
      const last = row[row.length - 1];
      if (last && last[1] === i) last[1] = i + 1; else row.push([i, i + 1]);
    }
    const next = [];
    for (const [a, b] of row) {
      const o = open.find((c) => c.a === a && c.b === b);
      if (o) { o.j1 = j + 1; next.push(o); } else next.push({ a, b, j0: j, j1: j + 1 });
    }
    for (const o of open) if (!next.includes(o)) cutouts.push(o);
    open = next;
  }
  cutouts = [...cutouts, ...open].map(({ a, b, j0, j1 }) => [xs[a], ys[j0], r(xs[b] - xs[a]), r(ys[j1] - ys[j0])]);
  const gone = cutouts.reduce((t, c) => t + c[2] * c[3], 0);
  if (gone >= W * H - 1e-6) return { error: 'those corners don’t enclose any material.' };
  return { w: W, h: H, shape: cutouts.length ? { outline: pts, cutouts } : null, note: (m[3] || '').trim() };
}
export function bulkPieces(text, material, thickness) {
  const t = parseFloat(thickness);
  const bit = (ROUTER_BITS.find(([upTo]) => t <= upTo) || ROUTER_BITS[ROUTER_BITS.length - 1])[1];
  const margin = 0.5, pieces = [], errors = [];
  String(text || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(0, 100).forEach((line, i) => {
    const pp = pointsPiece(line);
    if (pp) {
      if (pp.error) { errors.push(`Line ${i + 1}: ${pp.error}`); return; }
      if (Math.min(pp.w, pp.h) > 60.01 || Math.max(pp.w, pp.h) > 96.01) { errors.push(`Line ${i + 1}: sizes go up to 48 x 96 (60 x 60 for 5 x 5 sheets).`); return; }
      pieces.push(pp); return;
    }
    const m = BULK_LINE.exec(line);
    if (!m) { errors.push(`Line ${i + 1} (“${line}”): write it as 21 x 96, or 48 x 96 minus 26 x 80.`); return; }
    let W = +m[1], L = +m[2];
    const note = (m[5] || '').trim();
    if (!(W > 0 && L > 0) || Math.min(W, L) > 60.01 || Math.max(W, L) > 96.01) { errors.push(`Line ${i + 1}: sizes go up to 48 x 96 (60 x 60 for 5 x 5 sheets).`); return; }
    if (!m[3]) { pieces.push({ w: W, h: L, note }); return; }
    let pw = +m[3], pl = +m[4];
    if (W > L) { [W, L] = [L, W]; [pw, pl] = [pl, pw]; }
    const cw = Math.round((margin + pw + bit) * 1000) / 1000, ch = Math.round((margin + pl + bit) * 1000) / 1000;
    if (!(pw > 0 && pl > 0)) { errors.push(`Line ${i + 1}: the part needs a width and a length.`); return; }
    if (cw >= W - 1 || ch >= L - 1) { errors.push(`Line ${i + 1}: that part takes the full ${cw >= W - 1 ? 'width' : 'length'} of the sheet, so what's left is a plain strip. Enter it as a rectangle.`); return; }
    const outline = [[0, L], [0, ch], [cw, ch], [cw, 0], [W, 0], [W, L]];
    pieces.push({ w: W, h: L, note, shape: { outline, cutouts: [[0, 0, cw, ch]] } });
  });
  return { pieces, errors };
}
async function saveOffcutsForm(request, env) {
  const form = await request.formData(), inv = await loadInventory(env);
  if (form.get('bulk')) {
    const [material, thickness] = String(form.get('mat') || '').split('~');
    if (!MATERIALS[material] || !MATERIALS[material].thicknesses[thickness]) return { msg: 'Pick a material.' };
    const token = String(form.get('token') || '').slice(0, 64);
    if (token && inv.offcuts.some((o) => o.importId === token)) return { msg: 'Those pieces were already added (the form was sent twice).' };
    const { pieces, errors } = bulkPieces(form.get('lines'), material, thickness);
    if (errors.length) return { msg: `Nothing added. ${errors.join(' ')}` };
    if (!pieces.length) return { msg: 'Nothing added: type at least one piece.' };
    const from = String(form.get('from') || '').trim().slice(0, 120) || 'added by hand';
    const ids = pieces.map((pc) => { const o = makeOffcut(inv, { material, thickness, w: pc.w, h: pc.h, shape: pc.shape || null, from, note: pc.note }); if (token) o.importId = token; return o.id; });
    await saveInventory(env, inv);
    return { msg: `Added ${ids.length} piece${ids.length > 1 ? 's' : ''}, ${ids[0]}${ids.length > 1 ? ` to ${ids[ids.length - 1]}` : ''}.`, added: ids };
  }
  if (form.get('add')) {
    const [material, thickness] = String(form.get('mat') || '').split('~');
    const w = parseFloat(form.get('w')), h = parseFloat(form.get('h'));
    if (!MATERIALS[material] || !MATERIALS[material].thicknesses[thickness]) return 'Pick a material.';
    if (!(w > 0 && h > 0 && Math.min(w, h) <= 60.01 && Math.max(w, h) <= 96.01)) return 'Enter a width and length in inches, up to 48 × 96 (60 × 60 for 5 × 5 sheets).';
    const o = makeOffcut(inv, { material, thickness, w, h, from: 'added by hand', note: String(form.get('note') || '').trim() });
    await saveInventory(env, inv);
    const m = offcutMin(material);
    return `Added ${o.id}, ${o.xIn}″ × ${o.yIn}″. Print its label from the list.${keeper(material)(w, h) ? '' : ` It is under the ${m.side}″ / ${(m.area / 144).toFixed(1)} sq ft minimum, so it may need its own tabs.`}`;
  }
  const o = setStatus(inv, String(form.get('id') || ''), String(form.get('status') || ''), 'marked by hand');
  if (!o) return 'That offcut wasn’t found.';
  await saveInventory(env, inv);
  return `${o.id} is now ${o.status}.`;
}

// ---------- the shop's own jobs (worker/jobs.js) ----------
const answer = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
async function jobPages(request, env, p, site) {
  if (p === '/admin/job/requests') return answer({ requests: await requestChoices(env) });
  if (request.method !== 'POST') return redirect('/admin#add-job');
  if (p === '/admin/job') {
    let body;
    try { body = await request.json(); } catch { return answer({ errors: { form: 'That didn’t arrive whole. Try again.' } }, 400); }
    const r = await addJob(env, body);
    if (r.errors) return answer({ errors: r.errors }, 400);
    if (r.added) await refreshStock(env);
    const n = r.added || r.order.lines.length, words = `${r.order.job.name}: ${n} drawing${n > 1 ? 's' : ''} ${r.order.status === 'hold' ? 'added. The job is on hold, so it isn’t in the batch yet' : 'added to the weekly batch'}.`;
    return answer({ to: `/admin/batch?msg=${encodeURIComponent(words)}` });
  }
  const m = p.match(/^\/admin\/job\/([a-f0-9-]{36})\/(close|part)$/), o = m && await getOrder(env, m[1]);
  if (!isJob(o)) return html(shell('Not found', '<div class="card">No job with that number.</div>'), 404);
  if (m[2] === 'close') {
    if (o.status !== 'done') { o.status = 'done'; o.log.push({ at: new Date().toISOString(), text: `Status: ${statusOf(o)}` }); await saveOrder(env, o); await refreshStock(env); }
    return redirect(`/admin?msg=${encodeURIComponent(`${o.job.name} is closed. It’s under All orders.`)}`);
  }
  const r = await changePart(o, await request.formData(), await lockedLines(env, o));
  if (r.save) { await saveOrder(env, o); await refreshStock(env); }
  return redirect(`/admin/order/${o.ref}?msg=${encodeURIComponent(r.msg)}`);
}

async function adminFile(env, id) {
  if (!/^[a-z0-9-]{8,64}$/.test(id)) return new Response('Not found', { status: 404 });
  const f = await env.FILES.get(`uploads/${id}`);
  if (!f) return new Response('Not found', { status: 404 });
  const name = (f.customMetadata && f.customMetadata.name) || `${id}.dxf`;
  return new Response(f.body, { headers: { 'content-type': (f.httpMetadata && f.httpMetadata.contentType) || 'application/octet-stream', 'content-disposition': `attachment; filename="${name.replace(/"/g, '')}"`, 'cache-control': 'no-store' } });
}

// ---------- router ----------
export async function admin(request, env, url) {
  const p = url.pathname.replace(/\/+$/, '') || '/admin';
  if (!env.ADMIN_PASSWORD || !env.FILES) return html(shell('Not set up', '<div class="card">Add the ADMIN_PASSWORD secret and the R2 bucket to use these pages. See worker/README.md.</div>'), 503);
  if (p === '/admin/login' && request.method === 'POST') return login(request, env, url);
  if (p === '/admin/logout') return redirect('/admin', { 'set-cookie': `${COOKIE}=; Path=/admin; Max-Age=0; HttpOnly; Secure; SameSite=Strict` });
  if (!(await signedIn(request, env))) return html(loginPage('', url.pathname + url.search), 401);
  const site = (env.SITE_URL || url.origin).replace(/\/$/, '');
  if (p === '/admin') return html(await ordersPage(env, url.searchParams.has('all'), (url.searchParams.get('msg') || '').slice(0, 300)));
  if (p === '/admin/job' || p.startsWith('/admin/job/')) return jobPages(request, env, p, site);
  if (p === '/admin/shipped') {
    if (request.method !== 'POST') return html(shell('Shipped', await shippedPage(env, await listOrders(env)), 'shipped'));
    const o = await getOrder(env, String((await request.formData()).get('ref') || ''));
    if (o && o.status === 'shipped') { o.status = 'done'; o.log.push({ at: new Date().toISOString(), text: `Status: ${statusOf(o)}` }); await saveOrder(env, o); }
    return redirect('/admin/shipped');
  }
  if (p === '/admin/batch') return html(await batchPage(env, (url.searchParams.get('msg') || '').slice(0, 300)));
  if (p === '/admin/batch/dxf') return batchDxf(env, url.searchParams.get('g') || '', url.searchParams.get('sheet'), site);
  if (p === '/admin/batch/sign') return signDxf(env, url.searchParams.get('ref') || '', url.searchParams.get('i'));
  if (p === '/admin/batch/cut' && request.method === 'POST') return batchCut(request, env);
  if (p === '/admin/batch/finish') {
    if (request.method === 'POST') return finishPost(request, env);
    return html(await finishPage(env, url.searchParams.get('g') || '', '', parseInt(url.searchParams.get('made'), 10) || 0));
  }
  if (p === '/admin/batch/recut') return recutDxf(env, url.searchParams.get('g') || '', url.searchParams.get('round'));
  if (p === '/admin/batch/lbrn2') return batchLbrn2(env, url.searchParams.get('g') || '', url.searchParams.get('sheet'), url.searchParams.get('round'), site);
  if (p === '/admin/batch/together' && request.method === 'POST') return keepTogether(request, env);
  if (p === '/admin/batch/unlock' && request.method === 'POST') return unlockGroup(request, env);
  if (p === '/admin/offcuts') {
    if (request.method === 'POST') {
      const res = await saveOffcutsForm(request, env), msg = typeof res === 'string' ? res : res.msg;
      await refreshStock(env);
      return redirect(`/admin/offcuts?msg=${encodeURIComponent(msg)}${res.added ? `&added=${encodeURIComponent(res.added.join(','))}` : ''}`);
    }
    return html(await offcutsPage(env, url, url.searchParams.get('msg') || ''));
  }
  if (p === '/admin/prices') {
    if (request.method === 'POST') {
      const res = await savePrices(request, env);
      if (res.errors) return html(shell('Prices', await pricesPage(env, url, '', res.posted, res.errors), 'prices'), 400);
      return redirect(`/admin/prices?msg=${encodeURIComponent(res.msg)}`);
    }
    return html(shell('Prices', await pricesPage(env, url, url.searchParams.get('msg') || ''), 'prices'));
  }
  if (p === '/admin/prices/add') {
    if (request.method === 'POST') {
      const res = await saveAdd(request, env);
      if (res.error) return html(shell('Add a material', await addPage(env, url, res.error, res.posted), 'prices'), 400);
      return redirect(res.redirect);
    }
    return html(shell('Add a material', await addPage(env, url), 'prices'));
  }
  if (p === '/admin/prices/rename') {
    if (request.method === 'POST') {
      const res = await saveRename(request, env);
      if (res.error) return html(shell('Rename a material', await renamePage(env, url, res.error, res.posted), 'prices'), 400);
      return redirect(res.redirect);
    }
    return html(shell('Rename a material', await renamePage(env, url), 'prices'));
  }
  if (p === '/admin/prices/restore' && request.method === 'POST') return redirect(`/admin/prices?msg=${encodeURIComponent(await saveRestore(request, env))}#deleted`);
  if (p === '/admin/prices/remove') {
    if (request.method === 'POST') return redirect(`/admin/prices?msg=${encodeURIComponent(await saveRemove(request, env))}`);
    return html(shell('Remove', await removePage(env, url.searchParams.get('key') || ''), 'prices'));
  }
  if (p === '/admin/stock') {
    if (request.method === 'POST') return redirect(`/admin/stock?msg=${encodeURIComponent(await saveStockForm(request, env))}`);
    return html(await stockPage(env, url.searchParams.get('msg') || ''));
  }
  if (p === '/admin/offcuts/labels') return offcutLabels(env, (url.searchParams.get('ids') || '').split(',').filter(Boolean).slice(0, 60));
  if (p === '/admin/offcuts/dxf') return offcutDxf(env, url.searchParams.get('id') || '');
  if (p === '/admin/offcuts.json') return new Response(JSON.stringify(await loadInventory(env), null, 1), { headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
  if (p === '/admin/priced') return request.method === 'POST' ? redirect(`/admin/priced?msg=${encodeURIComponent(await pricedPost(env))}`) : html(shell('Priced, not ordered', await pricedPage(env, url), 'priced'));
  if (p === '/admin/quotes') return html(shell('Quotes', await quotesPage(env, (await listOrders(env)).filter((o) => !isJob(o)), site), 'quotes'));
  if (p === '/admin/sources') return html(shell('Sources', await sourcesPage(env, (await listOrders(env)).filter((o) => !isJob(o)), url), 'sources'));
  if (p.startsWith('/admin/request')) {
    const res = await requestsAdmin(request, env, url, p);
    if (res instanceof Response) return res;
    if (res) return res.to ? redirect(res.to) : html(shell(res.title, res.html, 'requests'), res.status || 200);
  }
  if (p.startsWith('/admin/cert/')) return openCert(env, p.slice('/admin/cert/'.length));
  if (p.startsWith('/admin/file/')) return adminFile(env, p.slice('/admin/file/'.length));
  const m = p.match(/^\/admin\/order\/([a-f0-9-]{36})(\/label(?:\/print)?|\/mail|\/exempt)?$/);
  if (m) {
    const o = await getOrder(env, m[1]);
    if (!o) return html(shell('Not found', '<div class="card">No order with that number.</div>'), 404);
    // Shipping labels from EasyPost (worker/labels.js).
    if (m[2] === '/label' && request.method === 'POST') { const was = o.status, msg = await labelPost(request, env, url, o), box = (msg.match(/^Box (\d+): /) || [])[1] || ''; await saveOrder(env, o); await mailOnStatus(env, o, was, site); return redirect(`/admin/order/${o.ref}?label=${box || 1}&msg=${encodeURIComponent(msg)}#label${box}`); }
    if (m[2] === '/mail' && request.method === 'POST') return redirect(`/admin/order/${o.ref}?msg=${encodeURIComponent((await mailPost(request, env, o, site)).slice(0, 290))}`);
    if (m[2] === '/label/print') { const pdf = await printPdf(o, url.searchParams.get('box')); return pdf instanceof Response ? pdf : redirect(`/admin/order/${o.ref}${pdf ? `?msg=${encodeURIComponent(pdf.error)}` : ''}#label`); }
    if (m[2] === '/exempt' && request.method === 'POST' && !isJob(o)) { const said = await exemptPost(request, env, o); await saveOrder(env, o); return redirect(`/admin/order/${o.ref}?msg=${encodeURIComponent(said)}`); }
    if (m[2]) return html(shell('Not found', '<div class="card">Page not found.</div>'), 404);
    if (request.method === 'POST') { const was = o.status; const trouble = await saveOrderForm(request, env, o); await mailOnStatus(env, o, was, site); await refreshStock(env); return redirect(`/admin/order/${o.ref}?${trouble ? `msg=${encodeURIComponent(trouble)}` : 'saved=1'}`); }
    const msg = (url.searchParams.get('msg') || '').slice(0, 300), say = !isJob(o) && url.searchParams.has('label') ? { msg, box: parseInt(url.searchParams.get('label'), 10) - 1 } : null;   // about a label: said on its card, where the page opens
    return html(await orderPage(env, o, site, url.searchParams.has('saved') ? 'Saved.' : say ? '' : msg, isJob(o) ? '' : labelCard(o, env, url, say), emailed(o) ? await mailCard(env, o) : '', await deliveryCard(env, o), isJob(o) ? '' : exemptCard(o, await isOnFile(env, o))));
  }
  return html(shell('Not found', '<div class="card">Page not found.</div>'), 404);
}
export { LAYERS, describe };
