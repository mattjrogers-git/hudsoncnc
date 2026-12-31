// Hudson Valley CNC: the small server behind custom-cut.html.
// Cloudflare serves every page and image of the site as static files; this Worker only answers /api/*.
//
//   POST /api/upload          store an uploaded SVG or DXF in R2, after checking it can be measured
//   POST /api/ship-rate       a live shipping price to the customer's ZIP from EasyPost (worker/shiprate.js)
//   POST /api/code            can this email use the second-order code? (worker/codes.js)
//   POST /api/exempt/upload    a tax exemption certificate, for a tax-exempt order (worker/exempt.js)
//   POST /api/checkout        re-price the order from shop/pricing.js and open a Stripe Checkout page
//   POST /api/stripe-webhook  when a payment completes, email the shop the order and its drawings
//   POST /api/track           an order's status and package tracking, for the page /track (worker/track.js)
//   GET  /api/file/:id        a signed download link for an uploaded drawing (used in the order email)
//   GET  /api/pricing         prices changed on the admin page, for the quote page (worker/settings.js)
//   GET  /api/quote/:id       the parts of a saved quote, for the quote page (worker/quotes.js)
//   POST /api/quote-email     save the cart as a quote and email its link to the customer (worker/quote-mail.js)
//   GET  /api/again/:ref      the parts of a paid order, to order them again from its private link
//   /api/request...           project requests from the contact page, with their files (worker/requests.js)
//   POST /mcp                 the pricing connector for Claude and ChatGPT, when the MCP variable is "on" (worker/mcp.js)
//   /admin/...                the shop's private order pages and weekly batch files (worker/admin.js)
//
// Setup is in worker/README.md.
import { EmailMessage } from 'cloudflare:email';
import { SIGN, priceCart, withLiveRate, SHOP, MATERIALS, LEAD, RUSH, RUSH_PROMISE, rushDay, fmtBit, SHIPPING, setupWords, profileName } from '../shop/pricing.js';
import { parseDrawing, measure, measureItem, splitParts, piecesOf, withCarve, previewPath } from '../shop/drawing.js';
import { admin, refreshStock } from './admin.js';
import { usePricing, publicSettings } from './settings.js';
import { liveOn, cleanZip, quoteRate } from './shiprate.js';
import { manyBoxes } from './labels.js';
import { putDrawing, safeName } from './uploads.js';
import { getQuote } from './quotes.js';
import { preflight, checkShapes, UPLOAD_LIMITS } from './drawing-guard.js';
import { mcp, mcpOn } from './mcp.js';
import { cleanup } from './cleanup.js';
import { mime } from './mail.js';
import { requestApi, retryEmails } from './requests.js';
import { trackApi, trackLink } from './track.js';
import { mailCustomer, retryCustomerMail, followUps } from './customer-mail.js';
import { checkDeliveries } from './delivery.js';
import { emailQuote } from './quote-mail.js';
import { cleanSource, sourceDetail, FOUND } from './source.js';
import { pricedApi, cleanVisits, recordEmailed, weeklyReport } from './priced.js';
import { TERMS, termsDay } from '../shop/terms.js';
import { countRush } from './rush.js';
import { CODE, codeOff } from '../shop/codes.js';
import { codeProblem, countCustomer, cleanEmail } from './codes.js';
import { certUpload, readExempt, exemptMail } from './exempt.js';
import { stripeCustomer } from './stripe-customer.js';

const MAX_UPLOAD = 5 * 1024 * 1024;
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
const money = (n) => '$' + n.toFixed(2);

