// Custom sign designer (Matt, 2026-12-27): words in a chosen or uploaded font on a shaped board, V-carved or raised, with a border and screw
// holes. sign-designer.html draws it and prices the drawing with the same code as an upload; the order carries that drawing, so checkout and
// the weekly batch treat it like any customer file.
//
// Nothing here is cut right through except the outline and the screw holes, so the loose middles of letters (O, A, R) are never a problem.
//   V-carved: letters and border lines on VCARVE_<depth>in.
//   Raised:   the background on POCKET_<depth>in, with the letters and border as shapes left standing inside it. The file is marked
//             data-finish="raised", which is how drawing.js and pricing.js know to add the fine bit's pass. With no border the background
//             runs past the edge, so the bit clears it.
//
// All sizes in inches, from the sign's top left corner, y down.
import { parseDrawing, measure, withCarve, previewPath } from './drawing.js';
import { maxPocket, maxVcarve } from './pricing.js';

export const LIMITS = { min: 4, lines: 4, chars: 40, text: 0.4, over: 0.17, hole: 0.1875, clear: 0.2, rim: 0.3 };
export const THIN = 0.08;          // the thinnest raised stroke, 2 mm (Matt)
export const GAP = 0.125;          // gaps under this stay filled between raised letters: the bit that clears around them
export const FINE = 0.03;          // V-carved strokes under this come out as hairlines
export const DEPTHS = [0.0625, 0.125, 0.1875, 0.25];
// What signs are made from (Matt, 2026-12-27): raw wood and two-color plastic to start.
export const SIGN_MATERIALS = ['baltic-birch', 'solid-maple', 'mdf', 'pvc', 'colorcore'];
export const signMaterials = (all, shown) => SIGN_MATERIALS.filter((k) => all[k] && shown(all[k]) && thicknesses(all[k]).length);
// The thicknesses a sign can be carved from: on the router, and thick enough for our shallowest carving.
export const thicknesses = (mat) => Object.keys(mat.thicknesses).filter((t) => { const th = mat.thicknesses[t]; return !th.hidden && !th.laserOnly && Math.min(maxPocket(t), maxVcarve(t)) >= DEPTHS[0]; }).sort((a, b) => a - b);
export const maxFor = (mat, t, style) => ({ w: Math.min(47.5, mat.thicknesses[t].maxW), l: mat.thicknesses[t].maxL, depth: style === 'raised' ? maxPocket(t) : maxVcarve(t) });

export const SHAPES = [
  { id: 'rect', name: 'Rectangle' }, { id: 'square', name: 'Square', one: true }, { id: 'rounded', name: 'Rounded' }, { id: 'circle', name: 'Circle', one: true },
  { id: 'oval', name: 'Oval' }, { id: 'arch', name: 'Arch top' }, { id: 'plaque', name: 'Plaque' },
];
export const BORDERS = [{ id: 'none', name: 'None' }, { id: 'line', name: 'Line' }, { id: 'double', name: 'Double line' }];
export const HOLES = [{ id: 'none', name: 'None' }, { id: 'sides', name: 'Two, at the sides' }, { id: 'top', name: 'Two, at the top' }, { id: 'corners', name: 'Four corners' }];
export const SIZES = { s: 0.55, m: 1, l: 1.6 };
export const SPACING = { tight: -0.03, normal: 0, wide: 0.08, extra: 0.18 };

const r4 = (n) => { const v = Math.round(n * 1e4) / 1e4; return Object.is(v, -0) ? 0 : v; };
export const inch = (n) => `${Math.round(n * 100) / 100}″`;

