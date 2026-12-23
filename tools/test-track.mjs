// Checks worker/track.js against stand-ins for R2 and EasyPost: node tools/test-track.mjs
import { trackApi, clean, carrierLink } from '../worker/track.js';
let bad = 0;
const check = (ok, what, more) => { if (!ok) bad++; console.log(ok ? 'ok  ' : 'FAIL', what, ok ? '' : JSON.stringify(more)); };
const ago = (d) => new Date(Date.now() - d * 864e5).toISOString();
const id = (n, s = 'b4f1') => `${s}0000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const item = (cut) => ({ text: 'SECRETPART in birch', item: { qty: 2, fileName: 'SECRETFILE.svg' }, total: 41.23, ...(cut ? { cut: ago(2) } : {}) });
const base = (ref, more) => ({ ref, number: `HV-261223-${ref.slice(0, 4).toUpperCase()}`, created: ago(3), emailed: ago(3), livemode: true, delivery: { id: 'ups', days: [9, 15], amount: 17.77 }, lead: { label: 'In stock', text: '' }, lines: [item(), item()], status: 'new', log: [], shopnote: 'SECRETNOTE',
  paid: { amount: 99.99, customer: { name: 'SECRETNAME', email: 'secret@example.com' } }, shipTo: { name: 'SECRETNAME', street1: '1 SECRETSTREET', city: 'Kingston', state: 'NY', zip: '12401' }, ...more });
const label = (s, tracking = '1Z33C3730300013016') => ({ shipment: `shp_${s}`, carrier: 'UPS', label: 'UPS Ground', tracking, at: ago(1) });
const scans = { pre: ['pre_transit'], moving: ['pre_transit', 'in_transit'], done: ['pre_transit', 'in_transit', 'delivered'], back: ['pre_transit', 'in_transit', 'return_to_sender'] };
let calls = [];
globalThis.fetch = async (u, o) => { const s = u.split('shp_')[1]; calls.push([u, o.method, atob(o.headers.authorization.slice(6))]); const l = scans[s];
  if (!l) return new Response(JSON.stringify({ error: { message: 'down' } }), { status: 500 });
  return new Response(JSON.stringify({ id: s, tracker: { status: l[l.length - 1], status_detail: '', est_delivery_date: '2026-12-28T00:00:00Z', tracking_details: l.map((status, i) => ({ status, message: status, datetime: `2026-12-2${i + 1}T10:00:00Z`, tracking_location: { city: 'Newburgh', state: 'NY' } })) } })); };
const ask = async (order, orders, pending = []) => {
  const m = new Map([...orders.map((o) => [`orders/paid/${o.ref}.json`, o]), ...pending.map((o) => [`orders/pending/${o.ref}.json`, o])]);
  const before = JSON.stringify([...m]);
  const env = { EASYPOST_API_KEY: 'LIVE', EASYPOST_TEST_API_KEY: 'TEST', FILES: { get: async (k) => (m.has(k) ? { json: async () => JSON.parse(JSON.stringify(m.get(k))) } : null), list: async ({ prefix }) => ({ objects: [...m.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key })) }) } };
  const r = await trackApi(new Request('https://hudsoncnc.com/api/track', { method: 'POST', body: JSON.stringify({ order }) }), env, new URL('https://hudsoncnc.com/api/track'));
  const text = await r.text(); if (JSON.stringify([...m]) !== before) check(false, 'nothing is changed');
  return { http: r.status, raw: text, ...JSON.parse(text) };
};
const now = (d) => (d.steps.find((s) => s.state === 'now') || {}).name;
let o = base(id(1)), d = await ask('HV-261223-B4F1', [o]);
check(d.http === 200 && now(d) === 'Cutting' && d.expected.length === 2, 'a new order', d);
check(!/SECRET|secret@|Kingston|12401|99\.99|41\.23|17\.77/.test(d.raw) && !d.raw.includes(o.ref), 'a typed number shows nothing private', d.raw);
for (const n of ['hv-261223-b4f1', ' HV 261223 B4F1 ', '261223-b4f1', 'HV261223B4F1']) check((await ask(n, [o])).http === 200, `number typed as "${n}"`);
d = await ask(o.ref, [o]);
check(d.parts.length === 2 && d.to === 'Kingston, NY' && !/SECRETNAME|SECRETSTREET|SECRETNOTE|SECRETFILE|secret@|99\.99/.test(d.raw), 'the link adds parts and town, never name, street, notes, or price', d.raw);
check((await ask('HV-261222-B4F1', [o])).http === 404 && (await ask(id(9), [o])).http === 404, 'wrong day or unknown id: not found');
for (const n of ['', 'B4F1', 'HV-261223-', '../../settings/pricing', 'HV-261223-ZZZZ', null, { a: 1 }]) check((await ask(n, [o])).http === 400, `refused: ${JSON.stringify(n)}`);
check((await ask('HV-261223-B4F1', [o, base(id(2))])).http === 409, 'two orders with one number show neither');
d = await ask(id(3), [], [base(id(3))]); check(d.pending && d.number && !d.steps, 'just paid, still waiting on Stripe', d);
d = await ask(o.ref, [base(id(1), { lines: [item(1), item()] })]); check(/1 of 2/.test(d.text), 'some parts cut', d);
d = await ask(o.ref, [base(id(1), { created: ago(40) })]); check(!d.expected, 'a promised date that has passed is not shown', d);
for (const [s, head] of [['hold', /On hold/], ['cancelled', /cancelled/], ['cut', /ready to ship/]]) { d = await ask(o.ref, [base(id(1), { status: s })]); check(head.test(d.head), `status ${s}`, d); }
for (const [s, step, head] of [['new', 'Cutting', /received/], ['ready', 'Picked up', /Ready for pickup/], ['done', undefined, /Picked up/]]) { d = await ask(o.ref, [base(id(1), { status: s, delivery: { id: 'pickup', days: [7, 10] } })]); check(head.test(d.head) && now(d) === step && !d.ship && !d.to, `pickup: ${s}`, d); }
const shipped = (l, more) => base(id(1), { status: 'shipped', label: l, tracking: l.tracking, ...more });
d = await ask(o.ref, [shipped(label('pre'))]); check(/Packed/.test(d.head) && now(d) === 'Shipped' && !d.packages[0].eta, 'label made, not scanned: packed, no delivery date', d);
d = await ask(o.ref, [shipped(label('moving'))]); check(/On its way/.test(d.head) && now(d) === 'Delivered' && d.packages[0].eta && d.packages[0].events[0].text === 'in_transit' && d.packages[0].events[0].place === 'Newburgh, NY', 'on its way, newest scan first', d);
d = await ask(o.ref, [shipped(label('done'))]); check(d.head === 'Delivered' && !now(d) && d.steps[4].at, 'delivered by the carrier, without marking it done', d);
d = await ask(o.ref, [shipped(label('back'))]); check(d.tone === 'stop', 'coming back to the shop', d);
d = await ask(o.ref, [shipped(label('down'))]); check(d.head === 'On its way' && d.packages[0].down && d.packages[0].url, 'EasyPost down: the carrier link still works', d);
d = await ask(o.ref, [shipped(label('moving'), { status: 'cancelled' })]); check(!d.packages.length, 'cancelled: no packages', d);
calls = []; await ask(o.ref, [shipped(label('pre'), { livemode: false })]); check(calls[0][2] === 'TEST:' && calls[0][1] === 'GET', 'test orders use the test key', calls);
const two = (a, b) => base(id(1), { status: b ? 'shipped' : 'cut', delivery: { id: 'ups', days: [9, 15], boxes: [{}, {}] }, boxLabels: [{ label: label(a) }, b ? { label: label(b, '1Z33C3730320004819') } : {}] });
d = await ask(o.ref, [two('done', 'moving')]); check(/On its way/.test(d.head) && d.packages.length === 2, 'two boxes, one delivered', d);
d = await ask(o.ref, [two('done', 'done')]); check(/All boxes/.test(d.head), 'two boxes delivered', d);
d = await ask(o.ref, [two('moving')]); check(d.packages.length === 1 && /ready to ship/.test(d.head), 'two boxes, one labeled', d);
d = await ask(o.ref, [base(id(1), { status: 'shipped', tracking: '9400111899223197428490, Ward PRO 123' })]); check(d.packages.length === 2 && d.packages[0].carrier === 'USPS' && !d.packages[1].url, 'numbers typed by hand', d);
check(carrierLink('', 'javascript:alert(1)').url === '' && clean({ status: 'odd' }).status === 'unknown', 'odd values are harmless');
console.log(bad ? `${bad} FAILED` : 'all passed'); process.exit(bad ? 1 : 0);
