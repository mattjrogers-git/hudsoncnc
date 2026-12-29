// Order status for customers: the page /track asks POST /api/track (Matt, 2026-12-23).
//
//   { "order": "<ref>" }                 the private link, hudsoncnc.com/track#<ref>: status, tracking, parts, and town
//   { "order": "HV-261223-B4F1" }        a typed order number: status and tracking only. The number is short enough to
//                                        guess, so it never shows a name, address, part, file name, or price.
//
// The ref is after a # in the link, so it never reaches server logs or analytics. Nothing here changes an order: what the
// shop sets on /admin/order/<ref> is what customers see. Shop notes and the order's history text are never sent.
//
// Package scans come from EasyPost, by the shipment id kept with each label (worker/labels.js), and are kept for
// CACHE_MIN minutes. A tracking number typed by hand on the order page links to the carrier's site instead.
import { easypost, labelKey, labelsOf, manyBoxes, shipTo } from './labels.js';

const CACHE_MIN = 15;
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
const REF = /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;

export const trackLink = (site, o) => `${site}/track#${o.ref}`;

export async function trackApi(request, env, url) {
  if (!env.FILES) return json({ error: 'Order status isn’t available right now. Call 845-384-2994.' }, 503);
  let body;
  try { body = await request.json(); } catch { return json({ error: 'Bad request.' }, 400); }
  const asked = String((body && body.order) || '').trim().slice(0, 80);
  if (REF.test(asked.toLowerCase())) {
    const ref = asked.toLowerCase();
    const o = await read(env, `orders/paid/${ref}.json`);
    if (o) return json(await view(env, url, o, true));
    // Just paid: Stripe's message can take a few seconds to arrive.
    const p = await read(env, `orders/pending/${ref}.json`);
    return p ? json({ pending: true, number: numberOf(p) }) : notFound();
  }
  const m = asked.toUpperCase().match(/^(?:HV)?[\s-]*(\d{6})[\s-]*([0-9A-F]{4})$/);
  if (!m) return json({ error: 'Order numbers look like HV-261205-1A2F. Yours is on the page you saw after paying and in our emails.' }, 400);
  const number = `HV-${m[1]}-${m[2]}`;
  // The last four characters start the order's file name, so only orders that could match are read.
  const list = await env.FILES.list({ prefix: `orders/paid/${m[2].toLowerCase()}`, limit: 50 });
  const found = (await Promise.all(list.objects.map((x) => read(env, x.key)))).filter((o) => o && numberOf(o) === number);
  // Two orders with one number: rare, and neither customer should see the other's.
  if (found.length > 1) return json({ error: 'We need to look this one up by hand. Call 845-384-2994 or use the link in your order email.' }, 409);
  return found.length ? json(await view(env, url, found[0], false)) : notFound();
}
const notFound = () => json({ error: 'We couldn’t find that order. Check the number, or call 845-384-2994. A new order can take a minute to show up.' }, 404);
const read = async (env, key) => { const o = await env.FILES.get(key); return o ? o.json() : null; };
const numberOf = (o) => o.number || `HV-${(o.created || '').slice(2, 10).replace(/-/g, '')}-${o.ref.slice(0, 4).toUpperCase()}`;

