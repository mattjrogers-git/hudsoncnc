// Shipping labels from EasyPost, bought from an order's page at /admin/order/<ref> (Matt, 2026-12-15).
//
//   1. Get label prices: the order's address, box size, and packed weight (all editable first) go to EasyPost as a
//      shipment (POST /v2/shipments). Its rates are kept on the order as labelDraft.
//   2. Buy label: the chosen rate is bought (POST /v2/shipments/:id/buy). The label (a 4x6 PNG), tracking number and
//      tracking page are kept on the order as label, the tracking number fills in, and the order moves to Shipped.
//   3. Print label: /admin/order/<ref>/label/print shows the label at 4 x 6 inches for the shipping label printer.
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

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = (n) => '$' + (+n || 0).toFixed(2);
const num = (v, lo, hi) => { const n = parseFloat(v); return Number.isFinite(n) && n >= lo && n <= hi ? n : null; };
const DRAFT_HOURS = 24;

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
  return { ...o, delivery, label: slot.label, labelDraft: slot.labelDraft, oldLabels: slot.oldLabels, ...(to ? { shipTo: to } : {}), boxNo: i, boxCount: boxes.length };
}

// ---------- the card on the order page ----------
export function labelCard(o, env, url) {
  const boxes = o.delivery && o.delivery.id !== 'pickup' && manyBoxes(o);
  return boxes ? boxes.map((_, i) => oneCard(boxView(o, i), env, url)).join('') : oneCard(o, env, url);
}
function oneCard(o, env, url) {
  if (!o.delivery || o.delivery.id === 'pickup') return '';
  if (o.delivery.id === 'freight') return `<div class="card noprint" id="label"><h2 style="margin-top:0">Freight</h2><p class="sub" style="margin:0">Over what UPS takes, so there’s no label to buy here. The customer has paid for the parts only. Get a freight price, add ${money(SHIPPING.freight.perPallet)} per pallet, and send it with the <b>Freight price</b> email below. Once it’s paid and picked up, type the carrier’s tracking number and set the status to Shipped.</p></div>`;
  const key = labelKey(env, url, o), base = `/admin/order/${o.ref}/label`;
  const many = o.boxCount > 1, b = o.delivery.box || {}, boxIn = many ? `<input type="hidden" name="box" value="${o.boxNo}">` : '';
  const head = `<div class="card noprint" id="label${many ? o.boxNo + 1 : ''}"><h2 style="margin-top:0">Shipping label${many ? `, box ${o.boxNo + 1} of ${o.boxCount}` : ''}</h2>${many ? `<p class="sub">${esc(b.name)} (${esc(b.l)}″ × ${esc(b.w)}″ × ${esc(b.h)}″), about ${Math.ceil(b.packedLb)} lb: ${esc((b.contents || []).join(', '))}</p>` : ''}`;
  const old = (o.oldLabels || []).map((l) => `<div class="muted">Voided: ${esc(l.label)} ${money(l.rate)}, tracking ${esc(l.tracking)} (refund ${esc(l.refund || 'asked')}, ${esc((l.voidedAt || '').slice(0, 10))})</div>`).join('');
  if (o.label) {
    const l = o.label;
    return `${head}${l.test ? '<p class="sub"><b>Test label</b> (EasyPost test key): not a real label.</p>' : ''}
      <dl class="kv"><dt>Service</dt><dd>${esc(l.label)}</dd><dt>Label cost</dt><dd class="mono">${money(l.rate)}${o.delivery.live ? ` <span class="muted">(priced at ${money(o.delivery.live.rate)} at checkout)</span>` : ''}</dd>
      <dt>Tracking</dt><dd class="mono">${l.trackUrl ? `<a href="${esc(l.trackUrl)}">${esc(l.tracking)}</a>` : esc(l.tracking)}</dd><dt>Bought</dt><dd>${esc((l.at || '').slice(0, 16).replace('T', ' '))} UTC</dd></dl>
      <div class="row" style="margin-top:12px"><a class="btn" href="${base}/print${many ? `?box=${o.boxNo}` : ''}" target="_blank">Print label (4×6)</a><a class="btn light" href="${esc(l.labelUrl)}">Label image</a>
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
    rates = d.rates.length ? `<form method="post" action="${base}" onsubmit="var r=this.querySelector('input[name=rate]:checked');return !!r&&confirm('Buy '+r.dataset.name+' for '+r.dataset.price+'?')">
      ${boxIn}<input type="hidden" name="act" value="buy"><p class="sub" style="margin:0 0 8px">${esc(d.form.weight)} lb, ${esc(d.form.length)} × ${esc(d.form.width)} × ${esc(d.form.height)} in, to ${esc(d.form.name)}, ${esc(d.form.city)} ${esc(d.form.state)} ${esc(d.form.zip)}</p>
      ${d.rates.map((r) => `<label style="display:grid;grid-template-columns:22px minmax(0,1fr) auto;gap:2px 10px;align-items:start;color:#0f1316;font-size:15px;margin:10px 0"><input type="radio" name="rate" value="${esc(r.id)}" data-name="${esc(r.name)}" data-price="${money(r.rate)}"${r === pick ? ' checked' : ''} style="margin-top:3px"><b>${esc(r.name)}</b><span class="mono">${money(r.rate)}</span><span class="muted" style="grid-column:2/-1">${r.days ? `${esc(r.days)} days` : ''}${paid && r === pick ? `${r.days ? ' · ' : ''}customer paid for this service` : ''}</span></label>`).join('')}
      <div class="row" style="margin-top:12px"><button>Buy label</button>${paid ? `<span class="muted">Customer paid ${money(o.delivery.amount)}${many ? ' for this box' : ''}: ${money(paid.rate)} label plus ${money(paid.packing)} packing.</span>` : ''}</div></form>`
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
  return `Box ${i + 1}: ${msg}`;
}
async function oneLabel(form, env, url, o) {
  const act = String(form.get('act') || '');
  const key = labelKey(env, url, o);
  if (!key) return 'Labels need the EasyPost key for this order.';
  const now = new Date().toISOString();
  const s = SHIPPING.live.from;

  if (act === 'rates') {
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
    const r = await easypost(env, key.key, 'POST', `/v2/shipments/${encodeURIComponent(d.shipment)}/buy`, { rate: { id: rate.id } });
    if (!r.ok) return r.error;
    const sh = r.data, sel = sh.selected_rate || rate;
    o.label = { shipment: sh.id, carrier: carrierName(sel.carrier), service: sel.service, label: serviceName(sel.carrier, sel.service), rate: +sel.rate,
      tracking: sh.tracking_code || '', trackUrl: (sh.tracker && sh.tracker.public_url) || '', labelUrl: (sh.postage_label && sh.postage_label.label_url) || '', at: now, test: key.test,
      to: d.form };
    delete o.labelDraft;
    o.tracking = o.label.tracking;
    o.log.push({ at: now, text: `Label bought: ${o.label.label} ${money(o.label.rate)}, tracking ${o.label.tracking}${key.test ? ' (test)' : ''}` });
    if (['new', 'hold', 'cut', 'ready'].includes(o.status)) { o.status = 'shipped'; o.log.push({ at: now, text: 'Status: Shipped' }); }
    return `Label bought: ${o.label.label}, ${money(o.label.rate)}. Print it below.`;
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
export function printPage(o, box) {
  if (manyBoxes(o)) { const i = parseInt(box, 10); if (!(i >= 0 && i < manyBoxes(o).length)) return null; o = boxView(o, i); }
  if (!o.label || !o.label.labelUrl) return null;
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Label ${esc(o.number)}</title>
<style>@page{size:4in 6in;margin:0}*{box-sizing:border-box}body{margin:0;background:#ddd;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Inter,sans-serif}
.bar{padding:12px;text-align:center;font-size:14px}.bar button{font:600 15px/1 inherit;padding:10px 18px;border-radius:999px;border:0;background:#0f1316;color:#fff;cursor:pointer}
img{display:block;width:4in;height:6in;margin:0 auto 12px;background:#fff;object-fit:contain}
@media print{body{background:#fff}.bar{display:none}img{margin:0}}</style></head><body>
<div class="bar"><button onclick="print()">Print</button> Print at actual size (100%), no margins, on the 4×6 label printer.${o.label.test ? ' <b>Test label: not real.</b>' : ''}</div>
<img src="${esc(o.label.labelUrl)}" alt="Shipping label for ${esc(o.number)}"></body></html>`;
}
