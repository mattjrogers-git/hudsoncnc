// Checks worker/priced.js (prices seen, and the weekly report) against a stand-in for R2:
// node --import ./tools/no-cloudflare.mjs tools/test-priced.mjs
import { pricedApi, recordConnector, recordEmailed, cleanVisits, summarize, reportFor, reportMail, lastWeek, weeklyReport, pricedPage } from '../worker/priced.js';
import { priceCart } from '../shop/pricing.js';
let bad = 0;
const check = (ok, what, more) => { if (!ok) bad++; console.log(ok ? 'ok  ' : 'FAIL', what, ok ? '' : JSON.stringify(more)); };
const m = new Map(), sent = [];
const env = { ORDER_TO: 'shop@example.com', ORDER_FROM: 'orders@hudsoncnc.com', SITE_URL: 'https://hudsoncnc.com', MAILER: { send: async (x) => { if (env.fail) throw new Error('mail is down'); sent.push(x); } },
  FILES: { get: async (k) => (m.has(k) ? { json: async () => JSON.parse(m.get(k)) } : null), put: async (k, b) => { m.set(k, b); }, list: async ({ prefix }) => ({ objects: [...m.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key, uploaded: new Date() })) }) } };
const today = new Date().toISOString().slice(0, 10), id = () => `${today}-${crypto.randomUUID()}`;
const rect = (width, height, material = 'mdf', thickness = '0.75', qty = 1) => ({ kind: 'shape', shape: 'rect', holes: 'none', width, height, qty, material, thickness, process: 'router', note: 'SECRET NOTE' });
const post = (b) => pricedApi(new Request('https://x/api/priced', { method: 'POST', body: typeof b === 'string' ? b : JSON.stringify(b) }), env);
const order = (visits, ...items) => ({ ref: crypto.randomUUID(), number: 'HV-1', status: 'new', visits, lines: priceCart(items).lines.map((l) => ({ item: l.item, text: l.text })) });
const run = async (...orders) => { const recs = [...m].filter(([k]) => /^priced\/\d/.test(k)).map(([, v]) => JSON.parse(v)); return summarize(recs, orders); };