// ---------- what the customer sees ----------
export async function view(env, url, o, full) {
  const ship = !!(o.delivery && o.delivery.id !== 'pickup'), status = o.status || 'new', lines = o.lines || [];
  const packages = ship && status !== 'cancelled' ? await packagesOf(env, url, o) : [];
  const boxes = ship && manyBoxes(o) ? manyBoxes(o).length : 1;
  const all = (s) => packages.length >= boxes && packages.every((p) => s.includes(p.status));
  const cut = lines.filter((l) => l.cut).length;
  const delivered = ship && (status === 'done' || (status === 'shipped' && all(['delivered'])));
  // A label is often bought before the carrier picks the box up: it isn't on its way until the first scan.
  const waiting = status === 'shipped' && packages.length > 0 && packages.every((p) => p.status === 'pre_transit');
  const trouble = status === 'shipped' && packages.some((p) => ['return_to_sender', 'failure'].includes(p.status));

  const names = ship ? ['Order received', 'Cutting', 'Packed', 'Shipped', 'Delivered'] : ['Order received', 'Cutting', 'Ready for pickup', 'Picked up'];
  const last = names.length - 1;
  // How many steps are finished; the next one is where the order is now.
  const done = status === 'done' || delivered ? last + 1 : status === 'shipped' ? (waiting ? 3 : 4) : status === 'cut' || status === 'ready' ? 3 : 1;
  const at = [o.emailed || o.created, lastCut(o), when(o, /^(All parts cut|Status: (Cut|Ready))/) || (packages[0] && packages[0].bought), packages.map((p) => p.moved).filter(Boolean).sort()[0] || when(o, /^Status: Shipped/), null];
  if (!ship) { at[3] = when(o, /^Status: Picked up/); at.length = 4; }
  else at[4] = packages.map((p) => p.arrived).filter(Boolean).sort().pop() || o.delivered || when(o, /^Status: Picked up/);
  const steps = names.map((name, i) => ({ name, state: i < done ? 'done' : i === done && status !== 'cancelled' ? 'now' : 'next', at: i < done ? at[i] || null : null }));

  let head, text;
  if (status === 'cancelled') [head, text] = ['This order was cancelled', 'If you think this is a mistake, call us.'];
  else if (status === 'hold') [head, text] = ['On hold: we need to hear from you', 'We have a question about your order and have contacted you, or will shortly. Check your email, or call us to get it moving again.'];
  else if (delivered) [head, text] = [boxes > 1 ? 'All boxes delivered' : 'Delivered', 'Something not right? Email or call us and we’ll sort it out.'];
  else if (status === 'done') [head, text] = ['Picked up', 'Thank you. Something not right? Email or call us and we’ll sort it out.'];
  else if (trouble) [head, text] = ['There’s a problem with your delivery', 'See the carrier’s note below, and call us so we can sort it out.'];
  else if (waiting) [head, text] = ['Packed and ready to go', 'The shipping label is made. Tracking starts when the carrier first scans your package.'];
  else if (status === 'shipped' && packages.some((p) => p.status === 'out_for_delivery')) [head, text] = ['Out for delivery today', ''];
  else if (status === 'shipped' && packages.some((p) => p.status === 'available_for_pickup')) [head, text] = ['Waiting at the carrier for pickup', 'The carrier is holding your package. Check their tracking page for the location.'];
  else if (status === 'shipped') [head, text] = ['On its way', ''];
  else if (status === 'ready') [head, text] = ['Ready for pickup', 'Come by 30 Crispell Lane, New Paltz. Visits are by appointment, so call or email first.'];
  else if (status === 'cut' && o.delivery.id === 'freight') [head, text] = ['Cut and ready to ship', 'Your parts are cut. They ship once the freight price we email you is paid.'];
  else if (status === 'cut') [head, text] = ['Cut and ready to ship', 'Your parts are cut. You’ll see tracking here once the shipping label is made.'];
  else if (cut) [head, text] = ['Cutting your parts', `${cut} of ${lines.length} parts cut so far.`];
  else if (o.batched) [head, text] = ['In process', 'Your parts are in our current cutting batch.'];
  else if (o.lead && o.lead.label === 'Ordered in') [head, text] = ['Order received', 'We’re ordering in the material for your job, and cut it after it arrives.'];
  else if (o.rush) [head, text] = ['Rush order received', 'Your parts are at the front of the line.'];
  else [head, text] = ['Order received', 'Your parts are in line to be cut.'];

  const out = { number: numberOf(o), ship, ...(ship && o.delivery.id === 'freight' ? { freight: true } : {}), head, text, tone: ['hold', 'cancelled'].includes(status) || trouble ? 'stop' : delivered || status === 'done' || status === 'ready' ? 'good' : 'going', steps, packages: packages.map(({ bought, moved, arrived, ...p }) => p) };
  // The dates the order page and Stripe promised, until it's ready or shipped, and never once they've gone by.
  const days = o.delivery && o.delivery.days, start = Date.parse(o.created);
  if (['new', 'cut'].includes(status) && Array.isArray(days) && start && start + days[1] * 864e5 > Date.now()) out.expected = days.map((d) => new Date(start + d * 864e5).toISOString());
  if (full) {
    out.parts = lines.map((l) => ({ qty: l.item && l.item.qty, text: l.text, cut: !!l.cut || ['cut', 'ready', 'shipped', 'done'].includes(status) }));
    const to = ship && shipTo(o);
    if (to && to.city) out.to = `${to.city}, ${to.state}`;
  }
  return out;
}
// The last time the shop's log says something, and the last part ticked as cut.
const when = (o, re) => { const x = (o.log || []).filter((l) => re.test(l.text)).pop(); return x ? x.at : null; };
const lastCut = (o) => (o.lines || []).map((l) => l.cut).filter((c) => typeof c === 'string').sort().pop() || null;