// ---------- outlines ----------
// The sign's outline moved in by d (out when d < 0): { d: svg path, pts }. Lines and true arcs, so an offset is exact (an oval's is within a hair).
export function outline({ shape, w, h, r = 0 }, d = 0) {
  const x0 = d, y0 = d, x1 = w - d, y1 = h - d, N = 24, seg = [];
  if (!(x1 - x0 > 0.05 && y1 - y0 > 0.05)) return null;
  const L = (x, y) => seg.push(['L', x, y]), A = (rx, ry, sweep, x, y, cx, cy, a0, a1) => seg.push(['A', rx, ry, sweep, x, y, cx, cy, a0, a1]), Q = Math.PI / 2;
  let from = [x0, y0];
  if (shape === 'circle' || shape === 'oval') {
    const a = (x1 - x0) / 2, b = (y1 - y0) / 2, cx = w / 2, cy = h / 2; from = [x0, cy];
    A(a, b, 1, cx, y0, cx, cy, 2 * Q, 3 * Q); A(a, b, 1, x1, cy, cx, cy, 3 * Q, 4 * Q); A(a, b, 1, cx, y1, cx, cy, 0, Q); A(a, b, 1, x0, cy, cx, cy, Q, 2 * Q);   // in quarters, so its top and bottom are exact
  } else if (shape === 'rounded' && r - d > 1e-6) {
    const q = Math.min(r - d, (x1 - x0) / 2, (y1 - y0) / 2); from = [x0 + q, y0];
    L(x1 - q, y0); A(q, q, 1, x1, y0 + q, x1 - q, y0 + q, -Q, 0); L(x1, y1 - q); A(q, q, 1, x1 - q, y1, x1 - q, y1 - q, 0, Q); L(x0 + q, y1); A(q, q, 1, x0, y1 - q, x0 + q, y1 - q, Q, 2 * Q); L(x0, y0 + q); A(q, q, 1, x0 + q, y0, x0 + q, y0 + q, 2 * Q, 3 * Q);
  } else if (shape === 'arch') {
    const rise = archRise(w, h), R = (w * w / 4 + rise * rise) / (2 * rise), cx = w / 2, cy = R, q = R - d, half = w / 2 - d, y = cy - Math.sqrt(Math.max(0, q * q - half * half)), a = Math.asin(Math.min(1, half / q));
    from = [x0, y]; A(q, q, 1, cx, d, cx, cy, -Q - a, -Q); A(q, q, 1, x1, y, cx, cy, -Q, -Q + a); L(x1, y1); L(x0, y1);
  } else if (shape === 'plaque') {
    const q = scoop(w, h) + d, k = Math.sqrt(Math.max(0, q * q - d * d)); // the scoop's circle is centered on the sign's own corner
    if (q <= 0.02) { L(x1, y0); L(x1, y1); L(x0, y1); }
    else { const t = Math.asin(Math.max(-1, Math.min(1, d / q))); from = [k, y0]; L(w - k, y0); A(q, q, 0, x1, k, w, 0, Math.PI - t, Q + t); L(x1, h - k); A(q, q, 0, w - k, y1, w, h, -Q - t, -Math.PI + t); L(k, y1); A(q, q, 0, x0, h - k, 0, h, -t, -Q + t); L(x0, k); A(q, q, 0, k, y0, 0, 0, Q - t, t); }
  } else { L(x1, y0); L(x1, y1); L(x0, y1); }
  const pts = [from];
  for (const s of seg) {
    if (s[0] === 'L') pts.push([s[1], s[2]]);
    else { const [, rx, ry, , , , cx, cy, a0, a1] = s, n = Math.max(4, Math.ceil(Math.abs(a1 - a0) / (2 * Math.PI) * N * 4)); for (let i = 1; i <= n; i++) { const a = a0 + ((a1 - a0) * i) / n; pts.push([cx + rx * Math.cos(a), cy + ry * Math.sin(a)]); } }
  }
  if (Math.hypot(pts[0][0] - pts[pts.length - 1][0], pts[0][1] - pts[pts.length - 1][1]) < 1e-9) pts.pop();
  return { pts, d: (o = 0) => `M${r4(from[0] + o)},${r4(from[1] + o)}${seg.map((s) => (s[0] === 'L' ? `L${r4(s[1] + o)},${r4(s[2] + o)}` : `A${r4(s[1])},${r4(s[2])} 0 0 ${s[3]} ${r4(s[4] + o)},${r4(s[5] + o)}`)).join('')}Z` };
}
export const archRise = (w, h) => Math.min(w / 2, h * 0.35);
export const scoop = (w, h) => Math.min(2, Math.min(w, h) * 0.16);

