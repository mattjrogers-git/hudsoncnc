// Checks tax-exempt orders (shop/exempt.js, worker/exempt.js) from the cart to the order page, against a stand-in for R2 and Stripe:
//   node --import ./tools/no-cloudflare.mjs tools/test-exempt.mjs
import http from 'node:http';
import crypto from 'node:crypto';
import worker from '../worker/index.js';
import { cleanup } from '../worker/cleanup.js';
import { rushBy } from '../shop/pricing.js';
import { TERMS } from '../shop/terms.js';
let bad = 0;
const check = (ok, what, more) => { if (!ok) bad++; console.log(ok ? 'ok  ' : 'FAIL', what, ok ? '' : JSON.stringify(more)); };
const m = new Map(), stripe = [], shop = [];
let customerDown = false;
const meta = new Map();
const wrap = (key, body) => ({ key, body, size: body.length ?? body.byteLength, uploaded: (meta.get(key) || {}).uploaded || new Date(), customMetadata: {}, ...meta.get(key), text: async () => body, json: async () => JSON.parse(body), arrayBuffer: async () => (typeof body === 'string' ? new TextEncoder().encode(body).buffer : body) });
const FILES = { get: async (k) => (m.has(k) ? wrap(k, m.get(k)) : null), head: async (k) => (m.has(k) ? wrap(k, m.get(k)) : null), delete: async (k) => { for (const x of [].concat(k)) m.delete(x); },
  put: async (k, body, o = {}) => { if (o.onlyIf && m.has(k)) return null; m.set(k, body instanceof ArrayBuffer ? body : String(body ?? '')); meta.set(k, { httpMetadata: o.httpMetadata, customMetadata: o.customMetadata }); return {}; }, list: async ({ prefix }) => ({ truncated: false, objects: [...m].filter(([k]) => k.startsWith(prefix)).map(([k, v]) => wrap(k, v)) }) };
const api = http.createServer(async (q, s) => { let t = ''; for await (const c of q) t += c; stripe.push({ path: q.url, ...Object.fromEntries(new URLSearchParams(t)) }); s.setHeader('content-type', 'application/json');
  if (q.url === '/v1/customers') { s.statusCode = customerDown ? 500 : 200; s.end(customerDown ? '{"error":{"message":"down"}}' : '{"id":"cus_1"}'); } else if (q.url === '/v1/coupons') s.end('{"id":"co_1"}'); else s.end('{"id":"cs_1","url":"https://pay.example"}'); });
await new Promise((r) => api.listen(0, r));
const env = { FILES, ADMIN_PASSWORD: 'pw', SITE_URL: 'https://hudsoncnc.com', ORDER_FROM: 'orders@hudsoncnc.com', ORDER_TO: 'shop@example.com', FILE_LINK_SECRET: 'k', STRIPE_SECRET_KEY: 'sk', STRIPE_WEBHOOK_SECRET: 'wh', STRIPE_API: `http://127.0.0.1:${api.address().port}`, MAILER: { send: async (x) => { shop.push(String(x.raw)); } }, CUSTOMER_MAILER: { send: async () => {} } };
const call = async (path, body, headers = {}) => { const r = await worker.fetch(new Request(`https://test.workers.dev${path}`, { method: 'POST', headers, body: typeof body === 'string' ? body : JSON.stringify(body) }), env, { waitUntil() {} }); return { status: r.status, json: await r.json() }; };
const item = { kind: 'shape', shape: 'rect', width: 20, height: 20, material: 'baltic-birch', thickness: '0.709', process: 'router', edge: 'cut', holes: 'none', qty: 6 };
const order = (more = {}) => call('/api/checkout', { items: [item], delivery: 'pickup', terms: TERMS.version, ...more });
const last = (path) => [...stripe].reverse().find((x) => x.path === path);
const hook = async (o) => { const t = Math.floor(Date.now() / 1000), body = JSON.stringify({ type: 'checkout.session.completed', livemode: true, data: { object: { id: 'cs_x', payment_status: 'paid', amount_total: 10000, payment_intent: 'pi', ...o } } });
  return call('/api/stripe-webhook', body, { 'stripe-signature': `t=${t},v1=${crypto.createHmac('sha256', 'wh').update(`${t}.${body}`).digest('hex')}` }); };
const pay = (email, off = 0, ref = last('/v1/checkout/sessions').client_reference_id) => hook({ client_reference_id: ref, customer_details: { name: 'Pat', email }, total_details: { amount_discount: off } });
const lastMail = () => Buffer.from((shop[shop.length - 1].match(/base64\r\n(?:[\w-]+:.*\r\n)*\r\n([A-Za-z0-9+/=\r\n]+)/) || ['', ''])[1], 'base64').toString();

