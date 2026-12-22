// Live shipping prices from EasyPost (Matt, 2026-12-15).
//
// The cart sends the customer's ZIP; the server picks the box or boxes (pickBoxes in shop/pricing.js) and asks EasyPost for the label
// price from the shop to that ZIP. The cheapest of SHIPPING.live.services is charged, plus the box's packing amount
// (pickRates; an order in several boxes gets one service for all of them). Nothing is bought here: labels are bought from the order page (worker/labels.js).
//
// Needs the Worker secret EASYPOST_API_KEY, with UPS turned on under EasyPost's carrier accounts (USPS is on by default).
// Without the key, with SHIPPING.live.enabled off, or when EasyPost doesn't answer in time, quoteRate returns null and the
// flat box prices in shop/pricing.js are used instead, so checkout never stops because of shipping.
//
// EasyPost: POST /beta/rates (prices without creating a shipment), then POST /v2/shipments if that gives no rates.
// Parcel sizes are in inches and weight in ounces. Basic auth with the API key as the user name.
import { SHIPPING, pickRates } from '../shop/pricing.js';

export const liveOn = (env) => !!(SHIPPING.live && SHIPPING.live.enabled && env && env.EASYPOST_API_KEY);
// "12561" or "12561-1234" -> "12561"; anything else -> null.
export const cleanZip = (z) => { const m = String(z || '').trim().match(/^(\d{5})(?:-\d{4})?$/); return m ? m[1] : null; };

// The same box, weight, and ZIP asked twice within half an hour gets the same price (per Worker instance).
const CACHE = new Map();
const TTL = 30 * 60 * 1000, MAX = 500, WAIT = 5000;

export async function quoteRate(env, boxes, zip, fetcher = fetch) {
  zip = cleanZip(zip);
  if (!liveOn(env) || !Array.isArray(boxes) || !boxes.length || !zip || boxes.some((b) => !(b.h > 0))) return null;
  // Boxes alike in size and weight are asked about once.
  const asked = new Map(), ask = (b) => { const k = boxKey(b, zip); if (!asked.has(k)) asked.set(k, boxRates(env, b, zip, fetcher)); return asked.get(k); };
  const q = pickRates(await Promise.all(boxes.map(ask)), boxes);
  return q ? { ...q, zip } : null;
}
const boxKey = (b, zip) => `${b.l}x${b.w}x${b.h}|${b.packedLb}|${zip}`;

// EasyPost's rates for one box to a ZIP ([] when it doesn't answer).
async function boxRates(env, box, zip, fetcher) {
  const key = boxKey(box, zip), hit = CACHE.get(key);
  if (hit && Date.now() - hit.at < TTL) return hit.rates;
  const shipment = {
    from_address: { company: 'Hudson Valley CNC', ...SHIPPING.live.from },
    // Only the ZIP is known before checkout. Priced as a home address, which costs the same or more with UPS.
    to_address: { zip, country: 'US', residential: true },
    parcel: { length: box.l, width: box.w, height: box.h, weight: Math.max(1, Math.ceil((box.packedLb || 0) * 16 * 10) / 10) },
  };
  const base = (env.EASYPOST_API || 'https://api.easypost.com').replace(/\/$/, '');
  const auth = 'Basic ' + btoa(`${env.EASYPOST_API_KEY}:`);
  let rates = [];
  for (const path of ['/beta/rates', '/v2/shipments']) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), WAIT);
    try {
      const res = await fetcher(base + path, { method: 'POST', headers: { authorization: auth, 'content-type': 'application/json' }, body: JSON.stringify({ shipment }), signal: ctl.signal });
      const out = await res.json().catch(() => null);
      if (res.ok && out && Array.isArray(out.rates) && out.rates.length) { rates = out.rates; break; }
      console.log('easypost', path, res.status, JSON.stringify((out && (out.error || out.messages)) || null).slice(0, 400));
    } catch (e) {
      console.log('easypost', path, e && e.message);
    } finally {
      clearTimeout(timer);
    }
  }
  if (!rates.length) return rates;
  if (CACHE.size >= MAX) CACHE.delete(CACHE.keys().next().value);
  CACHE.set(key, { at: Date.now(), rates });
  return rates;
}