const inside = (p, poly) => { let c = false; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const a = poly[i], b = poly[j]; if (a[1] > p[1] !== b[1] > p[1] && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) c = !c; } return c; };
const toEdge = (p, poly) => { let m = Infinity; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const [ax, ay] = poly[j], dx = poly[i][0] - ax, dy = poly[i][1] - ay, L = dx * dx + dy * dy, t = L ? Math.max(0, Math.min(1, ((p[0] - ax) * dx + (p[1] - ay) * dy) / L)) : 0; m = Math.min(m, Math.hypot(p[0] - ax - t * dx, p[1] - ay - t * dy)); } return m; };
function hull(pts) {
  const s = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]), half = (list) => { const o = []; for (const p of list) { while (o.length > 1 && (o[o.length - 1][0] - o[o.length - 2][0]) * (p[1] - o[o.length - 2][1]) - (o[o.length - 1][1] - o[o.length - 2][1]) * (p[0] - o[o.length - 2][0]) <= 0) o.pop(); o.push(p); } o.pop(); return o; };
  return s.length < 3 ? s : [...half(s), ...half(s.reverse())];
}

// ---------- how fine the lettering is ----------
// The narrowest stroke and the narrowest gap in a line of words, in ems. The letters are drawn as dots, then cleared and refilled with a round
// brush: whatever the brush can't get back into, beyond the points of corners, is narrower than the brush.
const STEPS = [0.018, 0.024, 0.032, 0.042, 0.055, 0.072, 0.095, 0.125, 0.165];
const fineness = new WeakMap();
export function finest(line) {
  if (fineness.has(line)) return fineness.get(line);
  const [x0, y0, x1, y1] = line.box, pad = 0.12, W = x1 - x0 + 2 * pad, H = y1 - y0 + 2 * pad, step = Math.max(1 / 220, Math.sqrt((W * H) / 500000)), nx = Math.ceil(W / step), ny = Math.ceil(H / step), ink = new Uint8Array(nx * ny);
  for (let j = 0; j < ny; j++) {
    const y = y0 - pad + (j + 0.5) * step, xs = [];
    for (const p of line.pts) for (let i = 0, k = p.length - 1; i < p.length; k = i++) { const a = p[k], b = p[i]; if (a[1] <= y !== b[1] <= y) xs.push(a[0] + ((y - a[1]) * (b[0] - a[0])) / (b[1] - a[1])); }
    xs.sort((a, b) => a - b);
    for (let i = 0; i + 1 < xs.length; i += 2) { const a = Math.max(0, Math.ceil((xs[i] - x0 + pad) / step - 0.5)), b = Math.min(nx - 1, Math.floor((xs[i + 1] - x0 + pad) / step - 0.5)); for (let x = a; x <= b; x++) ink[j * nx + x] = 1; }
  }
  const far = (on) => {   // distance from every dot to the nearest dot where on() is false, squared (Felzenszwalb)
    const f = new Float64Array(nx * ny), m = Math.max(nx, ny), v = new Int32Array(m), z = new Float64Array(m + 1), g = new Float64Array(m), BIG = 1e9;
    for (let i = 0; i < f.length; i++) f[i] = on(i) ? BIG : 0;
    const pass = (n, o, by) => { for (let q = 0; q < n; q++) g[q] = f[o + q * by]; let k = 0; v[0] = 0; z[0] = -Infinity; z[1] = Infinity; for (let q = 1; q < n; q++) { let s; do { const p = v[k]; s = (g[q] + q * q - g[p] - p * p) / (2 * (q - p)); } while (s <= z[k] && --k >= 0); k++; v[k] = q; z[k] = s; z[k + 1] = Infinity; } k = 0; for (let q = 0; q < n; q++) { while (z[k + 1] < q) k++; const e = q - v[k]; f[o + q * by] = e * e + g[v[k]]; } };
    for (let x = 0; x < nx; x++) pass(ny, x, nx);
    for (let y = 0; y < ny; y++) pass(nx, y * nx, 1);
    return f;
  };
  const narrowest = (want, edgeOk) => {
    const deep = far((i) => ink[i] === want);
    const lost = (d) => {   // does a brush d ems across miss a real stretch of it?
      const r = d / 2 / step, back = far((i) => !(deep[i] >= r * r)), seen = new Uint8Array(nx * ny), need = 3 * (d / step) ** 2;   // points of serifs and corners don't count, a stretch three times as long as it is wide does
      for (let i = 0; i < seen.length; i++) {
        if (seen[i] || ink[i] !== want || back[i] <= (r + 0.8) ** 2) continue;
        const todo = [i]; seen[i] = 1; let n = 0, touches = false;
        while (todo.length) { const c = todo.pop(), x = c % nx; n++; if (x === 0 || x === nx - 1 || c < nx || c >= nx * (ny - 1)) touches = true; for (const q of [x ? c - 1 : -1, x < nx - 1 ? c + 1 : -1, c - nx, c + nx]) if (q >= 0 && q < seen.length && !seen[q] && ink[q] === want && back[q] > (r + 0.8) ** 2) { seen[q] = 1; todo.push(q); } }
        if (n > need && !(edgeOk && touches)) return true;
      }
      return false;
    };
    return STEPS.find(lost) || 0.24;   // from fine to wide, since a wide brush no longer notices a hairline
  };
  let stroke, gap; const out = { get stroke() { return stroke ??= narrowest(1, false); }, get gap() { return gap ??= narrowest(0, true); } };   // each worked out when it's first asked for
  fineness.set(line, out);
  return out;
}

