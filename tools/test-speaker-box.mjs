// Checks the speaker cabinet builder (shop/speaker-box.js): the drawing it makes is read as the right panels, priced like an upload, priced the same
// by the server from the stored file, and laid out in the weekly batch with room for the V bit beside beveled edges.
//   node --import ./tools/no-cloudflare.mjs tools/test-speaker-box.mjs [boxes]
import { readFileSync, writeFileSync } from 'node:fs';
import { design, orderLines, growToFit, boltSpots, SCREWS } from '../shop/speaker-box.js';
import { SPEAKERS, COMMON } from '../shop/speakers.js';
import { check as checkRow, parseCsv, common, makerBoxes } from './build-speakers.mjs';
import { priceCart, normalize, actualThickness, bevelOf, describe, priceItem, BEVEL } from '../shop/pricing.js';
import { parseDrawing, measure, splitParts, withCarve, readMark } from '../shop/drawing.js';
import { preflight, checkShapes, UPLOAD_LIMITS } from '../worker/drawing-guard.js';
import { itemGeometry, sheetFor, spacingFor, marginFor, nest, toDxf, pocketLayer } from '../worker/nest.js';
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
for (const slope of [10, 15, 30, 45]) {
  D = design(sub({ slope, d: 20 })); o = orderLines(D, birch); c = priceCart(o.lines.map((l) => l.item));
  const bev = o.lines.flatMap((l) => l.item.ops.filter(bevelOf));
  check(D.ok && !c.errors.length && o.lines.length === 7 && bev.join() === `b${slope},b${slope},b${slope}`, `${slope} degrees: 7 different panels, 3 beveled edges`, [D.errors, c.errors, bev]);
  check(c.lines.some((l) => l.text.includes(`1 edge beveled ${slope}°`)) && c.partsTotal > square, 'the order says so, and it costs more', c.lines.map((l) => l.text));
}
check(design(sub({ slope: 30, h: 30, d: 15 })).errors.length === 1 && design(sub({ w: 12 })).errors.length === 1 && design(sub({ w: 50 })).errors.length === 1, 'too much slope, a driver too wide, and a box too big are refused');
check(priceCart([{ ...o.lines.find((l) => l.name === 'Front').item, material: 'mdf', thickness: '0.25', process: 'laser' }]).errors.length > 0, 'no bevels on the laser');
check(BEVEL.angles.every((a) => bevelOf(`b${a}`) === a && readMark(`BEVEL_${a}`).a === a) && !bevelOf('b12') && !readMark('BEVEL_12') && !bevelOf('b'), 'only the angles of the V bits');

