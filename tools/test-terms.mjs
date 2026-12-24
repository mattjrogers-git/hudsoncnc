// Checks that nobody can check out without agreeing to the terms, and that the agreement is kept with the order:
// node --import ./tools/no-cloudflare.mjs tools/test-terms.mjs
import http from 'node:http';
import crypto from 'node:crypto';
import { readFileSync } from 'node:fs';
import worker from '../worker/index.js';
import { TERMS, termsDay } from '../shop/terms.js';
import { compose } from '../worker/customer-mail.js';
let bad = 0;
const check = (ok, what, more) => { if (!ok) bad++; console.log(ok ? 'ok  ' : 'FAIL', what, ok ? '' : JSON.stringify(more)); };
const page = readFileSync(new URL('../terms.html', import.meta.url), 'utf8');
check(page.includes(`Effective date: ${termsDay(TERMS.version)}`), 'the page and shop/terms.js have the same date', termsDay(TERMS.version));

// Stand-ins for Stripe, R2, and Cloudflare email.
const asked = [];
const stripe = http.createServer((q, r) => { let b = ''; q.on('data', (c) => { b += c; }); q.on('end', () => { asked.push(new URLSearchParams(b)); r.setHeader('content-type', 'application/json'); r.end(JSON.stringify({ id: 'cs_test_1', url: 'https://checkout.stripe.com/x' })); }); });
await new Promise((r) => stripe.listen(0, '127.0.0.1', r));
const m = new Map(), shop = [], customer = [];
const env = { STRIPE_API: `http://127.0.0.1:${stripe.address().port}`, STRIPE_SECRET_KEY: 'sk_test_x', STRIPE_WEBHOOK_SECRET: 'whsec_x', SITE_URL: 'https://hudsoncnc.com', ORDER_FROM: 'orders@hudsoncnc.com', ORDER_TO: 'shop@example.com',
  MAILER: { send: async (x) => { shop.push(x); } }, CUSTOMER_MAILER: { send: async (x) => { customer.push(x); } },
  FILES: { get: async (k) => (m.has(k) ? { json: async () => JSON.parse(m.get(k)), text: async () => m.get(k) } : null), put: async (k, v) => { m.set(k, String(v)); return {}; }, delete: async (k) => { m.delete(k); },
    list: async ({ prefix }) => ({ objects: [...m.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key, uploaded: new Date() })), truncated: false }) } };
const ctx = { waitUntil() {}, passThroughOnException() {} };
const post = async (path, body, headers = {}) => { const r = await worker.fetch(new Request(`https://test.example.workers.dev${path}`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) }), env, ctx); return { status: r.status, out: await r.json().catch(() => null) }; };
const items = [{ kind: 'shape', shape: 'rect', holes: 'none', width: 12, height: 8, qty: 4, material: 'baltic-birch', thickness: '0.25', process: 'router', edge: 'cut' }];

for (const [label, terms] of [['no agreement', undefined], ['an old version', '2026-12-22'], ['true', true]]) {
  const r = await post('/api/checkout', { items, delivery: 'pickup', terms });
  check(r.status === 400 && /terms/.test(r.out.error) && !asked.length, `${label}: refused before Stripe`, r);
}
const r = await post('/api/checkout', { items, delivery: 'pickup', terms: TERMS.version });
check(r.status === 200 && r.out.url && asked.length === 1, 'agreed: checkout opens', r);
check((asked[0] && asked[0].get('metadata[terms]') || '').startsWith(`Agreed to the ${TERMS.version} terms at 20`), 'Stripe has the agreement', asked[0] && asked[0].get('metadata[terms]'));
const key = [...m.keys()].find((k) => k.startsWith('orders/pending/')), saved = key && JSON.parse(m.get(key));
check(saved && saved.terms.version === TERMS.version && !Number.isNaN(Date.parse(saved.terms.agreed)), 'the saved order has the version and time', saved && saved.terms);

const event = JSON.stringify({ type: 'checkout.session.completed', livemode: true, data: { object: { payment_status: 'paid', client_reference_id: saved.ref, amount_total: 5000, payment_intent: 'pi_1', customer_details: { name: 'Pat Doe', email: 'pat@example.com' }, custom_fields: [] } } });
const t = Math.floor(Date.now() / 1000), sig = crypto.createHmac('sha256', 'whsec_x').update(`${t}.${event}`).digest('hex');
const w = await post('/api/stripe-webhook', event, { 'stripe-signature': `t=${t},v1=${sig}` });
const paid = m.has(`orders/paid/${saved.ref}.json`) && JSON.parse(m.get(`orders/paid/${saved.ref}.json`));
check(w.status === 200 && paid && paid.terms.version === TERMS.version, 'the paid order keeps it', w);
const raw = String((shop[0] && shop[0].raw) || ''), body = raw.split('Content-Transfer-Encoding: base64\r\n\r\n')[1] || '';
const plain = Buffer.from(body.split('\r\n--')[0].replace(/\s/g, ''), 'base64').toString();
check(plain.includes(`Agreed to the terms of ${termsDay(TERMS.version)} at checkout.`), 'the order email to the shop says so', raw.slice(0, 600));
check(customer.length === 1 && /The terms and conditions for this order: https:\/\/\S+\/terms\n/.test(customer[0].text), 'the customer’s order email links the terms', customer[0] && customer[0].text);
check(!/terms/i.test(compose({ ...paid, terms: undefined }, 'received', 'https://hudsoncnc.com').text), 'an order from before says nothing about them');
stripe.close();
console.log(bad ? `${bad} FAILED` : 'all passed'); process.exit(bad ? 1 : 0);
