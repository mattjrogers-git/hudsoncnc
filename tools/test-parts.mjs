// Checks the part totals on the order pages, and the count before a shipping label is bought (worker/parts.js, worker/labels.js), against
// stand-ins for R2 and EasyPost:   node --import ./tools/no-cloudflare.mjs tools/test-parts.mjs
import { admin } from '../worker/admin.js';
import { totalParts } from '../worker/parts.js';
import { writeFileSync } from 'node:fs';
let bad = 0;
const check = (ok, what, more) => { if (!ok) bad++; console.log(ok ? 'ok  ' : 'FAIL', what, ok ? '' : JSON.stringify(more)); };
const m = new Map(), wrap = (v) => ({ body: v, text: async () => v, json: async () => JSON.parse(v), customMetadata: {} });
const env = { ADMIN_PASSWORD: 'pw', EASYPOST_API_KEY: 'LIVE', SITE_URL: 'https://hudsoncnc.com', FILES: { get: async (k) => (m.has(k) ? wrap(m.get(k)) : null), put: async (k, v) => { m.set(k, String(v)); return {}; }, delete: async (k) => { m.delete(k); }, list: async ({ prefix }) => ({ truncated: false, objects: [...m.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key, uploaded: new Date() })) }) } };
let buys = 0;
globalThis.fetch = async (u) => { if (/\/buy$/.test(u)) { buys++; return new Response(JSON.stringify({ id: 'shp_1', tracking_code: `1Z${buys}`, selected_rate: { carrier: 'UPSDAP', service: 'Ground', rate: '14.20' }, postage_label: { label_url: 'https://x/l.png' } })); }
  if (/\/refund$/.test(u)) return new Response(JSON.stringify({ refund_status: 'submitted' })); return new Response('{}', { status: 500 }); };
