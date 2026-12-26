// Checks the spoilboard builder (shop/board.js): what it draws is read back as the same board, priced like an upload, priced the same by the
// server from the stored file, and laid out in the weekly batch on the right layers.
//   node --import ./tools/no-cloudflare.mjs tools/test-board.mjs [boards]
import { design, orderLines, boltRows, readSpots, toSvg, INSERTS, TRACKS, TRACK_ROOM } from '../shop/board.js';
import { BOARDS } from '../shop/boards.js';
import { priceCart, actualThickness, normalize, minimumNote, SHOP } from '../shop/pricing.js';
import { parseDrawing, measure, splitParts, withCarve } from '../shop/drawing.js';
import { preflight, checkShapes, UPLOAD_LIMITS } from '../worker/drawing-guard.js';
import { itemGeometry, sheetFor, marginFor, nest, toDxf } from '../worker/nest.js';
let bad = 0, r = 7;
const check = (ok, what, more) => { if (!ok) bad++; if (!ok || !/^#/.test(what)) console.log(ok ? 'ok  ' : 'FAIL', what, ok ? '' : JSON.stringify(more)); };
const rnd = () => (r = (r * 48271) % 2147483647) / 2147483647, u = (a, b) => a + (b - a) * rnd(), any = (l) => l[Math.floor(rnd() * l.length)], eighth = (n) => Math.round(n * 8) / 8;
const mdf = { material: 'mdf', thickness: '0.75' }, T = actualThickness('mdf', '0.75'), near = (a, b, e = 0.002) => Math.abs(a - b) <= e;
const bolts = (w, h, m = {}) => ({ at: boltRows({ w, h }, m), through: 0.266, bore: 0.5, deep: 0.3125 }), ins = (more = {}) => ({ dia: INSERTS[0].dia, step: 2, edge: 1, what: 'insert holes', ...more });
const track = (n, more = {}) => ({ n, along: 'y', w: TRACKS[0].w, deep: TRACKS[0].deep, ...more }), vac = (more = {}) => ({ zones: 1, step: 1, gw: 0.375, gd: 0.3125, port: 1.9, gasket: null, border: 1, ...more });
const price = (o) => priceCart(o.lines.map((l) => l.item));

// ---------- a few boards worked out by hand ----------
let D = design({ w: 24, h: 24, t: T, mount: bolts(24, 24), grid: ins() }), o = orderLines(D, mdf), c = price(o);
check(D.ok && D.grid.cols === 12 && D.grid.rows === 12 && D.holes.length === 140 && D.grid.out === 4 && !c.errors.length, 'a 24" board with a 2" grid: 144 holes less the 4 on the bolts', [D.errors, D.grid, c.errors]);
check(c.lines[0].text.includes('4 pockets 0.31″ deep') && o.lines[0].item.pierces === 1 + 4 + 4 + 140, 'the order counts them', c.lines[0].text);
D = design({ w: 1102 / 25.4, h: 718 / 25.4, t: T, grid: { dia: 20 / 25.4, step: 96 / 25.4, edge: 1.25 } });
check(D.holes.length === 77 && D.grid.cols === 11 && D.grid.rows === 7 && near(D.grid.first[0] * 25.4, 71, 0.05), 'an MFT/3 size top: 11 by 7 holes, the first 71 mm in', D.grid);
D = design({ w: 24, h: 24, t: T, mount: bolts(24, 24), grid: ins(), tracks: track(4) });
check(D.ok && D.tracks.length === 4 && D.tracks.every((k) => near(k.deep, 0.375 + TRACK_ROOM, 1e-9) && near(k.box[2] - k.box[0], 0.76, 1e-3)) && D.holes.every(([x, y]) => D.tracks.every((k) => x < k.box[0] - 0.29 || x > k.box[2] + 0.29)), 'four tracks, 0.010" over, and the holes keep clear', [D.errors, D.tracks]);
check(design({ w: 24, h: 24, t: T, tracks: track(2, { w: 0.875, deep: 0.4375 }) }).errors.length === 1 && design({ w: 24, h: 24, t: 0.5, tracks: track(1) }).errors.length === 1 && design({ w: 24, h: 24, t: 24 / 25.4, wood: true, tracks: track(2, { w: 0.875, deep: 0.4375 }) }).ok, 'a track too deep for its sheet is refused');
{ const at = [[12, 2], [12, 22]], d = design({ w: 24, h: 24, t: T, mount: { at, through: 0.27, bore: 0.5, deep: 0.3 }, tracks: track(1) }); check(d.ok && Math.abs(d.tracks[0].c - 12) > 0.6 && d.warnings.length === 1, 'a track moves off the bolt holes in its way, and says so', [d.errors, d.tracks, d.warnings]); }
check(!design({ w: 24, h: 24, t: T, mount: { ...bolts(24, 24), deep: 0.7 } }).ok && !design({ w: 24, h: 24, t: T, mount: bolts(24, 24, { ix: 0.2 }) }).ok && !design({ w: 100, h: 24, t: T }).ok && !design({ w: 24, h: 24, t: T, grid: ins({ step: 0.4 }) }).ok && !design({ w: 24, h: 24, t: T, r: 13 }).ok && !design({ w: NaN, h: 24, t: T }).ok, 'counterbores through the board, holes off the edge, and sizes that can’t be cut are refused');
check(!design({ w: 24, h: 24, t: T, mount: { at: [[5, 5], [5.3, 5]], through: 0.27, bore: 0.5, deep: 0.3 } }).ok, 'bolt holes that run together are refused');
{ const rd = (v, ...more) => (more.length ? NaN : /^[\d.]+$/.test(v) ? +v : NaN), a = readSpots('1, 1\n11 1\n\n1,\t11\nx, 2', rd); check(JSON.stringify(a.spots) === '[[1,1],[11,1],[1,11]]' && a.bad.join() === '5', 'typed bolt holes are read, and a bad line is named', a); }
check(boltRows({ w: 24, h: 24 }, { nx: 3, ny: 3, ring: true }).length === 8 && boltRows({ w: 24, h: 24 }, { nx: 3, ny: 3 }).length === 9 && boltRows({ w: 24, h: 3 }, { nx: 3, ny: 1 }).every((p) => p[1] === 1.5), 'even rows of bolt holes');
{ const s4 = BOARDS.find((b) => b.id === 'shapeoko-5-pro-4x4-slat'), d = design({ w: s4.w, h: s4.h, t: T, mount: { ...s4.mount, makerT: s4.t } }); check(near(T - d.mounts[0].deep, s4.t - s4.mount.deep), 'a thicker sheet than the maker’s keeps the same wood under the bolt heads', d.mounts[0]); check(!design({ w: s4.w, h: s4.h, t: 0.5, mount: { ...s4.mount, makerT: s4.t } }).ok, 'and a sheet too thin for the maker’s bolts is refused'); }
check(design({ w: 24, h: 24, t: 0.5, mount: { ...bolts(24, 24), deep: 0.25 } }).ok && design({ w: 24, h: 24, t: 0.48, mount: { ...bolts(24, 24), deep: 0.25 } }).ok && !design({ w: 24, h: 24, t: 0.5, mount: { ...bolts(24, 24), deep: 0.28 } }).ok && design({ w: 24, h: 24, t: T, mount: { ...bolts(24, 24), deep: 0.375 } }).ok, 'counterbores go 1/4" deep at most in a 1/2" sheet, and 3/8" is fine in 3/4"');
{ const p = orderLines(design({ w: 20, h: 30, t: T }), mdf), cc = price(p); check(p.text === null && p.lines[0].item.kind === 'shape' && cc.setupFee === 0 && cc.drawingFee === 0, 'a plain board needs no drawing and pays no setup'); }
{ const p = orderLines(design({ w: 24, h: 24, t: T, vac: vac() }), { ...mdf, tops: 2, qty: 3 }), cc = price(p); check(p.lines.length === 2 && p.lines[1].item.qty === 6 && p.lines[1].item.thickness === '0.5' && !cc.errors.length && cc.setups === 1, 'top sheets are ordered with the vacuum board', [p.lines.map((l) => l.item.qty), cc.errors]); }

// Orders under the minimum say so, with the right numbers.
{ const rect = (w, h, more = {}) => ({ kind: 'shape', shape: 'rect', width: w, height: h, material: 'mdf', thickness: '0.75', process: 'router', edge: 'cut', holes: 'none', qty: 1, ...more }), small = priceCart([rect(4, 4)]), n = minimumNote(small);
  check(n && small.subtotal === SHOP.orderMinimum && n.head === `You’re at the $${SHOP.orderMinimum} minimum order` && Math.abs(small.partsTotal + n.room - SHOP.orderMinimum) < 0.005 && minimumNote(priceCart([rect(40, 40)])) === null && minimumNote(priceCart([])) === null, 'an order under the minimum says so, and a bigger one doesn’t', n);
  const sign = priceCart([{ kind: 'shape', shape: 'rect', width: 11, height: 11, material: 'colorcore', thickness: '0.5', blank: '12x12', qty: 1 }]), q = minimumNote(sign); check(!sign.errors.length && q && q.head.includes('$120 sign') && q.body.startsWith('Your signs come to $60. Add more to your order: the next $60 in signs costs nothing extra.'), 'and so does a sign order', [sign.errors, q]); }

// A pocket clears its shape less the islands left standing in it. Fixed with this builder: a gasket groove used to be priced as if all of its inside were cleared.
{ const ring = (inner) => measure(parseDrawing(`<svg xmlns="http://www.w3.org/2000/svg" width="12in" height="12in" viewBox="0 0 12 12"><g id="CUT"><rect x="1" y="1" width="10" height="10"/></g><g id="POCKET_0.25in"><rect x="2" y="2" width="8" height="8"/>${inner}</g></svg>`, 'a.svg'), 'auto', { rev: 2 }).groups[0].area;
  check(near(ring(''), 64) && near(ring('<rect x="2.25" y="2.25" width="7.5" height="7.5"/>'), 7.75) && near(ring('<rect x="3" y="3" width="2" height="2"/><rect x="6" y="6" width="2" height="2"/>'), 56), 'a pocket’s area leaves out its islands', [ring(''), ring('<rect x="2.25" y="2.25" width="7.5" height="7.5"/>')]); }

// ---------- vacuum grooves reach everywhere ----------
const inPoly = ([x, y], P) => { let k = false; for (let i = 0, j = P.length - 1; i < P.length; j = i++) { const [ax, ay] = P[j], [bx, by] = P[i]; if ((by > y) !== (ay > y) && x < ((ax - bx) * (y - by)) / (ay - by) + bx) k = !k; } return k; };
const toEdge = ([x, y], P) => { let m = Infinity; for (let i = 0, j = P.length - 1; i < P.length; j = i++) { const [ax, ay] = P[j], [bx, by] = P[i], dx = bx - ax, dy = by - ay, k = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1))); m = Math.min(m, Math.hypot(x - ax - k * dx, y - ay - k * dy)); } return m; };
for (const [w, h, zones, step, gasket] of [[12, 12, 1, 1, null], [24, 24, 4, 1.5, { w: 0.25, deep: 0.1875 }], [48, 24, 2, 2, { w: 0.25, deep: 0.1875 }], [47.5, 20, 4, 1, null], [10, 40, 4, 1, null]]) {
  const d = design({ w, h, t: T, mount: bolts(w, h), vac: vac({ zones, step, gasket, port: 1.315 }) }); let worst = 0;
  for (const z of d.zones) { const xs = z.groove.map((p) => p[0]), ys = z.groove.map((p) => p[1]), a = [Math.min(...xs), Math.max(...xs)], b = [Math.min(...ys), Math.max(...ys)]; for (let i = 0; i < 400; i++) { const p = [u(...a), u(...b)]; if (!inPoly(p, z.groove)) worst = Math.max(worst, toEdge(p, z.groove)); } }
  check(d.ok && d.zones.length === zones && worst <= (step - 0.375) / 2 + 1e-6 && d.zones.every((z) => inPoly(z.port.slice(0, 2), z.groove) || toEdge(z.port.slice(0, 2), z.groove) < z.port[2] / 2), `${w} x ${h}, ${zones} zone${zones > 1 ? 's' : ''}: every spot is within ${worst.toFixed(2)}" of a groove, and every port is in one`, [d.errors, worst]);
}