const PDF = new TextEncoder().encode('%PDF-1.7 a form').buffer;
const send = async (buf, name = 'my st-120.pdf') => { const r = await worker.fetch(new Request('https://test.workers.dev/api/exempt/upload', { method: 'POST', headers: { 'x-file-name': encodeURIComponent(name) }, body: buf }), env, { waitUntil() {} }); return { status: r.status, json: await r.json() }; };
const login = await worker.fetch(new Request('https://test.workers.dev/admin/login', { method: 'POST', body: new URLSearchParams({ password: 'pw' }) }), env, {}), cookie = (login.headers.get('set-cookie') || '').split(';')[0];
const adminGet = async (path, c = cookie) => worker.fetch(new Request(`https://test.workers.dev${path}`, { headers: { cookie: c } }), env, {});
const act = async (ref, data) => { const f = new FormData(); for (const [k, v] of Object.entries(data)) f.append(k, ...[].concat(v)); const r = await worker.fetch(new Request(`https://test.workers.dev/admin/order/${ref}/exempt`, { method: 'POST', headers: { cookie }, body: f }), env, {}); return decodeURIComponent(r.headers.get('location') || String(r.status)); };
const paid = (ref) => JSON.parse(m.get(`orders/paid/${ref}.json`));
const page = async (ref) => (await adminGet(`/admin/order/${ref}`)).text();
const buy = async (exempt, more = {}, hookMore = {}) => { const r = await order({ exempt, ...more }); if (!r.json.url) return r; const s = last('/v1/checkout/sessions'), ref = s.client_reference_id; await hook({ client_reference_id: ref, customer_details: { name: 'Pat', email: 'pat@example.com' }, total_details: { amount_tax: 0 }, ...hookMore }); return { ref, s }; };

let r = await send(PDF); const file = r.json.id; check(r.status === 200 && r.json.name === 'my st-120.pdf', 'a PDF goes up', r);
r = await send(new TextEncoder().encode('<html><script>alert(1)</script>').buffer, 'x.pdf'); check(r.status === 400, 'a web page named .pdf does not', r);
r = await send(new Uint8Array(10 * 1024 * 1024 + 1).buffer); check(r.status === 413, 'nor does a file over 10 MB', r);
r = await send(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1]).buffer, 'photo"; x.png'); check(r.json.name && r.json.name.endsWith('.jpg') && !r.json.name.includes('"'), 'a photo is named for what it is', r);

const good = { reason: 'resale', name: 'Pat’s Shop', email: 'PAT@example.com', file };
for (const [what, x] of [['no email', { ...good, email: '' }], ['no reason', { ...good, reason: '' }], ['a made-up reason', { ...good, reason: 'constructor' }], ['no name', { ...good, name: ' ' }], ['no form', { ...good, file: undefined }], ['a form that isn’t there', { ...good, file: crypto.randomUUID() }], ['a path as the form', { ...good, file: '../orders/paid/x' }], ['nothing on file', { reason: 'onfile', email: 'pat@example.com' }], ['just true', true]]) {
  r = await order({ exempt: x }); check(r.status === 400 && r.json.exempt === 'no' && !stripe.length, `refused: ${what}`, r);
}
await order(); check(!last('/v1/checkout/sessions').customer && !last('/v1/customers'), 'an ordinary order makes no Stripe customer');
env.STRIPE_AUTOMATIC_TAX = 'true'; customerDown = true; r = await order({ exempt: good }); { const x = last('/v1/checkout/sessions'); check(r.json.url && !x['automatic_tax[enabled]'] && !x.customer && x.customer_email === 'pat@example.com' && /500 down/.test(x['metadata[customer_error]']), 'Stripe won’t make the customer: still no tax charged', [r, x]); } customerDown = false; delete env.STRIPE_AUTOMATIC_TAX;

