// Checks the boxes an order ships in, and the wraps cut from a cardboard sheet for bigger parts (shop/pricing.js, pickBoxes):
// node tools/test-shipping.mjs
import { priceCart, pickRates, tooBig, SHIPPING, SHOP, MATERIALS, applySettings } from '../shop/pricing.js';
let bad = 0;
const check = (ok, what, more) => { if (!ok) bad++; console.log(ok ? 'ok  ' : 'FAIL', what, ok ? '' : JSON.stringify(more)); };
const part = (width, height, qty = 1, material = 'mdf', thickness = '0.75') => ({ kind: 'shape', shape: 'rect', holes: 'none', width, height, qty, material, thickness, process: 'router' });
const ship = (...items) => { const c = priceCart(items); return c.errors.length ? c.errors : (c.shipping.find((s) => s.id === 'ups') || {}).boxes || null; };
const size = (b) => b && `${b.l}x${b.w}x${b.h}`;
// UPS's limits for no additional handling fee, checked on the outside of a package.
const noFee = (b) => b.l <= 48 && b.w <= 30 && b.l + 2 * (b.w + b.h) <= 105 && b.l * b.w * b.h <= 10368 && b.packedLb <= 50;

let b = ship(part(34, 22.7)); check(b.length === 1 && b[0].name === 'Large box' && !b[0].cut, 'up to 36 x 24 still goes in the large box', b);
b = ship(part(46, 24)); check(b.length === 1 && b[0].cut && size(b[0]) === '48x26x2' && b[0].packing === 10, '46 x 24 goes in a wrap, 48 x 26 x 2 outside, $10 packing', b);
b = ship(part(24, 46)); check(size(b[0]) === '48x26x2', 'the same part drawn the other way up', b);
b = ship(part(40, 12)); check(size(b[0]) === '42x14x2', 'a smaller part gets a smaller wrap', b);
b = ship(part(46, 24, 1, 'mdf', '0.25')); check(size(b[0]) === '48x26x2', 'a thin part is priced 2 inches deep', b);
// ---------- oversize ----------
const girth = (x) => x.l + 2 * (x.w + x.h), upsTakes = (x) => x.l <= 107 && girth(x) <= 162 && x.packedLb <= 150;
b = ship(part(60, 24)); check(b.length === 1 && b[0].over && size(b[0]) === '62x26x2' && b[0].packing === 25, '60 x 24 goes in an oversize box, $25 packing', b);
{ const c = priceCart([part(60, 24)]), w = c.shipping.find((s) => s.id === 'ups'); check(w.liveOnly && Math.abs(w.boxes[0].packedLb - c.weightLb - 10) < 0.02, 'with 10 lb of packaging, and only at a live price', w); }
b = ship(part(36, 28)); check(b[0].over && size(b[0]) === '38x30x2', 'wider than 24 counts as oversize', b);
b = ship(part(95.5, 28)); check(size(b[0]) === '98x30x2' && upsTakes(b[0]), '8 feet long, 28 wide', b);
b = ship(part(47.5, 47.5)); check(size(b[0]) === '50x50x2' && upsTakes(b[0]), 'half a sheet', b);
check(ship(part(95.5, 47.5)) === null && ship(part(95.5, 32)) === null, 'UPS will not take these');
// ---------- freight, sizes, and setup (Matt, 2026-12-26) ----------
const ways = (...items) => priceCart(items).shipping.map((s) => s.id).join(), err = (...a) => priceCart([part(...a)]).errors.length;
check(ways(part(95.5, 47.5)) === 'pickup,freight' && ways(part(59.5, 59.5, 1, 'baltic-birch', '0.709')) === 'pickup,freight', 'over UPS size: pickup or freight');
check(ways(part(46, 24, 60)) === 'pickup,freight' && ways(part(60, 24)) === 'pickup,ups' && ways(part(10, 10)) === 'pickup,ups' && ways() === 'pickup', 'too heavy too, and not when UPS takes it');
for (const [m, mat] of Object.entries(MATERIALS)) for (const [k, th] of Object.entries(mat.thicknesses)) {
  if (mat.sign || mat.only || th.board || th.laserOnly) continue;
  const five = !!(th.sheet && th.sheet[0] === 60), birch = m === 'baltic-birch';
  check(!!err(95.5, 47.5, 1, m, k) === five && err(95.6, 47.5, 1, m, k) && err(95.5, 47.6, 1, m, k) && !!err(59.5, 59.5, 1, m, k) === !(five || birch) && err(59.6, 59.5, 1, m, k), `${m} ${k} sizes`);
}
{ const c = priceCart([part(50, 50, 1, 'baltic-birch', '0.709')]), l = c.lines[0], s = priceCart([part(47.5, 50, 1, 'baltic-birch', '0.709')]).lines[0]; check(l.item.wide && l.sheetUse === 'sheet' && c.lead.label !== s.lead && l.lead === 'order' && s.lead === 'stock' && !s.item.wide && l.unit > s.unit, 'wide birch: a whole 5 x 5 sheet, ordered in', [l.unit, s.unit]); }
{ applySettings({ stock: { mode: 'order', avail: { 'baltic-birch/0.709/5x5': { free: 2 } } } }); const lead = (...q) => priceCart(q.map((n) => part(50, 50, n, 'baltic-birch', '0.709'))).lines.map((l) => l.lead).join();
  check(lead(2) === 'stock' && lead(3) === 'order' && lead(1, 1) === 'stock,stock' && lead(1, 2) === 'order,order' && priceCart([part(50, 50, 1, 'baltic-birch', '0.472')]).lines[0].lead === 'order', 'wide birch: in stock while there are 5 x 5 sheets free'); applySettings(null); }
{ const f = (m, k, name) => ({ kind: 'file', material: m, thickness: k, width: 10, height: 10, cutLength: 40, pierces: 1, qty: 1, groups: [], ops: [], fileName: name }), fee = (...x) => { const c = priceCart(x); return [c.setups, c.setupFee].join(); };
  check(fee(f('mdf', '0.5', 'a.svg'), f('mdf', '0.5', 'b.svg')) === '1,15' && fee(f('mdf', '0.5', 'a.svg'), f('mdf', '0.25', 'a.svg')) === '2,30' && fee(f('mdf', '0.5', 'a.svg'), f('acx', '0.703', 'a.svg'), f('mdf', '0.5', 'c.svg')) === '2,30' && fee(part(5, 5)) === '0,0', 'setup: $15 for each material and thickness'); }
