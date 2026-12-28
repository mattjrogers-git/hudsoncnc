// Checks rush orders (shop/pricing.js RUSH, worker/rush.js) from the cart to the order pages, and the "we got your project request"
// email, against a stand-in for R2 and Stripe:
//   node --import ./tools/no-cloudflare.mjs tools/test-rush.mjs
import http from 'node:http';
import crypto from 'node:crypto';
import worker from '../worker/index.js';
import { compose } from '../worker/customer-mail.js';
import { confirmation } from '../worker/requests.js';
import { priceCart, applySettings, applyRush, sheetsUsed, rushBy, rushWeek, rushDay, shopClosed, RUSH, MATERIALS } from '../shop/pricing.js';
import { TERMS } from '../shop/terms.js';
let bad = 0;
const check = (ok, what, more) => { if (!ok) bad++; console.log(ok ? 'ok  ' : 'FAIL', what, ok ? '' : JSON.stringify(more)); };

// ---------- the ready date ----------
const ny = (s) => new Date(`${s}-05:00`), by = (s) => rushBy(ny(s)).by;
for (const [at, want, why] of [
  ['2026-12-28T09:00:00', '2026-12-31', 'Monday: Thursday'], ['2026-12-28T23:59:00', '2026-12-31', 'late Monday in New York is still Monday'], ['2026-12-27T20:00:00', '2026-12-30', 'Sunday: Wednesday'],
  ['2026-12-30T09:00:00', '2027-01-05', 'over New Year’s Day and a weekend'], ['2027-01-08T09:00:00', '2027-01-13', 'Friday: Wednesday'], ['2027-05-28T09:00:00', '2027-06-03', 'over Memorial Day'],
  ['2027-09-03T09:00:00', '2027-09-09', 'over Labor Day'], ['2027-11-24T09:00:00', '2027-11-30', 'over Thanksgiving'], ['2026-12-23T09:00:00', '2026-12-29', 'over Christmas'],
]) check(by(at) === want, `ready date, ${why}`, by(at));
check(rushBy(ny('2026-12-30T09:00:00')).days === 6 && rushWeek('2027-01-05') === '2027-01-04' && rushWeek('2027-01-04') === '2027-01-04' && rushWeek('2027-01-10') === '2027-01-04', 'days ahead, and the week it’s due');
check(rushDay('2026-12-31') === 'Thu, Dec 31' && shopClosed('2027-01-01') && !shopClosed('2026-12-31'), 'how the date reads');

