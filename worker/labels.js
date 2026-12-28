// Shipping labels from EasyPost, bought from an order's page at /admin/order/<ref> (Matt, 2026-12-15).
//
//   1. Get label prices: the order's address, box size, and packed weight (all editable first) go to EasyPost as a
//      shipment (POST /v2/shipments). Its rates are kept on the order as labelDraft.
//   2. Buy label: the chosen rate is bought (POST /v2/shipments/:id/buy). The label (a PNG), tracking number and
//      tracking page are kept on the order as label, the tracking number fills in, and the order moves to Shipped.
//      First the parts packed are counted: the label isn't bought unless they add up to the whole order (worker/parts.js,
//      Matt 2026-12-28), or "on purpose" is ticked. The count is kept on the label as parts.
//      The package can be insured through EasyPost for 1% of its value (Matt 2026-12-28): off until it's ticked, with the value filled in.
//   3. Print label: /admin/order/<ref>/label/print is the label as a one-page 4 x 6 inch PDF for the FlashLabel printer.
//   4. Void label: asks EasyPost for a refund (POST /v2/shipments/:id/refund). USPS within 30 days, UPS within 90, and
//      only if the carrier hasn't scanned it. The order goes back to Cut, ready to ship.
//
// An order in several boxes (order.delivery.boxes, Matt 2026-12-22) has one label per box, kept in order.boxLabels[i] as
// { label, labelDraft, oldLabels }, each bought on its own card. The order moves to Shipped when every box has its label.
//
// The order decides the key: an order paid in Stripe test mode (order.livemode false) only ever gets test labels, with
// EASYPOST_TEST_API_KEY; a live order gets real labels, with EASYPOST_API_KEY. The test site and hudsoncnc.com share the
// same orders, so this, not the address the page is open on, is what keeps test orders from buying real labels.
// Orders paid before livemode was kept: real labels on hudsoncnc.com only, test labels on the test site.
import { SHIPPING } from '../shop/pricing.js';
import { labelPdf } from './label-pdf.js';
import { totalParts, lineParts, eachOf, boxParts, partsWord, partsDue, countTrouble } from './parts.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = (n) => '$' + (+n || 0).toFixed(2);
const num = (v, lo, hi) => { const n = parseFloat(v); return Number.isFinite(n) && n >= lo && n <= hi ? n : null; };
const DRAFT_HOURS = 24;
export const INSURE = { rate: 0.01, max: 5000 };   // EasyPost insurance: 1% of the value, up to $5,000 a package

export function labelKey(env, url, o) {
  const real = env.EASYPOST_API_KEY ? { key: env.EASYPOST_API_KEY, test: false } : null;
  const test = env.EASYPOST_TEST_API_KEY ? { key: env.EASYPOST_TEST_API_KEY, test: true } : null;
  if (o && o.livemode === false) return test;
  if (o && o.livemode === true) return real;
  return /(^|\.)hudsoncnc\.com$/i.test(url.hostname) ? real : test;
}

