// Checks roundovers and chamfers (EDGEWORK in shop/pricing.js): the sizes each thickness gets, as Matt gave them (2026-12-31), and the price.
//   node tools/test-edgework.mjs
import * as P from '../shop/pricing.js';
let bad = 0;
const check = (ok, what, more) => { if (!ok) bad++; console.log(ok ? 'ok  ' : 'FAIL', what, ok ? '' : JSON.stringify(more)); };
const has = (m, t) => P.profilesFor(m, t).filter((v) => v[0] === 'r').map((v) => v.slice(1)).join(' ');
for (const [m, t, want] of [
  ['baltic-birch', '0.118', ''], ['acrylic-clear', '0.118', ''], ['acrylic-black', '0.177', ''],
  ['baltic-birch', '0.236', '0.125x1'], ['baltic-birch', '0.25', '0.125x1'], ['mdf', '0.25', '0.125x1'], ['acrylic-clear', '0.217', '0.125x1'],
  ['baltic-birch', '0.354', '0.125x1 0.25x1 0.125x2'],
  ['baltic-birch', '0.472', '0.125x1 0.25x1 0.375x1 0.125x2'], ['mdf', '0.5', '0.125x1 0.25x1 0.375x1 0.125x2'],
  ['baltic-birch', '0.709', '0.125x1 0.25x1 0.375x1 0.5x1 0.125x2 0.25x2'], ['mdf', '0.75', '0.125x1 0.25x1 0.375x1 0.5x1 0.125x2 0.25x2'],
  ['colorcore', '0.75', ''],
]) check(has(m, t) === want, `${m} ${t}: ${want || 'none'}`, has(m, t));
check(['baltic-birch', 'mdf'].every((m) => P.shownThicknesses(P.MATERIALS[m]).every(([t]) => P.profilesFor(m, t).filter((v) => v[0] === 'c').map((v) => v.slice(1)).join(' ') === has(m, t))), 'chamfers get the same sizes as roundovers');
const file = (more = {}) => P.normalize({ kind: 'file', rev: 2, material: 'baltic-birch', thickness: '0.709', process: 'router', qty: 2, width: 18, height: 26, cutLength: 180, pierces: 4,
  groups: [{ closed: true, n: 2, w: 14, h: 10, len: 46, area: 138 }, { closed: true, n: 1, w: 0.5, h: 0.5, len: 1.57, area: 0.2 }], ops: ['t', 't'], ...more });
const price = (n) => P.priceItem(n.item).unit, plain = price(file());
const out = 180 - 92 - 1.57;
let n = file({ profile: 'r0.25x1' });
check(n.ok && Math.abs(price(n) - plain - (out * 0.08 + 5)) < 0.011, 'outside edge only', [price(n) - plain, out]);
n = file({ profile: 'r0.25x1', profileIn: true });
check(Math.abs(price(n) - plain - ((out + 92) * 0.08 + 5)) < 0.011, 'with the cutouts, but not a hole too small for the bit', price(n) - plain);
n = file({ profile: 'c0.25x2' });
check(n.ok && Math.abs(price(n) - plain - (out * 0.16 + 5)) < 0.011, 'both sides cost twice the edge', price(n) - plain);
n = file({ profile: 'r0.25x1', profileIn: true, ops: [0.25, 't'] });
check(Math.abs(P.profileLength(n.item) - out) < 1e-6, 'a pocket is not a cutout');
check(!file({ profile: 'r0.375x2' }).ok && !file({ profile: 'r0.125x1', thickness: '0.118', width: 10, height: 10 }).ok, 'a size the sheet is too thin for is refused');
check(!P.normalize({ kind: 'shape', shape: 'rect', width: 5, height: 5, material: 'baltic-birch', thickness: '0.25', process: 'laser', qty: 1, holes: 'none', profile: 'r0.125x1' }).ok, 'not on the laser');
check(price(file({ profile: 'r9x1' })) === plain && !file({ profile: '__proto__' }).item.profile && !('profile' in file().item), 'anything else is square edges, at the old price');
check(/1\/4″ roundover, one side, cutouts too/.test(P.describe(file({ profile: 'r0.25x1', profileIn: true }).item)), 'the order says so');
check(P.normalize(JSON.parse(JSON.stringify(file({ profile: 'r0.25x1', profileIn: true }).item))).item.profileIn === true, 'it survives the trip to checkout');
const rect = P.normalize({ kind: 'shape', shape: 'rect', width: 12, height: 12, material: 'baltic-birch', thickness: '0.709', process: 'router', qty: 1, holes: 'center', holeSize: 2, profile: 'r0.5x1', profileIn: true }).item;
check(Math.abs(P.profileLength(rect) - 48 - 2 * Math.PI) < 1e-6, 'a plain shape and its hole');
check(!('profileIn' in file({ profile: 'r0.25x1', profileIn: true, groups: [], ops: [] }).item), 'no cutouts, so the order doesn’t mention them');
process.exit(bad ? 1 : 0);
