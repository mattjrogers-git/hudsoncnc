// Checks the shop's own jobs in the weekly batch (worker/jobs.js, and what worker/admin.js does with them) against a stand-in for R2:
//   node --import ./tools/no-cloudflare.mjs tools/test-jobs.mjs
import { admin } from '../worker/admin.js';
import { followUps } from '../worker/customer-mail.js';
import { reportFor } from '../worker/priced.js';
import { parseDrawing, measure } from '../shop/drawing.js';
import { normalize, priceCart, MATERIALS } from '../shop/pricing.js';
let bad = 0;
const check = (ok, what, more) => { if (!ok) bad++; console.log(ok ? 'ok  ' : 'FAIL', what, ok ? '' : JSON.stringify(more)); };
const m = new Map(), sent = [], wrap = (v) => ({ body: v.body, size: v.body.length, text: async () => v.body, json: async () => JSON.parse(v.body), customMetadata: v.meta || {} });
const env = { ADMIN_PASSWORD: 'pw', SITE_URL: 'https://hudsoncnc.com', ORDER_FROM: 'orders@hudsoncnc.com', ORDER_TO: 'shop@example.com', CUSTOMER_MAILER: { send: async (x) => { sent.push(x); } },
  FILES: { get: async (k) => (m.has(k) ? wrap(m.get(k)) : null), delete: async (k) => { for (const x of [].concat(k)) m.delete(x); }, put: async (k, body, o = {}) => { if (o.onlyIf && m.has(k)) return null; m.set(k, { body: String(body ?? ''), meta: o.customMetadata, at: new Date() }); return {}; },
    list: async ({ prefix }) => ({ truncated: false, objects: [...m].filter(([k]) => k.startsWith(prefix)).map(([key, v]) => ({ key, size: v.body.length, uploaded: v.at, customMetadata: v.meta || {} })) }) } };
let cookie = '';
const go = async (path, body, json) => {
  const r = await admin(new Request(`https://hudsoncnc.com${path}`, body ? { method: 'POST', headers: { cookie, 'content-type': json ? 'application/json' : 'application/x-www-form-urlencoded' }, body: json ? JSON.stringify(body) : new URLSearchParams(body).toString() } : { headers: { cookie } }), env, new URL(`https://hudsoncnc.com${path}`));
  if (r.headers.get('set-cookie')) cookie = r.headers.get('set-cookie').split(';')[0];
  return { status: r.status, to: r.headers.get('location') || '', text: await r.text() };
};
const poly = (l, p, closed = 1) => `0\nLWPOLYLINE\n8\n${l}\n90\n${p.length}\n70\n${closed}\n${p.map(([x, y]) => `10\n${x}\n20\n${y}\n`).join('')}`, rect = (l, x, y, w, h) => poly(l, [[x, y], [x + w, y], [x + w, y + h], [x, y + h]]);
const dxf = (...e) => `0\nSECTION\n2\nHEADER\n9\n$INSUNITS\n70\n1\n0\nENDSEC\n0\nSECTION\n2\nENTITIES\n${e.join('')}0\nENDSEC\n0\nEOF\n`;
const uuid = (n) => `${n.toString(16).padStart(8, '0')}-0000-4000-8000-000000000000`;
let files = 100;
const part = (text, more = {}, name = 'part.dxf') => { const id = uuid(files++), d = measure(parseDrawing(text, name), 'auto', { rev: 2 }); m.set(`uploads/${id}`, { body: text, meta: { name }, at: new Date() }); return { fileId: id, units: 'auto', material: 'baltic-birch', thickness: '0.709', process: 'router', qty: 1, ops: d.fileOps, ...more }; };
const get = (ref) => JSON.parse(m.get(`orders/paid/${ref}.json`).body), put = (o) => m.set(`orders/paid/${o.ref}.json`, { body: JSON.stringify(o), at: new Date() });
const add = async (b) => { const r = await go('/admin/job', b, true); return { ...r, out: r.text.startsWith('{') ? JSON.parse(r.text) : null }; };
const key = encodeURIComponent('baltic-birch~0.709~router');

check((await go('/admin/job', { ref: uuid(1) }, true)).status === 401, 'needs the password');
await go('/admin/login', { password: 'pw' });
// A paid order in the same material.
const paidPart = part(dxf(rect('PROFILE', 0, 0, 10, 20))), pm = measure(parseDrawing(m.get(`uploads/${paidPart.fileId}`).body, 'a.dxf'), 'auto', { rev: 2 });
const cart = priceCart([{ ...paidPart, kind: 'file', rev: 2, fileName: 'a.dxf', width: pm.width, height: pm.height, cutLength: pm.cutLength, pierces: 1, groups: [] }]);
put({ ref: 'aaaa0000-0000-4000-8000-000000000000', number: 'HV-261226-AAAA', created: new Date().toISOString(), status: 'new', livemode: true, delivery: cart.shipping[0], lines: cart.lines, subtotal: cart.subtotal, paid: { amount: 50, customer: { name: 'Pat', email: 'pat@example.com' } }, log: [] });

