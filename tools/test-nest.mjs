// Checks the shape nesting (worker/nest.js nest, worker/pack.js) on made-up batches: every copy is there once, parts keep their
// distance from each other, the edges, missing corners and leftovers, long plywood parts follow the grain, nothing is worse
// than the rectangle layout on new sheets, and a saved plan gives the same sheets.
//   node --import ./tools/no-cloudflare.mjs tools/test-nest.mjs [batches]
import { nest, fromPlan, layout, place, sheetFor } from '../worker/nest.js';
import { shapeGrid, gridPiece, keeper, blankSizes, KEEP_WHOLE } from '../worker/offcuts.js';
let r = 5, bad = 0;
const rnd = () => { r = (r + 0x6d2b79f5) | 0; let t = Math.imul(r ^ (r >>> 15), 1 | r); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }, u = (a, b) => a + (b - a) * rnd();
const near = (p, a, b) => { const dx = b[0] - a[0], dy = b[1] - a[1], L = dx * dx + dy * dy, t = L ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L)) : 0; return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy); };
const side = (o, p, q) => (p[0] - o[0]) * (q[1] - o[1]) - (p[1] - o[1]) * (q[0] - o[0]);
const inside = ([x, y], P) => { let c = false; for (let i = 0, j = P.length - 1; i < P.length; j = i++) if ((P[i][1] > y) !== (P[j][1] > y) && x < ((P[j][0] - P[i][0]) * (y - P[i][1])) / (P[j][1] - P[i][1]) + P[i][0]) c = !c; return c; };
const gap = (A, B) => { let m = Infinity; for (let i = 0; i < A.length; i++) for (let j = 0; j < B.length; j++) { const a = A[i], b = A[(i + 1) % A.length], c = B[j], d = B[(j + 1) % B.length]; if (side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0) return 0; m = Math.min(m, near(a, c, d), near(c, a, b)); } return inside(A[0], B) || inside(B[0], A) ? 0 : m; };
const box = (x, y, w, h) => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
const SHAPES = [(w, h) => box(0, 0, w, h), (w, h) => [[0, 0], [w, 0], [0, h]], (w, h) => [[0, 0], [w, 0], [w, h * 0.3], [w * 0.3, h * 0.3], [w * 0.3, h], [0, h]], (w, h) => [[0, 0], [w, 0], [w, h * 0.4], [0, h]], (w) => Array.from({ length: 72 }, (_, i) => [w / 2 + (w / 2) * Math.cos((i * Math.PI) / 36), w / 2 + (w / 2) * Math.sin((i * Math.PI) / 36)])];
const N = +process.argv[2] || 12, m = 'baltic-birch', sh = sheetFor(m, '0.709', 'router'), tol = 2e-4;
for (let t = 0; t < N; t++) {
  const offcuts = Array.from({ length: Math.floor(u(0, 5)) }, (_, i) => { const w = Math.round(u(13, 48)), h = Math.round(u(49, 90)), cut = rnd() < 0.5 ? [[Math.round(w * 0.6), Math.round(h * 0.7), w - Math.round(w * 0.6), h - Math.round(h * 0.7)]] : [], p = gridPiece(shapeGrid(w, h, cut)); return { id: `OC-${i}`, xIn: w, yIn: h, cutouts: p.cutouts, outline: p.outline, grain: rnd() < 0.3 ? 'x' : 'y' }; });
  const parts = Array.from({ length: Math.ceil(u(0, 10)) }, (_, i) => { const k = Math.floor(u(0, 5)), big = rnd() < 0.25, w = big ? u(12, 40) : u(2, 14), h = k === 4 ? w : big ? u(12, 60) : u(2, 30); return { label: `T${i}`, w, h, qty: Math.ceil(u(0, big ? 2 : 6)), grain: Math.max(w, h) > 12 && Math.max(w, h) > 2.5 * Math.min(w, h), contours: [{ pts: SHAPES[k](w, h), closed: true, layer: 'CUT_OUTSIDE' }] }; });
  const opts = { offcuts, keep: keeper(m), blanks: blankSizes(m), keepWhole: KEEP_WHOLE, bit: sh.bit, tabGap: 1.5 }, size = [sh.W, sh.H, sh.spacing, sh.margin], lay = nest(parts, ...size, opts), wrong = [], count = {};
  for (const s of lay.sheets) {
    const at = s.placed.map((c) => c.part.contours[0].pts.map((p) => place(p, c))), o = offcuts.find((x) => x.id === s.offcut);
    if (s.offcut && JSON.stringify(s.cutouts) !== JSON.stringify(o.cutouts)) wrong.push('the offcut changed');
    s.placed.forEach((c, i) => {
      count[c.part.label] = (count[c.part.label] || 0) + 1;
      if (c.part.grain && (c.w > c.h) !== !!s.grainX) wrong.push(`${c.part.label} is across the grain`);
      if (!s.alone && at[i].some(([x, y]) => Math.min(x, y, s.W - x, s.H - y) < sh.margin - tol)) wrong.push(`${c.part.label} is too near the edge`);
      if ((s.cutouts || []).some((k) => gap(at[i], box(...k)) < sh.margin - tol)) wrong.push(`${c.part.label} is too near a missing corner`);
      if ([...(s.keep || []).map((k) => box(k.x, k.y, k.w, k.h)), ...(s.blanks || []).map((b) => box(b.x, b.y, b.size, b.size)), ...(s.remnant ? [s.remnant.outline] : [])].some((k) => gap(at[i], k) <= 0)) wrong.push(`${c.part.label} is in a leftover`);
      for (let j = 0; j < i; j++) if (gap(at[i], at[j]) < sh.spacing - tol) wrong.push(`${c.part.label} and ${s.placed[j].part.label} are too close`);
    });
  }
  for (const p of parts) if (count[p.label] !== p.qty) wrong.push(`${p.label}: ${count[p.label] || 0} of ${p.qty}`);
  const fresh = (l) => l.sheets.filter((s) => !s.offcut).length, was = fresh(layout(parts, ...size, undefined, opts));
  if (fresh(lay) > was) wrong.push(`${fresh(lay)} new sheets, was ${was}`);
  const bare = (l) => JSON.stringify(l.sheets.map(({ placed, ...s }) => [s, placed.map(({ part, ...c }) => [part.label, c])]));
  if (bare(fromPlan(JSON.parse(JSON.stringify(lay.plan)), parts, ...size, opts)) !== bare(lay)) wrong.push('its plan gives other sheets');
  if (wrong.length) bad++;
  console.log(wrong.length ? 'FAIL' : 'ok  ', `batch ${t + 1}: ${parts.reduce((a, p) => a + p.qty, 0)} parts, ${lay.sheets.length} sheet${lay.sheets.length === 1 ? '' : 's'}, ${fresh(lay)} new (rectangles: ${was})`, [...new Set(wrong)].slice(0, 5).join('; '));
}
console.log(bad ? `${bad} failed` : 'all good');
process.exitCode = bad ? 1 : 0;