export default {
  // wrangler.jsonc, triggers. Every 10 minutes: request and customer emails that are due, and once an hour,
  // which shipped orders were delivered (worker/delivery.js). Once a day: the 90-day cleanup the
  // privacy page promises, "how did your parts turn out" for orders that have arrived, and on Mondays the priced, not ordered report.
  async scheduled(event, env) { if (event.cron === '*/10 * * * *') await Promise.allSettled([retryEmails(env), retryCustomerMail(env), ...(new Date(event.scheduledTime).getUTCMinutes() < 10 ? [checkDeliveries(env)] : [])]); else await Promise.allSettled([cleanup(env), followUps(env), usePricing(env).then(() => weeklyReport(env))]); },
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const p = url.pathname;
    try {
      // Prices changed on the admin page apply to everything below (quote page, checkout, and the batch pages).
      if (p.startsWith('/api/') || p === '/admin' || p.startsWith('/admin/') || (p === '/mcp' && mcpOn(env))) await usePricing(env).catch((e) => console.log('pricing settings', e && e.message));
      const limiter = request.method !== 'POST' ? null : p === '/mcp' ? env.MCP_LIMIT : ['/api/upload', '/api/exempt/upload', '/api/ship-rate', '/api/checkout'].includes(p) ? env.ORDER_LIMIT : ['/api/request', '/api/request/upload'].includes(p) ? env.REQUEST_LIMIT : ['/api/track', '/api/code'].includes(p) ? env.TRACK_LIMIT : p === '/api/quote-email' ? env.QUOTE_LIMIT : p === '/api/priced' ? env.PRICED_LIMIT : null;
      if (await tooFast(limiter, request)) return json({ error: 'Too many requests. Wait a minute and try again.' }, 429);
      if (p === '/mcp') return await mcp(request, env, siteUrl(env, url));
      if (p.startsWith('/api/quote/') && request.method === 'GET') return await getQuote(env, p.slice('/api/quote/'.length));
      if (p === '/api/pricing' && request.method === 'GET') return new Response(JSON.stringify({ ...publicSettings(await usePricing(env)), liveShipping: liveOn(env) }), { headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
      if (p === '/api/quote-email' && request.method === 'POST') return await quoteEmail(request, env, siteUrl(env, url));
      if (p.startsWith('/api/again/') && request.method === 'GET') return await again(env, p.slice('/api/again/'.length));
      if (p === '/api/ship-rate' && request.method === 'POST') return await shipRate(request, env);
      if (p === '/api/priced' && request.method === 'POST') return await pricedApi(request, env);
      if (p === '/api/upload' && request.method === 'POST') return await upload(request, env);
      if (p === '/api/exempt/upload' && request.method === 'POST') return await certUpload(request, env);
      if (p === '/api/code' && request.method === 'POST') { const b = await request.json().catch(() => null), bad = await codeProblem(env, b && b.code, b && b.email); return bad ? json({ error: bad }, 400) : json({ ok: true }); }
      if (p === '/api/checkout' && request.method === 'POST') return await checkout(request, env, url);
      if (p === '/api/stripe-webhook' && request.method === 'POST') return await webhook(request, env, url);
      if (p === '/api/track' && request.method === 'POST') return await trackApi(request, env, url);
      if (p.startsWith('/api/file/') && request.method === 'GET') return await download(env, url);
      if (p === '/api/request' || p.startsWith('/api/request/')) return await requestApi(request, env, ctx, url, siteUrl(env, url));
      if (p.startsWith('/api/')) return json({ error: 'Not found.' }, 404);
      if (p === '/admin' || p.startsWith('/admin/')) return await admin(request, env, url);
    } catch (e) {
      console.log('error', p, e && e.stack || e);
      return json({ error: 'Something went wrong. Please try again, or send the order as a quote request.' }, 500);
    }
    return env.ASSETS.fetch(request);
  },
};

// Links in emails and Stripe pages point at SITE_URL, except while testing on the *.workers.dev address,
// where they point back at that address.
const siteUrl = (env, url) => (url.hostname.endsWith('.workers.dev') || !env.SITE_URL ? url.origin : env.SITE_URL).replace(/\/$/, '');

// ---------- uploads ----------
async function upload(request, env) {
  if (!env.FILES) return json({ error: 'not_configured' }, 503);
  let given = request.headers.get('x-file-name') || 'drawing';
  try { given = decodeURIComponent(given); } catch { /* a stray % sign: use it as sent */ }
  const name = safeName(given);
  const ext = (name.split('.').pop() || '').toLowerCase();
  if (!['svg', 'dxf'].includes(ext)) return json({ error: 'Upload an SVG or DXF file.' }, 400);
  const len = +request.headers.get('content-length') || 0;
  if (len > MAX_UPLOAD) return json({ error: 'Files up to 5 MB, please.' }, 413);
  const text = await request.text();
  if (text.length > MAX_UPLOAD) return json({ error: 'Files up to 5 MB, please.' }, 413);
  const bad = preflight(text, ext === 'svg' || /^\s*(<\?xml|<svg|<!DOCTYPE svg)/i.test(text) ? 'svg' : 'dxf', UPLOAD_LIMITS);
  if (bad) return json({ error: bad }, 400);
  let m, drawing;
  try { drawing = parseDrawing(text, name); } catch { return json({ error: 'We could not read this file. Save it as SVG or DXF and try again.' }, 400); }
  const big = checkShapes(drawing, false, UPLOAD_LIMITS);
  if (big) return json({ error: big }, 400);
  try { m = measure(drawing, 'auto'); } catch { return json({ error: 'We could not read this file. Save it as SVG or DXF and try again.' }, 400); }
  if (!m.contours.length) return json({ error: 'We could not find any cut lines in this file.' }, 400);
  return json({ id: await putDrawing(env, text, name, ext) });
}

// Re-measure uploaded drawings from the stored file, so sizes and cut lengths can't be edited in the browser.
const MAX_ORDER = 25;
class BadOrder extends Error {}
async function remeasure(items, env, preview = false) {   // preview: each file part gets its outline, for the page to draw
  const out = [], drawings = new Map(), splits = new Map(), sizes = new Map();
  if (Array.isArray(items) && items.length > MAX_ORDER) throw new BadOrder(`An order holds up to ${MAX_ORDER} different parts. Split it into two orders.`);
  for (const given of Array.isArray(items) ? items : []) {
    if (!given || given.kind !== 'file') { out.push(given); continue; }
    if (typeof given.fileId !== 'string' || !given.fileId || !env.FILES) throw new Error('missing_file');
    // What is priced has to be what gets cut: the batch pages read units, rev, part, and parts back from the saved order,
    // so they're made plain here, and a part has to match the file it says it's from.
    const raw = { ...given, units: ['in', 'mm', 'cm', 'ft', 'm', 'px96', 'pt72'].includes(given.units) ? given.units : 'auto', rev: given.rev === 2 ? 2 : undefined };
    if (raw.rev !== 2 || raw.part === undefined || raw.part === null) { delete raw.part; delete raw.parts; }
    let d = drawings.get(raw.fileId);
    if (!d) {
      const obj = await env.FILES.get(`uploads/${raw.fileId}`);
      if (!obj) throw new Error('missing_file');
      const name = (obj.customMetadata && obj.customMetadata.name) || raw.fileName;
      d = { name, drawing: parseDrawing(await obj.text(), name) };
      drawings.set(raw.fileId, d);
    }
    let m;
    const splitOf = () => { const key = `${raw.fileId} ${raw.units}`; if (!splits.has(key)) splits.set(key, splitParts(d.drawing, raw.units) || []); return splits.get(key); };
    delete raw.pieces;
    if (raw.part !== undefined) {
      const split = splitOf();
      if (!Number.isInteger(raw.part) || raw.parts !== split.length || !split[raw.part]) throw new Error('missing_part');
      m = split[raw.part].m;
    } else {
      const key = `${raw.fileId} ${raw.units} ${raw.rev}`;
      if (!sizes.has(key)) sizes.set(key, measureItem(d.drawing, raw));
      m = sizes.get(key);
      if (raw.rev === 2 && splitOf().length) raw.pieces = piecesOf(splitOf());   // priced as one layout, packed as its parts
    }
    out.push({ ...raw, fileName: d.name, width: m.width, height: m.height, cutLength: m.cutLength, pierces: m.pierces, insideRadius: m.insideRadius, groups: withCarve(m, raw.ops), tooMany: !!m.tooMany, ...(preview ? { preview: previewPath(m, 600) } : {}) });
  }
  return out;
}
const orderProblem = (e) => json({ error: e instanceof BadOrder ? e.message : 'One of your drawings is missing. Remove it and upload it again.' }, 400);

// Calls allowed per visitor address each minute (wrangler.jsonc, ratelimits). Without the setting, nothing is limited.
async function tooFast(limiter, request) {
  if (!limiter) return false;
  try { return !(await limiter.limit({ key: request.headers.get('cf-connecting-ip') || 'none' })).success; } catch { return false; }
}

// A short order number for people: HV-261205-1A2F (date and the start of the order's id).
const orderNumber = (ref) => `HV-${new Date().toISOString().slice(2, 10).replace(/-/g, '')}-${ref.slice(0, 4).toUpperCase()}`;

// ---------- live shipping price ----------
// The cart sends its parts and the customer's ZIP. The answer is the live price for the box or boxes these parts go in,
// or { ok: false } (no box fits) or { ok: false, fallback } (EasyPost didn't answer: the flat box price stands).
// An oversize box has no flat price, so there it's just { ok: false }.
async function shipRate(request, env) {
  let body;
  try { body = await request.json(); } catch { return json({ error: 'Bad request.' }, 400); }
  const zip = cleanZip(body && body.zip);
  if (!zip) return json({ error: 'Enter a 5-digit ZIP code.' }, 400);
  let items;
  try { items = await remeasure(body && body.items, env); } catch (e) { return orderProblem(e); }
  const cart = priceCart(items);
  const ups = cart.shipping.find((s) => s.id === 'ups');
  if (!ups) return json({ ok: false });
  if (!liveOn(env)) return json({ ok: false, ...(ups.liveOnly ? {} : { fallback: true, amount: ups.amount }) });
  const q = await quoteRate(env, ups.boxes, zip);
  if (!q) return json({ ok: false, ...(ups.liveOnly ? {} : { fallback: true, amount: ups.amount }) });
  const way = withLiveRate(cart, q).shipping.find((s) => s.id === 'ups');
  return json({ ok: true, zip, box: ups.box, boxes: ups.boxes, way: { label: way.label, amount: way.amount, days: way.days, live: way.live } });
}

// ---------- quotes by email, and ordering again ----------
async function quoteEmail(request, env, site) {
  let body;
  try { body = await request.json(); } catch { return json({ error: 'Bad request.' }, 400); }
  let items;
  try { items = await remeasure(body && body.items, env, true); } catch (e) { return orderProblem(e); }
  const cart = priceCart(items);
  if (cart.errors.length) return json({ error: cart.errors.join(' ') }, 400);
  if (!cart.lines.length) return json({ error: 'Your order is empty.' }, 400);
  const zip = cleanZip(body.zip), ups = body.delivery === 'ups' && cart.shipping.find((s) => s.id === 'ups');
  if (ups && zip && liveOn(env)) { const q = await quoteRate(env, ups.boxes, zip); if (q) withLiveRate(cart, q); }
  const r = await emailQuote(env, { email: body.email, trap: body.leave_blank, source: cleanSource(body.source), cart, rush: !!body.rush && cart.rush.ok, way: ups && zip && (ups.live || !ups.liveOnly) ? cart.shipping.find((s) => s.id === 'ups') : null, zip,
    items: cart.lines.map((l, i) => ({ ...l.item, ...(items[i].preview ? { preview: items[i].preview } : {}) })) }, site);
  if (r.id) await recordEmailed(env, body.visits, r.id);
  return json(r.body, r.status);
}
// The private link of a paid order (hudsoncnc.com/track#<ref>) can put its parts back in the cart. Parts only: no price, name,
// or address, and the page prices them again with today's numbers.
async function again(env, ref) {
  const o = env.FILES && /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(ref) ? await env.FILES.get(`orders/paid/${ref}.json`) : null;
  if (!o) return json({ error: 'We could not find that order.' }, 404);
  const order = await o.json();
  let items;
  try { items = await remeasure((order.lines || []).map((l) => l.item), env, true); } catch { return json({ error: 'A drawing from that order is missing.' }, 404); }
  return json({ number: order.number || '', created: order.created, items });
}

// ---------- checkout ----------
async function checkout(request, env, url) {
  if (!stripeKey(env, url)) return json({ error: 'not_configured' }, 503);
  let body;
  try { body = await request.json(); } catch { return json({ error: 'Bad request.' }, 400); }
  // The cart sends the version of the terms its box was ticked for (shop/terms.js). It's kept with the order.
  if (!body || body.terms !== TERMS.version) return json({ error: 'Please agree to our terms and conditions before you check out. If you don’t see a box for that, refresh the page. Your order is saved.' }, 400);
  const terms = { version: TERMS.version, agreed: new Date().toISOString() };
  let items;
  try { items = await remeasure(body && body.items, env); } catch (e) { return orderProblem(e); }
  // rush: the ready date the cart showed ('2026-12-31'), when they picked a rush order. The spots and the stock are looked up again.
  const wantsRush = typeof body.rush === 'string' && body.rush;
  if (wantsRush) await usePricing(env, true).catch((e) => console.log('pricing settings', e && e.message));
  const cart = priceCart(items, { rush: !!wantsRush });
  if (cart.errors.length) return json({ error: cart.errors.join(' ') }, 400);
  if (!cart.lines.length) return json({ error: 'Your order is empty.' }, 400);
  if (wantsRush && !cart.rushFee) return json({ error: cart.rush.why === 'order' ? 'Part of this order needs material we order in, so it can’t be a rush order. Pick the standard time.' : cart.rush.why === 'big' ? `Rush orders here go up to ${RUSH.maxSheets} sheets of material, and this one is bigger. Pick the standard time, or ask us for a rush quote.` : cart.rush.why === 'stock' ? 'We don’t have enough of this material on hand for a rush order. Pick the standard time, or call 845-384-2994.' : 'Our rush spots just filled up. Pick the standard time, or call 845-384-2994.', rush: cart.rush.why }, 400);
  if (wantsRush && cart.rush.by !== body.rush) return json({ error: `A rush order placed now is ready by ${rushDay(cart.rush.by)}. If that works, press Check out again.`, rush: 'moved' }, 400);
  // The second-order code: checked again here, whatever the cart showed.
  const code = body.code ? { name: CODE.name, email: cleanEmail(body.codeEmail), off: codeOff(cart) } : null;
  if (code) { const bad = await codeProblem(env, body.code, body.codeEmail); if (bad) return json({ error: bad, code: 'no' }, 400); }
  // A tax-exempt order: the certificate has to be here before the tax comes off (worker/exempt.js).
  let exempt = null;
  if (body.exempt) {
    const x = await readExempt(env, body.exempt);
    if (x.error) return json({ error: x.error, exempt: 'no' }, 400);
    exempt = x.exempt;
    if (code && code.email !== exempt.email) return json({ error: 'Use the same email address for your discount code and your tax exemption.', exempt: 'no' }, 400);
  }
  // Shipping is priced live to the customer's ZIP when EasyPost is set up (worker/shiprate.js), else the flat box price.
  const zip = cleanZip(body && body.zip);
  const upsWay = cart.shipping.find((s) => s.id === 'ups');
  let flatFallback = false;
  if (body && body.delivery === 'ups' && upsWay && liveOn(env)) {
    if (!zip) return json({ error: 'Enter your ZIP code to get a shipping price.' }, 400);
    const q = await quoteRate(env, upsWay.boxes, zip);
    if (q) withLiveRate(cart, q); else flatFallback = true;
  }
  const way = cart.shipping.find((s) => s.id === (body && body.delivery));
  if (!way) return json({ error: 'Pick pickup, shipping, or freight.' }, 400);
  if (way.liveOnly && !way.live) return json({ error: 'We couldn’t get a UPS price for a box this big just now. Try again in a few minutes, pick up at the shop, or call 845-384-2994.' }, 503);
  if (flatFallback) way.flatFallback = true;

  const site = siteUrl(env, url);
  const ref = crypto.randomUUID(), number = orderNumber(ref);
  const f = new URLSearchParams();
  f.append('mode', 'payment');
  f.append('client_reference_id', ref);
  f.append('success_url', `${site}/order-thanks.html?session_id={CHECKOUT_SESSION_ID}#${ref}`);   // the part after # opens the order's status (worker/track.js)
  f.append('payment_intent_data[description]', `Order ${number}. Check its status at ${site.replace(/^https?:\/\//, '')}/track`);
  f.append('cancel_url', `${site}/custom-cut.html#cart`);
  f.append('billing_address_collection', 'auto');
  f.append('phone_number_collection[enabled]', 'true');
  if (way.id !== 'pickup') f.append('shipping_address_collection[allowed_countries][0]', 'US');
  // A rush order's 3 days start when it's paid: no bank payments that take days to clear, and the page is good for an hour.
  if (cart.rushFee) { f.append('excluded_payment_method_types[0]', 'us_bank_account'); f.append('expires_at', String(Math.floor(Date.now() / 1000) + 3600)); }
  f.append('custom_text[submit][message]', `${way.quoted ? 'Freight isn’t included in this total: we email you that price, and it’s paid before your parts ship. ' : ''}${cart.rushFee ? '' : `${SHOP.batch} `}${way.quoted ? cart.lead.text.replace(' Shipping adds 2–5 days.', '') : cart.lead.text}${cart.rushFee ? ` ${RUSH_PROMISE}` : ''} We check every file before cutting and will email you if anything needs a second look.`);
  f.append('custom_fields[0][key]', 'notes');
  f.append('custom_fields[0][label][type]', 'custom');
  f.append('custom_fields[0][label][custom]', 'Notes for the shop (optional)');
  f.append('custom_fields[0][type]', 'text');
  f.append('custom_fields[0][optional]', 'true');
  f.append('custom_fields[1][key]', 'found');
  f.append('custom_fields[1][label][type]', 'custom');
  f.append('custom_fields[1][label][custom]', 'How did you find us? (optional)');
  f.append('custom_fields[1][type]', 'dropdown');
  f.append('custom_fields[1][optional]', 'true');
  Object.entries(FOUND).forEach(([value, label], i) => { f.append(`custom_fields[1][dropdown][options][${i}][value]`, value); f.append(`custom_fields[1][dropdown][options][${i}][label]`, label); });
  // Sales tax through Stripe Tax: STRIPE_AUTOMATIC_TAX_LIVE for real orders on hudsoncnc.com, STRIPE_AUTOMATIC_TAX for the
  // test site (only turn that on once New York is also registered in the sandbox's tax settings).
  const tax = (isLive(env, url) ? env.STRIPE_AUTOMATIC_TAX_LIVE : env.STRIPE_AUTOMATIC_TAX) === 'true';
  if (tax) f.append('automatic_tax[enabled]', 'true');
  cart.lines.forEach((l, i) => {
    const k = `line_items[${i}]`;
    f.append(`${k}[quantity]`, String(l.item.qty));
    f.append(`${k}[price_data][currency]`, SHOP.currency);
    f.append(`${k}[price_data][unit_amount]`, String(Math.round(l.unit * 100)));
    if (tax) f.append(`${k}[price_data][tax_behavior]`, 'exclusive');
    f.append(`${k}[price_data][product_data][name]`, `Custom cut: ${l.text}`.slice(0, 250));
    const extra = [l.discount ? `${Math.round(l.discount * 100)}% quantity break` : '', l.item.kind === 'file' ? `Cut from your drawing (${l.item.cutLength}″ of cutting)` : '', l.item.note ? `Note: ${l.item.note}` : ''].filter(Boolean).join('. ');
    if (extra) f.append(`${k}[price_data][product_data][description]`, extra.slice(0, 500));
  });
  if (cart.drawingFee) {
    const k = `line_items[${cart.lines.length}]`;
    f.append(`${k}[quantity]`, String(cart.drawings));
    f.append(`${k}[price_data][currency]`, SHOP.currency);
    f.append(`${k}[price_data][unit_amount]`, String(Math.round(SHOP.drawingFee * 100)));
    if (tax) f.append(`${k}[price_data][tax_behavior]`, 'exclusive');
    f.append(`${k}[price_data][product_data][name]`, 'Drawing setup: we draw and check the cut file (once per design)');
  }
  if (cart.setupFee) {
    const k = `line_items[${cart.lines.length + (cart.drawingFee ? 1 : 0)}]`;
    f.append(`${k}[quantity]`, String(cart.setups));
    f.append(`${k}[price_data][currency]`, SHOP.currency);
    f.append(`${k}[price_data][unit_amount]`, String(Math.round(SHOP.fileSetup * 100)));
    if (tax) f.append(`${k}[price_data][tax_behavior]`, 'exclusive');
    f.append(`${k}[price_data][product_data][name]`, 'Setup: file check and machine setup (for each material and thickness)');
  }
  if (cart.minimumCharge) {
    const k = `line_items[${cart.lines.length + (cart.drawingFee ? 1 : 0) + (cart.setupFee ? 1 : 0)}]`;
    f.append(`${k}[quantity]`, '1');
    f.append(`${k}[price_data][currency]`, SHOP.currency);
    f.append(`${k}[price_data][unit_amount]`, String(Math.round(cart.minimumCharge * 100)));
    if (tax) f.append(`${k}[price_data][tax_behavior]`, 'exclusive');
    f.append(`${k}[price_data][product_data][name]`, cart.minimumKind === 'sign' ? `Sign order minimum (ColorCore and ColorBoard orders under ${money(SIGN.minimum)})` : `Small-order minimum (orders under ${money(SHOP.orderMinimum)} in parts)`);
  }
  if (cart.rushFee) {
    const k = `line_items[${cart.lines.length + (cart.drawingFee ? 1 : 0) + (cart.setupFee ? 1 : 0) + (cart.minimumCharge ? 1 : 0)}]`;
    f.append(`${k}[quantity]`, '1');
    f.append(`${k}[price_data][currency]`, SHOP.currency);
    f.append(`${k}[price_data][unit_amount]`, String(Math.round(cart.rushFee * 100)));
    if (tax) f.append(`${k}[price_data][tax_behavior]`, 'exclusive');
    f.append(`${k}[price_data][product_data][name]`, `Rush order: ready in ${RUSH.days} business days`);
    f.append('metadata[rush]', cart.rush.by);
  }
  f.append('metadata[order_ref]', ref);
  f.append('metadata[terms]', `Agreed to the ${terms.version} terms at ${terms.agreed}`);
  f.append('metadata[delivery]', way.id);
  if (way.live) f.append('metadata[ship_zip]', way.live.zip);
  f.append('metadata[lead]', cart.lead === LEAD.order ? 'order' : 'stock');
  const sr = `shipping_options[0][shipping_rate_data]`;
  f.append(`${sr}[type]`, 'fixed_amount');
  f.append(`${sr}[display_name]`, way.label);
  f.append(`${sr}[fixed_amount][amount]`, String(Math.round(way.amount * 100)));
  f.append(`${sr}[fixed_amount][currency]`, SHOP.currency);
  if (tax) f.append(`${sr}[tax_behavior]`, 'exclusive');
  // Calendar days, the same numbers the page shows: cut in 7–10 days, then 2–5 days to ship. Freight has no date until it's booked.
  if (!way.quoted) {
    if (way.days[0] < way.days[1]) {   // a rush pickup has one date, not a range
      f.append(`${sr}[delivery_estimate][minimum][unit]`, 'day');
      f.append(`${sr}[delivery_estimate][minimum][value]`, String(way.days[0]));
    }
    f.append(`${sr}[delivery_estimate][maximum][unit]`, 'day');
    f.append(`${sr}[delivery_estimate][maximum][value]`, String(way.days[1]));
  }

  // A one-use Stripe coupon for the exact amount, since a percentage would come off the rush charge too. The email is filled in
  // and fixed on the payment page, so the order counts for the address the code was checked for.
  if (code) {
    const made = await fetch(`${env.STRIPE_API || 'https://api.stripe.com'}/v1/coupons`, {
      method: 'POST',
      headers: { authorization: `Bearer ${stripeKey(env, url)}`, 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ amount_off: String(Math.round(code.off * 100)), currency: SHOP.currency, duration: 'once', max_redemptions: '1', redeem_by: String(Math.floor(Date.now() / 1000) + 2 * 86400), name: `${Math.round(CODE.pct * 100)}% off your second order`, 'metadata[order_ref]': ref }).toString(),
    });
    const coupon = await made.json();
    if (!made.ok) { console.log('stripe coupon error', made.status, coupon && coupon.error && coupon.error.message); return json({ error: 'We couldn’t apply your code just now. Try again in a minute, or call 845-384-2994.' }, 400); }
    f.append('discounts[0][coupon]', coupon.id);
    f.append('metadata[code]', code.name);
  }

  // Pickups are taxed at the shop, and exempt orders not at all: both through the customer Stripe opens the page for
  // (worker/stripe-customer.js). An email given here is fixed on the payment page.
  const pickup = way.id === 'pickup';
  const cus = exempt || (tax && pickup) ? await stripeCustomer(env.STRIPE_API || 'https://api.stripe.com', stripeKey(env, url), { exempt, email: code ? code.email : '', pickup }) : null;
  if (cus && cus.id) {
    f.append('customer', cus.id);
    // Stripe offers bank transfer (wiring the money later) once there's a customer. Leave it out, as on every other order.
    f.append(`excluded_payment_method_types[${cart.rushFee ? 1 : 0}]`, 'customer_balance');
    if (!exempt) f.append('customer_update[name]', 'auto');
    if (!pickup) { f.append('customer_update[address]', 'auto'); f.append('customer_update[shipping]', 'auto'); }
  } else {
    // Without the customer, an exempt order still pays no tax: Stripe Tax is left off, so it isn't in Stripe's tax report. A pickup
    // is taxed by the billing address. Stripe's reason is kept on the payment page's metadata.
    if (exempt) f.delete('automatic_tax[enabled]');
    if (exempt || code) f.append('customer_email', (exempt || code).email);
    if (cus) f.append('metadata[customer_error]', cus.error);
  }
  if (exempt) f.append('metadata[tax_exempt]', exempt.reason);

  const res = await fetch(`${env.STRIPE_API || 'https://api.stripe.com'}/v1/checkout/sessions`, {
    method: 'POST',
    headers: { authorization: `Bearer ${stripeKey(env, url)}`, 'content-type': 'application/x-www-form-urlencoded' },
    body: f.toString(),
  });
  const out = await res.json();
  if (!res.ok) {
    console.log('stripe error', res.status, out && out.error && out.error.message);
    return json({ error: 'Checkout could not start. Please try again, or send the order as a quote request.' }, 502);
  }
  // Keep the full, re-priced order so the payment webhook can email it with the drawings.
  if (env.FILES) await env.FILES.put(`orders/pending/${ref}.json`, JSON.stringify({ ref, number, session: out.id, created: new Date().toISOString(), delivery: way, lead: cart.lead, source: cleanSource(body.source), visits: cleanVisits(body.visits), terms, subtotal: cart.subtotal, drawings: cart.drawings, drawingFee: cart.drawingFee, setups: cart.setups, setupFee: cart.setupFee, minimumCharge: cart.minimumCharge, minimumKind: cart.minimumKind, ...(cart.rushFee ? { rush: { fee: cart.rushFee, by: cart.rush.by } } : {}), ...(code ? { code: { name: code.name, off: code.off } } : {}), ...(exempt ? { exempt } : {}), weightLb: cart.weightLb, lines: cart.lines.map((l) => ({ text: l.text, item: l.item, unit: l.unit, total: l.total, discount: l.discount, plan: l.plan })) }));
  return json({ url: out.url });
}