// ---------- packages ----------
const WORDS = {
  pre_transit: 'Label made, waiting for the carrier', in_transit: 'On the way', out_for_delivery: 'Out for delivery', delivered: 'Delivered',
  available_for_pickup: 'Waiting for pickup', return_to_sender: 'Being returned to us', failure: 'Delivery problem', cancelled: 'Cancelled', error: 'No tracking yet', unknown: 'No tracking yet',
};
export function carrierLink(carrier, code) {
  const c = String(carrier || '').toUpperCase(), n = String(code || '').replace(/\s+/g, '').toUpperCase();
  if (/^1Z[0-9A-Z]{16}$/.test(n) || (n && c.startsWith('UPS'))) return { carrier: 'UPS', url: `https://www.ups.com/track?tracknum=${encodeURIComponent(n)}` };
  if (/^9\d{19,21}$/.test(n) || (n && c.startsWith('USPS'))) return { carrier: 'USPS', url: `https://tools.usps.com/go/TrackConfirmAction?tLabels=${encodeURIComponent(n)}` };
  return { carrier: carrier || '', url: '' };
}
export async function packagesOf(env, url, o) {
  const labels = labelsOf(o);
  const out = await Promise.all(labels.map(async (l) => {
    const t = await tracker(env, url, o, l);
    return { carrier: l.carrier, service: l.label, tracking: l.tracking, url: carrierLink(l.carrier, l.tracking).url || l.trackUrl || '', bought: l.at, ...(t || { status: 'unknown', words: '', events: [], down: true }) };
  }));
  // Numbers typed on the order page, for labels bought somewhere else.
  const have = new Set(labels.map((l) => l.tracking));
  for (const code of String(o.tracking || '').split(/[,\n]/).map((s) => s.trim()).filter((s) => s && !have.has(s))) out.push({ service: '', tracking: code, ...carrierLink('', code), status: 'unknown', words: '', events: [] });
  return out;
}
async function tracker(env, url, o, l) {
  const key = labelKey(env, url, o);
  if (!key || !l.shipment) return null;
  const cache = typeof caches !== 'undefined' && caches.default, at = `https://hudsoncnc.com/_tracker/${encodeURIComponent(l.shipment)}`;
  try { const hit = cache && await cache.match(at); if (hit) return await hit.json(); } catch { /* ask EasyPost */ }
  const r = await easypost(env, key.key, 'GET', `/v2/shipments/${encodeURIComponent(l.shipment)}`, null, 6000);
  if (!r.ok || !r.data.tracker) { console.log('tracking', l.shipment, r.error || 'no tracker'); return null; }
  const t = clean(r.data.tracker);
  try { if (cache) await cache.put(at, new Response(JSON.stringify(t), { headers: { 'cache-control': `max-age=${CACHE_MIN * 60}` } })); } catch { /* not kept */ }
  return t;
}
export function clean(t) {
  const status = WORDS[t.status] ? t.status : 'unknown';
  const late = /^(delayed|weather_delay|delivery_exception|transit_exception|missorted|held|address_correction|damaged|lost|refused)$/.test(t.status_detail || '') && status !== 'delivered';
  const events = (t.tracking_details || []).filter((d) => d && d.message).map((d) => {
    const p = d.tracking_location || {};
    return { at: d.datetime || null, text: String(d.message).slice(0, 200), place: [p.city, p.state].filter(Boolean).join(', ') };
  }).sort((a, b) => String(b.at || '').localeCompare(String(a.at || ''))).slice(0, 30);
  // Before the first scan the carrier's date assumes the box left the day the label was made, so it isn't shown.
  const eta = ['in_transit', 'out_for_delivery'].includes(status) && t.est_delivery_date ? t.est_delivery_date : null;
  const first = (...s) => ((t.tracking_details || []).filter((d) => d && s.includes(d.status) && d.datetime).map((d) => d.datetime).sort()[0]) || null;
  return { moved: first('in_transit', 'out_for_delivery', 'delivered'), arrived: first('delivered'), status, words: WORDS[status], problem: late ? String(t.status_detail).replace(/_/g, ' ') : '', eta, events };
}