const one = await buy(good), cu = last('/v1/customers');
check(cu.tax_exempt === 'exempt' && cu.email === 'pat@example.com' && one.s.customer === 'cus_1' && !one.s.customer_email && cu['shipping[address][postal_code]'] === '12561' && !one.s['customer_update[address]'] && !one.s['customer_update[shipping]'], 'Stripe gets an exempt customer', [cu, one.s]);
let o = paid(one.ref); check(o.exempt.status === 'check' && o.exempt.file === file && o.tax === 0, 'kept with the order, to check', o.exempt);
check(/^TAX EXEMPT: Pat’s Shop/.test(lastMail()) && shop.at(-1).includes('TAX-my st-120.pdf'), 'the shop’s email leads with it and has the form', lastMail().slice(0, 200));
let h = await page(one.ref); check(h.includes('Look this over before you cut') && h.includes(`/admin/cert/${file}`) && h.includes('Tax form needs fixing'), 'the order page asks for a look');
check((await (await adminGet('/admin')).text()).includes('Check tax form'), 'and the order list says so');
r = await adminGet(`/admin/cert/${file}`); check(r.headers.get('content-type') === 'application/pdf' && (await r.arrayBuffer()).byteLength === PDF.byteLength, 'the form opens');
r = await adminGet(`/admin/cert/${file}`, ''); check(!(await r.text()).includes('%PDF'), 'but only signed in');
r = await order({ exempt: { reason: 'onfile', email: 'pat@example.com' } }); check(r.status === 400, 'one order doesn’t put it on file by itself', r);
await act(one.ref, { do: 'keep' }); check(paid(one.ref).exempt.status === 'ok' && (await page(one.ref)).includes('Take it off file') && !(await (await adminGet('/admin')).text()).includes('Check tax form'), 'good, and kept on file');
const two = await buy({ reason: 'onfile', email: 'Pat@example.com' }); o = two.ref && paid(two.ref); check(o && o.exempt.status === 'ok' && o.exempt.onFile === one.ref && o.exempt.file === file && lastMail().startsWith('TAX EXEMPT, certificate on file'), 'the next order skips the upload', two);
await act(two.ref, { do: 'bad' }); r = await order({ exempt: { reason: 'onfile', email: 'pat@example.com' } }); h = await page(two.ref); check(r.status === 400 && h.includes('$8.00'), 'not right: off file, and the page says what tax to bill', r);
await act(two.ref, { do: 'file', cert: [new Blob([PDF]), 'fixed.pdf'] }); o = paid(two.ref); check(o.exempt.status === 'check' && o.exempt.past[0] === file && !o.exempt.onFile, 'a corrected form replaces it, and the old one is kept', o.exempt);
await order(); const late = last('/v1/checkout/sessions').client_reference_id; await hook({ client_reference_id: late, customer_details: { name: 'Sam', email: 'sam@example.com' }, total_details: { amount_tax: 741 } });
check((await page(late)).includes('$7.41'), 'a taxed order says what to refund when a form comes late');
await act(late, { do: 'file', reason: 'farm', cert: [new Blob([PDF]), 'st125.pdf'] }); o = paid(late); check(o.exempt.reason === 'farm' && o.exempt.email === 'sam@example.com' && (await page(late)).includes('Refund it in Stripe'), 'and it can be added', o.exempt);
r = await order({ exempt: { ...good, email: 'other@example.com' }, code: 'THANKS10', codeEmail: 'pat@example.com' }); check(r.status === 400 && /same email/.test(r.json.error), 'a code needs the same email', r);
r = await order({ exempt: good, code: 'THANKS10', codeEmail: 'pat@example.com' }); let s = last('/v1/checkout/sessions'); check(r.json.url && s.customer && !s.customer_email && s['discounts[0][coupon]'], 'a code and an exemption work together', r);

// Pickups are taxed at the shop (worker/stripe-customer.js). Needs Stripe Tax on, as it is on the live site.
env.STRIPE_AUTOMATIC_TAX = 'true';
const made = () => stripe.filter((x) => x.path === '/v1/customers').length;
let was = made(); r = await order(); s = last('/v1/checkout/sessions'); let c = last('/v1/customers');
check(r.json.url && made() === was + 1 && s.customer === 'cus_1' && s['automatic_tax[enabled]'] === 'true' && c['shipping[address][line1]'] === '30 Crispell Lane' && c['shipping[address][state]'] === 'NY' && !c.tax_exempt && !c.email, 'a pickup is taxed at the shop', [c, s]);
check(s['excluded_payment_method_types[0]'] === 'customer_balance', 'with no bank transfer offered', s);
r = await order({ rush: rushBy().by }); s = last('/v1/checkout/sessions'); check(r.json.url && s['excluded_payment_method_types[0]'] === 'us_bank_account' && s['excluded_payment_method_types[1]'] === 'customer_balance', 'nor any slow payment on a rush pickup', [r, s]);
r = await order({ code: 'THANKS10', codeEmail: 'pat@example.com' }); s = last('/v1/checkout/sessions'); check(r.json.url && last('/v1/customers').email === 'pat@example.com' && s.customer && !s.customer_email, 'with a code, its email goes on the customer', s);
was = made(); r = await order({ delivery: 'ups', zip: '07030' }); s = last('/v1/checkout/sessions'); check(r.json.url && made() === was && !s.customer && s['shipping_address_collection[allowed_countries][0]'] === 'US', 'a shipped order is still taxed by its address', [r, s]);
r = await order({ delivery: 'ups', zip: '07030', exempt: good }); s = last('/v1/checkout/sessions'); check(r.json.url && !last('/v1/customers')['shipping[name]'] && s['customer_update[shipping]'] === 'auto' && s['customer_update[address]'] === 'auto', 'a shipped exempt order uses the address given at checkout', [r, s]);
customerDown = true; r = await order({ code: 'THANKS10', codeEmail: 'pat@example.com' }); s = last('/v1/checkout/sessions'); check(r.json.url && !s.customer && s.customer_email === 'pat@example.com', 'Stripe won’t make the customer: the order still goes through', r); customerDown = false;

// Forms nobody ordered with go; the ones in use stay.
const orphan = (await send(PDF)).json.id; await act(late, { do: 'keep' });
for (const [k, v] of meta) if (k.startsWith('certs/')) v.uploaded = new Date(Date.now() - 100 * 86400000);
const done = await cleanup(env); check(!done.error && !m.has(`certs/${orphan}`) && m.has(`certs/${file}`) && m.has(`certs/${paid(late).exempt.file}`), 'the cleanup only takes unused forms', done);
api.close(); console.log(bad ? `${bad} FAILED` : 'all good'); process.exit(bad ? 1 : 0);