// ---------- the price ----------
const it = (w, h, qty = 1, more = {}) => ({ kind: 'shape', shape: 'rect', width: w, height: h, material: 'baltic-birch', thickness: '0.709', process: 'router', edge: 'cut', holes: 'none', qty, ...more });
let a = priceCart([it(20, 20, 6)]), b = priceCart([it(20, 20, 6)], { rush: true });
check(a.rush.ok && a.rushFee === 0 && a.lead.label === 'In stock', 'offered, and not charged until picked');
check(b.rushFee === Math.round(a.subtotal * 50) / 100 && Math.abs(b.subtotal - a.subtotal - b.rushFee) < 0.005 && b.partsTotal === a.partsTotal, '50% on the parts and setup', [a.subtotal, b.rushFee]);
check(b.lead.label === 'Rush' && b.shipping[0].days[0] === b.rush.days && b.shipping.find((s) => s.id === 'ups').days.join() === `${b.rush.days + 2},${b.rush.days + 5}`, 'pickup and shipping dates follow', b.shipping.map((s) => s.days));
check(priceCart([it(4, 4)], { rush: true }).rushFee === 50, '$50 at least');
applySettings({ stock: { mode: 'order', avail: { 'baltic-birch/0.709': { free: 0, offcuts: [] } } } });
b = priceCart([it(20, 20), it(5, 5, 1, { thickness: '0.25' })], { rush: true }); check(!b.rush.ok && b.rush.why === 'order' && b.rushFee === 0, 'not when a part is out of stock');
b = priceCart([it(20, 20, 1, { material: 'colorcore', thickness: '0.5', blank: '24x24' })], { rush: true }); check(b.rush.why === 'order' && !b.rushFee, 'not for material that’s ordered in', b.rush);
applySettings(null);
// Enough material on hand for all of it.
const onHand = (free, offcuts = []) => applySettings({ stock: { mode: 'order', avail: { 'baltic-birch/0.709': { free, offcuts } } } }), why = (...items) => priceCart(items).rush.why || 'ok';
onHand(2, [[48, 46.875], [30.75, 48]]); check(why(it(47.5, 95.5, 2)) === 'ok' && why(it(47.5, 95.5, 3)) === 'stock', 'three sheets are not rushed when two are free', why(it(47.5, 95.5, 3)));
check(priceCart([it(47.5, 95.5, 3)]).lead.label === 'In stock', 'their standard time stays as it was');
check(why(it(47.5, 95.5, 2), it(10, 10, 4)) === 'stock' && why(it(10, 10, 40)) === 'ok', 'all the parts of one thickness count together');
onHand(0, [[48, 46.875]]); check(why(it(10, 10, 4)) === 'ok' && why(it(20, 20, 6)) !== 'ok', 'an offcut is enough for a few small parts'); onHand(1); check(why(it(20, 20, 6)) === 'ok' && why(it(20, 20, 9)) === 'stock', 'one free sheet, one sheet of parts');
applySettings(null);
// The size limit: 3 sheets.
const sheets = (...items) => +sheetsUsed(priceCart(items).lines).toFixed(2);
check(sheets(it(47.5, 95.5, 3)) === 3 && priceCart([it(47.5, 95.5, 3)]).rush.ok, 'three whole sheets can be rushed', sheets(it(47.5, 95.5, 3)));
b = priceCart([it(47.5, 95.5, 4)], { rush: true }); check(b.rush.why === 'big' && !b.rushFee && b.lead.label === 'In stock', 'four are quoted', b.rush);
b = priceCart([it(47.5, 95.5, 3), it(6, 6, 1, { thickness: '0.25' })]); check(b.rush.why === 'big', 'and so are three and a bit');
check(sheets(it(4, 4), it(4, 4, 1, { thickness: '0.25' }), it(4, 4, 1, { material: 'mdf', thickness: Object.keys(MATERIALS.mdf.thicknesses)[0] }), it(4, 4, 1, { thickness: '0.472' })) < 0.3, 'small parts in four materials are not four sheets');
check(sheets(it(20, 30, 6)) <= 1 && sheets(it(30, 20, 6)) === sheets(it(20, 30, 6)) && sheets(it(20, 30, 7)) > 1, 'parts turn to fit: six 20 × 30 on one sheet', [sheets(it(20, 30, 6)), sheets(it(20, 30, 7))]);
check(sheets(it(20, 20, 6), it(4, 10, 6)) < sheets(it(20, 20, 6)) + sheets(it(4, 10, 6)) + 0.01, 'different parts share a sheet');
applySettings({ values: { 'RUSH/maxSheets': 0 } }); check(priceCart([it(47.5, 95.5, 9)]).rush.ok, '0 on the Prices page is no limit'); applySettings(null);
applyRush({ due: { [rushWeek(rushBy().by)]: RUSH.perWeek } }); check(priceCart([it(9, 9)], { rush: true }).rush.why === 'full', 'not when the week is full');
applyRush(null); check(priceCart([it(9, 9)]).rush.ok, 'and back again'); applySettings({ values: { 'RUSH/on': false } }); check(!priceCart([it(9, 9)]).rush.ok, 'can be turned off on the Prices page');
applySettings({ values: { 'RUSH/pct': 0.25, 'RUSH/min': 10 } }); check(priceCart([it(4, 4)], { rush: true }).rushFee === 10, 'its numbers can be changed there'); applySettings(null);

// ---------- checkout to the order pages ----------
const m = new Map(), stripe = [], mail = [], shop = [];
const wrap = (key, v) => ({ key, body: v.body, size: v.body.length, uploaded: v.at, customMetadata: v.meta || {}, text: async () => v.body, json: async () => JSON.parse(v.body), arrayBuffer: async () => new TextEncoder().encode(v.body).buffer });
const FILES = { get: async (k) => (m.has(k) ? wrap(k, m.get(k)) : null), head: async (k) => (m.has(k) ? wrap(k, m.get(k)) : null), delete: async (k) => { for (const x of [].concat(k)) m.delete(x); },
  put: async (k, body, o = {}) => { if (o.onlyIf && m.has(k)) return null; m.set(k, { body: String(body ?? ''), meta: o.customMetadata, at: new Date() }); return {}; },
  list: async ({ prefix }) => ({ truncated: false, objects: [...m].filter(([k]) => k.startsWith(prefix)).map(([k, v]) => wrap(k, v)) }) };
