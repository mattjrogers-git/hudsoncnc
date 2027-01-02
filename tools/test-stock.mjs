// Shelf counts given in chat, materials that are ordered in until the Stock page says they're here, and how a typed request finds them.
import { MATERIALS, applySettings, priceCart, orderedIn, normalize } from '../shop/pricing.js';
import { addCounted, publicStock } from '../worker/stock.js';
import { parseRequest } from '../shop/describe.js';
let bad = 0, n = 0;
const check = (ok, what, got) => { n++; if (!ok) { bad++; console.log('FAIL', what, got ?? ''); } };
const base = { schema: 'hvcnc-stock/1', mode: 'order', counts: {}, avail: {}, log: [] };
const PRE = ['baltic-birch-prefinished/0.472', 'baltic-birch-prefinished/0.709', 'maple-ply-prefinished/0.25', 'maple-ply-prefinished/0.75'];

const s = addCounted(base);
check(s.counts['baltic-birch/0.118'] === 10 && s.counts['melamine-white/0.75'] === 6 && PRE.every((k) => s.counts[k] === 0), 'counts go in once', s.counts);
check(addCounted(s) === s, 'and only once');
check(Object.keys(base.counts).length === 0 && base.log.length === 0, 'without touching the saved copy');
const typed = addCounted({ ...base, counts: { 'melamine-white/0.75': 5 }, log: [{ at: '2027-01-03T12:00:00.000Z', key: 'melamine-white/0.75', from: 6, to: 5 }] });
check(typed.counts['melamine-white/0.75'] === 5, 'a later count on the Stock page stays', typed.counts);

const line = (material, thickness) => priceCart([{ kind: 'simple', shape: 'rect', width: 12, height: 24, qty: 1, holes: 'none', edge: 'cut', process: 'router', material, thickness }]).lines[0];
const lead = (k) => line(...k.split('/')).lead;
applySettings({ stock: publicStock(s) });
check(PRE.every((k) => lead(k) === 'order') && orderedIn(MATERIALS['maple-ply-prefinished']) && orderedIn(MATERIALS['baltic-birch-prefinished']), 'prefinished is ordered in at 0', PRE.map(lead));
check(lead('melamine-white/0.75') === 'stock' && !orderedIn(MATERIALS['melamine-white']), 'melamine is in stock');
const here = { ...s, counts: { ...s.counts, [PRE[3]]: 1 }, avail: { ...s.avail, [PRE[3]]: { free: 1, reserved: 0, offcuts: [] } } };
applySettings({ stock: publicStock(here) });
check(lead(PRE[3]) === 'stock' && lead(PRE[2]) === 'order' && !orderedIn(MATERIALS['maple-ply-prefinished']), 'received sheets turn it to in stock');
applySettings(null);
check(PRE.every((k) => lead(k) === 'order') && lead('baltic-birch/0.709') === 'stock', 'no counts to read: prefinished is ordered in, the rest as before');
check(line('baltic-birch-prefinished', '0.709').unit > line('baltic-birch', '0.709').unit && line('baltic-birch-prefinished', '0.472').unit > line('baltic-birch', '0.472').unit, 'prefinished costs more than plain');

const ask = (t) => { const r = parseRequest(t, MATERIALS); const f = r.found || r.item || r; return [f.material, f.thickness, f.special].map((x) => x || '').join('|'); };
for (const [t, want] of [
  ['12x24 3/4 prefinished maple', 'maple-ply-prefinished|0.75|'], ['12 x 24 1/4" pre-finished maple plywood', 'maple-ply-prefinished|0.25|'],
  ['12x24 18mm prefinished baltic birch', 'baltic-birch-prefinished|0.709|'], ['12x24 1/2" prefinished birch', 'baltic-birch-prefinished|0.472|'],
  ['12x24 3/4 white melamine', 'melamine-white|0.75|'], ['12x24 18mm baltic birch', 'baltic-birch|0.709|'],
]) check(ask(t) === want, t, ask(t));
for (const t of ['12x24 3/4 maple plywood', '12x24 3/4 prefinished oak plywood', '12x24 3/4 black melamine', '12x24 3/4 walnut']) check(/\|.+$/.test(ask(t)) && ask(t).startsWith('|'), `${t} is a special order`, ask(t));
console.log(bad ? `${bad} of ${n} failed` : `all ${n} pass`);
process.exit(bad ? 1 : 0);