b = ship(part(76, 38)); check(b.length === 1 && b[0].packedLb > 49 && upsTakes(b[0]), 'one heavy part ships by itself', b);
b = ship(part(60, 10, 4, 'baltic-birch', '0.472')); check(b.length === 1 && b[0].packedLb <= 49, 'light ones share a box', b);
b = ship(part(90, 20, 3)); check(b.length === 3 && b.every((x) => x.over && x.packedLb <= 49), 'heavy ones do not', b);
b = ship(part(70, 20), part(10, 8, 4)); check(b.length === 1 && b[0].over && b[0].packedLb > 44, 'small parts ride along', b);
b = ship(part(70, 20), part(34, 22, 3)); check(b.length > 1 && b.some((x) => !x.over), 'what does not fit with them gets its own box', b);
check(pickRates([[{ carrier: 'UPSDAP', service: 'Ground', rate: '266.92' }, { carrier: 'USPS', service: 'GroundAdvantage', rate: '40' }]], ship(part(60, 24))).amount === 291.92, 'oversize goes by UPS, even if USPS is less');
check(pickRates([[{ carrier: 'UPSDAP', service: 'Ground', rate: '266.92' }, { carrier: 'USPS', service: 'GroundAdvantage', rate: '40' }], [{ carrier: 'UPSDAP', service: 'Ground', rate: '20' }, { carrier: 'USPS', service: 'GroundAdvantage', rate: '10' }]], ship(part(70, 20), part(34, 22, 2)).slice(0, 2)).carrier === 'UPS', 'and so do the boxes with it');
SHIPPING.live.enabled = false; check(ship(part(60, 24)) === null, 'no live prices: no oversize shipping'); SHIPPING.live.enabled = true;
b = ship(part(46, 24, 4)); check(b.length >= 3 && b.every((x) => x.cut && noFee(x)) && b[0].contents.length, 'four heavy ones go in several wraps', b);
b = ship(part(46, 20), part(5, 5, 10)); check(b.length === 1 && b[0].cut, 'small parts ride along with a big one', b);
SHIPPING.ups.over.on = false; check(ship(part(60, 24)) === null && tooBig() === 'Parts over 46″ × 24″', 'oversize off: pickup only over 46 x 24');
SHIPPING.ups.wrap.on = false; check(ship(part(46, 24)) === null && tooBig() === 'Parts over 36″ × 24″', 'both off: pickup only over 36 x 24'); SHIPPING.ups.wrap.on = SHIPPING.ups.over.on = true;
const q = pickRates([[{ carrier: 'UPSDAP', service: 'Ground', rate: '31.20', currency: 'USD' }]], ship(part(46, 24))); check(q.amount === 41.2, 'live price plus $10', q);

