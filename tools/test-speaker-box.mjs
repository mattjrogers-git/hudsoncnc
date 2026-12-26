// Checks the speaker cabinet builder (shop/speaker-box.js): the drawing it makes is read as the right panels, priced like an upload, priced the same
// by the server from the stored file, and laid out in the weekly batch with room for the V bit beside beveled edges.
//   node --import ./tools/no-cloudflare.mjs tools/test-speaker-box.mjs [boxes]
import { readFileSync } from 'node:fs';
import { design, orderLines, frame, JOINT } from '../shop/speaker-box.js';
import { priceCart, actualThickness, bevelOf, describe, priceItem, BEVEL } from '../shop/pricing.js';
import { parseDrawing, measure, splitParts, withCarve, readMark } from '../shop/drawing.js';
import { preflight, checkShapes, UPLOAD_LIMITS } from '../worker/drawing-guard.js';
import { itemGeometry, sheetFor, spacingFor, marginFor, nest, toDxf } from '../worker/nest.js';
let bad = 0, r = 11;
const check = (ok, what, more) => { if (!ok) bad++; if (!ok || !/^#/.test(what)) console.log(ok ? 'ok  ' : 'FAIL', what, ok ? '' : JSON.stringify(more)); };
const rnd = () => (r = (r * 48271) % 2147483647) / 2147483647, u = (a, b) => a + (b - a) * rnd(), eighth = (n) => Math.round(n * 8) / 8;
const sub = (more = {}) => ({ w: 15.5, h: 15.5, d: 15.5, slope: 0, t: actualThickness('baltic-birch', '0.709'), drivers: [{ name: 'Woofer', cut: 11.125, recess: 12.375, deep: 0.25 }], port: null, terminal: 3, brace: true, ...more });
const birch = { material: 'baltic-birch', thickness: '0.709', qty: 1 };

let D = design(sub()), o = orderLines(D, birch), c = priceCart(o.lines.map((l) => l.item));
check(D.ok && o.lines.length === 5 && !c.errors.length && c.lines.reduce((n, l) => n + l.item.qty, 0) === 7, 'a square box is 7 panels, 5 different', [D.errors, c.errors, o.lines.map((l) => l.name)]);
check(o.lines.map((l) => l.name).join() === 'Side,Front,Back,Top and bottom,Window brace' && o.lines[0].item.qty === 2, 'each line knows its panel', o.lines.map((l) => l.name));
check(Math.abs(D.volume / 1728 - 1.583) < 0.01, 'inside volume', D.volume / 1728);
check(!o.lines.some((l) => l.item.ops.some(bevelOf)), 'no bevels on a square box');
const square = c.partsTotal;
for (const slope of [15, 30]) {
  D = design(sub({ slope, d: 20 })); o = orderLines(D, birch); c = priceCart(o.lines.map((l) => l.item));
  const bev = o.lines.flatMap((l) => l.item.ops.filter(bevelOf));
  check(D.ok && !c.errors.length && o.lines.length === 7 && bev.join() === `b${slope},b${slope},b${slope}`, `${slope} degrees: 7 different panels, 3 beveled edges`, [D.errors, c.errors, bev]);
  check(c.lines.some((l) => l.text.includes(`1 edge beveled ${slope}°`)) && c.partsTotal > square, 'the order says so, and it costs more', c.lines.map((l) => l.text));
}
check(design(sub({ slope: 30, h: 30, d: 15 })).errors.length === 1 && design(sub({ w: 12 })).errors.length === 1 && design(sub({ w: 50 })).errors.length === 1, 'too much slope, a driver too wide, and a box too big are refused');
check(priceCart([{ ...o.lines.find((l) => l.name === 'Front').item, material: 'mdf', thickness: '0.25', process: 'laser' }]).errors.length > 0, 'no bevels on the laser');
check(BEVEL.angles.every((a) => bevelOf(`b${a}`) === a && readMark(`BEVEL_${a}`).a === a) && !bevelOf('b12') && !readMark('BEVEL_12') && !bevelOf('b'), 'only the angles of the V bits');

// How far a point is outside a panel's outline (0 inside it).
const far = ([x, y], P) => { let c = false, m = Infinity; for (let i = 0, j = P.length - 1; i < P.length; j = i++) { const [ax, ay] = P[j], [bx, by] = P[i], dx = bx - ax, dy = by - ay, k = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy))); m = Math.min(m, Math.hypot(x - ax - k * dx, y - ay - k * dy)); if ((by > y) !== (ay > y) && x < ((ax - bx) * (y - by)) / (ay - by) + bx) c = !c; } return c ? 0 : m; };

