// Checks worker/cleanup.js against a stand-in for R2: node tools/test-cleanup.mjs
import { cleanup, KEEP_DAYS, LAST } from '../worker/cleanup.js';
const DAY = 86400000, NOW = Date.parse('2027-06-01T08:00:00Z');
let bad = 0;
const check = (ok, what) => { if (!ok) { bad++; console.log('FAIL', what); } else console.log('ok  ', what); };
function store(files, pageSize = 3) {
  const m = new Map(Object.entries(files).map(([k, [days, body]]) => [k, { uploaded: new Date(NOW - days * DAY), body }]));
  return { m, FILES: {
    async list({ prefix, cursor }) { const all = [...m.keys()].filter((k) => k.startsWith(prefix)).sort().filter((k) => !cursor || k > cursor), page = all.slice(0, pageSize);
      return { objects: page.map((key) => ({ key, uploaded: m.get(key).uploaded })), truncated: all.length > pageSize, cursor: all.length > pageSize ? page[page.length - 1] : undefined }; },
    async get(k) { const o = m.get(k); return o ? { text: async () => o.body, json: async () => JSON.parse(o.body) } : null; },
    async put(k, body) { m.set(k, { uploaded: new Date(NOW), body }); },
    async delete(keys) { for (const k of [].concat(keys)) m.delete(k); },
  } };
}
const order = (...ids) => JSON.stringify({ lines: ids.map((fileId) => ({ text: '', item: { kind: 'file', fileId } })).concat({ text: '', item: { kind: 'shape' } }) });
const base = {
  'uploads/paid-old': [400, 'x'], 'uploads/paid-old-2': [200, 'x'], 'uploads/orphan-old': [90, 'x'], 'uploads/orphan-edge': [KEEP_DAYS, 'x'], 'uploads/orphan-new': [KEEP_DAYS - 1, 'x'],
  'uploads/pending-new-uses-old': [120, 'x'], 'uploads/pending-old-only': [120, 'x'], 'uploads/a1': [100, 'x'], 'uploads/a2': [100, 'x'], 'uploads/a3': [100, 'x'],
  'orders/paid/1.json': [399, order('paid-old')], 'orders/paid/2.json': [1, order('paid-old-2')], 'orders/paid/3.json': [1, order()], 'orders/paid/4.json': [1, order()],
  'orders/pending/5.json': [2, order('pending-new-uses-old')], 'orders/pending/6.json': [119, order('pending-old-only')],
  'priced/2027-03-01/a.json': [88, '{}'], 'priced/2027-05-01/b.json': [30, '{}'], 'priced/report.json': [100, '{}'],
  'quotes/old.json': [95, '{}'], 'quotes/new.json': [10, '{}'], 'customers/abc': [999, '{}'], 'settings/pricing.json': [999, '{}'], 'stock/sheets.json': [999, '{}'], 'offcuts/inventory.json': [999, '{}'], 'batch/locks/x.json': [999, '{}'],
};
{
  const s = store(base), r = await cleanup(s, NOW), has = (k) => s.m.has(k);
  check(!r.error, 'runs without an error');
  for (const k of ['uploads/paid-old', 'uploads/paid-old-2', 'uploads/pending-new-uses-old', 'uploads/orphan-new', 'orders/pending/5.json', 'quotes/new.json']) check(has(k), `keeps ${k}`);
  for (const k of ['uploads/orphan-old', 'uploads/orphan-edge', 'uploads/pending-old-only', 'uploads/a1', 'uploads/a2', 'uploads/a3', 'orders/pending/6.json', 'quotes/old.json']) check(!has(k), `deletes ${k}`);
  for (const k of Object.keys(base).filter((x) => /^(orders\/paid|customers|settings|stock|offcuts|batch)\//.test(x))) check(has(k), `never touches ${k}`);
  check(!has('priced/2027-03-01/a.json') && has('priced/2027-05-01/b.json') && has('priced/report.json'), 'prices seen go after 87 days');
  check(r.quotes === 1 && r.unpaid === 1 && r.drawings === 6, `counts: ${JSON.stringify(r)}`);
  const again = await cleanup(s, NOW); check(!again.quotes && !again.unpaid && !again.drawings, 'a second run deletes nothing');
}
for (const [what, body] of [['garbled', '{oops'], ['no parts list', '{}'], ['null', 'null']]) {
  const s = store({ ...base, 'orders/paid/9.json': [5, body] }), n = [...s.m.keys()].filter((k) => k.startsWith('uploads/')).length, r = await cleanup(s, NOW);
  check(r.error && [...s.m.keys()].filter((k) => k.startsWith('uploads/')).length === n, `a paid order that is ${what}: no drawing is deleted`);
}
{ // paid while the cleanup runs
  const s = store({ 'uploads/race': [100, 'x'], 'orders/pending/7.json': [3, order('race')] }), get = s.FILES.get; let moved = false;
  s.FILES.get = async (k) => { if (k === 'orders/pending/7.json' && !moved) { moved = true; const o = s.m.get(k); s.m.delete(k); s.m.set('orders/paid/7.json', o); return null; } return get(k); };
  await cleanup(s, NOW); check(s.m.has('uploads/race'), 'an order paid during the run keeps its drawing');
}
{ const s = store(base); s.FILES.list = async () => { throw new Error('R2 is down'); }; const r = await cleanup(s, NOW); check(r.error === 'R2 is down' && s.m.has('uploads/orphan-old') && s.m.has(LAST), 'storage trouble deletes nothing and is recorded'); }
{ // project request files
  const s = store({ 'requests/all/r1.json': [300, '{}'], 'requests/files/r1/a': [300, 'x'], 'requests/files/r2/b': [3, 'x'], 'requests/files/r3/c': [1, 'x'], 'requests/unsent/r1': [3, 'x'] }), r = await cleanup(s, NOW);
  check(s.m.has('requests/files/r1/a') && s.m.has('requests/all/r1.json') && s.m.has('requests/unsent/r1'), 'a sent request and its files are kept');
  check(!s.m.has('requests/files/r2/b') && s.m.has('requests/files/r3/c') && r.requestFiles === 1, 'files of a request never sent go after 2 days');
}
console.log(bad ? `${bad} FAILED` : 'all passed'); process.exit(bad ? 1 : 0);
