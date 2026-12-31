// Checks the discount codes (shop/codes.js, worker/codes.js) from the cart to the shop's email, against a stand-in for R2 and Stripe:
//   node --import ./tools/no-cloudflare.mjs tools/test-codes.mjs
import http from 'node:http';
import crypto from 'node:crypto';
import worker from '../worker/index.js';
import { priceCart, rushBy } from '../shop/pricing.js';
import { CODE, isCode, codeOff } from '../shop/codes.js';
import { TERMS } from '../shop/terms.js';
let bad = 0;
const check = (ok, what, more) => { if (!ok) bad++; console.log(ok ? 'ok  ' : 'FAIL', what, ok ? '' : JSON.stringify(more)); };
const m = new Map(), stripe = [], shop = [];
let couponDown = false;
const wrap = (key, body) => ({ key, body, size: body.length, uploaded: new Date(), customMetadata: {}, text: async () => body, json: async () => JSON.parse(body), arrayBuffer: async () => new TextEncoder().encode(body).buffer });
const FILES = { get: async (k) => (m.has(k) ? wrap(k, m.get(k)) : null), head: async (k) => (m.has(k) ? wrap(k, m.get(k)) : null), delete: async (k) => { for (const x of [].concat(k)) m.delete(x); },
  put: async (k, body, o = {}) => { if (o.onlyIf && m.has(k)) return null; m.set(k, String(body ?? '')); return {}; }, list: async ({ prefix }) => ({ truncated: false, objects: [...m].filter(([k]) => k.startsWith(prefix)).map(([k, v]) => wrap(k, v)) }) };
const api = http.createServer(async (q, s) => { let t = ''; for await (const c of q) t += c; stripe.push({ path: q.url, ...Object.fromEntries(new URLSearchParams(t)) }); s.setHeader('content-type', 'application/json');
  if (q.url === '/v1/coupons') { s.statusCode = couponDown ? 500 : 200; s.end(couponDown ? '{"error":{"message":"down"}}' : '{"id":"co_1"}'); } else s.end('{"id":"cs_1","url":"https://pay.example"}'); });
await new Promise((r) => api.listen(0, r));
// A stand-in for the sent code, since the real one isn't in this repo.
const SENT_CODE_HASH = crypto.createHmac('sha256', 'hudsoncnc-codes').update('TRYIT99').digest('hex');
const env = { SENT_CODE_HASH, FILES, ADMIN_PASSWORD: 'pw', SITE_URL: 'https://hudsoncnc.com', ORDER_FROM: 'orders@hudsoncnc.com', ORDER_TO: 'shop@example.com', FILE_LINK_SECRET: 'k', STRIPE_SECRET_KEY: 'sk', STRIPE_WEBHOOK_SECRET: 'wh', STRIPE_API: `http://127.0.0.1:${api.address().port}`, MAILER: { send: async (x) => { shop.push(String(x.raw)); } }, CUSTOMER_MAILER: { send: async () => {} } };
const call = async (path, body, headers = {}) => { const r = await worker.fetch(new Request(`https://test.workers.dev${path}`, { method: 'POST', headers, body: typeof body === 'string' ? body : JSON.stringify(body) }), env, { waitUntil() {} }); return { status: r.status, json: await r.json() }; };
const item = { kind: 'shape', shape: 'rect', width: 20, height: 20, material: 'baltic-birch', thickness: '0.709', process: 'router', edge: 'cut', holes: 'none', qty: 6 };
const order = (more = {}) => call('/api/checkout', { items: [item], delivery: 'pickup', terms: TERMS.version, ...more });
const last = (path) => [...stripe].reverse().find((x) => x.path === path);
const hook = async (o) => { const t = Math.floor(Date.now() / 1000), body = JSON.stringify({ type: 'checkout.session.completed', livemode: true, data: { object: { id: 'cs_x', payment_status: 'paid', amount_total: 10000, payment_intent: 'pi', ...o } } });
  return call('/api/stripe-webhook', body, { 'stripe-signature': `t=${t},v1=${crypto.createHmac('sha256', 'wh').update(`${t}.${body}`).digest('hex')}` }); };
const pay = (email, off = 0, ref = last('/v1/checkout/sessions').client_reference_id) => hook({ client_reference_id: ref, customer_details: { name: 'Pat', email }, total_details: { amount_discount: off } });
const lastMail = () => Buffer.from((shop[shop.length - 1].match(/base64\r\n(?:[\w-]+:.*\r\n)*\r\n([A-Za-z0-9+/=\r\n]+)/) || ['', ''])[1], 'base64').toString();
const use = { code: 'thanks10', codeEmail: 'Pat@Example.com ' };