// Thousands of made-up orders: a wrap never goes over a limit that costs extra, and always holds its parts' size and weight.
let r = 7; const rnd = () => (r = (r * 48271) % 2147483647) / 2147483647;
const stock = [['mdf', '0.75'], ['mdf', '0.25'], ['baltic-birch', '0.709'], ['baltic-birch', '0.472'], ['acrylic-clear', '0.236']].filter(([m, t]) => MATERIALS[m] && MATERIALS[m].thicknesses[t]);
let wraps = 0, overs = 0, orders = 0; const wrong = [];
for (let i = 0; i < 4000; i++) {
  const items = Array.from({ length: 1 + Math.floor(rnd() * 3) }, () => { const [m, t] = stock[Math.floor(rnd() * stock.length)]; return part(Math.round((2 + rnd() * (rnd() > 0.7 ? 93 : 45)) * 8) / 8, Math.round((2 + rnd() * 28) * 8) / 8, 1 + Math.floor(rnd() * 5), m, t); });
  const c = priceCart(items), way = c.shipping.find((s) => s.id === 'ups'); if (!way || c.errors.length) continue; orders++;
  for (const x of way.boxes) if (x.over) { overs++; if (!upsTakes(x)) wrong.push([items, x]); } else if (x.cut) { wraps++; if (!noFee(x)) wrong.push([items, x]); }
  if (way.boxes.some((x) => x.over) !== !!way.liveOnly) wrong.push([items, 'liveOnly']);
  const held = way.boxes.reduce((t, x) => t + x.packedLb, 0); if (held < c.weightLb) wrong.push([items, 'weight', held, c.weightLb]);
  if (way.boxes.length > SHIPPING.ups.maxBoxes) wrong.push([items, 'boxes']);
  if (way.boxes.length === 1 && way.boxes[0].cut) { const x = way.boxes[0]; for (const p of items) if (Math.max(p.width, p.height) + 1.5 > x.l + 1e-6 || Math.min(p.width, p.height) + 1.5 > x.w + 1e-6) wrong.push([p, x]); }
}
check(wraps > 300 && overs > 300 && !wrong.length, `${orders} made-up orders, ${wraps} wraps, ${overs} oversize boxes, none over a UPS limit`, wrong.slice(0, 2));
check(JSON.stringify(SHOP.breaks) === '[[100,0.25],[50,0.2],[25,0.15],[10,0.1]]', 'discounts are 10, 15, 20, and 25%', SHOP.breaks);
console.log(bad ? `${bad} FAILED` : 'all passed'); process.exit(bad ? 1 : 0);