// Random boxes: page and server agree, and the batch keeps every neighbor out of the V bit's way.
const N = +process.argv[2] || 150, files = new Map(); let made = 0, batch = [];
for (let k = 0; made < N && k < N * 20; k++) {
  const slope = [0, 15, 30][k % 3], [material, thickness] = k % 2 ? ['mdf', '0.75'] : ['baltic-birch', '0.709'], w = eighth(u(6, 36)), h = eighth(u(6, 47)), n = Math.floor(rnd() * 4);
  const box = { w, h, d: eighth(u(5, 30)), slope, t: actualThickness(material, thickness), terminal: rnd() < 0.7 ? 3 : 0, brace: rnd() < 0.6, port: rnd() < 0.5 ? { dia: u(1.5, 4), side: rnd() < 0.5 ? 'back' : 'front' } : null,
    drivers: Array.from({ length: n }, (_, i) => { const cut = u(2, Math.min(w - 2.5, h / (n + 0.5)) * 0.8), rec = rnd() < 0.6; return { name: `Driver ${i + 1}`, cut, recess: rec ? cut + u(0.3, 1.3) : 0, deep: rec ? u(0.1, 0.375) : 0 }; }) };
  D = design(box); if (!D.ok) continue; made++;
  o = orderLines(D, { material, thickness, qty: 1 + (k % 2) }); c = priceCart(o.lines.map((l) => l.item));
  const want = D.panels.reduce((t, p) => t + p.n, 0) * (1 + (k % 2)), got = o.lines.reduce((t, l) => t + l.item.qty, 0);
  check(want === got && !c.errors.length && o.lines.every((l) => l.name), '# panels', [box, want, got, c.errors]);
  for (const l of o.lines) { const p = D.panels.find((q) => l.name.includes(q.name)); check(Math.abs(l.item.width - p.w) < 0.002 && Math.abs(l.item.height - p.h) < 0.002, '# sizes', [box, l.name, l.item.width, p.w, l.item.height, p.h]); }
  check(D.panels.reduce((t, p) => t + (p.bevel ? p.n : 0), 0) === (slope ? 3 : 0) && o.lines.reduce((t, l) => t + l.item.ops.filter((x) => bevelOf(x) === slope).length, 0) === (slope ? 3 : 0), '# bevels', box);
  // Rabbets run past the panel's edge so the bit clears the corners, but never as far as the next part on the sheet (10 mm off).
  for (const p of D.panels) for (const q of p.pockets) for (const pt of q.pts || []) check(far(pt, p.outline) <= 0.35, '# a rabbet stays clear of the neighbors', [box, p.name, pt, far(pt, p.outline)]);
  // The server's way (worker/index.js): the upload is checked, then every part is measured again from the file.
  const drawing = parseDrawing(o.text, o.name), whole = measure(drawing, 'auto');
  check(!preflight(o.text, 'svg', UPLOAD_LIMITS) && !checkShapes(drawing, false, UPLOAD_LIMITS) && whole.contours.length, '# upload', box);
  const split = splitParts(drawing, 'auto'), again = priceCart(o.lines.map((l) => { const m = split[l.item.part].m; return { ...l.item, width: m.width, height: m.height, cutLength: m.cutLength, pierces: m.pierces, insideRadius: m.insideRadius, groups: withCarve(m, l.item.ops) }; }));
  check(again.subtotal === c.subtotal && !again.errors.length, '# the server gets the same price', [box, c.subtotal, again.subtotal, again.errors]);
  const m2 = measure(drawing, 'auto', { rev: 2 }); check(!m2.openPaths && !m2.duplicates && !m2.noDepth && !m2.tiny && !m2.marksDropped && !m2.skipped && !drawing.warnings.length, '# a clean drawing', [box, m2.openPaths, m2.duplicates, m2.noDepth, m2.tiny]);
  files.set(`f${made}`, o.text); if (batch.length < 6 && material === 'mdf' && slope) batch.push(...o.lines.slice(0, 7).map((l) => ({ ...l.item, fileId: `f${made}`, id: made })));
}
check(made === N, `${made} random boxes read, priced, and priced again by the server`);

{ const sh = sheetFor('mdf', '0.75', 'router'), parts = []; let i = 0;
  for (const it of batch) { const g = await itemGeometry(it, async (id) => files.get(id)); parts.push({ label: `P${++i}`, w: g.w, h: g.h, contours: g.contours, qty: 1 }); }
  const room = spacingFor(sh, parts, 'mdf', '0.75'), steep = Math.max(...parts.flatMap((p) => p.contours.map((q) => (q.layer.startsWith('BEVEL_') ? +q.layer.slice(6) : 0))));
  check(steep > 0 && room >= 0.75 * Math.tan((steep * Math.PI) / 180) && spacingFor(sh, [{ contours: [{ layer: 'CUT_OUTSIDE' }] }], 'mdf', '0.75') === sh.spacing, `parts sit ${room}" apart beside a ${steep} degree bevel, and as before without one`, [room, steep]);
  check(spacingFor(sh, [{ contours: [{ layer: 'BEVEL_30' }] }], 'mdf', '0.75') === 0.473, 'and 0.473" apart beside a 30 degree one');
  const lay = nest(parts, sh.W, sh.H, room, marginFor(sh, parts), { effort: 2e7 });
  check(lay.sheets.reduce((t, s) => t + s.placed.length, 0) === parts.length, `${parts.length} panels on ${lay.sheets.length} sheets`); }
console.log(bad ? `${bad} failed` : 'all passed'); process.exit(bad ? 1 : 0);