const cart = priceCart([item]), rushed = priceCart([item], { rush: true });
check(isCode(' thanks 10') && !isCode('WELCOME10') && !isCode(undefined), 'the code, typed loosely');
check(codeOff(cart) === Math.round(cart.subtotal * 10) / 100 && codeOff(rushed) === codeOff(cart) && rushed.rushFee > 0, '10%, and none of it off the rush charge');
let r = await call('/api/code', { code: CODE.name, email: 'pat@example.com' }); check(r.status === 400, 'no order yet: not usable', r);
r = await order(use); check(r.status === 400 && r.json.code === 'no' && !stripe.length, 'nor at checkout, and Stripe is never asked', r);
await order(); check(!last('/v1/checkout/sessions')['discounts[0][coupon]'] && !last('/v1/checkout/sessions').customer_email, 'an order without a code has none in it');
const first = last('/v1/checkout/sessions').client_reference_id; await pay('pat@example.com');
r = await call('/api/code', { code: 'THANKS10', email: 'PAT@example.com' }); check(r.json.ok, 'after a paid order it is', r);
r = await call('/api/code', { code: 'WELCOME10', email: 'pat@example.com' }); check(r.status === 400, 'another code is not', r);
r = await call('/api/code', { code: 'THANKS10', email: 'nope' }); check(/Enter the email/.test(r.json.error), 'asks for a real email', r);
couponDown = true; r = await order(use); check(r.status === 400 && /couldn’t apply/.test(r.json.error), 'Stripe down: says so, never charges full price quietly', r); couponDown = false;
r = await order({ ...use, rush: rushBy().by }); let co = last('/v1/coupons'), s = last('/v1/checkout/sessions');
check(r.json.url && +co.amount_off === Math.round(codeOff(cart) * 100) && co.max_redemptions === '1' && s['discounts[0][coupon]'] === 'co_1' && s.customer_email === 'pat@example.com', 'a rush order gets 10% off the rest', [r, co, s]);
r = await order(use); s = last('/v1/checkout/sessions'); check(r.json.url, 'and a standard one');
const second = s.client_reference_id, two = stripe.filter((x) => x.path === '/v1/checkout/sessions').slice(-2)[0].client_reference_id, cents = Math.round(codeOff(cart) * 100);
await pay('pat@example.com', cents, second);
let o = JSON.parse(m.get(`orders/paid/${second}.json`)); check(o.discount === cents / 100 && o.repeatCustomer && !o.discountFlag && o.code.name === 'THANKS10', 'saved with the order', o);
check(lastMail().includes(`Discount code THANKS10: -$${(cents / 100).toFixed(2)}`) && lastMail().includes('Returning customer') && !lastMail().includes('CHECK: this customer'), 'and in the shop’s email', lastMail());
r = await call('/api/code', { code: 'THANKS10', email: 'pat@example.com' }); check(r.status === 400, 'then it’s used up', r);
r = await order(use); check(r.status === 400, 'at checkout too', r);
await pay('pat@example.com', cents, two); check(lastMail().includes('used THANKS10 twice'), 'two payment pages open at once are flagged', lastMail());
await hook({ id: 'cs_q', customer_details: { email: 'quote@example.com' } }); await hook({ id: 'cs_q', customer_details: { email: 'quote@example.com' } });
r = await call('/api/code', { code: 'THANKS10', email: 'quote@example.com' }); check(r.json.ok, 'a quote paid by payment link counts as a first order', r);
check([...m].filter(([k]) => k.startsWith('customers/')).every(([k, v]) => !k.includes('@') && !v.includes('@')) && JSON.parse([...m].filter(([k]) => k.startsWith('customers/'))[1][1]).count === 1, 'no addresses are kept, and a repeated report counts once');
// The code Matt sends: a new customer, once per email, apart from THANKS10.
const sent = { code: ' tryit99', codeEmail: 'New@example.com' };
r = await call('/api/code', { code: 'tryit 99', email: 'new@example.com' }); check(r.json.ok && r.json.code === 'TRYIT99', 'the sent code works with no past order', r);
r = await call('/api/code', { code: 'TRYIT99', email: '' }); check(r.json.error === 'Enter your email address.', 'and asks for an email', r);
r = await call('/api/code', { code: 'TRYIT98', email: 'new@example.com' }); check(r.status === 400, 'a near miss does not', r);
r = await order({ ...sent, rush: rushBy().by }); co = last('/v1/coupons'); s = last('/v1/checkout/sessions');
check(r.json.url && +co.amount_off === cents && co.name === '10% off your order' && s.customer_email === 'new@example.com' && s['metadata[code]'] === 'TRYIT99', '10% off all but the rush charge', [r, co, s]);
await order(sent); const again = last('/v1/checkout/sessions').client_reference_id;
await pay('new@example.com', cents, s.client_reference_id); check(lastMail().includes(`Discount code TRYIT99: -$${(cents / 100).toFixed(2)}`) && !lastMail().includes('Returning customer') && !lastMail().includes('CHECK: this customer'), 'in the shop’s email', lastMail());
r = await order(sent); check(r.status === 400 && /already been used/.test(r.json.error), 'then it’s used up', r);
r = await call('/api/code', { code: 'THANKS10', email: 'new@example.com' }); check(r.json.ok, 'and THANKS10 still works for their second order', r);
await pay('new@example.com', cents, again); check(lastMail().includes('used TRYIT99 twice'), 'two payment pages are flagged', lastMail());
r = await call('/api/code', { code: 'TRYIT99', email: 'pat@example.com' }); check(r.json.ok, 'a past customer can be sent it too', r);
void first; api.close(); console.log(bad ? `${bad} FAILED` : 'all good'); process.exit(bad ? 1 : 0);