export async function easypost(env, key, method, path, body, wait) {
  const base = (env.EASYPOST_API || 'https://api.easypost.com').replace(/\/$/, '');
  try {
    const res = await fetch(base + path, { method, headers: { authorization: 'Basic ' + btoa(`${key}:`), 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined, signal: wait ? AbortSignal.timeout(wait) : undefined });
    const data = await res.json().catch(() => null);
    if (res.ok && data) return { ok: true, data };
    const e = data && data.error;
    const detail = e && Array.isArray(e.errors) ? e.errors.map((x) => x.message || x.field).filter(Boolean).join('; ') : '';
    return { ok: false, error: `EasyPost: ${(e && e.message) || `error ${res.status}`}${detail ? ` (${detail})` : ''}` };
  } catch (err) {
    return { ok: false, error: `EasyPost didn't answer (${err && err.message}). Try again in a minute.` };
  }
}

// What a carrier and service are called on the page: "USPS Ground Advantage", or EasyPost's own names for others.
export function serviceName(carrier, service) {
  const c = String(carrier || '').toUpperCase();
  const s = SHIPPING.live.services.find((w) => c.startsWith(w.carrier.toUpperCase()) && w.service === service);
  return s ? s.label : `${c.startsWith('UPS') ? 'UPS' : carrier} ${String(service || '').replace(/([a-z])([A-Z0-9])/g, '$1 $2')}`;
}
const carrierName = (carrier) => (String(carrier || '').toUpperCase().startsWith('UPS') ? 'UPS' : carrier);

// The address to ship to: kept from Stripe at payment (order.shipTo), or read back from the address lines for orders
// paid before that was kept.
export function shipTo(o) {
  const c = (o.paid && o.paid.customer) || {};
  if (o.shipTo) return { ...o.shipTo };
  const lines = String(o.ship || '').split('\n').map((s) => s.trim()).filter(Boolean);
  const last = lines.length > 1 ? lines.pop() : '';
  const m = last.match(/^(.*),\s*([A-Za-z]{2})\s+(\d{5}(?:-\d{4})?)$/);
  return { name: lines.shift() || c.name || '', street1: lines.shift() || '', street2: lines.join(', '), city: m ? m[1] : '', state: m ? m[2].toUpperCase() : '', zip: m ? m[3] : '', phone: c.phone || '', email: c.email || '' };
}

// ---------- orders in several boxes ----------
export const manyBoxes = (o) => (o.delivery && Array.isArray(o.delivery.boxes) && o.delivery.boxes.length > 1 ? o.delivery.boxes : null);
// The labels bought for an order so far, one or several boxes.
export const labelsOf = (o) => (manyBoxes(o) ? (o.boxLabels || []).map((s) => s && s.label).filter(Boolean) : o.label ? [o.label] : []);
// One box of the order, looking like a one-box order to the code below.
function boxView(o, i) {
  const boxes = manyBoxes(o), slots = o.boxLabels || [], slot = slots[i] || {}, live = o.delivery.live;
  // An address fixed for one box is offered for the others too.
  const other = slots.map((s) => s && ((s.label && s.label.to) || (s.labelDraft && s.labelDraft.form))).find(Boolean);
  const to = other && { name: other.name, street1: other.street1, street2: other.street2, city: other.city, state: other.state, zip: other.zip, phone: other.phone, email: other.email };
  const rate = live && live.rates && live.rates[i], packing = boxes[i].packing || 0;
  const delivery = { ...o.delivery, box: boxes[i], live: rate ? { ...live, rate, packing } : undefined, amount: rate ? rate + packing : o.delivery.amount };
  // The parts in the boxes that already have a label (as planned, for labels bought before parts were counted).
  const bought = boxes.map((b, k) => (k !== i && slots[k] && slots[k].label ? slots[k].label.parts ?? boxParts(b) ?? 0 : null)).filter((n) => n !== null);
  const others = bought.reduce((t, n) => t + n, 0), lastBox = bought.length === boxes.length - 1;
  return { ...o, others, lastBox, delivery, label: slot.label, labelDraft: slot.labelDraft, oldLabels: slot.oldLabels, ...(to ? { shipTo: to } : {}), boxNo: i, boxCount: boxes.length };
}

// ---------- the card on the order page ----------
// say: what the last button did, shown on its own card: { msg, box }.
export function labelCard(o, env, url, say) {
  const boxes = o.delivery && o.delivery.id !== 'pickup' && manyBoxes(o);
  return (boxes ? boxes.map((_, i) => oneCard(boxView(o, i), env, url, say && say.box === i ? say.msg : '')).join('') : oneCard(o, env, url, say && say.msg)) + COUNT_JS;
}
// Checks the count, then buys. The server checks it again (countTrouble). No confirm() popup: some browsers block them without a word, and
// then nothing is bought and nothing says so (HV-261226-93E0, 2026-12-28). The button names the service and price instead, and goes gray
// once pressed so it can't be pressed twice.
const COUNT_JS = `<script>function buyLabel(f){var r=f.querySelector('input[name=rate]:checked'),c=f.elements.count,e=f.querySelector('.count-bad'),n=/^\\s*\\d+\\s*$/.test(c.value)?+c.value:0,left=+c.dataset.left,skip=f.elements.anyway.checked,bad='';
if(!r)return false;if(!n)bad='Count the parts in the box and type how many.';else if(!skip&&(c.dataset.exact?n!==left:n>left))bad='You counted '+n+', but '+left+(left===1?' part belongs':' parts belong')+(c.dataset.exact?' in this box: ':' in the boxes still to ship: ')+Math.abs(left-n)+(n<left?' missing.':' too many.')+' Check the box before buying.';
e.textContent=bad;e.hidden=!bad;if(bad){c.focus();return false}if(f.elements.insure.checked&&!worth(f)){e.textContent='Type the value to insure, from $1 to $${INSURE.max}, or untick Insure this package.';e.hidden=false;f.elements.value.focus();return false}var b=f.querySelector('.buy');b.disabled=true;b.style.opacity=.5;b.textContent='Buying the label…';return true}
function worth(f){var v=/^\\s*\\$?[\\d,]*\\.?\\d*\\s*$/.test(f.elements.value.value)?+f.elements.value.value.replace(/[$,\\s]/g,''):0;return v>=1&&v<=${INSURE.max}?v:0}
function buyName(f){var r=f.querySelector('input[name=rate]:checked'),b=f.querySelector('.buy');b.disabled=false;b.style.opacity=1;b.textContent='Buy label'+(r?': '+r.dataset.name+', '+r.dataset.price:'')+(r&&f.elements.insure.checked&&worth(f)?' + $'+Math.max(.01,Math.round(worth(f)*${INSURE.rate}*100)/100).toFixed(2)+' insurance':'')}
function buyNames(){document.querySelectorAll('.buy').forEach(function(b){buyName(b.form)})}buyNames();addEventListener('pageshow',buyNames)</script>`;
// Insurance bought with the label. EasyPost insures what the parts sold for: not setup, rush, shipping, or tax. One box of several gets
// its share by the number of parts in it.
export const insureFee = (v) => Math.max(0.01, Math.round(v * INSURE.rate * 100) / 100);
export function insureValue(o) {
  const lines = o.lines.reduce((t, l) => t + (+l.total || 0), 0), whole = Math.max(0, lines - (+o.discount || 0));
  const total = totalParts(o), { want } = partsDue(o), share = o.boxCount > 1 ? (want && total ? Math.min(1, want / total) : 1 / o.boxCount) : 1;
  return Math.min(INSURE.max, Math.round(whole * share * 100) / 100);
}
function insureBox(o) {
  const v = insureValue(o);
  return `<div style="margin:12px 0 0;padding:14px 16px;border:1px solid #cfd3cf;border-radius:12px;background:#fff">
      <label class="row" style="color:#0f1316;font-size:16px;font-weight:700"><input type="checkbox" name="insure" value="1"> Insure this package${v > 0 ? ` (about ${money(insureFee(v))})` : ''}</label>
      <label style="margin-top:10px;color:#0f1316;font-size:15px">Value of the parts ($)<input type="text" inputmode="decimal" name="value" value="${v > 0 ? v.toFixed(2) : ''}" autocomplete="off" maxlength="8" style="width:120px"></label>
      <p class="muted" style="margin:8px 0 0">EasyPost charges 1% of the value, up to $${INSURE.max.toLocaleString('en-US')}. Without it, UPS Ground and USPS Ground Advantage cover up to $100. Use what the parts sold for, not setup, rush, or shipping.</p></div>`;
}
// What to pack and the count to type, above the Buy button.
function countBox(o) {
  const { total, left, exact, want } = partsDue(o), many = o.boxCount > 1;
  const list = many ? ((o.delivery.box && o.delivery.box.contents) || []).map((s) => `<li>${esc(s)}</li>`) : o.lines.map((l, i) => `<li><b>${lineParts(l)}</b> · Part ${i + 1}: ${esc(l.item.kind === 'file' ? l.item.fileName : l.text)}${eachOf(l.item) > 1 ? ` (${esc(l.item.qty)} × ${eachOf(l.item)} in the drawing)` : ''}</li>`);
  return `<div style="margin:16px 0 0;padding:14px 16px;border:2px solid #0f1316;border-radius:12px;background:#fafaf8">
      <div style="font-size:20px;font-weight:700">${many ? `${want ? `${partsWord(want)} in this box` : 'Count this box'}` : `${partsWord(total)} to pack`}</div>
      ${many ? `<div class="muted">The whole order is ${partsWord(total)}${o.others ? `, ${o.others} already in labeled boxes` : ''}.${exact ? '' : ' Packing it differently is fine: the last box has to bring it to the total.'}</div>` : ''}
      ${list.length ? `<ul style="margin:8px 0 0;padding-left:20px">${list.join('')}</ul>` : ''}
      <label style="margin-top:12px;color:#0f1316;font-size:15px;font-weight:600">How many parts did you count in the box?<input type="text" inputmode="numeric" name="count" autocomplete="off" maxlength="6" data-left="${left}"${exact ? ' data-exact="1"' : ''} style="width:120px;font-size:20px;font-weight:700"></label>
      <p class="count-bad" role="alert" hidden style="margin:10px 0 0;color:#8a2b1d;font-weight:600"></p>
      <details style="margin-top:10px"><summary class="muted" style="cursor:pointer">Shipping a different number on purpose?</summary><label class="row" style="margin-top:8px;color:#0f1316;font-size:14px"><input type="checkbox" name="anyway" value="1"> Buy the label anyway. It’s noted in the order’s history.</label></details></div>`;
}
const DONE = /^(Box \d+: )?(Label bought|Label voided|Prices are below|This order already has a label)/;
const sayBox = (msg) => (msg ? `<div role="status" style="margin:0 0 14px;padding:12px 16px;border-radius:10px;font-weight:600;${DONE.test(msg) ? 'background:#e3f5e8;border:1px solid #bfe3c9' : 'background:#fdecea;border:1px solid #f5c6c0;color:#8a2b1d'}">${esc(msg)}</div>` : '');
function oneCard(o, env, url, say) {
  if (!o.delivery || o.delivery.id === 'pickup') return '';
  if (o.delivery.id === 'freight') return `<div class="card noprint" id="label"><h2 style="margin-top:0">Freight</h2><p class="sub" style="margin:0">Over what UPS takes, so there’s no label to buy here. The customer has paid for the parts only. Get a freight price, add ${money(SHIPPING.freight.perPallet)} per pallet, and send it with the <b>Freight price</b> email below. Once it’s paid and picked up, type the carrier’s tracking number and set the status to Shipped.</p></div>`;
  const key = labelKey(env, url, o), base = `/admin/order/${o.ref}/label`;
  const many = o.boxCount > 1, b = o.delivery.box || {}, boxIn = many ? `<input type="hidden" name="box" value="${o.boxNo}">` : '';
  const head = `<div class="card noprint" id="label${many ? o.boxNo + 1 : ''}"><h2 style="margin-top:0">Shipping label${many ? `, box ${o.boxNo + 1} of ${o.boxCount}` : ''}</h2>${many ? `<p class="sub">${esc(b.name)} (${esc(b.l)}″ × ${esc(b.w)}″ × ${esc(b.h)}″), about ${Math.ceil(b.packedLb)} lb: ${esc((b.contents || []).join(', '))}</p>` : ''}${sayBox(say)}`;
  const old = (o.oldLabels || []).map((l) => `<div class="muted">Voided: ${esc(l.label)} ${money(l.rate)}, tracking ${esc(l.tracking)} (refund ${esc(l.refund || 'asked')}, ${esc((l.voidedAt || '').slice(0, 10))})</div>`).join('');
  if (o.label) {
    const l = o.label;
    return `${head}${l.test ? '<p class="sub"><b>Test label</b> (EasyPost test key): not a real label.</p>' : ''}
      <dl class="kv"><dt>Service</dt><dd>${esc(l.label)}</dd><dt>Label cost</dt><dd class="mono">${money(l.rate)}${o.delivery.live ? ` <span class="muted">(priced at ${money(o.delivery.live.rate)} at checkout)</span>` : ''}</dd>
      ${l.parts ? `<dt>Parts packed</dt><dd><b>${esc(l.parts)}</b>${many ? ` in this box. The order has ${totalParts(o)}.` : ` of ${totalParts(o)}`}</dd>` : ''}
      <dt>Insurance</dt><dd>${l.insured ? `Insured for ${money(l.insured)}${l.insureFee ? ` (${money(l.insureFee)})` : ''}` : 'Not insured. The carrier’s own coverage only.'}</dd>
      <dt>Tracking</dt><dd class="mono">${l.trackUrl ? `<a href="${esc(l.trackUrl)}">${esc(l.tracking)}</a>` : esc(l.tracking)}</dd><dt>Bought</dt><dd>${esc((l.at || '').slice(0, 16).replace('T', ' '))} UTC</dd></dl>
      <div class="row" style="margin-top:12px"><a class="btn" href="${base}/print${many ? `?box=${o.boxNo}` : ''}" target="_blank">Print label (4×6 PDF)</a><a class="btn light" href="${esc(l.labelUrl)}">Label image</a>
      <form method="post" action="${base}" onsubmit="return confirm('Void this label and ask EasyPost for a refund? Only do this if the package hasn\\'t been handed to the carrier.')">${boxIn}<input type="hidden" name="act" value="void"><button class="light">Void label</button></form></div>${old}</div>`;
  }
  if (!key) {
    const why = o.livemode === false ? 'This is a Stripe test order, so it can only get a test label: add the EASYPOST_TEST_API_KEY secret.'
      : o.livemode === true || /(^|\.)hudsoncnc\.com$/i.test(url.hostname) ? 'Add the EASYPOST_API_KEY secret to the Worker to buy labels here (worker/README.md).'
      : 'Real labels are bought only on hudsoncnc.com. Add EASYPOST_TEST_API_KEY to buy test labels on this test site.';
    return `${head}<p class="sub">${why}</p>${old}</div>`;
  }
  const t = o.labelDraft && o.labelDraft.form ? o.labelDraft.form : { ...shipTo(o), ...parcelOf(o) };
  const f = (name, label, val, attrs = '') => `<label>${label}<input type="text" name="${name}" value="${esc(val ?? '')}" ${attrs}></label>`;
  const d = o.labelDraft;
  const fresh = d && d.rates && Date.now() - Date.parse(d.at) < DRAFT_HOURS * 3600e3;
  // The weight and box first (the usual change), then the address. Folded away once there are prices to pick from.
  const form = `<details${fresh && d.rates.length ? '' : ' open'} style="margin-top:${fresh ? 16 : 0}px"><summary style="cursor:pointer;font-weight:600">${fresh ? 'Change the weight, box or address' : 'Weight, box and address'}</summary>
      <form method="post" action="${base}" style="margin-top:10px">${boxIn}<input type="hidden" name="act" value="rates">
      <div style="display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px">${f('weight', 'Weight (lb)', t.weight, 'inputmode="decimal"')}${f('length', 'L (in)', t.length, 'inputmode="decimal"')}${f('width', 'W (in)', t.width, 'inputmode="decimal"')}${f('height', 'Depth (in)', t.height, 'inputmode="decimal"')}</div>
      <div class="grid" style="margin-top:8px">${f('name', 'Name', t.name)}${f('street1', 'Street', t.street1)}${f('street2', 'Street 2', t.street2)}${f('city', 'City', t.city)}
      <div style="display:grid;grid-template-columns:4em minmax(0,1fr);gap:8px">${f('state', 'State', t.state, 'maxlength="2"')}${f('zip', 'ZIP', t.zip, 'inputmode="numeric"')}</div>${f('phone', 'Phone', t.phone, 'inputmode="tel"')}</div>
      <div class="row" style="margin-top:12px"><button${fresh ? ' class="light"' : ''}>${d ? 'Get prices again' : 'Get label prices'}</button><span class="muted">Weigh the packed box and fix the weight first.${key.test ? ' Test key: test labels only.' : ''}</span></div></form></details>`;
  let rates = '';
  if (fresh) {
    const paid = o.delivery.live;
    const pick = (paid && d.rates.find((r) => r.carrier.toUpperCase().startsWith(paid.carrier.toUpperCase()) && r.service === paid.service)) || d.rates[0];
    rates = d.rates.length ? `<form method="post" action="${base}" onsubmit="return buyLabel(this)" onchange="buyName(this)" oninput="buyName(this)">
      ${boxIn}<input type="hidden" name="act" value="buy"><p class="sub" style="margin:0 0 8px">${esc(d.form.weight)} lb, ${esc(d.form.length)} × ${esc(d.form.width)} × ${esc(d.form.height)} in, to ${esc(d.form.name)}, ${esc(d.form.city)} ${esc(d.form.state)} ${esc(d.form.zip)}</p>
      ${d.rates.map((r) => `<label style="display:grid;grid-template-columns:22px minmax(0,1fr) auto;gap:2px 10px;align-items:start;color:#0f1316;font-size:15px;margin:10px 0"><input type="radio" name="rate" value="${esc(r.id)}" data-name="${esc(r.name)}" data-price="${money(r.rate)}"${r === pick ? ' checked' : ''} style="margin-top:3px"><b>${esc(r.name)}</b><span class="mono">${money(r.rate)}</span><span class="muted" style="grid-column:2/-1">${r.days ? `${esc(r.days)} days` : ''}${paid && r === pick ? `${r.days ? ' · ' : ''}customer paid for this service` : ''}</span></label>`).join('')}
      ${countBox(o)}${insureBox(o)}
      <div class="row" style="margin-top:12px"><button class="buy">Buy label</button>${paid ? `<span class="muted">Customer paid ${money(o.delivery.amount)}${many ? ' for this box' : ''}: ${money(paid.rate)} label plus ${money(paid.packing)} packing.</span>` : ''}</div></form>`
      : `<p class="sub">EasyPost found no prices for this box and address.${d.messages ? ` ${esc(d.messages)}` : ''}</p>`;
  }
  return `${head}${rates}${form}${old}</div>`;
}
function parcelOf(o) {
  const b = (o.delivery && o.delivery.box) || {};
  return { length: b.l || '', width: b.w || '', height: b.h || '', weight: b.packedLb ? Math.ceil(b.packedLb * 10) / 10 : Math.ceil((o.weightLb || 1) * 10) / 10 };
}

// ---------- the buttons ----------
// Returns a message for the order page. Changes the order; the caller saves it.
export async function labelPost(request, env, url, o) {
  const form = await request.formData(), boxes = manyBoxes(o);
  if (!boxes) return oneLabel(form, env, url, o);
  const i = parseInt(form.get('box'), 10);
  if (!(i >= 0 && i < boxes.length)) return 'Pick a box.';
  const v = boxView(o, i), was = o.status, before = v.log.length;
  const msg = await oneLabel(form, env, url, v);
  o.boxLabels = boxes.map((_, k) => (k === i ? { label: v.label, labelDraft: v.labelDraft, oldLabels: v.oldLabels } : (o.boxLabels || [])[k] || {}));
  const have = labelsOf(o), now = new Date().toISOString();
  if (v.status !== was) v.log.splice(before, v.log.length, ...v.log.slice(before).filter((x) => !/^Status: /.test(x.text)));   // the whole order's status is set here
  for (const x of v.log.slice(before)) x.text = `Box ${i + 1} of ${boxes.length}: ${x.text}`;
  if (form.get('act') !== 'rates') o.tracking = have.map((l) => l.tracking).filter(Boolean).join(', ');
  if (have.length === boxes.length && ['new', 'hold', 'cut', 'ready'].includes(o.status)) { o.status = 'shipped'; o.log.push({ at: now, text: 'Status: Shipped' }); }
  else if (have.length < boxes.length && o.status === 'shipped' && form.get('act') === 'void') { o.status = 'cut'; o.log.push({ at: now, text: 'Status: Cut, ready to ship' }); }
  const all = have.reduce((t, l) => t + (l.parts || 0), 0);
  return `Box ${i + 1}: ${msg}${form.get('act') === 'buy' && v.label && have.length === boxes.length && have.every((l) => l.parts) ? ` ${all} of ${partsWord(totalParts(o))} packed.` : ''}`;
}
async function oneLabel(form, env, url, o) {
  const act = String(form.get('act') || '');
  const key = labelKey(env, url, o);
  if (!key) return 'Labels need the EasyPost key for this order.';
  const now = new Date().toISOString();
  const s = SHIPPING.live.from;

  if (act === 'rates') {
    if (o.label) return 'This order already has a label. Void it first.';
    const g = (k, n = 80) => String(form.get(k) || '').trim().slice(0, n);
    const t = { name: g('name'), street1: g('street1'), street2: g('street2'), city: g('city', 40), state: g('state', 2).toUpperCase(), zip: g('zip', 10), phone: g('phone', 30), email: ((o.paid && o.paid.customer) || {}).email || '',
      length: g('length', 8), width: g('width', 8), height: g('height', 8), weight: g('weight', 8) };
    const L = num(t.length, 1, 108), W = num(t.width, 1, 108), H = num(t.height, 0.1, 108), lb = num(t.weight, 0.05, 150);
    o.labelDraft = { at: now, form: t, rates: null };
    if (!t.name || !t.street1 || !t.city || !/^[A-Z]{2}$/.test(t.state) || !/^\d{5}(-\d{4})?$/.test(t.zip)) return 'Fill in the name, street, city, 2-letter state, and ZIP.';
    if (!L || !W || !H || !lb) return 'Fill in the box size and packed weight.';
    { const [a, b, c] = [L, W, H].map(Math.ceil).sort((x, y) => y - x); if (a + 2 * (b + c) > 165) return `That box is ${a + 2 * (b + c)}″ in length plus girth. UPS stops at 165″ and charges about $1,900 over that. Make it smaller, or send it freight.`; }
    const r = await easypost(env, key.key, 'POST', '/v2/shipments', { shipment: {
      reference: o.boxCount > 1 ? `${o.number} box ${o.boxNo + 1}/${o.boxCount}` : o.number,
      from_address: { name: 'Hudson Valley CNC', company: 'Hudson Valley CNC', street1: s.street1, city: s.city, state: s.state, zip: s.zip, country: s.country, phone: s.phone, email: s.email },
      to_address: { name: t.name, street1: t.street1, street2: t.street2 || undefined, city: t.city, state: t.state, zip: t.zip, country: 'US', phone: t.phone || undefined, email: t.email || undefined },
      parcel: { length: L, width: W, height: H, weight: Math.ceil(lb * 16 * 10) / 10 },
      options: { label_format: 'PNG', print_custom_1: o.boxCount > 1 ? `${o.number} ${o.boxNo + 1}/${o.boxCount}` : o.number },
    } });
    if (!r.ok) return r.error;
    const sh = r.data;
    o.labelDraft = { at: now, form: t, shipment: sh.id, test: key.test,
      rates: (sh.rates || []).map((x) => ({ id: x.id, carrier: x.carrier, service: x.service, name: serviceName(x.carrier, x.service), rate: +x.rate, days: x.delivery_days || null }))
        .filter((x) => x.rate > 0).sort((a, b) => a.rate - b.rate),
      messages: (sh.messages || []).map((m) => `${m.carrier || ''}: ${m.message || ''}`).join(' ').slice(0, 400) };
    return o.labelDraft.rates.length ? 'Prices are below. Pick one and buy the label.' : 'EasyPost found no prices. Check the address and box.';
  }

  if (act === 'buy') {
    if (o.label) return 'This order already has a label. Void it first.';
    const d = o.labelDraft, id = String(form.get('rate') || '');
    const rate = d && d.rates && d.rates.find((x) => x.id === id);
    if (!rate || !d.shipment) return 'Get label prices first.';
    if (Date.now() - Date.parse(d.at) > DRAFT_HOURS * 3600e3) return 'Those prices are old. Get label prices again.';
    const trouble = countTrouble(o, form.get('count')), counted = parseInt(form.get('count'), 10), anyway = form.get('anyway') === '1' && counted > 0;
    if (trouble && !anyway) return `Label not bought. ${trouble}`;
    let insure = 0;
    if (form.get('insure') === '1') {
      const t = String(form.get('value') || '').replace(/[$,\s]/g, '');
      insure = /^\d+(\.\d*)?$/.test(t) ? Math.round(+t * 100) / 100 : 0;
      if (!(insure >= 1 && insure <= INSURE.max)) return `Label not bought. Type the value to insure, from $1 to $${INSURE.max}, or untick Insure this package.`;
    }
    const r = await easypost(env, key.key, 'POST', `/v2/shipments/${encodeURIComponent(d.shipment)}/buy`, { rate: { id: rate.id }, ...(insure ? { insurance: insure.toFixed(2) } : {}) });
    // Pressed twice, or the answer got lost: if EasyPost did sell this label, keep it rather than losing track of it.
    if (!r.ok) {
      const had = await easypost(env, key.key, 'GET', `/v2/shipments/${encodeURIComponent(d.shipment)}`);
      if (!(had.ok && had.data.postage_label && had.data.tracking_code)) return `Label not bought. ${r.error}`;
      r.data = had.data;
    }
    // What EasyPost says it insured and charged, not what was asked for.
    const sh = r.data, sel = sh.selected_rate || rate, insured = +sh.insurance || 0, paidFee = +((sh.fees || []).find((x) => x.type === 'InsuranceFee') || {}).amount || 0;
    o.label = { shipment: sh.id, carrier: carrierName(sel.carrier), service: sel.service, label: serviceName(sel.carrier, sel.service), rate: +sel.rate,
      tracking: sh.tracking_code || '', trackUrl: (sh.tracker && sh.tracker.public_url) || '', labelUrl: (sh.postage_label && sh.postage_label.label_url) || '', at: now, test: key.test,
      to: d.form, parts: counted, ...(insured ? { insured, insureFee: paidFee || insureFee(insured) } : {}) };
    delete o.labelDraft;
    o.tracking = o.label.tracking;
    o.log.push({ at: now, text: `Label bought: ${o.label.label} ${money(o.label.rate)}, tracking ${o.label.tracking}${key.test ? ' (test)' : ''}` }, { at: now, text: `Parts counted: ${counted}${o.boxCount > 1 ? '' : ` of ${totalParts(o)}`}${trouble ? ', bought anyway on purpose' : ''}` });
    if (insured) o.log.push({ at: now, text: `Insured for ${money(insured)} (${money(o.label.insureFee)})` });
    else if (insure) o.log.push({ at: now, text: 'Insurance was asked for, but EasyPost didn’t confirm it' });
    if (['new', 'hold', 'cut', 'ready'].includes(o.status)) { o.status = 'shipped'; o.log.push({ at: now, text: 'Status: Shipped' }); }
    return `Label bought: ${o.label.label}, ${money(o.label.rate)}${insured ? `, insured for ${money(insured)}` : ''}.${insure && !insured ? ' EasyPost didn’t confirm the insurance: check it on their website before you ship.' : ''} Print it below.`;
  }

  if (act === 'void') {
    const l = o.label;
    if (!l) return 'No label to void.';
    const r = await easypost(env, key.key, 'POST', `/v2/shipments/${encodeURIComponent(l.shipment)}/refund`);
    if (!r.ok) return r.error;
    const st = r.data.refund_status || 'submitted';
    if (st === 'rejected' || st === 'not_applicable') return `EasyPost wouldn't refund this label (${st}). It may already have been scanned.`;
    o.oldLabels = [...(o.oldLabels || []), { ...l, refund: st, voidedAt: now }];
    delete o.label;
    if (o.tracking === l.tracking) o.tracking = '';
    o.log.push({ at: now, text: `Label voided: ${l.label} ${money(l.rate)}, refund ${st}` });
    if (o.status === 'shipped') { o.status = 'cut'; o.log.push({ at: now, text: 'Status: Cut, ready to ship' }); }
    return `Label voided. EasyPost refund: ${st}.`;
  }
  return 'Unknown action.';
}

// ---------- print ----------
// The label as a 4 x 6 PDF (worker/label-pdf.js), made from its PNG each time. Works for labels bought before this too.
// Null when there's no label; { error } when it can't be made.
export async function printPdf(o, box) {
  const boxes = manyBoxes(o), i = parseInt(box, 10);
  if (boxes) { if (!(i >= 0 && i < boxes.length)) return null; o = boxView(o, i); }
  if (!o.label || !o.label.labelUrl) return null;
  const name = `Label ${o.number}${boxes ? ` box ${i + 1} of ${boxes.length}` : ''}`;
  try {
    const res = await fetch(o.label.labelUrl, { signal: AbortSignal.timeout(15000) });
    if (!res.ok) throw new Error(`error ${res.status}`);
    const pdf = await labelPdf(new Uint8Array(await res.arrayBuffer()), name);
    return new Response(pdf, { headers: { 'content-type': 'application/pdf', 'content-disposition': `inline; filename="${name.replace(/[^\w .-]/g, '')}.pdf"`, 'cache-control': 'no-store', 'x-robots-tag': 'noindex' } });
  } catch (err) {
    return { error: `Couldn't make the label PDF (${err && err.message}). Try again, or use Label image.` };
  }
}