let cookie = '';
const go = async (path, body) => { const url = `https://hudsoncnc.com${path}`, r = await admin(new Request(url, body ? { method: 'POST', headers: { cookie, 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(body).toString() } : { headers: { cookie } }), env, new URL(url));
  if (r.headers.get('set-cookie')) cookie = r.headers.get('set-cookie').split(';')[0]; return { msg: decodeURIComponent((r.headers.get('location') || '').split('msg=')[1] || ''), text: await r.text() }; };
const id = (n) => `${n}aaa0000-0000-4000-8000-000000000000`, get = (n) => JSON.parse(m.get(`orders/paid/${id(n)}.json`)), put = (o) => m.set(`orders/paid/${o.ref}.json`, JSON.stringify(o));
const draft = () => ({ at: new Date().toISOString(), shipment: 'shp_1', form: { name: 'Pat Lee', street1: '1 Main St', city: 'Kingston', state: 'NY', zip: '12401', weight: '12', length: '24', width: '18', height: '4' }, rates: [{ id: 'r1', carrier: 'UPSDAP', service: 'Ground', name: 'UPS Ground', rate: 14.2, days: 2 }] });
const svg = (n) => `<svg xmlns="http://www.w3.org/2000/svg" width="20in" height="4in" viewBox="0 0 20 4">${Array.from({ length: n }, (_, i) => `<rect x="${i * 5}" y="0" width="4" height="${3 + i * 0.2}" fill="none" stroke="#ff0000"/>`).join('')}</svg>`;
const line = (qty, pieces, more = {}) => ({ text: '3/4″ Baltic birch plywood', unit: 5, total: 5 * qty, item: { kind: 'file', rev: 2, fileId: 'f0000000-0000-4000-8000-000000000001', fileName: 'brackets.svg', units: 'auto', material: 'baltic-birch', thickness: '0.709', process: 'router', qty, width: 14, height: 3.4, cutLength: 40, pierces: 3, edge: 'As cut', groups: [], ops: [], ...(pieces ? { pieces } : {}), ...more } });
const base = (n, lines, more = {}) => ({ ref: id(n), number: `HV-261228-${String(n).toUpperCase()}AAA`, created: new Date().toISOString(), status: 'cut', livemode: true, lines, subtotal: 50, weightLb: 9, delivery: { id: 'ups', amount: 20, box: { name: 'Flat box', l: 24, w: 18, h: 4, packedLb: 12 } }, ship: 'Pat Lee\n1 Main St\nKingston, NY 12401', paid: { amount: 70, customer: { name: 'Pat Lee', email: 'pat@example.com' } }, lead: { text: '' }, log: [], labelDraft: draft(), ...more });
const three = [{ n: 2, w: 4, h: 3 }, { n: 1, w: 4, h: 3.4 }];
m.set('uploads/f0000000-0000-4000-8000-000000000001', svg(3));
await go('/admin/login', { password: 'pw' });

// ---------- totals ----------
put(base('a', [line(2, three), line(4)]));
check(totalParts(get('a')) === 10, '2 of a 3-part drawing and 4 single parts are 10', totalParts(get('a')));
let page = (await go('/admin')).text; check(/class="total">10 parts</.test(page) && page.includes('(6 parts)'), 'the orders list shows the total');
page = (await go(`/admin/order/${id('a')}`)).text; check(page.includes('10 parts in this order') && page.includes('Parts: 10 in total') && page.includes('10 parts to pack'), 'and so does the order page');
if (process.argv[2]) for (const [n, p] of [['list', '/admin'], ['order', `/admin/order/${id('a')}`]]) writeFileSync(`${process.argv[2]}/${n}.html`, (await go(p)).text);
put(base('b', [line(1)])); page = (await go(`/admin/order/${id('b')}`)).text; check(page.includes('>1 part in this order<'), 'one part');
put(base('c', [line(2)], { created: '2026-12-20T12:00:00Z' })); page = (await go(`/admin/order/${id('c')}`)).text; check(page.includes('6 parts in this order') && (await go('/admin')).text.includes('>6 parts<'), 'an older order is counted from its drawing', page.match(/\d+ parts? in this order/));

// ---------- buying a label for one box ----------
const buy = (n, more) => go(`/admin/order/${id(n)}/label`, { act: 'buy', rate: 'r1', ...more });
for (const [count, want] of [[undefined, /Count the parts/], ['', /Count the parts/], ['0', /Count the parts/], ['ten', /Count the parts/], ['9.5', /Count the parts/], ['9', /1 missing/], ['11', /1 too many/]]) {
  const r = await buy('a', count === undefined ? {} : { count }); check(want.test(r.msg) && !buys && !get('a').label && get('a').status === 'cut' && get('a').labelDraft, `count ${JSON.stringify(count)}: nothing bought`, r.msg); }
check(/Count the parts/.test((await buy('a', { anyway: '1' })).msg) && !buys, '"on purpose" still needs a count');
let r = await buy('a', { count: ' 10 ' }); check(buys === 1 && get('a').label.parts === 10 && get('a').status === 'shipped' && get('a').log.some((x) => x.text === 'Parts counted: 10 of 10'), 'the right count buys it', r.msg);
check((await go(`/admin/order/${id('a')}`)).text.includes('<b>10</b> of 10'), 'and the label card says so');
r = await buy('c', { count: '5', anyway: '1' }); check(buys === 2 && get('c').log.some((x) => /5 of 6, bought anyway on purpose/.test(x.text)), 'a short box on purpose is noted', [r.msg, get('c').log]);

// ---------- several boxes ----------
const box = (n) => ({ name: 'Flat box', l: 24, w: 18, h: 4, packedLb: 40, contents: [`${n} of 14 × 3 × 0.71`] });
const multi = () => base('d', [line(12)], { labelDraft: undefined, delivery: { id: 'ups', amount: 40, box: box(6), boxes: [box(6), box(4), box(2)] }, boxLabels: [0, 1, 2].map(() => ({ labelDraft: draft() })) });
put(multi()); page = (await go(`/admin/order/${id('d')}`)).text; check(page.includes('6 parts in this box') && page.includes('The whole order is 12 parts'), 'each box shows its own number');
buys = 0; r = await buy('d', { box: 0, count: 13 }); check(!buys && /1 too many/.test(r.msg), 'more than the order has', r.msg);
await buy('d', { box: 0, count: 7 }); check(buys === 1 && get('d').boxLabels[0].label.parts === 7 && get('d').status === 'cut', 'packed differently from the plan is fine');
r = await buy('d', { box: 2, count: 6 }); check(buys === 1 && /1 too many/.test(r.msg), 'more than is left', r.msg);
await buy('d', { box: 2, count: 2 });
page = (await go(`/admin/order/${id('d')}`)).text; check(buys === 2 && page.includes('3 parts in this box') && page.includes('9 already in labeled boxes'), 'the last box, whichever it is, shows what is left');
r = await buy('d', { box: 1, count: 2 }); check(buys === 2 && /1 missing/.test(r.msg) && get('d').status === 'cut', 'the last box can’t leave the order short', r.msg);
r = await buy('d', { box: 1, count: 3 }); check(buys === 3 && get('d').status === 'shipped' && /12 of 12 parts packed/.test(r.msg), 'all boxes add up: shipped', r.msg);
await go(`/admin/order/${id('d')}/label`, { act: 'void', box: 0 }); page = (await go(`/admin/order/${id('d')}`)).text; check(get('d').status === 'cut' && !get('d').boxLabels[0].label, 'voiding takes its parts off the count');
const old = multi(); old.boxLabels[0] = { label: { label: 'UPS Ground', rate: 9, tracking: '1Z', at: '' } }; put(old); r = await buy('d', { box: 1, count: 7 }); check(/1 too many/.test(r.msg), 'a label from before this counts as planned', r.msg);
// ---------- after the button is pressed ----------
put(base('e', [line(4)])); buys = 0;
const press = async (n, body) => { const url = `https://hudsoncnc.com/admin/order/${id(n)}/label`, r = await admin(new Request(url, { method: 'POST', headers: { cookie, 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ act: 'buy', rate: 'r1', ...body }).toString() }), env, new URL(url)); return r.headers.get('location'); };
let to = await press('e', { count: 3 }); page = (await go(to.split('#')[0])).text;
check(/#label$/.test(to) && page.indexOf('Label not bought.') > page.indexOf('id="label"'), 'what went wrong is said on the label card, where the page opens', to);
check(!page.includes("return confirm('Buy") && page.includes('class="buy"'), 'no popup to buy');
const real = globalThis.fetch; let sold = false;
globalThis.fetch = async (u, x) => { if (/\/buy$/.test(u)) return new Response(JSON.stringify({ error: { message: 'Postage already purchased' } }), { status: 422 }); if (x.method === 'GET') return new Response(JSON.stringify(sold ? { id: 'shp_1', tracking_code: '1ZKEPT', selected_rate: { carrier: 'UPSDAP', service: 'Ground', rate: '14.20' }, postage_label: { label_url: 'https://x/l.png' } } : { id: 'shp_1', tracking_code: null, postage_label: null })); return real(u, x); };
to = await press('e', { count: 4 }); check(/Label%20not%20bought.*already%20purchased/.test(to) && !get('e').label, 'EasyPost refuses: nothing saved, and it says why', to);
sold = true; to = await press('e', { count: 4 }); page = (await go(to.split('#')[0])).text; check(get('e').label.tracking === '1ZKEPT' && page.includes('Print label (4×6 PDF)'), 'sold already: the label is kept, ready to print');
globalThis.fetch = real; to = await press('e', { count: 4 }); check(!buys && get('e').label.tracking === '1ZKEPT', 'pressed again: not bought twice', to);
put(multi()); to = await press('d', { box: 1, count: 4 }); page = (await go(to.split('#')[0])).text; check(/#label2$/.test(to) && page.indexOf('Label bought') > page.indexOf('id="label2"') && page.indexOf('Label bought') < page.indexOf('id="label3"'), 'several boxes: opens at the box that was bought', to);
// ---------- insurance ----------
let asked = null, confirms = true;
globalThis.fetch = async (u, x) => { if (/\/buy$/.test(u)) { asked = JSON.parse(x.body); buys++; return new Response(JSON.stringify({ id: 'shp_1', tracking_code: '1ZINS', selected_rate: { carrier: 'UPSDAP', service: 'Ground', rate: '14.20' }, postage_label: { label_url: 'https://x/l.png' }, ...(asked.insurance && confirms ? { insurance: asked.insurance, fees: [{ type: 'PostageFee', amount: '14.20' }, { type: 'InsuranceFee', amount: '3.12000' }] } : {}) })); } return real(u, x); };
const dear = (more) => base('f', [{ ...line(1), total: 311.81 }], { subtotal: 326.81, setupFee: 15, ...more });
put(dear()); page = (await go(`/admin/order/${id('f')}`)).text;
check(page.includes('name="value" value="311.81"') && page.includes('Insure this package (about $3.12)') && !/name="insure"[^>]*checked/.test(page), 'offered at what the parts sold for, without setup, and off until ticked', page.match(/name="value"[^>]*/));
put(dear({ discount: 31.81 })); check((await go(`/admin/order/${id('f')}`)).text.includes('name="value" value="280.00"'), 'a discount code comes off the value');
put(dear()); buys = 0; await buy('f', { count: 1, value: '311.81' }); check(buys === 1 && !('insurance' in asked) && !get('f').label.insured, 'not ticked: not insured');
check((await go(`/admin/order/${id('f')}`)).text.includes('Not insured.'), 'and the label card says so');
for (const value of ['', '0', 'abc', '-5', '5000.01', '1e3', '1.2.3']) { put(dear()); buys = 0; r = await buy('f', { count: 1, insure: '1', value }); check(!buys && /value to insure/.test(r.msg) && !get('f').label, `value ${JSON.stringify(value)}: nothing bought`, r.msg); }
put(dear()); buys = 0; r = await buy('f', { count: 1, insure: '1', value: '$1,311.8' }); check(buys === 1 && asked.insurance === '1311.80' && get('f').label.insured === 1311.8 && get('f').label.insureFee === 3.12 && /insured for \$1311\.80/.test(r.msg) && get('f').log.some((x) => /^Insured for/.test(x.text)), 'insured with the label, and the charge is EasyPost’s own', [r.msg, asked]);
check((await go(`/admin/order/${id('f')}`)).text.includes('Insured for $1311.80 ($3.12)'), 'shown on the label card');
confirms = false; put(dear()); r = await buy('f', { count: 1, insure: '1', value: '300' }); check(!get('f').label.insured && get('f').label.tracking && /didn’t confirm the insurance/.test(r.msg), 'EasyPost doesn’t confirm it: said plainly', r.msg);
const shared = multi(); shared.lines[0].total = 120; put(shared); page = (await go(`/admin/order/${id('d')}`)).text; check(['60.00', '40.00', '20.00'].every((v) => page.includes(`name="value" value="${v}"`)), 'several boxes share the value by their parts');
if (process.argv[2]) { put(dear()); writeFileSync(`${process.argv[2]}/insure.html`, (await go(`/admin/order/${id('f')}`)).text); }
console.log(bad ? `${bad} failed` : 'all passed');
process.exitCode = bad ? 1 : 0;