// ---------- Stripe webhook ----------
async function hmacHex(secret, msg) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(msg));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
function safeEqual(a, b) { if (a.length !== b.length) return false; let r = 0; for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i); return r === 0; }

// Live or test Stripe keys: orders on hudsoncnc.com use the live key (STRIPE_LIVE_SECRET_KEY) once it's set;
// the workers.dev test site, and anything else, always uses the test key (STRIPE_SECRET_KEY). So the test site keeps
// taking test cards after launch.
function isLive(env, url) { return /(^|\.)hudsoncnc\.com$/i.test(url.hostname) && !!env.STRIPE_LIVE_SECRET_KEY; }
function stripeKey(env, url) {
  return isLive(env, url) ? env.STRIPE_LIVE_SECRET_KEY : env.STRIPE_SECRET_KEY;
}

async function webhook(request, env, url) {
  // The test-mode and live-mode webhooks each have their own signing secret; accept either.
  const secrets = [env.STRIPE_WEBHOOK_SECRET, env.STRIPE_LIVE_WEBHOOK_SECRET].filter(Boolean);
  if (!secrets.length) return json({ error: 'not_configured' }, 503);
  const raw = await request.text();
  const head = request.headers.get('stripe-signature') || '';
  const parts = Object.fromEntries(head.split(',').map((kv) => kv.split('=')).filter((x) => x.length === 2).map(([k, v]) => [k.trim(), v]));
  const t = parts.t, sigs = head.split(',').filter((x) => x.startsWith('v1=')).map((x) => x.slice(3));
  if (!t || !sigs.length || Math.abs(Date.now() / 1000 - +t) > 600) return json({ error: 'bad signature' }, 400);
  const expected = await Promise.all(secrets.map((k) => hmacHex(k, `${t}.${raw}`)));
  if (!sigs.some((s) => expected.some((e) => safeEqual(s, e)))) return json({ error: 'bad signature' }, 400);
  const event = JSON.parse(raw);
  if (event.type !== 'checkout.session.completed' && event.type !== 'checkout.session.async_payment_succeeded') return json({ ok: true });
  const s = event.data.object;
  if (s.payment_status !== 'paid') return json({ ok: true });
  const ref = s.client_reference_id || (s.metadata && s.metadata.order_ref);
  let order = null;
  if (env.FILES && ref) {
    const o = await env.FILES.get(`orders/pending/${ref}.json`);
    if (o) order = await o.json();
  }
  // A quote paid by Stripe payment link has no order here, but its customer gets the card with the code too.
  if (!order && !ref && s.customer_details) await countCustomer(env, s.customer_details.email, s.id);
  if (!order) { console.log('order not found', ref); return json({ ok: true }); }
  if (order.emailed) return json({ ok: true });
  if (order.exempt && s.customer_details && !s.customer_details.name) s.customer_details.name = order.exempt.name;   // Stripe may leave it out for a customer it already has
  const site = siteUrl(env, url);
  // Past buyers are kept by a hash of their email, for the second-order code. discountFlag: the code was used twice, from two
  // payment pages open at once.
  const discount = (s.total_details && s.total_details.amount_discount) || 0;
  const seenBefore = await countCustomer(env, s.customer_details && s.customer_details.email, ref, !!(order.code && discount > 0));
  order.repeatCustomer = seenBefore.repeat;
  order.discountFlag = seenBefore.again;
  order.discount = discount / 100;
  order.tax = ((s.total_details && s.total_details.amount_tax) || 0) / 100;
  const said = (s.custom_fields || []).find((f) => f.key === 'found');
  if (said && said.dropdown && FOUND[said.dropdown.value]) order.found = said.dropdown.value;
  // Shipping was priced to the ZIP typed in the cart; flag it when the address given at checkout is somewhere else.
  const shipZip = cleanZip(shipDetails(s) && shipDetails(s).address && shipDetails(s).address.postal_code);
  if (order.delivery && order.delivery.live && shipZip && shipZip !== order.delivery.live.zip) order.zipFlag = { quoted: order.delivery.live.zip, address: shipZip };
  const mail = await orderEmail(order, s, env, site);
  if (env.MAILER && env.ORDER_TO && env.ORDER_FROM) {
    await env.MAILER.send(new EmailMessage(env.ORDER_FROM, env.ORDER_TO, mail));
  }
  order.emailed = new Date().toISOString();
  order.paid = { amount: s.amount_total / 100, payment_intent: s.payment_intent, customer: s.customer_details || null };
  order.ship = shipAddress(s);
  order.livemode = typeof event.livemode === 'boolean' ? event.livemode : !!s.livemode;   // test orders only get test labels
  // The address in parts, for buying the label on the order page (worker/labels.js).
  const sd = shipDetails(s);
  if (sd && sd.address) order.shipTo = { name: sd.name || '', street1: sd.address.line1 || '', street2: sd.address.line2 || '', city: sd.address.city || '', state: sd.address.state || '', zip: sd.address.postal_code || '', phone: (s.customer_details && s.customer_details.phone) || '', email: (s.customer_details && s.customer_details.email) || '' };
  order.notes = (s.custom_fields || []).map((f) => f.text && f.text.value).filter(Boolean).join(' ');
  order.status = 'new';
  order.log = [{ at: order.emailed, text: `Paid ${money(s.amount_total / 100)}` }];
  await env.FILES.put(`orders/paid/${ref}.json`, JSON.stringify(order));
  await countRush(env, order).catch((e) => console.log('rush', ref, e && e.message));
  await refreshStock(env);   // the new order holds the sheets it needs (worker/stock.js)
  await env.FILES.delete(`orders/pending/${ref}.json`);
  await mailCustomer(env, order, 'received', site);   // the customer's order number and status link
  return json({ ok: true });
}