const pay = http.createServer(async (q, s) => { let t = ''; for await (const c of q) t += c; stripe.push(Object.fromEntries(new URLSearchParams(t))); s.setHeader('content-type', 'application/json'); s.end('{"id":"cs_1","url":"https://pay.example"}'); });
await new Promise((r) => pay.listen(0, r));
const env = { FILES, ADMIN_PASSWORD: 'pw', SITE_URL: 'https://hudsoncnc.com', ORDER_FROM: 'orders@hudsoncnc.com', ORDER_TO: 'shop@example.com', FILE_LINK_SECRET: 'k', STRIPE_SECRET_KEY: 'sk', STRIPE_WEBHOOK_SECRET: 'wh', STRIPE_API: `http://127.0.0.1:${pay.address().port}`,
  MAILER: { send: async (x) => { shop.push(String(x.raw)); } }, CUSTOMER_MAILER: { send: async (x) => { mail.push(x); } } };
const late = [];
// The subject and the words of an email as sent, decoded.
const un = (x) => Buffer.from(x.replace(/\s+/g, ''), 'base64').toString();
const plainMail = (raw) => { const sub = (raw.match(/^Subject: (.*(?:\r\n .*)*)/m) || ['', ''])[1].replace(/=\?UTF-8\?B\?([^?]*)\?=\s*/gi, (_, x) => un(x)); return `${sub}\n${(raw.match(/base64\r\n(?:[\w-]+:.*\r\n)*\r\n([A-Za-z0-9+/=\r\n]+)/) || []).slice(1).map(un).join('') || raw}`; };
const call = async (path, body, headers = {}) => { const r = await worker.fetch(new Request(`https://test.workers.dev${path}`, body === undefined ? { headers } : { method: 'POST', headers, body: typeof body === 'string' || body instanceof URLSearchParams ? body : JSON.stringify(body) }), env, { waitUntil: (p) => late.push(p) }); const t = await r.text(); return { status: r.status, text: t, json: t.startsWith('{') ? JSON.parse(t) : null, cookie: r.headers.get('set-cookie') }; };
const today = rushBy().by, week = rushWeek(today), order = (more = {}) => ({ items: [it(20, 20, 6)], delivery: 'pickup', terms: TERMS.version, rush: today, ...more });
const paid = async (n = 1) => { const ref = stripe[stripe.length - 1].client_reference_id, t = Math.floor(Date.now() / 1000), body = JSON.stringify({ type: 'checkout.session.completed', livemode: true, data: { object: { payment_status: 'paid', client_reference_id: ref, amount_total: 12345, payment_intent: `pi_${n}`, customer_details: { name: 'Pat Lee', email: `pat${n}@example.com` } } } });
  await call('/api/stripe-webhook', body, { 'stripe-signature': `t=${t},v1=${crypto.createHmac('sha256', 'wh').update(`${t}.${body}`).digest('hex')}` }); return ref; };