// Screw holes, side by side, and magnets.
{ const v30 = { name: 'Vintage 30', cut: 11.173, recess: 12.196, deep: 0, circle: 11.693, bolts: 4, depth: 5.315 }, four = (more) => ({ w: 30, h: 30, d: 14, slope: 0, t: 0.7087, per: 2, terminal: 0, brace: false, drivers: Array(4).fill(v30), ...more }), F = (d) => d.panels.find((p) => p.name === 'Front');
  let d = design(four()); check(d.ok && F(d).holes.length === 4 && !F(d).pockets.length && Math.abs(d.front[0].x + d.front[1].x) < 1e-9 && d.front[0].up === d.front[1].up && d.front[0].up > d.front[2].up, 'four speakers, two by two, centered', d.errors);
  d = design(four({ screws: 'pilot' })); check(F(d).pockets.length === 16 && F(d).pockets.every((k) => k.deep === 0.375 && k.circle[2] === SCREWS.pilot), '16 pilot holes, 3/8" deep', d.errors);
  const L = orderLines(d, birch), c4 = priceCart(L.lines.map((l) => l.item)); check(!c4.errors.length && c4.lines.some((l) => l.text.includes('16 pockets')), 'the order counts them', c4.lines.map((l) => l.text));
  d = design(four({ screws: 'bolt', boltDia: 0.3125 })); check(F(d).holes.filter((q) => q[2] === 0.3125).length === 16, '16 through holes', d.errors);
  const s4 = boltSpots(v30); check(s4.every(([x, y]) => Math.abs(Math.abs(x) - Math.abs(y)) < 1e-9 && Math.abs(Math.hypot(x, y) - 11.693 / 2) < 1e-9), 'four screws sit on the diagonals, on the screw circle', s4);
  check(boltSpots({ circle: 6.634, bolts: 6 }).some(([x, y]) => Math.abs(y) < 1e-9 && x > 0), 'six screws match the RS180 drawing: two of them level with the center');
  check(design(four({ d: 6.2 })).errors[0].includes('hit the back') && design(four({ w: 24 })).errors[0].includes('side by side') && design(four({ w: 24 })).grow[0] === 'w', 'a magnet that hits the back, and a box too narrow for two, are refused');
  const fit = growToFit(four({ w: 20, h: 20, d: 5 })); check(fit && design(four(fit)).ok && !design(four({ ...fit, w: fit.w - 0.5 })).ok && !design(four({ ...fit, h: fit.h - 0.5 })).ok && growToFit(four()) === null, 'the smallest box that fits', fit);
  const flush = design(sub({ screws: 'pilot', drivers: [{ name: 'RS180', cut: 5.779, recess: 7.137, deep: 0.197, circle: 6.634, bolts: 6, depth: 3.189 }] })), deep = F(flush).pockets.filter((k) => k.pilot).map((k) => k.deep); check(flush.ok && deep.length === 6 && deep.every((q) => q === 0.572), 'pilots in a recess go 3/8" below it and never through', [flush.errors, deep]);
}
// The speaker list: every one in the menu makes a box, and rows that can't be right are left out.
{ const row = Object.fromEntries('Used in|Home stereo,Maker|A,Model|B,Kind of speaker|Woofer,Listed size (in)|7,Hole to cut (in)|5.748,Hole to cut (mm)|146,Outside of frame (in)|7.106,Outside of frame (mm)|180.5,Bolt circle (in)|6.634,Bolt circle (mm)|168.5,Bolt holes|6,Frame shape|Round,Maker\'s units|mm,Sizes come from|Maker\'s drawing'.split(',').map((x) => x.split('|')));
  check(!checkRow(row).problems.length && checkRow(row).speaker.bolts === 6, 'a good row is kept', checkRow(row));
  check([{ 'Hole to cut (mm)': '160' }, { 'Hole to cut (in)': '7.1', 'Hole to cut (mm)': '180.3' }, { 'Bolt circle (in)': '7.5', 'Bolt circle (mm)': '190.5' }, { 'Sizes come from': 'Shop page' }, { 'Sizes come from': 'Sources disagree' }, { 'Outside of frame (in)': '', 'Outside of frame (mm)': '' }].every((x) => checkRow({ ...row, ...x }).problems.length), 'bad rows are left out');
  check(parseCsv('a,b\n"x, ""y""",2\r\n').length === 1 && parseCsv('a,b\n"x, ""y""",2\r\n')[0].a === 'x, "y"', 'commas and quotes in the sheet are read right');
  { const g = (more) => ({ use: 'Guitar cabinet', kind: 'Guitar speaker', size: 12, cut: 11, frame: 12.2, ...more }), four = Array(4).fill(g()), [a] = common(four);
    check(a.cut === 11 && a.fits === 4 && !a.bolts && !common(four.slice(1)).length, 'a common size needs at least 4 speakers');
    const both = common([...Array(3).fill(g({ circle: 11.69, bolts: 4 })), ...Array(3).fill(g({ circle: 11.59, bolts: 8, cut: 10.9 })), g({ circle: 11.9, bolts: 8 })]); check(both.map((c) => [c.bolts, c.circle, c.fits, c.of].join()).join(' ') === '4,11.69,3,7 8,11.59,3,7', 'screw patterns that several speakers share', both);
    check(!common([g({ cut: 9, frame: 10 }), g({ cut: 9, frame: 10 }), g({ cut: 11 }), g({ cut: 11 })]).length, 'no common hole when it would fit too few'); }
  { const lay = (more) => ({ 'Box builder can cut it now': 'Yes', Port: 'None (sealed)', 'Designed for': 'A B', 'Published by': 'A', 'Outside height (in)': '14', 'Outside width (in)': '18', 'Outside depth (in)': '10', ...more }), list = [{ id: 'a-b', maker: 'A', model: 'B', cut: 9, frame: 10, depth: 5 }];
    check(JSON.stringify([...makerBoxes([lay()], list)]) === '[["a-b",{"w":18,"h":14,"d":10}]]' && ![{ 'Published by': 'Celestion' }, { Port: 'Round tube' }, { 'Outside height (in)': '9' }, { 'Box builder can cut it now': 'Not yet' }].some((x) => makerBoxes([lay(x)], list).size), 'only a sealed box from the speaker\u2019s own maker is offered'); }
  { const on = (deep) => design({ w: 12, h: 12, d: 10.5, slope: 0, t: 0.75, drivers: [{ name: 'W', cut: 8.97, recess: 10.78, deep, depth: 4.5 }] }).ok; check(on(0) && !on(0.25), 'a frame on the surface can sit nearer the edge of the front than a recess can'); }
  check(checkRow({ Maker: 'A', Model: 'B', 'Hole to cut (in)': '9', 'Outside of frame (in)': '10', 'Sizes come from': "Maker's table", 'Port tuning (Hz)': '34 to 36' }).speaker.tune === 35, 'a range of port tunings is kept as its middle');
  for (const s of SPEAKERS.filter((q) => q.box)) { const d = design({ ...s.box, slope: 0, t: 0.75, terminal: 3, brace: false, drivers: [{ name: s.model, cut: s.cut + 1 / 32, recess: s.frame + 1 / 32, deep: 0, depth: s.depth }] }); if (!d.ok) check(false, `${s.id} fits its maker's box`, d.errors); }
  check(SPEAKERS.filter((q) => q.box).length > 10, 'the makers\u2019 boxes hold their speakers');
  { const page = readFileSync('shop/speaker-page.js', 'utf8'), ids = new Set([...SPEAKERS, ...COMMON].map((q) => q.id)), refs = [...page.matchAll(/ref: '([^']+)'/g)].map((m) => m[1]); check(refs.length >= 5 && refs.every((id) => ids.has(id)), 'every starting point uses a speaker that is on the list', refs.filter((id) => !ids.has(id))); }
  let bad = []; for (const s of SPEAKERS) { const o = { name: s.model, cut: s.cut + 1 / 32, recess: (s.shape ? Math.max(s.frame, (s.circle || 0) + 0.3) : s.frame) + 1 / 32, deep: s.thick >= 1 / 16 && s.thick <= 3 / 8 ? s.thick : 0, circle: s.circle || 0, bolts: s.bolts || 0, depth: s.depth || 0 }, b = { w: 10, h: 10, d: 10, slope: 0, t: 0.75, drivers: [o], terminal: 0, brace: false, screws: s.circle && !s.bolts ? 'none' : 'pilot' }, f = design(b).ok ? {} : growToFit(b); if (!f || !design({ ...b, ...f }).ok || priceCart(orderLines(design({ ...b, ...f }), { material: 'mdf', thickness: '0.75' }).lines.map((l) => l.item)).errors.length) bad.push([s.id, design(b).errors]); }
  check(SPEAKERS.length > 0 && !bad.length && new Set(SPEAKERS.map((s) => s.id)).size === SPEAKERS.length, `all ${SPEAKERS.length} speakers in the menu make a box`, bad); }

// How far a point is outside a panel's outline (0 inside it).
const far = ([x, y], P) => { let c = false, m = Infinity; for (let i = 0, j = P.length - 1; i < P.length; j = i++) { const [ax, ay] = P[j], [bx, by] = P[i], dx = bx - ax, dy = by - ay, k = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy))); m = Math.min(m, Math.hypot(x - ax - k * dx, y - ay - k * dy)); if ((by > y) !== (ay > y) && x < ((ax - bx) * (y - by)) / (ay - by) + bx) c = !c; } return c ? 0 : m; };

