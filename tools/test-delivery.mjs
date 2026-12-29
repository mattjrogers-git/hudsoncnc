// Checks worker/delivery.js, through the admin pages, against stand-ins for R2 and EasyPost:
//   node --import ./tools/no-cloudflare.mjs tools/test-delivery.mjs [folder to save the page in]
import { writeFileSync } from 'node:fs';
import { admin } from '../worker/admin.js';
import { checkDeliveries } from '../worker/delivery.js';
import { followUps } from '../worker/customer-mail.js';
import { trackApi } from '../worker/track.js';
let bad = 0, tag = 0, onRead = null;
const check = (ok, what, more) => { if (!ok) bad++; console.log(ok ? 'ok  ' : 'FAIL', what, ok ? '' : JSON.stringify(more)); };
const m = new Map(), ago = (d) => new Date(Date.now() - d * 864e5).toISOString();
const env = { ADMIN_PASSWORD: 'pw', SITE_URL: 'https://hudsoncnc.com', EASYPOST_API_KEY: 'LIVE', ORDER_FROM: 'orders@hudsoncnc.com', ORDER_TO: 'shop@example.com', CUSTOMER_MAILER: { send: async () => {} },
  FILES: { get: async (k) => { const v = m.get(k); if (!v) return null; const r = { etag: v.etag, body: v.body, text: async () => v.body, json: async () => JSON.parse(v.body) }; if (onRead) onRead(k); return r; }, delete: async (k) => void m.delete(k),
    put: async (k, body, o = {}) => { const c = o.onlyIf; if (c && (c.etagMatches ? (m.get(k) || {}).etag !== c.etagMatches : m.has(k))) return null; m.set(k, { body: String(body ?? ''), etag: `e${++tag}`, meta: o.customMetadata }); return {}; },
    list: async ({ prefix }) => ({ truncated: false, objects: [...m].filter(([k]) => k.startsWith(prefix)).map(([key, v]) => ({ key, uploaded: new Date(), customMetadata: v.meta || {} })) }) } };