const a = id();
await post({ id: a, stage: 'priced', tries: [{ g: 'a-1', def: true, items: [rect(12, 12, 'baltic-birch', '0.25')] }, { g: 'a-1', items: [rect(12, 12)] }], source: { last: { from: 'google.com' } } });
let r = await run();
check(r.items === 1 && !r.ordered && r.lost[0].items[0].last.material === 'mdf' && !r.lost[0].items[0].tried.length && r.lost[0].source === 'Google', 'one part priced: the starting material is left out once another is picked', r);
check(r.value === priceCart([rect(12, 12)]).partsTotal && !JSON.stringify([...m]).includes('SECRET'), 'priced by the server, and no note kept');
await post({ id: a, stage: 'cart', cart: { subtotal: 40, way: 'ups', ship: 20 }, tries: [{ g: 'a-1', items: [rect(12, 12, 'acx', '0.703')] }, { g: 'a-1', cart: true, items: [rect(12, 12)] }, { g: 'a-2', cart: true, items: [rect(20, 10)] }] });
r = await run(); check(r.items === 2 && r.lost.length === 1 && r.lost[0].stage === 'cart' && r.lost[0].items[0].last.material === 'mdf' && r.lost[0].items[0].tried[0].material === 'acx' && r.ship[0] === 0.5 && r.stops.cart === 1, 'sent again: merged, the one in the order counts, the other was tried', r);
r = await run(order([a], rect(12, 12))); check(r.ordered === 1 && r.lost.length === 1 && r.lost[0].bought[0] === 'HV-1' && r.lost[0].items.length === 1 && !r.stops.cart && r.table.find((s) => s.material === 'acx').lost === 0, 'one ordered: only the other is lost, and an option they passed over is not', r);
r = await run(order([a], rect(12, 12), rect(10, 20))); check(r.ordered === 2 && !r.lost.length, 'all ordered, one drawn the other way up', r);
check((await run({ ...order([a], rect(12, 12)), status: 'cancelled' })).ordered === 0 && (await run({ ...order([a], rect(12, 12)), livemode: false })).ordered === 0 && (await run(order([id()], rect(12, 12)))).ordered === 0, 'cancelled, test, and other people’s orders do not count');
// Quotes from the connector and by email.
m.clear(); const q1 = crypto.randomUUID(), q2 = crypto.randomUUID(), b = id();
await recordConnector(env, q1, [rect(5, 5)]); await recordConnector(env, q2, [rect(5, 5), rect(6, 6)], q1); r = await run(); check(r.items === 2 && r.lost[0].via === 'connector', 'a quote added to replaces the one before', r);
await post({ id: b, stage: 'cart', quotes: [q2], tries: [{ g: 'q-1', cart: true, items: [rect(5, 5)] }, { g: 'q-2', cart: true, items: [rect(6, 6)] }] }); r = await run(); check(r.items === 2 && r.lost.length === 1 && r.lost[0].via === 'page', 'opened on the page: counted once', r);
await recordEmailed(env, [b], crypto.randomUUID()); check((await run()).lost[0].emailed, 'emailed prices are marked');
{ const q = crypto.randomUUID(); await recordEmailed(env, [b], q); await post({ id: b, stage: 'cart', quotes: [q], tries: [{ g: 'q-1', cart: true, items: [rect(5, 5)] }] }); check((await run()).lost.length === 1, 'opening your own emailed quote the same day does not hide the visit'); }
// Junk.
const n = m.size;
for (const x of ['', '{', 'null', '[]', '{"id":"x","tries":[]}', { id: `2020-01-01-${crypto.randomUUID()}`, tries: [{ g: 'a-1', items: [rect(5, 5)] }] }, { id: id(), tries: [{ g: '<b>', items: [rect(5, 5)] }, { g: 'a', items: 'x' }, null, { g: 'a', items: [{}] }, { g: 'a', items: [null] }, { g: 'a', items: [rect(500, 500)] }] }, { id: '../x', tries: [] }]) check((await post(x)).status === 204 && m.size === n, `junk is ignored: ${JSON.stringify(x).slice(0, 40)}`);
check(cleanVisits(['x', a, a, 5]).length === 1 && !cleanVisits('x').length, 'visit ids are checked');
// The report.
check(JSON.stringify(lastWeek(Date.parse('2026-12-28T08:10:00Z'))) === '{"from":"2026-12-21","to":"2026-12-27"}' && lastWeek(Date.parse('2027-01-04T04:30:00Z')).from === '2026-12-21' && lastWeek(Date.parse('2027-01-10T20:00:00Z')).from === '2026-12-28', 'last week is Monday to Sunday, New York time');
for (let i = 0; i < 6; i++) await post({ id: id(), stage: 'checkout', cart: { subtotal: 300, way: 'freight', ship: null }, tries: [{ g: 'a-1', cart: true, items: [rect(40 + i, 60)] }] });
const day = new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' }), rep = await reportFor(env, day, day), mail = reportMail(rep, null, 'https://hudsoncnc.com');
check(/3\/4″ MDF: priced 8 times, ordered 0/.test(mail.text) && !/undefined|NaN|null|\[object/.test(mail.text + mail.subject), 'the report reads right', mail.text);
const page = await pricedPage(env, new URL('https://x/admin/priced')); check(/Priced, not ordered/.test(page) && !/undefined|NaN|null/.test(page), 'and the page');
m.clear(); check(/Nobody got a price/.test(reportMail(await reportFor(env, day, day), null, '').text), 'an empty week');
const at = (s) => Date.parse(s);
check(!(await weeklyReport(env, at('2026-12-27T08:10:00Z'))) && !sent.length, 'nothing on the Sunday it starts');
check(await weeklyReport(env, at('2026-12-28T08:10:00Z')) && sent.length === 1 && !(await weeklyReport(env, at('2026-12-28T09:10:00Z'))) && !(await weeklyReport(env, at('2026-12-29T08:10:00Z'))) && sent.length === 1, 'Monday: sent once');
env.fail = true; check(!(await weeklyReport(env, at('2027-01-04T08:10:00Z'))) && sent.length === 1, 'mail down'); env.fail = false;
check(await weeklyReport(env, at('2027-01-05T08:10:00Z')) && sent.length === 2 && JSON.parse(m.get('priced/report.json')).week === '2026-12-28', 'sent the next day instead');
if (process.argv.includes('--show')) console.log(mail.subject + '\n\n' + mail.text);
console.log(bad ? `${bad} FAILED` : 'all passed'); process.exit(bad ? 1 : 0);