// ---------- the sign ----------
// s: { shape, w, h, r, style: 'carved' | 'raised', depth, border, holes, holeSize, align, fill (0.3 to 1: how much of the room the words take),
//      lines: [{ line (from lineOf), text, size: 's' | 'm' | 'l' }], max: { depth, w, l }, say }
export function design(s) {
  const say = s.say || inch, errors = [], warnings = [], one = SHAPES.find((q) => q.id === s.shape) || SHAPES[0], w = s.w, h = one.one ? s.w : s.h, raised = s.style === 'raised';
  const shape = { shape: one.id === 'square' ? 'rect' : one.id, w, h, r: s.r > 0 ? s.r : 0 }, max = s.max || { w: 47.5, l: 95.5, depth: 0.25 };
  const none = { ok: false, errors, warnings, w, h, shape, raised, depth: s.depth, words: [], holes: [], rings: [], back: null };
  const L = LIMITS, big = Math.max(w, h), small = Math.min(w, h);
  if (!(w >= L.min && h >= L.min)) { errors.push(`Signs start at ${say(L.min)} each way.`); return none; }
  if (small > max.w + 1e-6 || big > max.l + 1e-6) { errors.push(`This material goes up to ${say(max.w)} × ${say(max.l)}.`); return none; }
  if (shape.shape === 'rounded' && (Number.isNaN(s.r) || s.r > small / 2 + 1e-6)) { errors.push(`The corner radius can be up to ${say(Math.floor(small * 50) / 100)}.`); return none; }
  const edge = outline(shape);

  // Border: where its lines run, and how far in the words and holes start.
  const unit = Math.max(0.3, Math.min(0.7, small * 0.035)), rings = []; let inner, back = null;   // rings: [outer, inner] outlines, cut in a V or left standing
  if (raised) {
    if (s.border === 'none') { back = outline(shape, -L.over); inner = 0.15; }
    else { back = outline(shape, unit); inner = unit; if (s.border === 'double') { const a = unit * 1.8, b = a + Math.max(0.14, unit * 0.4); rings.push([outline(shape, a), outline(shape, b)]); inner = b; } }
  } else {
    inner = 0.1;
    if (s.border !== 'none') { const t = Math.max(0.1, unit * 0.32); rings.push([outline(shape, unit), outline(shape, unit + t)]); inner = unit + t; if (s.border === 'double') { const a = inner + unit * 0.45, b = a + t * 0.6; rings.push([outline(shape, a), outline(shape, b)]); inner = b; } }
  }

  // Screw holes, clear of the edge and the border: in from a side or a corner until there's room.
  const holes = [], dia = s.holeSize > 0 ? s.holeSize : L.hole, keep = outline(shape, Math.max(L.rim, inner + 0.12) + dia / 2);
  const march = (x, y, dx, dy) => { for (let k = 0; k < big; k += 0.01) if (keep && inside([x + dx * k, y + dy * k], keep.pts)) return holes.push([r4(x + dx * k), r4(y + dy * k)]); return 0; };
  const q = Math.SQRT1_2;
  if (s.holes === 'sides') { march(0, h / 2, 1, 0); march(w, h / 2, -1, 0); }
  if (s.holes === 'top' || s.holes === 'corners') { march(0, 0, q, q); march(w, 0, -q, q); }
  if (s.holes === 'corners') { march(0, h, q, -q); march(w, h, -q, -q); }

  // The words, stacked by their own heights, as big as fits inside the border and clear of the holes, then taken down by s.fill.
  const lines = (s.lines || []).filter((l) => l.line && l.line.loops), room = outline(shape, inner + Math.max(0.2, unit * 0.6));
  if (!lines.length) errors.push('Type the words for your sign.');
  let words = [], scale = 0;
  if (lines.length && room) {
    let y = 0; const rows = lines.map((l) => { const k = SIZES[l.size] || 1, [x0, y0, x1, y1] = l.line.box, o = { line: l.line, k, w: (x1 - x0) * k, h: (y1 - y0) * k, x0, y0 }; o.gap = y ? 0.2 * (k + y.k) : 0; y = o; return o; });
    let at = 0, wide = Math.max(...rows.map((o) => o.w)); for (const o of rows) { at += o.gap; o.top = at; at += o.h; }
    const tall = at, a = s.align, spots = rows.flatMap((o) => { const x = a === 'left' ? -wide / 2 : a === 'right' ? wide / 2 - o.w : -o.w / 2; o.x = x - o.x0 * o.k; o.y = o.top - tall / 2 - o.y0 * o.k; o.hull = hull(o.line.pts.flat()).map(([px, py]) => [px * o.k + o.x, py * o.k + o.y]); return o.hull; });
    const fits = (k, cy) => spots.every(([x, yy]) => inside([w / 2 + x * k, cy + yy * k], room.pts))
      && holes.every(([hx, hy]) => rows.every((o) => { const p = [(hx - w / 2) / k, (hy - cy) / k]; return !inside(p, o.hull) && toEdge(p, o.hull) * k >= dia / 2 + L.clear; }));
    const best = (cy) => { let lo = 0, hi = Math.min(w / wide, h / tall) * 1.01; for (let i = 0; i < 18; i++) { const m = (lo + hi) / 2; if (fits(m, cy)) lo = m; else hi = m; } return lo; };
    let cy = h / 2; scale = best(cy);
    if (shape.shape !== 'rect' && shape.shape !== 'rounded' || holes.length) for (let i = -10; i <= 10; i++) { const c = h / 2 + (i * h) / 50, k = best(c); if (k > scale * 1.02) { scale = k; cy = c; } }
    scale *= Math.max(0.2, Math.min(1, s.fill > 0 ? s.fill : 1));
    if (!(scale > 0)) errors.push('There’s no room for the words. Make the sign bigger, or take off the border or the holes.');
    words = rows.map((o) => ({ line: o.line, k: o.k * scale, x: w / 2 + o.x * scale, y: cy + o.y * scale, tall: o.h * scale }));
    const least = Math.min(...words.map((o) => o.tall));
    if (scale > 0 && least < L.text) errors.push(`The smallest line is ${say(least)} tall. Letters need at least ${say(L.text)}: use fewer words, a bigger sign, or a bigger size for that line.`);
    else if (scale > 0) {
      const fine = words.map((o) => { const f = finest(o.line); return [f.stroke * o.k, raised ? f.gap * o.k : 1]; }), stroke = Math.min(...fine.map((f) => f[0])), gap = Math.min(...fine.map((f) => f[1])), who = lines[fine.findIndex((f) => f[0] === stroke)].text;
      if (raised && stroke < THIN) errors.push(`Parts of ${words.length > 1 && who ? `“${who}”` : 'these letters'} are too thin to stand up. Make the letters bigger, pick a bolder font, or choose V-carved.`);
      else if (raised && gap < GAP * 0.9) warnings.push('Some gaps in these letters are too tight for the bit and will stay filled in. Bigger letters or wider spacing opens them up.');
      if (!raised && stroke < FINE) warnings.push('This font has hairlines that will carve very fine. Bigger letters or a bolder font shows up better from a distance.');
    }
  }
  if (!(s.depth > 0 && s.depth <= max.depth + 1e-6)) errors.push(`This sheet can be carved up to ${say(max.depth)} deep.`);
  return { ok: !errors.length, errors, warnings, w, h, shape, raised, depth: s.depth, edge, back, rings, holes, dia, words, title: lines.length ? String(lines[0].text || '') : '' };
}