// ---------- every machine in the menu ----------
{ const out = []; for (const b of BOARDS) { const mount = b.mount ? { ...b.mount, ...(b.t ? { makerT: b.t } : {}) } : null, grid = b.dowel ? ins({ dia: b.dowel.dia, step: b.dowel.step, x: b.dowel.x, y: b.dowel.y }) : null, d = design({ w: b.w, h: b.h, r: b.r, t: T, mount, grid });
    const sheets = [['mdf', '0.75'], ['baltic-birch', '0.709']].filter(([material, thickness]) => d.ok && !price(orderLines(design({ w: b.w, h: b.h, r: b.r, t: actualThickness(material, thickness), mount, grid }), { material, thickness, qty: b.n })).errors.length);
    if (!d.ok || !sheets.length || (b.mount && d.mounts.length !== b.mount.at.length) || (b.dowel && d.holes.length !== b.dowel.n)) out.push([b.id, d.errors, sheets, d.holes.length]); }
  check(!out.length && new Set(BOARDS.map((b) => b.id)).size === BOARDS.length, `all ${BOARDS.length} machine boards can be ordered, with every hole the maker lists`, out); }

// ---------- random boards ----------
const N = +process.argv[2] || 150, files = new Map(), batch = []; let made = 0, tried = 0;
while (made < N && tried++ < N * 30) {
  const [material, thickness] = any([['mdf', '0.75'], ['mdf', '0.5'], ['baltic-birch', '0.472'], ['baltic-birch', '0.709'], ['baltic-birch', '0.945']]), t = actualThickness(material, thickness), v = rnd() < 0.35, w = eighth(u(5, 47)), h = eighth(u(5, rnd() < 0.2 ? 90 : 47));
  const spec = { w, h, t, wood: material !== 'mdf', r: rnd() < 0.3 ? u(0.1, 1) : 0, mount: rnd() < 0.8 ? { ...bolts(w, h, { nx: 2 + Math.floor(rnd() * 3), ny: 2 + Math.floor(rnd() * 3), ring: rnd() < 0.5, ix: u(0.5, 1.5), iy: u(0.5, 1.5) }), ...(rnd() < 0.2 ? { slot: [0.95, 0.4], bore: 1.35 } : {}), deep: u(0.1, t - 0.25) } : null, lines: rnd() < 0.25 ? any([2, 4, 50 / 25.4]) : 0,
    ...(v ? { vac: vac({ zones: any([1, 2, 4]), step: any([1, 1.5, 2]), gd: u(0.15, t - 0.26), port: any([1.315, 1.9, 2.375]), gasket: rnd() < 0.5 ? { w: 0.25, deep: 0.1875 } : null }) } : { grid: rnd() < 0.75 ? any([ins(), ins({ step: 1.5 }), { dia: 20 / 25.4, step: 96 / 25.4, edge: 1.25 }, { dia: 0.75, step: 4, edge: 1.25 }, { dia: 0.25, step: 4, edge: 1, x: 1.3, y: 2 }]) : null, tracks: rnd() < 0.5 ? track(1 + Math.floor(rnd() * 5), { along: any(['x', 'y']) }) : null }) };
  if (spec.vac && spec.mount) { const m = spec.mount, all = m.at; m.at = all.filter(([x, y]) => Math.min(x, w - x, y, h - y) < 1.6); }
  D = design(spec); if (!D.ok) continue; made++;
  const qty = 1 + (made % 3); o = orderLines(D, { material, thickness, qty, tops: v ? 1 : 0 }); c = price(o);
  check(!c.errors.length, '# priced', [spec, c.errors]); if (!o.text) continue;
  const it = o.lines[0].item, drawing = parseDrawing(o.text, o.name), m = measure(drawing, 'auto', { rev: 2 });
  check(near(m.width, w) && near(m.height, h), '# size', [w, h, m.width, m.height]);
  const through = m.groups.reduce((n, g, i) => n + (m.fileOps[i] === 't' ? g.n : 0), 0), deep = m.groups.reduce((n, g, i) => n + (typeof m.fileOps[i] === 'number' ? g.n : 0), 0), marked = m.groups.reduce((n, g, i) => n + (m.fileOps[i] === 'e' ? g.n : 0), 0);
  check(through === D.mounts.length + D.holes.length + D.zones.length, '# through holes', [through, D.mounts.length, D.holes.length, D.zones.length]);
  check(deep === D.mounts.filter((q) => q.bore).length + D.tracks.length + D.zones.length + D.zones.filter((z) => z.ring).length && marked === D.lines.length, '# pockets and lines', [deep, D.tracks.length, D.zones.length, marked, D.lines.length]);
  check(!m.openPaths && !m.duplicates && !m.noDepth && !m.tiny && !m.marksDropped && !m.skipped && !m.tooMany && !drawing.warnings.length, '# a clean drawing', [spec, m.duplicates, m.openPaths, m.tiny, drawing.warnings]);
  check(Math.max(0, ...m.fileOps.filter((q) => typeof q === 'number')) <= t - 0.18, '# never cut too deep', m.fileOps);
  check(!preflight(o.text, 'svg', UPLOAD_LIMITS) && !checkShapes(drawing, false, UPLOAD_LIMITS) && !splitParts(drawing, 'auto', m), '# one part, and the upload is taken', spec);
  // Nothing round touches anything else: the wood left between holes, from the drawing itself.
  const dots = m.contours.map((q, i) => ({ i, op: m.ops[i], role: m.role[i], x0: Math.min(...q.pts.map((p) => p[0])), x1: Math.max(...q.pts.map((p) => p[0])), y0: Math.min(...q.pts.map((p) => p[1])), y1: Math.max(...q.pts.map((p) => p[1])), pts: q.pts })).filter((q) => q.role === 'feature' && q.op !== 'e' && q.pts.length > 30 && q.x1 - q.x0 < 1.5).map((q) => ({ ...q, x: (q.x0 + q.x1) / 2, y: (q.y0 + q.y1) / 2, R: Math.max(q.x1 - q.x0, q.y1 - q.y0) / 2 }));
  let close = Infinity; for (let i = 0; i < dots.length; i++) for (let j = 0; j < i; j++) { const d = Math.hypot(dots[i].x - dots[j].x, dots[i].y - dots[j].y); if (d > 1e-3) close = Math.min(close, d - dots[i].R - dots[j].R); }
  check(close > 0.12, '# wood between the holes', [spec, close]);
  // The server's way: the part is measured again from the stored file, and costs the same.
  const again = priceCart([{ ...it, width: m.width, height: m.height, cutLength: m.cutLength, pierces: m.pierces, insideRadius: m.insideRadius, groups: withCarve(m, it.ops) }, ...o.lines.slice(1).map((l) => l.item)]);
  check(again.subtotal === c.subtotal && normalize(it).ok, '# the server gets the same price', [spec, c.subtotal, again.subtotal]);
  files.set(`f${made}`, o.text); if (batch.length < 5 && material === 'mdf' && thickness === '0.75' && h < 47) batch.push({ ...it, qty: 1, fileId: `f${made}`, D });
}
check(made === N, `${made} random boards read, priced, and priced again by the server`, tried);
{ const sh = sheetFor('mdf', '0.75', 'router'), parts = []; let i = 0;
  for (const it of batch) { const g = await itemGeometry(it, async (id) => files.get(id)); parts.push({ label: `P${++i}`, w: g.w, h: g.h, contours: g.contours, qty: 1 });
    const n = (l) => g.contours.filter((q) => q.layer === l).length; check(n('CUT_OUTSIDE') === 1 && n('CUT_INSIDE') === it.D.mounts.length + it.D.holes.length + it.D.zones.length && g.contours.every((q) => /^(CUT_|POCKET_|ENGRAVE$)/.test(q.layer)), '# cut layers', g.contours.map((q) => q.layer)); }
  const lay = nest(parts, sh.W, sh.H, sh.spacing, marginFor(sh, parts), { effort: 2e7 }), dxf = lay.sheets.map((_, k) => toDxf(lay, 'test', [], k)).join('');
  check(lay.sheets.reduce((n, s) => n + s.placed.length, 0) === parts.length && /POCKET_/.test(dxf), `${parts.length} boards laid out on ${lay.sheets.length} sheets`); }
console.log(bad ? `${bad} failed` : 'all passed'); process.exit(bad ? 1 : 0);
