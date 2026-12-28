// Lettering for the sign designer (Matt, 2026-12-27): a font file and some words in, clean outlines out. sign.js lays them out.
//
// An outline is a list of closed loops. A loop is a list of segments, each a list of points: [a, b] a line, [a, c, b] a quadratic curve,
// [a, c, d, b] a cubic one. Sizes are in ems (the font's own type size), y down, on a baseline at y = 0. The font's curves are kept as curves
// all the way to the cut file, never turned into short lines.
//
// A font a customer uploads is a stranger's file. It is only ever read here, in that customer's own browser: the file is never sent to the shop
// or passed on, and only the outlines of the letters they typed go into the cut drawing.
import { parse } from './vendor/opentype.js';

export const FONT_LIMIT = 6 * 1024 * 1024;
const bad = (m) => { const e = new Error(m); e.plain = true; return e; };   // an error whose words are for the customer

// ArrayBuffer -> { font, name }, or an Error with plain words.
export function readFont(buffer) {
  if (!(buffer && buffer.byteLength > 100)) throw bad('That file is empty or isn’t a font. Use a TTF or OTF file.');
  if (buffer.byteLength > FONT_LIMIT) throw bad('That font file is over 6 MB. Use a smaller one.');
  const v = new DataView(buffer), sig = v.getUint32(0);
  if (sig === 0x774f4632) throw bad('That’s a WOFF2 web font, which we can’t read here. Use the TTF or OTF version of the font.');
  if (sig === 0x74746366) throw bad('That file holds several fonts in one. Use a single TTF or OTF file.');
  if (![0x00010000, 0x74727565, 0x4f54544f, 0x774f4646].includes(sig)) throw bad('That isn’t a font file we can read. Use a TTF or OTF file.');
  let font;
  try {
    font = parse(buffer);
    if (!(font.unitsPerEm >= 16 && font.unitsPerEm <= 16384) || !(font.glyphs.length > 1)) throw new Error('empty');
    font.getPath('HAx', 0, 0, 1000);
  } catch { throw bad('We couldn’t read that font. It may be damaged or protected. Try another one, or send it to us.'); }
  const n = font.names || {}, pick = (o) => (o && (o.en || Object.values(o)[0])) || '', from = (t) => (t ? pick(t.fullName) || pick(t.fontFamily) : '');
  const name = String(from(n) || from(n.windows) || from(n.macintosh) || from(n.unicode) || '').replace(/[^\p{L}\p{N} .&'-]+/gu, '').trim().slice(0, 40);
  return { font, name };
}

// The characters a font has no shape for.
export function missing(font, text) {
  const out = new Set();
  for (const ch of String(text)) if (ch.trim() && !(font.charToGlyphIndex(ch) > 0)) out.add(ch);
  return [...out];
}

const same = (a, b) => Math.abs(a[0] - b[0]) < 1e-9 && Math.abs(a[1] - b[1]) < 1e-9;
function loopsOf(commands, k) {
  const out = []; let loop = [], at = null, start = null;
  const p = (x, y) => [x * k, y * k], add = (...pts) => { if (!pts.every((q) => same(q, at))) loop.push([at, ...pts]); at = pts[pts.length - 1]; };
  const close = () => { if (loop.length) { if (!same(at, start)) loop.push([at, start]); else loop[loop.length - 1][loop[loop.length - 1].length - 1] = start; if (loop.length > 1) out.push(loop); } loop = []; };
  for (const c of commands) {
    if (![c.x, c.y, c.x1, c.y1, c.x2, c.y2].every((n) => n === undefined || Number.isFinite(n))) throw bad('We couldn’t read that font. Try another one.');
    if (c.type === 'M') { close(); at = start = p(c.x, c.y); }
    else if (c.type === 'L') add(p(c.x, c.y));
    else if (c.type === 'Q') add(p(c.x1, c.y1), p(c.x, c.y));
    else if (c.type === 'C') add(p(c.x1, c.y1), p(c.x2, c.y2), p(c.x, c.y));
  }
  close();
  return out;
}

// ---------- curves ----------
export const pointAt = (s, t) => {
  const u = 1 - t, f = s.length === 2 ? [u, t] : s.length === 3 ? [u * u, 2 * u * t, t * t] : [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t];
  return [s.reduce((n, p, i) => n + p[0] * f[i], 0), s.reduce((n, p, i) => n + p[1] * f[i], 0)];
};
const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
function cut(s, t0, t1) {   // the piece of a segment from t0 to t1
  const split = (q, t) => { const L = [q[0]], R = [q[q.length - 1]]; let r = q; while (r.length > 1) { r = r.slice(1).map((p, i) => mix(r[i], p, t)); L.push(r[0]); R.unshift(r[r.length - 1]); } return [L, R]; };
  if (t0 <= 0 && t1 >= 1) return s.slice();
  const right = t0 > 0 ? split(s, t0)[1] : s;
  return t1 >= 1 ? right : split(right, (t1 - t0) / (1 - t0))[0];
}
// Segments into points: enough steps that a curve is never more than tol from its chords.
const steps = (s, tol) => {
  if (s.length === 2) return 1;
  let d = 0; for (let i = 1; i < s.length - 1; i++) d = Math.max(d, Math.hypot(s[i - 1][0] - 2 * s[i][0] + s[i + 1][0], s[i - 1][1] - 2 * s[i][1] + s[i + 1][1]));
  return Math.max(2, Math.min(64, Math.ceil(Math.sqrt((d * (s.length === 3 ? 0.25 : 0.75)) / tol))));
};
export const pointsOf = (loop, tol = 0.002) => loop.flatMap((s) => { const n = steps(s, tol); return Array.from({ length: n }, (_, i) => (i ? pointAt(s, i / n) : s[0])); });
export const areaOf = (pts) => pts.reduce((n, p, i) => { const q = pts[(i + 1) % pts.length]; return n + p[0] * q[1] - q[0] * p[1]; }, 0) / 2;
export const boxOf = (pts) => pts.reduce((b, [x, y]) => [Math.min(b[0], x), Math.min(b[1], y), Math.max(b[2], x), Math.max(b[3], y)], [Infinity, Infinity, -Infinity, -Infinity]);

// ---------- one clean outline from overlapping ones ----------
// Script letters run into each other, and many fonts draw one letter as several overlapping shapes. Cut as drawn, every overlap would be carved
// across. This keeps only the edges between inside and outside: every loop is split where it crosses another (or itself), a piece is kept when
// there's letter on one side of it and none on the other, and the pieces are joined end to end. Returns null if they don't join up.
export function union(loops) {
  for (let nudge = 0; nudge < 5; nudge++) { const out = join(loops, nudge); if (out) return out; }   // a crossing that lands exactly on a corner gets another nudge
  return null;
}
function join(loops, nudge) {
  const TOL = 0.0004, EPS = 1e-8;
  // Each loop is moved by a hair (under a ten-thousandth of an inch on a 10 inch letter), so edges drawn exactly on top of each other can't tie.
  const L = loops.map((loop, i) => {
    const dx = ((i * 0.618034 + nudge * 0.37) % 1) * 1e-5 * (1 + nudge), dy = ((i * 0.414214 + 0.3 + nudge * 0.23) % 1) * 1e-5 * (1 + nudge), segs = loop.map((s) => s.map(([x, y]) => [x + dx, y + dy])), ch = [];
    segs.forEach((s, k) => { const n = steps(s, TOL); let a = s[0]; for (let j = 1; j <= n; j++) { const b = j === n ? segs[(k + 1) % segs.length][0] : pointAt(s, j / n); if (a[0] !== b[0] || a[1] !== b[1]) ch.push({ a, b, k, t0: (j - 1) / n, t1: j / n, x0: Math.min(a[0], b[0]), x1: Math.max(a[0], b[0]), y0: Math.min(a[1], b[1]), y1: Math.max(a[1], b[1]), hits: [] }); a = b; } });
    return { segs, ch, box: boxOf(ch.map((c) => c.a)) };
  }).filter((l) => l.ch.length > 2);
  const nodes = [];
  const meet = (la, i, lb, j) => {
    const p = la.ch[i], q = lb.ch[j], rx = p.b[0] - p.a[0], ry = p.b[1] - p.a[1], sx = q.b[0] - q.a[0], sy = q.b[1] - q.a[1], d = rx * sy - ry * sx;
    if (!d) return;
    const wx = q.a[0] - p.a[0], wy = q.a[1] - p.a[1], u = (wx * sy - wy * sx) / d, v = (wx * ry - wy * rx) / d;
    if (!(u >= 0 && u < 1 && v >= 0 && v < 1)) return;
    // Onto the real curves: a few Newton steps from where the chords cross.
    const A = la.segs[p.k], B = lb.segs[q.k]; let s = p.t0 + u * (p.t1 - p.t0), t = q.t0 + v * (q.t1 - q.t0);
    for (let n = 0; n < 5; n++) {
      const h = 1e-6, P = pointAt(A, s), Q = pointAt(B, t), P1 = pointAt(A, s + h), Q1 = pointAt(B, t + h), a = (P1[0] - P[0]) / h, b = -(Q1[0] - Q[0]) / h, c = (P1[1] - P[1]) / h, e = -(Q1[1] - Q[1]) / h, D = a * e - b * c;
      if (Math.abs(D) < 1e-9) break;
      const fx = Q[0] - P[0], fy = Q[1] - P[1], ds = (fx * e - b * fy) / D, dt = (a * fy - c * fx) / D;
      if (Math.abs(ds) > 0.1 || Math.abs(dt) > 0.1) break;
      s += ds; t += dt;
    }
    s = Math.min(p.t1, Math.max(p.t0, s)); t = Math.min(q.t1, Math.max(q.t0, t));
    const at = mix(pointAt(A, s), pointAt(B, t), 0.5), id = nodes.push({ at, out: [] }) - 1;
    p.hits.push({ u, t: s, id }); q.hits.push({ u: v, t, id });
  };
  const apart = (a, b) => a[0] > b[2] || b[0] > a[2] || a[1] > b[3] || b[1] > a[3];
  for (let i = 0; i < L.length; i++) for (let j = i; j < L.length; j++) {
    const A = L[i], B = L[j]; if (i !== j && apart(A.box, B.box)) continue;
    const ys = B.ch.map((_, n) => n).sort((m, n) => B.ch[m].y0 - B.ch[n].y0), tall = B.ch.reduce((n, c) => Math.max(n, c.y1 - c.y0), 0);
    A.ch.forEach((c, m) => {
      let lo = 0, hi = ys.length; const from = c.y0 - tall; while (lo < hi) { const mid = (lo + hi) >> 1; if (B.ch[ys[mid]].y0 < from) lo = mid + 1; else hi = mid; }
      for (let x = lo; x < ys.length; x++) { const n = ys[x], q = B.ch[n]; if (q.y0 > c.y1) break; if (q.y1 < c.y0 || q.x0 > c.x1 || q.x1 < c.x0) continue; if (i === j && (n <= m + 1 || (m === 0 && n === B.ch.length - 1))) continue; meet(A, m, B, n); }
    });
    if (nodes.length > 4000) return null;
  }
  const wind = (x, y) => { let w = 0; for (const l of L) { if (x < l.box[0] - 1e-3 || y < l.box[1] - 1e-3 || y > l.box[3] + 1e-3) continue; for (const c of l.ch) { if ((c.a[1] <= y) === (c.b[1] <= y)) continue; const X = c.a[0] + ((y - c.a[1]) * (c.b[0] - c.a[0])) / (c.b[1] - c.a[1]); if (X < x) w += c.b[1] > c.a[1] ? 1 : -1; } } return w; };
  const done = [], pieces = [];
  for (const l of L) {
    // Walk the loop's chords from its first crossing round to it again, breaking at each one.
    const cuts = l.ch.flatMap((c, i) => c.hits.sort((p, q) => p.u - q.u).map((h) => ({ ...h, i })));
    const side = (i, u0, u1) => { const c = l.ch[i], m = mix(c.a, c.b, (u0 + u1) / 2), n = Math.hypot(c.b[0] - c.a[0], c.b[1] - c.a[1]), ox = (-(c.b[1] - c.a[1]) / n) * EPS, oy = ((c.b[0] - c.a[0]) / n) * EPS; return [wind(m[0] + ox, m[1] + oy) !== 0, wind(m[0] - ox, m[1] - oy) !== 0]; };
    if (!cuts.length) { const i = l.ch.reduce((b, c, n) => (Math.hypot(c.b[0] - c.a[0], c.b[1] - c.a[1]) > Math.hypot(l.ch[b].b[0] - l.ch[b].a[0], l.ch[b].b[1] - l.ch[b].a[1]) ? n : b), 0), [p, q] = side(i, 0, 1); if (p !== q) done.push(p ? l.segs : flip(l.segs)); continue; }
    cuts.forEach((from, n) => {
      const to = cuts[(n + 1) % cuts.length], N = l.ch.length, spans = []; let i = from.i, u = from.u;
      const lap = to.i < from.i || (to.i === from.i && to.u <= from.u) ? N : 0, last = to.i + lap;
      for (let k = from.i; k <= last; k++) { i = k % N; const e = k === last ? to.u : 1; const c = l.ch[i]; spans.push([i, u, e, (e - u) * Math.hypot(c.b[0] - c.a[0], c.b[1] - c.a[1])]); u = 0; }
      const long = spans.reduce((b, s) => (s[3] > b[3] ? s : b)); if (!(long[3] > 1e-12)) { pieces.push({ a: from.id, b: to.id, segs: [], tiny: true }); return; }
      const [p, q] = side(long[0], long[1], long[2]); if (p === q) return;
      // The same walk along the real segments.
      const segs = [], ka = l.ch[from.i].k, kb = l.ch[to.i].k, S = l.segs.length, turns = lap && !(ka < kb) ? S : ka > kb ? S : 0;
      const wrap = lap ? (kb + S) : kb; void turns;
      for (let k = ka; k <= wrap; k++) { const t0 = k === ka ? from.t : 0, t1 = k === wrap ? to.t : 1; if (t1 - t0 > 1e-9) segs.push(cut(l.segs[k % S], t0, t1)); }
      if (!segs.length) return;
      segs[0][0] = nodes[from.id].at; const e = segs[segs.length - 1]; e[e.length - 1] = nodes[to.id].at;
      pieces.push(p ? { a: from.id, b: to.id, segs } : { a: to.id, b: from.id, segs: flip(segs) });
    });
  }
  for (const p of pieces) if (!p.tiny) nodes[p.a].out.push(p);
  for (const p of pieces) {
    if (p.tiny || p.used) continue;
    const loop = [], start = p.a; let q = p;
    for (;;) { q.used = true; loop.push(...q.segs); if (q.b === start) break; const next = nodes[q.b].out.find((o) => !o.used); if (!next) return null; q = next; }
    done.push(loop);
  }
  return done.filter((l) => Math.abs(areaOf(pointsOf(l))) > 2e-6);
}
const flip = (segs) => segs.map((s) => s.slice().reverse()).reverse();

// One line of words in a font: { loops, pts, box, missing }. null for a line with nothing to cut.
const kept = new WeakMap();
export function lineOf(font, text, spacing = 0) {
  let m = kept.get(font); if (!m) kept.set(font, (m = new Map()));
  const key = `${spacing}|${text}`; if (m.has(key)) return m.get(key);
  const gone = missing(font, text), K = 1000;
  let out = null;
  if (gone.length) out = { missing: gone };
  else {
    const raw = loopsOf(font.getPath(text, 0, 0, K, { kerning: true, letterSpacing: spacing }).commands, 1 / K).filter((l) => Math.abs(areaOf(pointsOf(l))) > 2e-6);
    if (raw.length) {
      const loops = union(raw);
      if (!loops) throw bad('The letters in this font overlap in a way we can’t clean up. Try another font, or send it to us.');
      const pts = loops.map((l) => pointsOf(l));
      if (loops.length) out = { missing: [], loops, pts, box: boxOf(pts.flat()) };
    }
  }
  if (m.size > 60) m.clear();
  m.set(key, out);
  return out;
}