let r = await call('/api/checkout', order({ rush: undefined })); let s = stripe.pop();
check(r.json.url && !JSON.stringify(s).includes('Rush') && !s.expires_at && !s['excluded_payment_method_types[0]'], 'a standard order has no rush in it');
r = await call('/api/checkout', order()); s = stripe[stripe.length - 1];
const li = Object.entries(s).filter(([k]) => /line_items\[\d+\]\[price_data\]\[product_data\]\[name\]/.test(k)), sum = li.reduce((t, [k]) => { const n = k.match(/\d+/)[0]; return t + s[`line_items[${n}][quantity]`] * s[`line_items[${n}][price_data][unit_amount]`]; }, 0);
check(li[li.length - 1][1] === 'Rush order: ready in 3 business days' && li.length === new Set(li.map(([k]) => k)).size && sum === Math.round(priceCart([it(20, 20, 6)], { rush: true }).subtotal * 100), 'Stripe is sent a rush line, and the lines add up', [li, sum]);
check(s['metadata[rush]'] === today && s['excluded_payment_method_types[0]'] === 'us_bank_account' && +s.expires_at > Date.now() / 1000 + 1800 && s['custom_text[submit][message]'].includes(`ready by ${rushDay(today)}`) && s['custom_text[submit][message]'].includes('we refund the rush charge') && !s['custom_text[submit][message]'].includes('once a week'), 'no slow bank payments, an hour to pay, and the date');
check(!('shipping_options[0][shipping_rate_data][delivery_estimate][minimum][value]' in s) && s['shipping_options[0][shipping_rate_data][delivery_estimate][maximum][value]'] === String(rushBy().days), 'one date for pickup, not a range');
check((await call('/api/pricing')).json.rush.due[week] === 0, 'an unpaid order takes no spot');
const ref = await paid(), o = JSON.parse(m.get(`orders/paid/${ref}.json`).body);
check(o.rush.by === today && o.rush.fee > 0 && m.has(`rush/${week}/${ref}`) && (await call('/api/pricing')).json.rush.due[week] === 1, 'a paid one does');
check(plainMail(shop[0]).startsWith(`RUSH, ready by ${rushDay(today)}: Order HV-`) && plainMail(shop[0]).includes(`RUSH ORDER: ready by ${rushDay(today)}`) && plainMail(shop[0]).includes(`Rush: $${o.rush.fee.toFixed(2)}`), 'the shop’s email says rush', plainMail(shop[0]).slice(0, 300));
check(mail[0].text.includes('Thank you for your rush order') && mail[0].text.includes(`ready by ${rushDay(today)}. If we miss that date, we refund the rush charge.`) && mail[0].text.includes(`Expected to be ready: by ${rushDay(today)}`), 'the customer’s email has the one date', mail[0].text);
const tr = (await call('/api/track', { order: ref })).json; check(tr.head === 'Rush order received' && tr.expected[0] === tr.expected[1], 'and so does the status page', tr);
r = await call('/admin/login', new URLSearchParams({ password: 'pw' })); const cookie = r.cookie.split(';')[0], page = async (p) => (await call(p, undefined, { cookie })).text;
stripe.length = 0; await call('/api/checkout', order({ rush: undefined })); const plain = await paid(2);
let list = await page('/admin'); check(list.includes(`Rush: ready by ${rushDay(today)}`) && list.indexOf(ref) < list.indexOf(plain) && list.includes('Rush orders, then newest first'), 'at the top of Open orders');
check((await page(`/admin/order/${ref}`)).includes('for rush') && (await page('/admin/batch')).includes('s-rush') && (await page('/admin/prices')).includes('Most rush orders due in one week') && (await page('/admin/prices')).includes('Most sheets in one rush order'), 'on the order, batch and Prices pages');

// ---------- the limit ----------
for (let n = 3; n < 2 + RUSH.perWeek; n++) { await call('/api/checkout', order()); await paid(n); }
check((await call('/api/pricing')).json.rush.due[week] === RUSH.perWeek, 'five are taken');
r = await call('/api/checkout', order()); check(r.status === 400 && r.json.rush === 'full' && /spots just filled up/.test(r.json.error), 'the sixth is turned down', r.json);
r = await call('/api/checkout', order({ rush: undefined })); check(!!r.json.url, 'a standard order still goes through');
await call(`/admin/order/${ref}`, new URLSearchParams({ status: 'cancelled' }), { cookie }); check(!m.has(`rush/${week}/${ref}`), 'cancelling one gives its spot back');
r = await call('/api/checkout', order()); check(!!r.json.url, 'and it can be taken again', r.json);
await call(`/admin/order/${ref}`, new URLSearchParams({ status: 'new' }), { cookie }); check(m.has(`rush/${week}/${ref}`), 'un-cancelling takes it back');
// A missed date: the rush charge goes back.
{ const k = `orders/paid/${ref}.json`, was = m.get(k).body, set = (more) => m.set(k, { body: JSON.stringify({ ...JSON.parse(was), ...more }), at: new Date() }), says = async () => (await page(`/admin/order/${ref}`)).includes('Refund the rush charge'), old = { ...o.rush, by: '2026-01-06' };
  check(!(await says()), 'on time: nothing to refund');
  set({ rush: old, status: 'new' }); check(await says() && (await page('/admin')).includes('Rush: was due Tue, Jan 6'), 'late and not cut: the order says to refund the rush charge');
  set({ rush: old, status: 'cut', log: [{ at: '2026-01-07T04:59:00Z', text: 'All parts cut: Cut' }] }); check(!(await says()), 'cut before midnight in New York on the day is on time');
  set({ rush: old, status: 'shipped', log: [{ at: '2026-01-07T05:01:00Z', text: 'All parts cut: Cut' }, { at: '2026-01-08T15:00:00Z', text: 'Status: Shipped' }] }); check(await says(), 'cut a minute later is not');
  set({ rush: old, status: 'hold' }); check(!(await says()), 'not while it waits on the customer'); m.set(k, { body: was, at: new Date() }); }