// ---------- adding ----------
const sheet = dxf(rect('SHEET_48x96_NOCUT', 0, 0, 48, 96), rect('PROFILE', 0.197, 0.197, 23, 60), rect('POCKET_0.250', 3, 5, 17, 0.72), rect('POCKET_0.721', 10, 45, 3, 1.5), rect('PROFILE', 0.197, 61, 47.606, 12), rect('PROFILE', 0.197, 74, 20, 21.8));
const job = uuid(1);
let r = await add({ ref: job, name: 'Fence jig', items: [part(sheet, { note: 'Good face up' })] });
check(r.status === 200 && /^\/admin\/batch\?msg=Fence/.test(r.out.to), 'a job from a full sheet layout is added', r.out);
let o = get(job);
check(o.job.name === 'Fence jig' && o.status === 'new' && o.lines[0].total === 0 && o.lines[0].item.ops.includes(0.709), 'saved without a price; a pocket drawn past the bottom goes all the way through', o.lines[0].item.ops);
check(!('SHEET' in o) && o.lines[0].item.pieces.length === 3, 'the sheet frame is left out, the parts are found', o.lines[0].item.pieces);
await add({ ref: job, name: 'Fence jig', items: [part(sheet)] }); check(get(job).lines.length === 1, 'sent twice, added once');
let page = (await go('/admin')).text;
check(page.includes('Add to the weekly batch') && page.includes('1 order and 1 job you added') && page.includes('Waiting to cut') && page.includes('Added by you'), 'on the Open orders page');
page = (await go('/admin/batch')).text;
check(page.includes('AAAA-1') && page.includes(`${o.number.slice(-4)}-1a`) && page.includes('Fence jig') && page.includes('from 2 orders') && page.includes('Good face up'), 'nested in the same group as the paid order');