// Random boxes: page and server agree, and the batch keeps every neighbor out of the V bit's way.
const N = +process.argv[2] || 150, files = new Map(); let made = 0, batch = [];
for (let k = 0; made < N && k < N * 20; k++) {
  const slope = [0, 10, 15, 30, 45][k % 5], [material, thickness] = Math.floor(k / 5) % 2 ? ['mdf', '0.75'] : ['baltic-birch', '0.709'], w = eighth(u(6, 36)), h = eighth(u(6, 47)), n = Math.floor(rnd() * 4);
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
  files.set(`f${made}`, o.text); if (batch.length < 6 && material === 'mdf' && slope === 45) batch.push(...o.lines.slice(0, 7).map((l) => ({ ...l.item, fileId: `f${made}`, id: made })));
}
check(made === N, `${made} random boxes read, priced, and priced again by the server`);

{ const sh = sheetFor('mdf', '0.75', 'router'), parts = []; let i = 0;
  for (const it of batch) { const g = await itemGeometry(it, async (id) => files.get(id)); parts.push({ label: `P${++i}`, w: g.w, h: g.h, contours: g.contours, qty: 1 }); }
  const room = spacingFor(sh, parts, 'mdf', '0.75'), steep = Math.max(...parts.flatMap((p) => p.contours.map((q) => (q.layer.startsWith('BEVEL_') ? +q.layer.slice(6) : 0))));
  check(steep > 0 && room >= 0.75 * Math.tan((steep * Math.PI) / 180) && spacingFor(sh, [{ contours: [{ layer: 'CUT_OUTSIDE' }] }], 'mdf', '0.75') === sh.spacing, `parts sit ${room}" apart beside a ${steep} degree bevel, and as before without one`, [room, steep]);
  check(spacingFor(sh, [{ contours: [{ layer: 'BEVEL_30' }] }], 'mdf', '0.75') === 0.473, 'and 0.473" apart beside a 30 degree one');
  const lay = nest(parts, sh.W, sh.H, room, marginFor(sh, parts), { effort: 2e7 });
  check(lay.sheets.reduce((t, s) => t + s.placed.length, 0) === parts.length, `${parts.length} panels on ${lay.sheets.length} sheets`); }