await call(`/admin/order/${ref}`, new URLSearchParams({ status: 'cancelled' }), { cookie });
r = await call('/api/checkout', order({ rush: '2020-01-01' })); check(r.status === 400 && r.json.rush === 'moved' && r.json.error.includes(rushDay(today)), 'a page left open past midnight is told the new date', r.json);
r = await call('/api/checkout', order({ items: [it(20, 20, 1, { material: 'colorcore', thickness: '0.5', blank: '24x24' })] })); check(r.status === 400 && r.json.rush === 'order', 'no rush on ordered-in material', r.json);
r = await call('/api/checkout', order({ items: [it(47.5, 95.5, 4)] })); check(r.status === 400 && r.json.rush === 'big' && r.json.error.includes('up to 3 sheets'), 'nor on more than 3 sheets', r.json);
mail.length = 0; await call('/api/quote-email', { email: 'sam@example.com', items: [it(20, 20, 6)], delivery: 'pickup', rush: true });
check(mail[0].text.includes('To make it a rush order, ready in 3 business days, add: $') && mail[0].subject.endsWith(`$${priceCart([it(20, 20, 6)]).subtotal.toFixed(2)}`), 'an emailed price is the standard one, with what rush adds', mail[0]);
const old = compose({ ...o, rush: undefined, delivery: { id: 'pickup', days: [7, 10] } }, 'received', 'https://x'); check(/Expected to be ready: \w+, \w+ \d+ to \w+, \w+ \d+/.test(old.text) && !/rush/i.test(old.text), 'standard orders read as before', old.text);

// ---------- we got your project request ----------
const ask = (more = {}) => ({ ref: crypto.randomUUID(), first: 'Pat', last: 'Lee', email: 'pat@example.com', project: 'Signage / 3D letters', description: 'A sign. Visit http://spam.example', took: 9000, ...more });
const send = async (b) => { mail.length = 0; late.length = 0; const x = await call('/api/request', b); await Promise.all(late); return x; };
let q = ask(); r = await send(q);
check(r.json.ok && mail.length === 1 && mail[0].to === 'pat@example.com' && mail[0].replyTo === 'shop@example.com' && mail[0].subject.endsWith(r.json.number) && /^Hi Pat,\n\nWe got your project request\. We usually reply within 24 hours\.\n\nIf anything changes, reply here or call 845-384-2994\./.test(mail[0].text) && !/spam|undefined|null/.test(mail[0].text + mail[0].html), 'one goes to the customer, with nothing they typed but a name', mail[0]);
check((await page(`/admin/request/${q.ref}`)).includes('We got it email'), 'the request page says so');
await send(q); check(mail.length === 0, 'sent twice, answered once');
await send(ask({ first: 'Win $500 http://x.co' })); check(mail[0].text.startsWith('Hi there,') && !mail[0].text.includes('x.co'), 'a name that isn’t one is left out');
await send(ask()); check(mail.length === 1, 'a third one today'); await send(ask()); check(mail.length === 0, 'not a fourth to the same address');
await send(ask({ email: 'bot@example.com', leave_blank: 'x' })); check(mail.length === 0, 'none to a bot');
check(confirmation({ number: 'RQ-1', fields: { first: 'Zoë' }, files: [1, 2] }).text.startsWith('Hi Zoë,\n\nWe got your project request and your 2 files.'), 'files are counted');
env.CUSTOMER_MAILER = { send: async () => { throw new Error('down'); } }; q = ask({ email: 'z@example.com' }); r = await send(q); check(r.json.ok && (await page(`/admin/request/${q.ref}`)).includes('Could not be sent') && plainMail(shop[shop.length - 1]).includes(r.json.number), 'an email problem never stops the request');
console.log(bad ? `${bad} FAILED` : 'all passed'); process.exit(bad ? 1 : 0);
