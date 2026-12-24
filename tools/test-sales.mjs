// Checks worker/source.js, worker/quote-mail.js, worker/sales-admin.js, and the replaced prices in worker/settings.js against
// stand-ins for R2 and Cloudflare email: node --import ./tools/no-cloudflare.mjs tools/test-sales.mjs
import { cleanSource, sourceName, sourceDetail } from '../worker/source.js';
import { emailQuote, listQuoteMail, partText } from '../worker/quote-mail.js';
import { quotesPage, sourcesPage } from '../worker/sales-admin.js';
import { dropReplaced } from '../worker/settings.js';
import { priceCart } from '../shop/pricing.js';
let bad = 0;
const check = (ok, what, more) => { if (!ok) bad++; console.log(ok ? 'ok  ' : 'FAIL', what, ok ? '' : JSON.stringify(more)); };
function setup() {
  const m = new Map(), sent = [], box = { m, sent, fail: '' };
  box.env = { ORDER_FROM: 'orders@hudsoncnc.com', ORDER_TO: 'shop@example.com',
    CUSTOMER_MAILER: { send: async (x) => { if (box.fail) throw Object.assign(new Error('no'), { code: box.fail }); sent.push(x); } },
    FILES: { get: async (k) => (m.has(k) ? { json: async () => JSON.parse(m.get(k).body) } : null), put: async (k, body, o) => { m.set(k, { body, uploaded: new Date(), customMetadata: o && o.customMetadata }); return {}; },
      list: async ({ prefix }) => ({ objects: [...m].filter(([k]) => k.startsWith(prefix)).map(([key, v]) => ({ key, uploaded: v.uploaded, customMetadata: v.customMetadata })) }) } };
  return box;
}
// ---------- sources ----------
const named = [[{ from: 'google.com' }, 'Google'], [{ click: 'gclid', id: 'x' }, 'Google ad'], [{ source: 'chatgpt.com' }, 'ChatGPT'], [{ source: 'reddit', medium: 'cpc' }, 'Reddit ad'], [{ from: 'old.reddit.com' }, 'Reddit'], [{ source: 'connector' }, 'Claude or ChatGPT connector'], [{ from: 'blog.example' }, 'blog.example'], [{}, 'Direct or unknown'], [{ from: 'notgoogle.com' }, 'notgoogle.com']];
for (const [v, want] of named) check(sourceName(cleanSource({ last: v })) === want, `source ${JSON.stringify(v)} is ${want}`, sourceName(cleanSource({ last: v })));
check(cleanSource('x') === null && cleanSource(null) === null && cleanSource({ first: 5 }) === null, 'junk is dropped');
check(!/[<>]/.test(JSON.stringify(cleanSource({ last: { from: '<script>', campaign: 'a'.repeat(999), evil: 1 } }))) && cleanSource({ last: { campaign: 'a'.repeat(999) } }).last.campaign.length === 80, 'tags are cleaned and cut short');
check(/first came from ChatGPT/.test(sourceDetail({ first: { from: 'chatgpt.com' }, last: { from: 'google.com' } })), 'the first visit is mentioned when it differs');
// ---------- emailed prices ----------
const items = [{ kind: 'shape', shape: 'rect', width: 6, height: 4, material: 'baltic-birch', thickness: '0.25', process: 'router', edge: 'cut', holes: 'none', qty: 10, note: 'BUY PILLS http://evil.example' }];
const cart = priceCart(items), ask = (more) => ({ email: 'pat@example.com', cart, way: null, zip: null, items: cart.lines.map((l) => l.item), source: { last: { from: 'chatgpt.com' } }, ...more });
let b = setup(), r = await emailQuote(b.env, ask(), 'https://hudsoncnc.com');
check(r.status === 200 && b.sent.length === 1 && b.sent[0].to === 'pat@example.com' && b.sent[0].replyTo === 'shop@example.com', 'sent, with replies to the shop', r);
const all = b.sent[0].subject + b.sent[0].text + b.sent[0].html, quote = [...b.m].find(([k]) => k.startsWith('quotes/'));
check(!/PILLS|evil|undefined|NaN|null/.test(all) && all.includes(`custom-cut?quote=${quote[0].slice(7, -5)}`), 'has the link, and nothing the customer typed', b.sent[0].text);
check(!/pat@example/.test(quote[1].body), 'the quote itself has no email address');
for (const [name, ok] of [['bracket v2.dxf', true], ['evil.example.dxf', false], ['www.evil.dxf', false], ['http_x.y.svg', false], ['a'.repeat(80) + '.svg', false]]) { const t = partText({ item: { kind: 'file', fileName: name, material: 'mdf', thickness: '0.75', width: 5, height: 5, process: 'router', edge: 'cut', qty: 1, groups: [], ops: [] }, total: 5 }); check(t.includes(name) === ok, `file name "${name.slice(0, 20)}" ${ok ? 'shown' : 'left out'}`, t); }
for (const email of ['', 'nope', 'a@b', 'a@b.com, c@d.com', 'a@b.com\nBcc: x@y.com']) { r = await emailQuote(b.env, ask({ email }), ''); check(r.status === 400 && b.sent.length === 1, `refused: ${JSON.stringify(email)}`, r); }
r = await emailQuote(b.env, ask({ trap: 'x' }), ''); check(r.body.ok && b.sent.length === 1, 'a bot is told ok and nothing is sent');
for (let i = 0; i < 6; i++) r = await emailQuote(b.env, ask({ email: 'PAT@example.com' }), ''); check(r.status === 429 && b.sent.length === 4, 'four a day to one address', b.sent.length);
b = setup(); b.fail = 'E_X'; r = await emailQuote(b.env, ask(), ''); check(r.status === 502 && (await listQuoteMail(b.env))[0].state === 'failed', 'a failed one says so, and is kept', r);
check((await emailQuote({ FILES: b.env.FILES }, ask(), '')).status === 503, 'not set up: refused');
// ---------- the admin pages ----------
b = setup(); await emailQuote(b.env, ask(), 'https://hudsoncnc.com'); await emailQuote(b.env, ask({ email: '<b>x</b>@example.com' }), '');
const later = new Date(Date.now() + 1000).toISOString(), order = { ref: 'r1', number: 'HV-1', created: later, status: 'new', livemode: true, source: { last: { click: 'gclid' } }, found: 'google', paid: { amount: 100, customer: { email: 'Pat@Example.com' } } };
b.m.set('orders/pending/x.json', { body: JSON.stringify({ source: { last: { from: 'google.com' } } }), uploaded: new Date() });
b.m.set('requests/all/y.json', { body: '{}', uploaded: new Date(), customMetadata: { created: new Date().toISOString(), status: 'new', from: 'ChatGPT' } });
check(/Ordered HV-1/.test(await quotesPage(b.env, [order], 'https://hudsoncnc.com')) && /Not ordered/.test(await quotesPage(b.env, [], '')), 'a quote shows whether they ordered');
const src = await sourcesPage(b.env, [order, { ...order, livemode: false }, { ...order, status: 'cancelled' }], new URL('https://x/admin/sources?days=30'), Date.now() + 5000);
check(/Google ad<\/b><\/td><td class="mono">1<\/td><td class="mono">\$100\.00/.test(src) && /ChatGPT/.test(src) && !/undefined|NaN/.test(src), 'sales by source, without test or cancelled orders', src.slice(0, 900));
// ---------- replaced prices ----------
const s = dropReplaced({ values: { 'SHOP/breaks/0/1': 0.3, 'SHOP/breaks/1/1': 0.2, 'SHOP/machineRate': 210 }, meta: { 'SHOP/breaks/0/1': { at: '2026-12-05T00:00:00Z' } } });
check(!('SHOP/breaks/0/1' in s.values) && !('SHOP/breaks/1/1' in s.values) && s.values['SHOP/machineRate'] === 210, 'old saved discounts step aside, nothing else does', s);
check(dropReplaced({ values: { 'SHOP/breaks/0/1': 0.4 }, meta: { 'SHOP/breaks/0/1': { at: '2027-01-02T00:00:00Z' } } }).values['SHOP/breaks/0/1'] === 0.4, 'one saved later counts');
console.log(bad ? `${bad} FAILED` : 'all passed'); process.exit(bad ? 1 : 0);
