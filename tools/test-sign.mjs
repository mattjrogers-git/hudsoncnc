// Checks the custom sign designer (shop/sign.js, shop/letters.js): every font joins into clean outlines, odd font files are refused in plain
// words, and what it draws is read back as the same sign, priced like an upload, priced the same by the server, and laid out in the weekly batch.
//   node --import ./tools/no-cloudflare.mjs tools/test-sign.mjs [signs]
import { readFileSync } from 'node:fs';
import { readFont, lineOf, missing, areaOf, pointsOf, FONT_LIMIT } from '../shop/letters.js';
import { design, orderLines, outline, signMaterials, thicknesses, maxFor, SHAPES, BORDERS, HOLES, DEPTHS, LIMITS } from '../shop/sign.js';
import { FONTS } from '../shop/sign-fonts.js';
import { MATERIALS, priceCart, priceItem, normalize, shownFor, shown } from '../shop/pricing.js';
import { parseDrawing, measure, splitParts, withCarve } from '../shop/drawing.js';
import { preflight, checkShapes, UPLOAD_LIMITS } from '../worker/drawing-guard.js';
import { itemGeometry, sheetFor, marginFor, nest, toDxf } from '../worker/nest.js';
let bad = 0, r = 11;
const check = (ok, what, more) => { if (!ok) bad++; if (!ok || !/^#/.test(what)) console.log(ok ? 'ok  ' : 'FAIL', what, ok ? '' : JSON.stringify(more)); };
const rnd = () => (r = (r * 48271) % 2147483647) / 2147483647, u = (a, b) => a + (b - a) * rnd(), any = (l) => l[Math.floor(rnd() * l.length)], near = (a, b, e = 0.004) => Math.abs(a - b) <= e;
const file = (id) => { const b = readFileSync(new URL(`../fonts/signs/${id}.woff`, import.meta.url)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.length); };
const fonts = Object.fromEntries(FONTS.map((f) => [f.id, readFont(file(f.id)).font]));

// ---------- fonts ----------
const refused = (buf) => { try { readFont(buf); return ''; } catch (e) { return e.plain ? e.message : `not plain: ${e.stack}`; } }, bytes = (...a) => new Uint8Array(a.flat()).buffer, text = (t) => new TextEncoder().encode(t).buffer;
{ const good = new Uint8Array(file('anton')), cases = { empty: bytes([]), tiny: bytes([0, 1, 0, 0]), 'a text file': text('hello '.repeat(500)), 'a web page': text('<!doctype html><script>alert(1)</script>'.repeat(40)), 'a zip': bytes([80, 75, 3, 4], new Array(3000).fill(0)), 'a picture': bytes([137, 80, 78, 71, 13, 10, 26, 10], new Array(3000).fill(7)),
    woff2: text('wOF2' + 'x'.repeat(3000)), 'a font collection': text('ttcf' + 'x'.repeat(3000)), 'half a font': good.slice(0, good.length / 2).buffer, 'a scrambled font': good.map((b, i) => (i > 60 && i % 7 === 0 ? b ^ 90 : b)).buffer, 'too big': new ArrayBuffer(FONT_LIMIT + 1) };
  const said = Object.fromEntries(Object.entries(cases).map(([k, b]) => [k, refused(b)]));
  check(Object.values(said).every((m) => m && !m.startsWith('not plain')), 'files that aren’t usable fonts are refused in plain words', said); }
check(missing(fonts.anton, 'Hi 你好').length === 2 && missing(fonts.anton, 'Hi').length === 0, 'characters a font doesn’t have are found', missing(fonts.anton, 'Hi 你好'));
for (const f of FONTS) for (const t of ['THE MILLERS', 'Welcome, Café & Bar', 'Est. 1987 (No. 88)', 'yoga jazz fox quilt', '@#%$!?']) {
  const l = lineOf(fonts[f.id], t, 0); check(l && l.loops.length && l.loops.every((q) => pointsOf(q).length > 2 && Math.abs(areaOf(pointsOf(q))) > 1e-7) && l.box.every(Number.isFinite), '# font outlines', [f.id, t]);
}
check(true, `${FONTS.length} fonts draw five sets of words`);

// ---------- maple, and raised costs more ----------
const at = (id, k = 0) => { const t = thicknesses(MATERIALS[id]); return { material: id, thickness: t[Math.min(k, t.length - 1)], ...(id === 'colorcore' ? { color: MATERIALS.colorcore.colors[0] } : {}) }; };
const words = (id, ...t) => t.map((x) => (Array.isArray(x) ? { line: lineOf(fonts[id], x[0]), text: x[0], size: x[1] } : { line: lineOf(fonts[id], x), text: x, size: 'm' }));
const maxOf = (m, t, style) => maxFor(MATERIALS[m], t, style);
const spec = (more) => ({ shape: 'rect', w: 18, h: 11, r: 1, style: 'carved', depth: 0.125, border: 'line', holes: 'none', align: 'center', fill: 0.9, lines: words('alfa-slab-one', 'OPEN'), max: { w: 23.5, l: 47.5, depth: 0.5 }, ...more });
const mats = signMaterials(MATERIALS, shownFor('signs')), one = (D, m, q = 1) => { const o = orderLines(D, { ...m, qty: q }); return { o, c: priceCart([o.lines[0].item]), p: priceItem(normalize(o.lines[0].item).item) }; };
check(mats.length === 5 && mats.includes('solid-maple') && !shown(MATERIALS['solid-maple']), 'five sign materials; solid maple only here', mats);
for (const id of mats) for (const t of thicknesses(MATERIALS[id])) { const m = { ...at(id), thickness: t }, max = maxOf(id, t, 'raised'); if (max.depth < 0.125) continue;
  const a = one(design(spec({ max })), m), b = one(design(spec({ style: 'raised', max })), m); check(!a.c.errors.length && !b.c.errors.length && b.p.unit > a.p.unit + 3, '# raised costs more', [m, a.c.errors, b.c.errors, a.p.unit, b.p.unit]); }
check(true, 'raised costs more than V-carved in every material and thickness');
{ const m = at('solid-maple'), a = one(design(spec({ w: 24, h: 12, border: 'none' })), m), b = one(design(spec({ w: 12, h: 12, border: 'none' })), m); check(a.p.materialCost === undefined || near(a.p.materialCost, 100, 0.01), 'maple is $50 a square foot', a.p); check(a.p.unit > 100 && b.p.unit > 50 && b.p.unit < a.p.unit, 'cutting is on top of the maple', [a.p.unit, b.p.unit]); }

// ---------- refusals ----------
const err = (more) => design(spec(more)).errors.join(' ');
check(/start at/.test(err({ w: 2 })) && /goes up to/.test(err({ w: 60 })) && /Type the words/.test(err({ lines: [] })) && /too thin/.test(err({ style: 'raised', w: 8, h: 5, lines: words('great-vibes', 'Lovely day') })) && /at least/.test(err({ w: 5, h: 4, lines: words('anton', 'A very long line of words here ok') })) && /deep/.test(err({ depth: 0.6 })), 'sizes, words and depths that won’t work are explained', [err({ w: 2 }), err({ w: 60 }), err({ lines: [] }), err({ style: 'raised', w: 8, h: 5, lines: words('great-vibes', 'Lovely day') }), err({ w: 5, h: 4, lines: words('anton', 'A very long line of words here ok') }), err({ depth: 0.6 })]);
for (const s of SHAPES) for (const [w, h] of [[20, 14], [9, 30], [40, 6]]) { const q = { shape: s.id === 'square' ? 'rect' : s.id, w, h: s.one ? w : h, r: 1.5 }, o = outline(q), xs = o.pts.map((p) => p[0]), ys = o.pts.map((p) => p[1]); check(near(Math.min(...xs), 0) && near(Math.max(...xs), w) && near(Math.min(...ys), 0) && near(Math.max(...ys), q.h), '# outline size', [s.id, w, h, Math.max(...ys)]); }

// ---------- random signs ----------
const N = +process.argv[2] || 120, files = new Map(), batch = []; let made = 0, tried = 0; const saw = new Set();
while (made < N && tried++ < N * 40) {
  const id = any(mats), thickness = any(thicknesses(MATERIALS[id])), m = { ...at(id), thickness }, style = any(['carved', 'raised']), max = maxOf(id, thickness, style), f = any(FONTS).id;
  const s = spec({ shape: any(SHAPES).id, w: u(6, Math.min(40, max.l)), h: u(5, 23.5), r: u(0.2, 2), style, depth: any(DEPTHS), border: any(BORDERS).id, holes: any(HOLES).id, align: any(['left', 'center', 'right']), fill: u(0.5, 1), max, lines: words(f, any(['OPEN', 'Welcome', 'THE MILLERS', 'Room 214', 'Fresh Eggs']), ...(rnd() < 0.5 ? [[any(['Est. 1987', 'New Paltz, NY', 'Please knock']), any(['s', 'm'])]] : [])) });
  const D = design(s); if (!D.ok) continue; made++; saw.add(s.shape).add(style).add(s.border).add(s.holes).add(f).add(id);
  const o = orderLines(D, { ...m, qty: 1 + (made % 3) }), it = o.lines[0].item, c = priceCart([it]); check(!c.errors.length, '# priced', [s.shape, m, c.errors]); if (c.errors.length) continue;
  const drawing = parseDrawing(o.text, o.name), q = measure(drawing, 'auto', { rev: 2 }), tag = [s.shape, style, s.border, s.holes, f, id, D.w, D.h];
  check(near(q.width, D.w, 0.01) && near(q.height, D.h, 0.01), '# size', [tag, q.width, q.height]);
  check(q.groups.reduce((n, g, i) => n + (q.fileOps[i] === 't' ? g.n : 0), 0) === D.holes.length, '# holes', [tag, D.holes.length]);
  check(!q.openPaths && !q.duplicates && !q.noDepth && !q.tooMany && !q.marksDropped && !q.skipped && !drawing.warnings.length, '# a clean drawing', [tag, q.openPaths, q.duplicates, q.tooMany, drawing.warnings]);
  check(!preflight(o.text, 'svg', UPLOAD_LIMITS) && !checkShapes(drawing, false, UPLOAD_LIMITS) && !splitParts(drawing, 'auto', q), '# one part, and the upload is taken', tag);
  check(!!q.raised === (style === 'raised') && withCarve(q, it.ops).some((g) => g.raised > 0) === (style === 'raised'), '# marked as raised', tag);
  const again = priceCart([{ ...it, width: q.width, height: q.height, cutLength: q.cutLength, pierces: q.pierces, insideRadius: q.insideRadius, groups: withCarve(q, it.ops) }]);
  check(again.subtotal === c.subtotal && normalize(it).ok, '# the server gets the same price', [tag, c.subtotal, again.subtotal]);
  files.set(`f${made}`, o.text); if (batch.length < 6 && id === 'baltic-birch' && thickness === '0.709') batch.push({ ...it, qty: 1, fileId: `f${made}`, D, style });
}
check(made === N, `${made} random signs read, priced, and priced again by the server (${saw.size} choices seen)`, tried);
{ const sh = sheetFor('baltic-birch', '0.709', 'router'), parts = []; let i = 0;
  for (const it of batch) { const g = await itemGeometry(it, async (id) => files.get(id)); parts.push({ label: `S${++i}`, w: g.w, h: g.h, contours: g.contours, qty: 1 });
    const n = (l) => g.contours.filter((q) => q.layer === l).length, want = it.style === 'raised' ? /^POCKET_/ : /^VCARVE/; check(n('CUT_OUTSIDE') === 1 && n('CUT_INSIDE') === it.D.holes.length && g.contours.filter((q) => !/^CUT_/.test(q.layer)).every((q) => want.test(q.layer)) && near(g.w, it.D.w, 0.01) && near(g.h, it.D.h, 0.01), '# cut layers', [it.style, it.D.holes.length, g.w, g.h, [...new Set(g.contours.map((q) => q.layer))]]); }
  const lay = nest(parts, sh.W, sh.H, sh.spacing, marginFor(sh, parts), { effort: 2e7 }), dxf = lay.sheets.map((_, k) => toDxf(lay, 'test', [], k)).join('');
  check(parts.length > 2 && lay.sheets.reduce((n, s) => n + s.placed.length, 0) === parts.length && /POCKET_/.test(dxf) && /VCARVE/.test(dxf) && sh.spacing > LIMITS.over + 0.1, `${parts.length} signs laid out on ${lay.sheets.length} sheet${lay.sheets.length > 1 ? 's' : ''}`, [parts.length, sh.spacing]); }
// ---------- the rush choice ----------
for (const [id, ok, why] of [['baltic-birch', true, ''], ['solid-maple', false, 'order'], ['colorcore', false, 'order']]) {
  const D = design(spec({ w: 23.5, h: 11.5, max: maxOf(id, at(id).thickness, 'carved') })), r = D.ok ? priceCart([orderLines(D, { ...at(id), qty: 1 }).lines[0].item]).rush : null;
  check(r && r.ok === ok && r.why === why, `a ${id} sign ${ok ? 'can' : 'can’t'} be a rush order`, [D.ok, r]);
}
console.log(bad ? `${bad} failed` : 'all passed'); process.exit(bad ? 1 : 0);