// ---------- what isn't accepted ----------
for (const [what, b, want] of [
  ['no name', { items: [part(sheet)] }, /name/], ['a bad email', { name: 'x', email: 'nope', items: [part(sheet)] }, /email/], ['no drawings', { name: 'x', items: [] }, /at least one/],
  ['a part bigger than a sheet', { name: 'x', items: [part(dxf(rect('PROFILE', 0, 0, 50, 70)))] }, /goes up to 47\.5″ × 95\.5″ or 59\.5″ × 59\.5″\.\"/], ['a pocket deeper than the sheet', { name: 'x', items: [part(dxf(rect('PROFILE', 0, 0, 10, 10), rect('POCKET_0.900', 2, 2, 4, 4)))] }, /Pockets in/],
  ['no material', { name: 'x', items: [part(sheet, { material: '' })] }, /Pick a material/], ['a sign blank', { name: 'x', items: [part(sheet, { material: Object.keys(MATERIALS).find((k) => MATERIALS[k].sign) })] }, /Pick a material/],
  ['quantity 0', { name: 'x', items: [part(sheet, { qty: 0 })] }, /Quantity/], ['half a part', { name: 'x', items: [part(sheet, { qty: 1.5 })] }, /Quantity/], ['settings for another drawing', { name: 'x', items: [part(sheet, { ops: ['t'] })] }, /don’t match/],
  ['no closed outline', { name: 'x', items: [part(dxf(poly('PROFILE', [[0, 0], [5, 0], [5, 5]], 0)))] }, /no closed outline/], ['a missing file', { name: 'x', items: [{ ...part(sheet), fileId: uuid(9999) }] }, /didn’t upload/],
]) { const ref = uuid(50); r = await add({ ref, ...b }); check(r.status === 400 && want.test(r.text) && !m.has(`orders/paid/${ref}.json`), `refused: ${what}`, r.text); }
const wide = uuid(2); r = await add({ ref: wide, name: 'Wide', items: [part(dxf(rect('PROFILE', 0, 0, 55, 55)))] }); check(get(wide).lines[0].item.wide === true, 'a wide part goes on a 5 x 5 sheet', r.text);
await go(`/admin/job/${wide}/close`, { x: 1 }); check(get(wide).status === 'done' && !(await go('/admin/batch')).text.includes('Wide'), 'a closed job leaves the batch');
check((await go('/admin/job/aaaa0000-0000-4000-8000-000000000000/close', { x: 1 })).status === 404, 'a paid order can’t be closed this way');
// Rules for customers haven't changed.
const deep = { kind: 'file', rev: 2, material: 'baltic-birch', thickness: '0.709', width: 10, height: 10, cutLength: 40, qty: 1, groups: [{ closed: true, n: 1, w: 4, h: 4, len: 16, area: 16 }], ops: [0.709] };
check(!normalize(deep).ok && normalize(deep, { shop: true }).ok, 'only the shop can pocket all the way through');
check(!normalize({ ...deep, ops: ['t'], width: 47.7, height: 95.7, pieces: [{ n: 1, w: 20, h: 90 }] }).ok, 'online, a layout still has to fit whole');
MATERIALS['baltic-birch'].thicknesses['0.709'].hidden = true; check(!normalize({ ...deep, ops: ['t'] }).ok && normalize({ ...deep, ops: ['t'] }, { shop: true }).ok, 'only the shop can use a hidden thickness'); delete MATERIALS['baltic-birch'].thicknesses['0.709'].hidden;

// ---------- parts of a job ----------
r = await add({ ref: uuid(3), to: job, items: [part(dxf(rect('PROFILE', 0, 0, 6, 6)), { qty: 4 })] }); check(get(job).lines.length === 2, 'parts added to a job', r.text);
await add({ ref: uuid(3), to: job, items: [part(dxf(rect('PROFILE', 0, 0, 6, 6)))] }); check(get(job).lines.length === 2, 'sent twice, added once');
check((await add({ ref: uuid(4), to: 'aaaa0000-0000-4000-8000-000000000000', items: [part(sheet)] })).status === 400, 'not to a paid order');
await go(`/admin/job/${job}/part`, { i: 1, qty: 5 }); check(get(job).lines[1].item.qty === 5, 'quantity changed');
await go(`/admin/job/${job}/part`, { i: 1, qty: '-2' }); check(get(job).lines[1].item.qty === 5, 'a bad quantity isn’t saved');
await go(`/admin/job/${job}/part`, { i: 1, remove: 1 }); check(get(job).lines.length === 1, 'taken out');

// ---------- emails, the lock, and Mark all cut ----------
const own = uuid(5); await add({ ref: own, name: 'Pat’s shelves', email: 'lee@example.com', person: 'Lee', way: 'pickup', items: [part(dxf(rect('PROFILE', 0, 0, 12, 30)))] });
check(sent.length === 0, 'nobody is emailed when a job is added');
check((await go('/admin/batch')).text.includes('emails 2 customers'), 'the download warning counts only people with an address');
const file = await go(`/admin/batch/dxf?g=${key}&sheet=1`); check(/POCKET_18mm: pocket 18 mm deep, all the way through/.test(file.text) && file.text.includes('18 mm Baltic birch plywood') && /Units: mm/.test(file.text) && !/\d"/.test(file.text) && file.text.includes(`${o.number.slice(-4)}-1a`), 'the cut file has the job’s parts and pockets');
check(sent.map((x) => x.to).sort().join() === 'lee@example.com,pat@example.com', 'In process goes to the paid order and the job with an address', sent.map((x) => x.to));
check(![...m.keys()].some((k) => k.startsWith(`mail/log/${job}`)), 'nothing is logged for a job with no address');
await go(`/admin/job/${job}/part`, { i: 0, qty: 9 }); await go(`/admin/job/${job}/part`, { i: 0, remove: 1 }); check(get(job).lines[0].item.qty === 1 && get(job).status === 'new', 'a part in a downloaded cut file can’t change');
const late = uuid(6); await add({ ref: late, name: 'Late job', items: [part(dxf(rect('PROFILE', 0, 0, 5, 5)))] });
page = (await go('/admin/batch')).text; check(page.includes('1 job is not in this batch') && page.includes('Late job') && page.includes('added today'), 'a job added after the download waits, with the notice');
await go('/admin/batch/cut', { g: decodeURIComponent(key) });
check(get(job).status === 'cut' && get(own).status === 'ready' && get('aaaa0000-0000-4000-8000-000000000000').status === 'ready' && get(late).status === 'new', 'Mark all cut: Cut, Ready for pickup, and the late one still waiting', [get(job).status, get(own).status]);
check(m.has(`mail/due/${own}.ready`) && !m.has(`mail/due/${job}.ready`), 'Ready for pickup is queued only for the job with an address');
page = (await go('/admin')).text; check(page.includes('Close job') && page.includes('Fence jig'), 'cut jobs stay on Open orders with a Close button');
await go(`/admin/order/${own}`, { status: 'ready', cut0: 'on', jobname: 'Pat’s shelves', jobemail: '', jobway: 'pickup', shopnote: '' }); check(get(own).paid.customer === null, 'the address can be taken off');
await go(`/admin/order/${own}`, { status: 'ready', cut0: 'on', jobname: 'Pat’s shelves', jobemail: 'lee@example.com', jobperson: 'Lee', jobway: 'ship', shopnote: 'x' }); check(get(own).delivery.id === 'ups' && get(own).shopnote === 'x' && (await go(`/admin/order/${own}`)).text.includes('Tracking number'), 'and changed to shipping');
await go(`/admin/job/${own}/close`, { x: 1 }); await go(`/admin/job/${job}/close`, { x: 1 }); page = (await go('/admin')).text;
check(!page.includes('Fence jig') && (await go('/admin?all=1')).text.includes('Closed'), 'closed jobs move to All orders');
put({ ...get(own), created: new Date(Date.now() - 5 * 864e5).toISOString(), log: [{ at: new Date(Date.now() - 3 * 864e5).toISOString(), text: 'Status: Picked up or delivered' }] }); await followUps(env); check(![...m.keys()].some((k) => k === `mail/due/${own}.thanks`), 'no "how did it turn out" for a job');

// ---------- out of the sales numbers ----------
const src = (await go('/admin/sources')).text; check(/Total<\/span><\/td><td class="mono">1<\/td><td class="mono">\$50\.00/.test(src), 'Sources counts only the paid order', src.match(/Total.{0,200}/));
check((await reportFor(env, '2026-01-01', '2099-01-01')).ordered === 0, 'the weekly price report still runs');
// Every drawing a job uses is found by the cleanup, which reads orders/paid (worker/cleanup.js).
check([job, own, late].every((x) => get(x).lines.every((l) => m.has(`uploads/${l.item.fileId}`))), 'jobs keep their drawings');
// ---------- from a project request ----------
const rq = uuid(700); m.set(`requests/all/${rq}.json`, { at: new Date(), meta: { number: 'RQ-261226-0000', created: new Date().toISOString(), status: 'new', name: 'Pat', files: '2' }, body: JSON.stringify({ ref: rq, number: 'RQ-261226-0000', created: new Date().toISOString(), status: 'new', fields: { name: 'Pat', email: 'pat@example.com', description: 'x', project: 'Other' }, files: [{ id: uuid(701), name: 'a.dxf', size: 10 }, { id: uuid(702), name: 'b.pdf', size: 10 }] }) });
const list = JSON.parse((await go('/admin/job/requests')).text).requests; check(list.length === 1 && list[0].files.length === 2 && list[0].email === 'pat@example.com', 'requests with files are listed', list);
check((await go(`/admin/request/${rq}`)).text.includes(`/admin?request=${rq}#add-job`), 'and its page links to the form');
const from = uuid(8); await add({ ref: from, name: 'Pat', request: rq, items: [part(dxf(rect('PROFILE', 0, 0, 5, 5)))] }); check((await go(`/admin/order/${from}`)).text.includes('RQ-261226-0000'), 'the job links back to its request');
// ---------- sign blanks ----------
const sg = part(dxf(rect('CUT', 0, 0, 23.5, 11.5), rect('VCARVE_0.125', 5, 5, 4, 2)), { material: 'colorcore', thickness: '0.5', blank: '12x24' }), sd = measure(parseDrawing(m.get(`uploads/${sg.fileId}`).body, 'sign.dxf'), 'auto', { rev: 2 });
const sc = priceCart([{ ...sg, kind: 'file', rev: 2, fileName: 'sign.dxf', width: sd.width, height: sd.height, cutLength: sd.cutLength, pierces: 1, groups: [] }]), sref = uuid(900);
put({ ref: sref, number: 'HV-261227-51C4', created: new Date().toISOString(), status: 'new', livemode: true, delivery: sc.shipping[0], lines: sc.lines, subtotal: sc.subtotal });
check((await go('/admin/batch')).text.includes(`/admin/batch/sign?ref=${sref}&amp;i=0`), 'a plastic sign has its own DXF link', sc.errors);
const sx = await go(`/admin/batch/sign?ref=${sref}&i=0`), cut = sx.text.split('POLYLINE').find((x) => /^\r?\n8\r?\nCUT_OUTSIDE/.test(x)) || '', xs = [...cut.matchAll(/VERTEX\r?\n8\r?\nCUT_OUTSIDE\r?\n10\r?\n([\d.-]+)\r?\n20\r?\n([\d.-]+)/g)].map((q) => [+q[1], +q[2]]);
check(xs.length >= 4 && Math.abs(Math.min(...xs.map((q) => q[0])) - 6.35) < 0.01 && Math.abs(Math.max(...xs.map((q) => q[0])) - 603.25) < 0.01 && Math.abs(Math.min(...xs.map((q) => q[1])) - 6.35) < 0.01, 'centered on its blank, 6.35 mm in on every side', [sx.status, xs]);
check((await go(`/admin/batch/sign?ref=${job}&i=0`)).status === 404 && (await go('/admin/batch/sign?ref=x&i=0')).status === 404, 'only for sign blanks');
console.log(bad ? `${bad} failed` : 'all passed');
process.exitCode = bad ? 1 : 0;