const scan = (status, d, city = 'Newburgh') => ({ status, message: status.replace(/_/g, ' '), datetime: ago(d), tracking_location: { city, state: 'NY' } });
const scans = { way: [scan('pre_transit', 3), scan('in_transit', 1)], done: [scan('pre_transit', 5), scan('in_transit', 4), scan('delivered', 2, 'Kingston')], pre: [scan('pre_transit', 5)], back: [scan('in_transit', 4), scan('return_to_sender', 1)] };
globalThis.fetch = async (u) => { const l = scans[u.split('shp_')[1]]; return l ? new Response(JSON.stringify({ tracker: { status: l[l.length - 1].status, est_delivery_date: ago(-2), tracking_details: l } })) : new Response('{}', { status: 500 }); };
const uuid = (n) => `${n.toString(16).padStart(8, '0')}-0000-4000-8000-000000000000`, label = (s) => ({ shipment: `shp_${s}`, carrier: 'UPS', label: 'UPS Ground', tracking: `1Z33C37303000${s.padEnd(5, '0')}`, at: ago(5) });
const item = { kind: 'rect', material: 'baltic-birch', thickness: '0.709', process: 'router', width: 6, height: 6, qty: 2, edge: 'As cut' };
const put = (n, name, more = {}) => { const ref = uuid(n); m.set(`orders/paid/${ref}.json`, { etag: `e${++tag}`, body: JSON.stringify({ ref, number: `HV-261220-${ref.slice(0, 4).toUpperCase()}${n}`, created: ago(8), livemode: true, status: 'shipped', delivery: { id: 'ups', amount: 17, label: 'UPS' }, lines: [{ item, text: 'birch', unit: 5, total: 10, cut: ago(6) }], log: [{ at: ago(5), text: 'Status: Shipped' }], paid: { amount: 50, customer: { name, email: 'a@example.com' } }, ...more }) }); return ref; };
const get = (ref) => JSON.parse(m.get(`orders/paid/${ref}.json`).body);
let cookie = '';
const go = async (path, body) => { const url = new URL(`https://hudsoncnc.com${path}`), r = await admin(new Request(url, body ? { method: 'POST', headers: { cookie, 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(body).toString() } : { headers: { cookie } }), env, url); if (r.headers.get('set-cookie')) cookie = r.headers.get('set-cookie').split(';')[0]; return { status: r.status, text: await r.text() }; };

const way = put(1, 'Way', { label: label('way') }), done = put(2, 'Done', { label: label('done') }), pre = put(3, 'Pre', { label: label('pre') }), back = put(4, 'Back', { label: label('back') }), hand = put(5, 'Hand', { tracking: '9400111899223197428490' }), down = put(6, 'Down', { label: label('down') });
const boxes = { id: 'ups', amount: 30, label: 'UPS', boxes: [{ name: 'Box', l: 1, w: 1, h: 1, packedLb: 1 }, { name: 'Box', l: 1, w: 1, h: 1, packedLb: 1 }] };
const half = put(7, 'Half', { delivery: boxes, boxLabels: [{ label: label('done') }, { label: label('way') }] }), both = put(8, 'Both', { delivery: boxes, boxLabels: [{ label: label('done') }, { label: label('done') }] });
const off = put(9, 'Cancelled', { status: 'cancelled', label: label('done') }), pick = put(10, 'Pickup', { status: 'done', delivery: { id: 'pickup' } });
check((await go('/admin/shipped')).status === 401, 'needs the password'); await go('/admin/login', { password: 'pw' });

// Someone saves the order while it's being checked: their change stays, and the next hour marks it.
const raced = `orders/paid/${done}.json`; onRead = (k) => { if (k === raced) { onRead = null; const v = m.get(k); m.set(k, { body: JSON.stringify({ ...JSON.parse(v.body), shopnote: 'mine' }), etag: `e${++tag}` }); } };
check(await checkDeliveries(env) === 1 && get(done).status === 'shipped' && get(done).shopnote === 'mine', 'never overwrites a change made at the same time', get(done));
check(await checkDeliveries(env) === 1 && get(done).status === 'done' && get(done).shopnote === 'mine' && get(done).delivered === scans.done[2].datetime, 'delivered: marked, with the scan’s time', get(done));
check(get(both).status === 'done' && get(half).status === 'shipped', 'two boxes: only when both are there');
check([way, pre, back, hand, down].every((r) => get(r).status === 'shipped') && get(off).status === 'cancelled', 'the others are left alone');
check(await checkDeliveries(env) === 0, 'marked once');
let page = (await go('/admin/shipped')).text;
const [, look, going, there] = page.split('<h2>');
check(/^Needs a look: 2/.test(look) && look.includes('never scanned') && look.includes('Being returned'), 'needs a look', look);
check(/^On the way: 4/.test(going) && ['Way', 'Hand', 'Down', 'Half'].every((x) => going.includes(x)) && (going.match(/>Mark delivered</g) || []).length === 1, 'on the way; by hand only where there are no scans', going);
check(/: 2</.test(there) && !there.includes('Pickup') && !page.includes('Cancelled'), 'delivered, shipped orders only', there);
if (process.argv[2]) { writeFileSync(`${process.argv[2]}/shipped.html`, page); writeFileSync(`${process.argv[2]}/order.html`, (await go(`/admin/order/${done}`)).text); }
let text = (await go(`/admin/order/${done}`)).text; check(text.includes('✓ Delivered') && /pill s-done">Delivered /.test(text), 'the order page says so');
check((await go(`/admin/order/${way}`)).text.includes('Not delivered yet') && !(await go(`/admin/order/${pick}`)).text.includes('id="delivery"'), 'and not before, and not for pickup');
await go('/admin/shipped', { ref: hand }); check(get(hand).status === 'done' && (await go('/admin/shipped')).text.includes('Marked by you'), 'marked by hand');
const t = await (await trackApi(new Request('https://hudsoncnc.com/api/track', { method: 'POST', body: JSON.stringify({ order: done }) }), env, new URL('https://hudsoncnc.com/'))).json(); check(t.head === 'Delivered' && t.steps[4].at === scans.done[2].datetime, 'customers still see Delivered', t);
await followUps(env); check(m.has(`mail/due/${done}.thanks`) && !m.has(`mail/due/${way}.thanks`), 'the follow-up email still goes out');
await go(`/admin/order/${done}`, { status: 'shipped', cut0: 'on' }); check(!get(done).delivered && get(done).status === 'shipped', 'can be put back');
check(await checkDeliveries(env) === 0 && get(done).status === 'shipped' && (await go('/admin/shipped')).text.includes('Mark delivered'), 'and then stays until the shop closes it');
console.log(bad ? `${bad} failed` : 'all passed'); process.exitCode = bad ? 1 : 0;