// A plain-text order email with the drawings attached and signed download links.
const shipDetails = (s) => (s.collected_information && s.collected_information.shipping_details) || s.shipping_details || null;
// "Medium box (24″ × 24″ × 4″)"
export const boxSize = (b) => `${b.name} (${b.l}″ × ${b.w}″${b.h ? ` × ${b.h}″` : ''})`;
function shipAddress(s) {
  const ship = shipDetails(s);
  return ship && ship.address ? [ship.name, ship.address.line1, ship.address.line2, `${ship.address.city}, ${ship.address.state} ${ship.address.postal_code}`].filter(Boolean).join('\n') : '';
}
async function orderEmail(order, s, env, site) {
  const c = s.customer_details || {};
  const addr = shipAddress(s);
  const notes = (s.custom_fields || []).map((f) => f.text && f.text.value).filter(Boolean).join(' ');
  const files = [];
  const lines = [];
  for (const [i, l] of order.lines.entries()) {
    const it = l.item, mat = MATERIALS[it.material];
    lines.push(`${i ? '\n' : ''}${i + 1}. ${l.text}`);
    lines.push(`   Qty ${it.qty} × ${money(l.unit)} = ${money(l.total)}${l.discount ? ` (${Math.round(l.discount * 100)}% break)` : ''}`);
    const th = mat.thicknesses[it.thickness];
    lines.push(`   Material: ${mat.name}, ${th.label}${it.color ? `, ${it.color}` : ''}; edges ${it.edge}`);
    if (it.profile) lines.push(`   EDGE WORK: ${profileName(it.profile)}${it.profileIn ? ', cutouts too' : ', outside edge only'}`);
    const pl = l.plan;
    lines.push(it.process === 'laser' ? '   Cut on: LASER'
      : `   Cut on: ROUTER${it.material === 'pvc' ? ' (PVC: never on the laser)' : ''}${pl ? `, ${fmtBit(pl.bit)} bit × ${pl.passes} passes${pl.secondBit ? `, then ${fmtBit(pl.secondBit)} bit for tight corners` : ''}${pl.tabs ? ', tabs' : ''}` : ''}`);
    if (it.kind === 'file') {
      const exp = Math.floor(Date.now() / 1000) + 90 * 86400;
      const sig = env.FILE_LINK_SECRET ? await hmacHex(env.FILE_LINK_SECRET, `${it.fileId}.${exp}`) : '';
      lines.push(`   Drawing: ${it.fileName}, ${it.width}″ × ${it.height}″, ${it.cutLength}″ of cutting, ${it.pierces} cut paths, units ${it.units}${it.insideRadius != null ? `, tightest inside corner ${it.insideRadius}″` : ''}`);
      if (sig) lines.push(`   Download: ${site}/api/file/${it.fileId}?exp=${exp}&sig=${sig}`);
      const obj = await env.FILES.get(`uploads/${it.fileId}`);
      // Parts from one file share one drawing: attach it once.
      if (obj && !files.some((f) => f.fileId === it.fileId)) files.push({ fileId: it.fileId, name: `${i + 1}-${it.fileName}`, type: obj.httpMetadata && obj.httpMetadata.contentType || 'application/octet-stream', data: await obj.arrayBuffer() });
    }
    if (it.note) lines.push(`   Part note: ${it.note}`);
  }
  const ex = await exemptMail(env, order, site);
  if (ex && ex.file) files.unshift(ex.file);   // first, so big drawings can't push it out
  const boxes = manyBoxes(order);
  const text = [
    order.rush ? `RUSH ORDER: ready by ${rushDay(order.rush.by)}` : null,
    ex ? ex.line : null,
    `New paid order ${order.number || ''}: ${money(s.amount_total / 100)}`,
    `Order page: ${site}/admin/order/${order.ref}`,
    `Customer's status page: ${trackLink(site, order)}`,
    '',
    `Customer: ${c.name || ''}`, `Email: ${c.email || ''}`, `Phone: ${c.phone || ''}`,
    order.delivery.id === 'pickup' ? 'PICKUP at the shop' : order.delivery.id === 'freight' ? `FREIGHT, not paid yet: get a freight price to the address below (parts weigh about ${Math.max(1, Math.ceil(order.weightLb || 0))} lb before packing), and email the customer the total with $${SHIPPING.freight.perPallet} per pallet before cutting. There’s a ready-written email on the order page.` : `SHIP by ${order.delivery.live ? order.delivery.live.label : 'UPS'} (customer paid ${money(order.delivery.amount)})`,
    order.delivery.box ? `Pack in${boxes ? ` ${boxes.length} boxes:\n${boxes.map((b, i) => `  Box ${i + 1}: ${boxSize(b)}, about ${Math.max(1, Math.ceil(b.packedLb))} lb packed: ${(b.contents || []).join(', ')}`).join('\n')}\n` : `: ${boxSize(order.delivery.box)}, about ${Math.max(1, Math.ceil(order.delivery.box.packedLb || order.weightLb || 0))} lb packed. `}${order.delivery.live ? `Paid for ${order.delivery.live.label} (EasyPost priced it at ${money(order.delivery.live.rate)} to ZIP ${order.delivery.live.zip}, plus ${money(order.delivery.live.packing)} packing)` : 'Charged the flat box price'}. Buy the label${boxes ? 's' : ''} on the order page (Shipping label${boxes ? 's' : ''}) and print ${boxes ? 'them' : 'it'} on the 4×6 label printer.` : null,
    order.delivery.flatFallback ? 'CHECK: EasyPost didn\'t answer at checkout, so shipping was charged at the flat box price. Check the label price before buying it.' : null,
    order.zipFlag ? `CHECK: shipping was priced to ZIP ${order.zipFlag.quoted}, but the address is ZIP ${order.zipFlag.address}. Check the label price before buying it.` : null,
    addr ? `Address:\n${addr}` : null,
    `Lead time promised: ${order.lead.text}`,
    notes ? `Customer notes: ${notes}` : null,
    '',
    'Parts:', ...lines, '',
    order.drawingFee ? `Drawing setup (${order.drawings} design${order.drawings > 1 ? 's' : ''} to draw): ${money(order.drawingFee)}` : null,
    order.setupFee ? `Setup (${setupWords(order)}): ${money(order.setupFee)}` : null,
    order.minimumCharge ? `${order.minimumKind === 'sign' ? 'Sign order minimum' : 'Small-order minimum'}: ${money(order.minimumCharge)}` : null,
    order.rush ? `Rush: ${money(order.rush.fee)}` : null,
    `Parts subtotal: ${money(order.subtotal)}`,
    order.discount ? `Discount code${order.code ? ` ${order.code.name}` : ''}: -${money(order.discount)}` : null,
    order.discountFlag ? 'CHECK: this customer has now used the second-order code twice. You can ask them to pay the difference or let it go.' : null,
    order.repeatCustomer && !order.discountFlag ? 'Returning customer.' : null,
    s.total_details && s.total_details.amount_tax ? `Tax: ${money(s.total_details.amount_tax / 100)}` : null,
    `Paid: ${money(s.amount_total / 100)}`,
    `Came from: ${sourceDetail(order.source)}${order.found ? `. They say: ${FOUND[order.found]}` : ''}`,
    order.terms ? `Agreed to the terms of ${termsDay(order.terms.version)} at checkout.` : null,
    s.payment_intent ? `Stripe: https://dashboard.stripe.com/payments/${s.payment_intent}` : null,
  ].filter((x) => x !== null).join('\n');
  return mime(env.ORDER_FROM, env.ORDER_TO, `${order.rush ? `RUSH, ready by ${rushDay(order.rush.by)}: ` : ''}Order ${order.number ? order.number + ' ' : ''}${money(s.amount_total / 100)}: ${order.lines.length} part${order.lines.length > 1 ? 's' : ''}, ${c.name || 'online customer'}`, text, files, c.email);
}

// ---------- signed downloads ----------
async function download(env, url) {
  const id = url.pathname.split('/').pop();
  const exp = +url.searchParams.get('exp'), sig = url.searchParams.get('sig') || '';
  if (!env.FILE_LINK_SECRET || !/^[a-z0-9-]{8,64}$/.test(id) || !(exp > Date.now() / 1000)) return json({ error: 'Link expired.' }, 403);
  if (!safeEqual(sig, await hmacHex(env.FILE_LINK_SECRET, `${id}.${exp}`))) return json({ error: 'Bad link.' }, 403);
  const obj = await env.FILES.get(`uploads/${id}`);
  if (!obj) return json({ error: 'Not found.' }, 404);
  const name = (obj.customMetadata && obj.customMetadata.name) || 'drawing';
  return new Response(obj.body, { headers: { 'content-type': 'application/octet-stream', 'content-disposition': `attachment; filename="${name}"` } });
}