// One line's letters as an SVG path, curves and all, moved into place.
export function wordPath(o, off = 0) {
  const P = ([x, y]) => `${r4(x * o.k + o.x + off)},${r4(y * o.k + o.y + off)}`;
  return o.line.loops.map((l) => `M${P(l[0][0])}${l.map((s) => `${s.length === 2 ? 'L' : s.length === 3 ? 'Q' : 'C'}${s.slice(1).map(P).join(' ')}`).join('')}Z`);
}

// The cut file: 1" of room all round, inches, true curves, one group per operation and depth.
export function toSvg(D) {
  const layers = new Map(), put = (k, d) => { if (!layers.has(k)) layers.set(k, []); layers.get(k).push(d); }, path = (d) => `<path d="${d}"/>`;
  const { shape: q } = D, mark = D.raised ? `POCKET_${D.depth}in` : `VCARVE_${D.depth}in`;
  put('CUT', q.shape === 'circle' ? `<circle cx="${r4(D.w / 2 + 1)}" cy="${r4(D.h / 2 + 1)}" r="${r4(D.w / 2)}"/>` : q.shape === 'rect' ? `<rect x="1" y="1" width="${r4(D.w)}" height="${r4(D.h)}"/>` : path(D.edge.d(1)));
  for (const [x, y] of D.holes) put('CUT', `<circle cx="${r4(x + 1)}" cy="${r4(y + 1)}" r="${r4(D.dia / 2)}"/>`);
  if (D.back) put(mark, path(D.back.d(1)));
  for (const [a, b] of D.rings) { put(mark, path(a.d(1))); put(mark, path(b.d(1))); }
  for (const o of D.words) for (const d of wordPath(o, 1)) put(mark, path(d));
  const W = r4(D.w + 2), H = r4(D.h + 2);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}in" height="${H}in" viewBox="0 0 ${W} ${H}" fill="none" stroke="#000" stroke-width="0.02" data-finish="${D.raised ? 'raised' : 'carved'}">\n${[...layers].map(([k, a]) => `<g id="${k}">${a.join('')}</g>`).join('\n')}\n</svg>\n`;
}
// Named by its first line, in plain letters, so the shop can tell signs apart: sign-the-millers-24x12in.svg.
export const fileName = (D) => `sign-${D.title.normalize('NFKD').toLowerCase().replace(/[\u0300-\u036f’']/g, '').replace(/[^a-z0-9]+/g, '-').slice(0, 24).replace(/^-+|-+$/g, '').replace(/$/, (_, i) => (i ? '-' : ''))}${[D.w, D.h].map((n) => Math.round(n * 100) / 100).join('x')}in.svg`;

// The order line, as in board.js: { name, text, lines: [{ name, m, item, preview }] }.
export function orderLines(D, { material, thickness, color, qty = 1, note = '' }) {
  const name = fileName(D), text = toSvg(D), m = measure(parseDrawing(text, name), 'auto', { rev: 2 }), ops = m.fileOps;
  return { name, text, lines: [{ name: 'Sign', m, preview: () => previewPath(m, 4000), item: { kind: 'file', rev: 2, fileName: name, units: 'auto', ops, material, thickness, ...(color ? { color } : {}), process: 'router', edge: 'cut', qty, note,
    width: m.width, height: m.height, cutLength: m.cutLength, pierces: m.pierces, insideRadius: m.insideRadius, groups: withCarve(m, ops), ...(m.tooMany ? { tooMany: true } : {}) } }] };
}