// The 10 degree edge bit needs a 1" strip pocketed beside each bevel: it's priced, it's on the sheet, and no other part is in it.
{ const cut = (slope, material, thickness, more) => { const d = design(sub({ slope, d: 20, t: actualThickness(material, thickness), ...more })), l = orderLines(d, { material, thickness }); return { d, l, c: priceCart(l.lines.map((q) => q.item)) }; };
  for (const [m, th] of [['baltic-birch', '0.709'], ['mdf', '0.75']]) { const a = cut(10, m, th), b = cut(15, m, th); check(!a.c.errors.length && a.c.partsTotal > b.c.partsTotal + 3, `10 degrees costs more than 15 in ${m}: ${a.c.partsTotal} and ${b.c.partsTotal}`); }
  const { l } = cut(10, 'mdf', '0.75'), get = async () => l.text, geo = [], sh = sheetFor('mdf', '0.75', 'router'); let i = 0;
  for (const q of l.lines) geo.push({ q, g: await itemGeometry({ ...q.item, fileId: 'x' }, get) });
  const strips = geo.flatMap(({ q, g }) => g.contours.filter((c) => c.clear).map((c) => ({ q, g, c }))), box = (p, a) => Math.max(...p.map((x) => x[a])) - Math.min(...p.map((x) => x[a]));
  check(strips.length === 3 && strips.every(({ c, g, q }) => c.layer === pocketLayer(0.75) && Math.abs(Math.min(box(c.pts, 0), box(c.pts, 1)) - 1) < 1e-6 && Math.abs(Math.max(box(c.pts, 0), box(c.pts, 1)) - (q.item.width + 1)) < 0.02 && Math.abs(g.h - q.item.height - 1) < 0.02 && Math.abs(g.own.w - q.item.width) < 0.02), 'three strips, 1" wide and 1/2" past each end, outside the parts', strips.map(({ g, q, c }) => [g.w, g.h, q.item.width, q.item.height, c.layer]));
  const parts = geo.map(({ g }) => ({ label: `S${++i}`, w: g.w, h: g.h, contours: g.contours, qty: 2 })), lay = nest(parts, sh.W, sh.H, spacingFor(sh, parts, 'mdf', '0.75'), 0.5, { effort: 2e7 });
  check(lay.sheets.reduce((t, s) => t + s.placed.length, 0) === 2 * parts.length, 'two cabinets with strips are laid out'); if (process.env.DXF) writeFileSync(process.env.DXF, toDxf(lay, 'test'));
  check(normalize({ ...l.lines[0].item, ops: ['b10'], groups: [{ closed: false, n: 1, len: 47 }], width: 47, height: 60 }).errors.some((x) => x.includes('45.5')) && !normalize({ ...l.lines[0].item, ops: ['b15'], groups: [{ closed: false, n: 1, len: 47 }], width: 47, height: 60 }).errors.length, 'a part too big for its strip is quoted'); }
console.log(bad ? `${bad} failed` : 'all passed'); process.exit(bad ? 1 : 0);
