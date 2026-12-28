// Turns a drawing into the 3D part the shop would cut: real sheet thickness, holes, pockets with floors, V-carving that gets deeper as a
// letter gets wider, beveled edges, and the round inside corners the router leaves. Plain JavaScript with no browser features, so it can be
// tested with node (tools/test-solid.mjs). The 3D view (viewer3d.js) draws what this returns, and Play the cut follows its paths.
//
// It starts from the same measurements and settings the price is worked out from (measure() and the ops), never from a second reading of
// the file, so the part on the screen is the part that was priced.
//
//   modelFromFile(m, ops, { t, radius, groupRadius, laser })   a measured drawing          -> model (null: too much detail)
//   modelFromShape({ width, height, outline, holes, holeR }, { t, radius, laser })        -> model
//   buildSolid(model)              -> { w, h, t, face, wall, slope, under, floors, rims, lines, boxes, notes }   inches; x right, y up (0 = bottom face), z = down the drawing
//   buildPaths(model, { bit, bitFor, kerf })   -> { paths, waste, sheet, total }          what the bit follows, in order
// The sign designer can use it too: a model is just outlines, cuts, vees, and lines, in inches.
import { Clipper as C, earcut } from './vendor/clip.js';

const S = 1e4, MAX_POINTS = 60000;      // Clipper works in whole numbers: 0.0001 inch
const up = (ring) => ring.map(([x, y]) => ({ X: Math.round(x * S), Y: Math.round(y * S) }));
const down = (path) => path.map((p) => [p.X / S, p.Y / S]);
const EO = C.PolyFillType.pftEvenOdd, NZ = C.PolyFillType.pftNonZero;

function bool(type, a, b, fa = NZ, fb = NZ) {
  if (!a.length && type !== C.ClipType.ctUnion) return [];
  const c = new C.Clipper(), out = new C.Paths();
  c.AddPaths(a, C.PolyType.ptSubject, true);
  if (b && b.length) c.AddPaths(b, C.PolyType.ptClip, true);
  c.Execute(type, out, fa, fb);
  return out;
}
const union = (a, b = [], f = NZ) => (a.length || b.length ? bool(C.ClipType.ctUnion, a.length ? a : b, a.length ? b : [], f, f) : []);
const minus = (a, b) => (b.length ? bool(C.ClipType.ctDifference, a, b) : a);
const both = (a, b) => (b.length ? bool(C.ClipType.ctIntersection, a, b) : []);
const areaOf = (paths) => Math.abs(paths.reduce((s, p) => s + C.Clipper.Area(p), 0)) / S / S;
// Grow (d > 0) or shrink (d < 0) a region by d inches, with round corners, the way a round bit does.
function offset(paths, d, tol = 0.0015) {
  if (!paths.length || !d) return paths;
  const co = new C.ClipperOffset(2, tol * S), out = new C.Paths();
  co.AddPaths(paths, C.JoinType.jtRound, C.EndType.etClosedPolygon);
  co.Execute(out, d * S);
  return out;
}
function stroke(lines, d) {
  if (!lines.length) return [];
  const co = new C.ClipperOffset(2, 0.002 * S), out = new C.Paths();
  co.AddPaths(lines, C.JoinType.jtRound, C.EndType.etOpenRound);
  co.Execute(out, d * S);
  return out;
}
// Outer rings with the holes that belong to each, for filling with triangles.
function regions(paths) {
  const c = new C.Clipper(), tree = new C.PolyTree();
  c.AddPaths(paths, C.PolyType.ptSubject, true);
  c.Execute(C.ClipType.ctUnion, tree, NZ, NZ);
  return C.JS.PolyTreeToExPolygons(tree).filter((x) => x.outer.length > 2);
}
// One region on its own, holes and all, as Clipper paths.
const whole = (r) => [r.outer, ...r.holes];

// What a round bit of radius r really leaves when it clears a shape: inside corners get the bit's own curve. Places too narrow for that bit
// are cut with the small bit (1/8 inch), and anything narrower still is left as drawn, so nothing in the drawing goes missing.
const SMALL = 1 / 16;
function cleared(shape, r) {
  if (!r || !shape.length) return shape;
  const each = regions(shape);           // one hole at a time: thousands of holes stay quick
  return each.length > 1 ? each.flatMap((x) => clearedOne(whole(x), r)) : clearedOne(shape, r);
}
function clearedOne(shape, r) {
  const open = (p, q) => offset(offset(p, -q), q);
  let out = open(shape, r);
  const lost = minus(shape, out);
  if (!lost.length) return out;
  const fine = r > SMALL + 1e-6 ? open(shape, SMALL) : [];
  const add = [];
  for (const x of regions(lost)) {
    const p = whole(x);
    if (fine.length && offset(p, -SMALL * 0.98).length) add.push(...both(p, fine));
    else if (areaOf(p) > 1.5 * r * r) add.push(...p);
  }
  if (add.length) out = union(out, offset(add, 0.0004));
  return out.length ? out : shape;
}
// The same for the outside of a part: the bit rounds the notches, not the corners.
function trimmed(outer, r) {
  if (!r) return [outer];
  const grown = offset(offset([outer], r), -r);
  const gaps = minus(grown, [outer]);
  if (!gaps.length) return [outer];
  const real = cleared(gaps, r), keep = [];
  // A notch is open on one side, so clear it from outside: what the bit reaches is everything it can get to from around the part.
  for (const x of regions(gaps)) {
    const p = whole(x);
    if (offset(p, -SMALL * 0.98).length) keep.push(...minus(p, offset(offset([outer], SMALL), -SMALL)));
    else if (areaOf(p) > 1.5 * r * r) keep.push(...p);
  }
  return real.length && keep.length ? minus(grown, offset(keep, 0.0004)) : grown;
}

// ---------- models ----------
function thin(paths, budget) {
  const n = paths.reduce((s, p) => s + p.length, 0);
  let tol = 0.0005;
  let out = paths.map((p) => C.Clipper.CleanPolygon(p, tol * S)).map((p, i) => (p.length > 2 ? p : paths[i]));
  if (n > budget / 4) { tol = n > budget ? 0.004 : 0.002; out = out.map((p) => { const q = C.Clipper.CleanPolygon(p, tol * S); return q.length > 2 ? q : p; }); }
  return out;
}
const vDeep = (o) => (typeof o === 'string' && o[0] === 'v' ? parseFloat(o.slice(1)) || 0.125 : null);
const bevelA = (o) => (typeof o === 'string' && /^b\d+$/.test(o) ? +o.slice(1) : null);

// bits(group) -> the radius the router leaves in that group's corners. Passed in by the page, which has the price rules.
export function modelFromFile(m, ops, { t, radius = 0, groupRadius = null, laser = false }) {
  const k = m.scale, b = m.bounds;
  const total = m.contours.reduce((s, c) => s + c.pts.length, 0);
  if (total > MAX_POINTS * 3) return null;
  const ring = (c) => up(c.pts.map(([x, y]) => [(x - b.x) * k, (y - b.y) * k]));
  const out = [], cuts = new Map(), vees = new Map(), lines = [], bevels = [];
  m.contours.forEach((c, i) => {
    const g = m.groupOf[i], role = m.role[i];
    if (role === 'outline' || g < 0) { if (c.closed) out.push(ring(c)); else lines.push({ g: -1, pts: ring(c), closed: false }); return; }
    const op = ops[g], v = vDeep(op), a = bevelA(op), p = ring(c);
    if (a) { if (role === 'feature') bevels.push({ g, a, pts: down(p), closed: c.closed }); return; }
    if (op === 'e' || (!c.closed && op !== 't' && !v)) { lines.push({ g, pts: p, closed: c.closed }); return; }
    if (!c.closed && !v) { lines.push({ g, pts: p, closed: false, through: true }); return; }
    const map = v ? vees : cuts;
    if (!map.has(g)) map.set(g, { g, op, depth: v || (typeof op === 'number' ? op : t), rings: [], open: [] });
    map.get(g)[c.closed ? 'rings' : 'open'].push(p);
  });
  return { w: m.width, h: m.height, t, laser, outlines: out, cuts: [...cuts.values()], vees: [...vees.values()], lines, bevels, radius: laser ? 0 : radius, groupRadius: laser ? null : groupRadius, points: total };
}
export function modelFromShape({ width, height, outline, holes = [], holeR = 0 }, { t, radius = 0, laser = false }) {
  const circle = ([x, y]) => Array.from({ length: 48 }, (_, i) => [x + holeR * Math.cos((i / 24) * Math.PI), y + holeR * Math.sin((i / 24) * Math.PI)]);
  return { w: width, h: height, t, laser, outlines: [up(outline)], cuts: holes.length ? [{ g: 0, op: 't', depth: t, rings: holes.map((c) => up(circle(c))), open: [] }] : [], vees: [], lines: [], bevels: [], radius: laser ? 0 : radius, groupRadius: null, points: 100 };
}

// ---------- what is left of the sheet at each depth ----------
const LINE_W = 0.014, LINE_D = 0.02;     // an engraved line: half its width, and how deep
function carve(md) {
  if (md.done) return md.done;
  const { t } = md, end = t - 0.004;
  // Same fill rule as the flat drawing. Each part is rounded by itself, so two parts close together never join.
  let mat = [];
  for (const r of regions(bool(C.ClipType.ctUnion, thin(md.outlines, MAX_POINTS), [], EO, EO))) mat.push(...minus(trimmed(r.outer, md.radius), cleared(r.holes.map((h) => h.slice().reverse()), md.radius)));
  if (md.outlines.length > 1) mat = union(mat);
  const removed = [];                    // { depth, paths, g }
  for (const c of md.cuts) {
    if (!c.rings.length) continue;
    const r = md.groupRadius ? md.groupRadius(c.g) : md.radius;
    const paths = cleared(bool(C.ClipType.ctUnion, thin(c.rings, MAX_POINTS), [], EO, EO), r);
    removed.push({ g: c.g, depth: c.depth >= end ? t : c.depth, paths, raw: c });
  }
  const through = union(removed.filter((x) => x.depth >= end).flatMap((x) => x.paths));
  const lines = md.lines.filter((l) => l.pts.length > 1 && !l.through);
  if (lines.length && lines.reduce((s, l) => s + l.pts.length, 0) < 12000) {
    const w = stroke(lines.map((l) => C.Clipper.CleanPolygon(l.closed ? [...l.pts, l.pts[0]] : l.pts, 0.001 * S)).filter((p) => p.length > 1), LINE_W);
    if (w.length) removed.push({ g: -2, depth: Math.min(LINE_D, t / 3), paths: w, engraved: true });
  }
  return (md.done = { mat, removed, through, end });
}

// Which group a point on the top face belongs to (-1: none), for picking a hole or line by tapping it.
export function groupAt(md, x, y, near = 0.1) {
  let best = -1, size = Infinity;
  const pt = { X: Math.round(x * S), Y: Math.round(y * S) };
  for (const c of [...md.cuts, ...md.vees]) for (const r of c.rings) { const a = Math.abs(C.Clipper.Area(r)); if (a < size && C.Clipper.PointInPolygon(pt, r)) { size = a; best = c.g; } }
  if (best >= 0) return best;
  for (const l of [...md.lines, ...md.vees.flatMap((v) => v.open.map((pts) => ({ g: v.g, pts }))), ...md.bevels.map((b) => ({ g: b.g, pts: up(b.pts), closed: b.closed }))]) {
    const p = down(l.pts), segs = []; for (let i = l.closed ? 0 : 1; i < p.length; i++) { const a = p[(i - 1 + p.length) % p.length], b = p[i], dx = b[0] - a[0], dy = b[1] - a[1]; segs.push([a[0], a[1], dx, dy, dx * dx + dy * dy]); }
    const d = nearest(segs, x, y); if (d < near) { near = d; best = l.g; }
  }
  return best;
}
// A group's lines on the top face, as closed or open runs of points, for marking it.
export function groupLines(md, g) {
  const loop = (r) => { const p = down(r); return [...p, p[0]]; };
  return [...[...md.cuts, ...md.vees].filter((c) => c.g === g).flatMap((c) => [...c.rings.map(loop), ...c.open.map(down)]), ...md.lines.filter((l) => l.g === g).map((l) => (l.closed ? loop(l.pts) : down(l.pts))), ...md.bevels.filter((b) => b.g === g).map((b) => (b.closed ? [...b.pts, b.pts[0]] : b.pts))];
}

// ---------- triangles ----------
class Mesh {
  constructor() { this.pos = []; this.nor = []; this.uv = []; }
  tri(a, b, c, n, ua, ub, uc) { this.pos.push(...a, ...b, ...c); this.nor.push(...n, ...n, ...n); this.uv.push(...ua, ...ub, ...uc); }
  done() { return { position: new Float32Array(this.pos), normal: new Float32Array(this.nor), uv: new Float32Array(this.uv), count: this.pos.length / 3 }; }
}
// Fill a region; at(x, y) gives how far below the top face each corner is.
function fill(mesh, paths, t, at, flat, facing = 1) {
  for (const r of regions(paths)) {
    const xy = [], holes = [];
    for (const p of r.outer) xy.push(p.X / S, p.Y / S);
    for (const h of r.holes) { holes.push(xy.length / 2); for (const p of h) xy.push(p.X / S, p.Y / S); }
    const idx = earcut(xy, holes.length ? holes : null);
    const V = (i) => { const x = xy[2 * i], z = xy[2 * i + 1]; return [x, t - (flat === undefined ? at(x, z) : flat), z]; };
    for (let i = 0; i < idx.length; i += 3) {
      let a = V(idx[i]), b = V(idx[i + 1]), c = V(idx[i + 2]);
      let n = [(b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]), (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]), (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])];
      const L = Math.hypot(...n); if (L < 1e-12) continue;
      n = n.map((v) => v / L);
      if (n[1] * facing < 0) { [b, c] = [c, b]; n = n.map((v) => -v); }
      const u = (p) => [p[0], p[2]], w = (p) => [p[0] + p[2], (t - p[1]) / t];
      if (flat === undefined) mesh.tri(a, b, c, n, w(a), w(b), w(c)); else mesh.tri(a, b, c, n, u(a), u(b), u(c));
    }
  }
}
// Upright walls round a region from depth d0 to d1 (numbers, or a function of the point). The material is inside the region.
function walls(mesh, paths, t, d0, d1) {
  const D = (d, x, y) => (typeof d === 'function' ? d(x, y) : d);
  for (const r of regions(paths)) for (const path of whole(r)) {
    const p = down(path), n = p.length, dir = C.Clipper.Area(path) >= 0 ? 1 : -1, sign = (path === r.outer ? 1 : -1) * dir;
    const nor = p.map((a, i) => { const b = p[(i + 1) % n], dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy) || 1; return [(dy / L) * sign, (-dx / L) * sign]; });
    // Corners stay crisp; curves are shaded smooth.
    const soft = p.map((_, i) => { const a = nor[(i - 1 + n) % n], b = nor[i], dot = a[0] * b[0] + a[1] * b[1]; if (dot < 0.86) return null; const x = a[0] + b[0], y = a[1] + b[1], L = Math.hypot(x, y) || 1; return [x / L, y / L]; });
    let u = 0;
    for (let i = 0; i < n; i++) {
      const a = p[i], b = p[(i + 1) % n], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const a0 = D(d0, ...a), a1 = D(d1, ...a), b0 = D(d0, ...b), b1 = D(d1, ...b);
      const na = soft[i] || nor[i], nb = soft[(i + 1) % n] || nor[i];
      const v = (q, d, m, s) => { mesh.pos.push(q[0], t - d, q[1]); mesh.nor.push(m[0], 0, m[1]); mesh.uv.push(s, d / t); };
      const quad = [[a, a0, na, u], [b, b0, nb, u + L], [b, b1, nb, u + L], [a, a0, na, u], [b, b1, nb, u + L], [a, a1, na, u]];
      if (sign < 0) { [quad[1], quad[2]] = [quad[2], quad[1]]; [quad[4], quad[5]] = [quad[5], quad[4]]; }
      for (const q of quad) v(...q);
      u += L;
    }
  }
}
const outlineOf = (paths, y, out = []) => { for (const path of paths) { const p = down(path); p.forEach((a, i) => { const b = p[(i + 1) % p.length]; out.push(a[0], y, a[1], b[0], y, b[1]); }); } return out; };

function nearest(segs, x, y) {
  let best = Infinity;
  for (const [ax, ay, dx, dy, L] of segs) { const s = L ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / L)) : 0, e = (x - ax - s * dx) ** 2 + (y - ay - s * dy) ** 2; if (e < best) best = e; }
  return Math.sqrt(best);
}
const segsOf = (paths) => paths.flatMap((path) => { const p = down(path); return p.map((a, i) => { const b = p[(i + 1) % p.length], dx = b[0] - a[0], dy = b[1] - a[1]; return [a[0], a[1], dx, dy, dx * dx + dy * dy]; }); });

// A V-carved region: the bit goes as deep as the nearest edge is far, down to D, where it goes flat. Built from rings, each a little deeper.
function veeRings(region, D) {
  const pts = region.reduce((s, p) => s + p.length, 0), n = Math.max(4, Math.min(12, Math.round(24000 / Math.max(pts, 1)))), out = [];
  let ring = region;
  for (let i = 1; i <= n && ring.length; i++) {
    const d0 = (D * (i - 1)) / n, d1 = (D * i) / n, next = offset(region, -d1, 0.002);
    out.push({ paths: minus(ring, next), d0, d1, outer: ring, inner: next });
    ring = next;
  }
  return { rings: out, flat: ring };
}

// Bevels: one sloped plane for each straight edge. h(x, y) is how far below the top face the slope is.
function bevelPlanes(md, mat) {
  const planes = [], skipped = [];
  const has = (x, y) => { let inside = false; for (const p of mat) { const r = C.Clipper.PointInPolygon({ X: Math.round(x * S), Y: Math.round(y * S) }, p); if (r) inside = !inside; } return inside; };
  for (const b of md.bevels) {
    const pts = b.closed ? [...b.pts, b.pts[0]] : b.pts;
    const run = [];
    for (let i = 1; i < pts.length; i++) {      // join pieces of one straight edge
      const last = run[run.length - 1], [x0, y0] = pts[i - 1], [x1, y1] = pts[i];
      if (last && Math.abs((last[2] - last[0]) * (y1 - y0) - (last[3] - last[1]) * (x1 - x0)) < 1e-3 * Math.hypot(last[2] - last[0], last[3] - last[1]) * Math.hypot(x1 - x0, y1 - y0)) { last[2] = x1; last[3] = y1; } else run.push([x0, y0, x1, y1]);
    }
    if (run.length > 24) { skipped.push(b.g); continue; }
    const W = md.t * Math.tan((b.a * Math.PI) / 180);
    for (const [x0, y0, x1, y1] of run) {
      const L = Math.hypot(x1 - x0, y1 - y0); if (L < 0.02) continue;
      const tx = (x1 - x0) / L, ty = (y1 - y0) / L, mx = (x0 + x1) / 2, my = (y0 + y1) / 2;
      let nx = -ty, ny = tx, far = 0, side = 1;
      for (const s of [1, -1]) { let e = 0; for (const q of [0.03, W, 2 * W, 0.5, 1, 2]) if (has(mx + s * nx * q, my + s * ny * q)) e = q; if (e > far) { far = e; side = s; } }
      if (!far) continue;
      nx *= side; ny *= side;
      planes.push({ g: b.g, a: b.a, W, L, x0, y0, tx, ty, nx, ny, h: (x, y) => Math.max(0, Math.min(md.t, md.t * (1 - ((x - x0) * nx + (y - y0) * ny) / W))),
        strip: up([[x0 - tx * 1e-4, y0 - ty * 1e-4], [x1 + tx * 1e-4, y1 + ty * 1e-4], [x1 + nx * W, y1 + ny * W], [x0 + nx * W, y0 + ny * W]]) });
    }
  }
  for (const p of planes) if (C.Clipper.Area(p.strip) < 0) p.strip.reverse();
  return { planes, skipped };
}

export function buildSolid(md) {
  const { t } = md, { mat, removed, through, end } = carve(md), notes = [];
  const face = new Mesh(), wall = new Mesh(), slope = new Mesh(), under = new Mesh(), floors = new Map(), rims = [];
  // Slopes first: V-carving and bevels are taken out of the straight-sided part, and get their own faces.
  const pockets = union(removed.filter((x) => x.depth < end && !x.engraved).flatMap((x) => x.paths));
  const solid = minus(mat, through), sloped = [];
  for (const v of md.vees) {
    const D = Math.min(v.depth, t * 0.9);
    const region = union(bool(C.ClipType.ctUnion, thin(v.rings, MAX_POINTS / 2), [], EO, EO), stroke(v.open, D));
    if (!region.length) continue;
    const ok = minus(solid, pockets), clipped = areaOf(minus(region, ok)) > 1e-3, keep = (p) => (clipped ? both(p, ok) : p);
    const { rings, flat } = veeRings(region, D);
    const segs = clipped ? segsOf(region) : null, deep = clipped ? (x, y) => Math.min(D, nearest(segs, x, y)) : null;
    for (const r of rings) {
      const on = new Set(); for (const p of r.inner) for (const q of p) on.add(q.X * 2e6 + q.Y);
      fill(slope, keep(r.paths), t, clipped ? (x, y) => Math.max(r.d0, Math.min(r.d1, deep(x, y))) : (x, y) => (on.has(Math.round(x * S) * 2e6 + Math.round(y * S)) ? r.d1 : r.d0));
    }
    if (flat.length) { if (!floors.has(D)) floors.set(D, new Mesh()); fill(floors.get(D), keep(flat), t, null, D); outlineOf(flat, t - D, rims); }
    if (clipped) walls(wall, keep(region), t, deep, t);
    sloped.push(...region); outlineOf(region, t, rims);
  }
  const { planes, skipped } = bevelPlanes(md, mat);
  if (skipped.length) notes.push('bevel');
  planes.forEach((p, i) => {
    let mine = [p.strip];
    planes.forEach((q, j) => {
      if (i === j) return;
      const shared = both(mine, [q.strip]); if (!shared.length) return;
      // Where two slopes meet, the lower one wins: cut the shared piece along the line where they're level.
      const a = -p.nx / p.W + q.nx / q.W, b = -p.ny / p.W + q.ny / q.W, c = (p.x0 * p.nx + p.y0 * p.ny) / p.W - (q.x0 * q.nx + q.y0 * q.ny) / q.W, n = Math.hypot(a, b);
      if (n < 1e-6) { if (j < i) mine = minus(mine, shared); return; }
      const R = 400, ux = a / n, uy = b / n, px = -ux * (c / n), py = -uy * (c / n);   // q is deeper where a x + b y + c < 0
      const half = up([[px - uy * R, py + ux * R], [px - uy * R - ux * R, py + ux * R - uy * R], [px + uy * R - ux * R, py - ux * R - uy * R], [px + uy * R, py - ux * R]]);
      if (C.Clipper.Area(half) < 0) half.reverse();
      mine = minus(mine, both(shared, [half]));
    });
    const reg = both(mine, minus(solid, pockets));
    if (!reg.length) return;
    fill(slope, reg, t, p.h); walls(wall, reg, t, p.h, t); sloped.push(...reg);
  });
  const body = sloped.length ? minus(solid, union(sloped)) : solid;
  // Then slabs, from the top face down to each pocket floor. Going down, less has been taken away, so each step's new area is a floor.
  const depths = [...new Set(removed.filter((x) => x.depth < end).map((x) => Math.round(x.depth * 1e4) / 1e4))].sort((a, b) => a - b);
  let above = null, from = 0;
  for (const d of [...depths, t]) {
    const gone = removed.filter((x) => x.depth < end && x.depth >= d - 1e-4).flatMap((x) => x.paths);
    const here = gone.length ? minus(body, union(gone)) : body;
    if (!above) { fill(face, here, t, null, 0); outlineOf(here, t, rims); } else {
      const floor = minus(here, above);
      if (floor.length) { const key = from; if (!floors.has(key)) floors.set(key, new Mesh()); fill(floors.get(key), floor, t, null, from); if (from > LINE_D + 1e-3) outlineOf(floor, t - from, rims); }
    }
    walls(wall, here, t, from, d);
    above = here; from = d;
  }
  fill(under, solid, t, null, t, -1);
  outlineOf(solid, 0, rims);
  const lines = [];
  for (const l of md.lines) { const p = down(l.pts); for (let i = l.closed ? 0 : 1; i < p.length; i++) { const a = p[(i - 1 + p.length) % p.length], b = p[i]; lines.push(a[0], a[1], b[0], b[1]); } }
  const boxes = regions(mat).map((r) => { const b = C.Clipper.GetBounds([r.outer]); return { x: b.left / S, y: b.top / S, w: (b.right - b.left) / S, h: (b.bottom - b.top) / S }; });
  return { w: md.w, h: md.h, t, face: face.done(), wall: wall.done(), slope: slope.done(), under: under.done(), floors: [...floors].map(([depth, m]) => ({ depth, ...m.done() })).filter((f) => f.count),
    rims: new Float32Array(rims), lines: new Float32Array(lines), boxes, notes, area: areaOf(solid) };
}

// ---------- what the bit follows ----------
const plen = (p, closed) => { let s = 0; for (let i = closed ? 0 : 1; i < p.length; i++) { const a = p[(i - 1 + p.length) % p.length], b = p[i]; s += Math.hypot(b[0] - a[0], b[1] - a[1]); } return s; };
// bitFor(group) -> the bit's diameter for a group's pocket or hole; bit: the one that cuts the parts out.
// Cutouts smaller than this (square inches) are cleared to sawdust, so no loose piece can move under the bit (Matt, 2026-12).
const CLEAR = 20;
export function buildPaths(md, { bit, bitFor = null, kerf = 0.008 } = {}) {
  const { t } = md, { mat, removed, through, end } = carve(md);
  const D = md.laser ? kerf : bit, first = [], holes = [], outs = [], small = 1 / 8;
  const ring = (p) => { const q = down(C.Clipper.CleanPolygon(p, 0.002 * S)); if (q.length > 2) return [...q, q[0]];
    const b = C.Clipper.GetBounds([p]), x = (b.left + b.right) / 2 / S, y = (b.top + b.bottom) / 2 / S; return [[x, y], [x + 0.002, y]]; };   // no room to go round: straight down
  // bit: how wide a track the bit clears. tool: how wide the bit itself is.
  const add = (list, kind, g, d, w, pts, tool = w) => { if (pts && pts.length > 1) list.push({ kind, g, depth: d, bit: w, tool, pts, len: plen(pts) }); };
  for (const r of removed) {
    if (r.engraved) continue;
    const isPocket = r.depth < end;
    for (const x of regions(r.paths)) {
      const shape = whole(x); let w = md.laser ? D : (bitFor && bitFor(r.g)) || D;
      let ins = offset(shape, -w / 2 + 2e-4, 0.002);
      if (!ins.length && w > small) { w = small; ins = offset(shape, -w / 2 + 2e-4, 0.002); }
      if (!ins.length) { w = Math.min(w, small / 2); ins = offset(shape, -w / 2, 0.002); }
      if (!ins.length) ins = shape;
      const area = areaOf(shape);
      if (isPocket || (!md.laser && area < CLEAR)) {              // small cutouts are cleared away whole, so no loose piece can jump
        const rings = [ins]; let last = ins, step = w * 0.8;
        if (area / step / Math.max(step, 1e-3) > 6000) step = Math.sqrt(area / 6000);
        while (last.length && rings.length < 400) { last = offset(last, -step, 0.003); if (last.length) rings.push(last); }
        const wide = step > w * 0.81 ? step * 1.3 : w;
        for (let i = rings.length - 1; i >= 0; i--) for (const p of rings[i]) add(isPocket ? first : holes, isPocket ? 'pocket' : 'hole', r.g, r.depth, i ? wide : w, ring(p), w);
      } else for (const p of ins) add(holes, 'hole', r.g, t, w, ring(p));
    }
  }
  for (const v of md.vees) {
    const d = Math.min(v.depth, t * 0.9);
    const region = bool(C.ClipType.ctUnion, v.rings, [], EO, EO);
    for (const x of regions(region)) for (const p of whole(x)) add(first, 'vcarve', v.g, d, 2 * d, ring(p));
    const flat = offset(region, -d, 0.002); let last = flat;
    for (let i = 0; i < 200 && last.length; i++) { for (const p of last) add(first, 'vcarve', v.g, d, D, ring(p)); last = offset(last, -D * 0.8, 0.003); }
    for (const p of v.open) add(first, 'vcarve', v.g, d, 2 * d, down(p));
  }
  for (const l of md.lines) { const p = down(l.pts); add(first, l.through ? 'hole' : 'engrave', l.g, l.through ? t : LINE_D, l.through ? D : 0.06, l.closed ? [...p, p[0]] : p); }
  for (const b of md.bevels) add(first, 'bevel', b.g, t, 2 * t * Math.tan((b.a * Math.PI) / 180) + 0.02, b.closed ? [...b.pts, b.pts[0]] : b.pts);
  for (const r of regions(mat)) { for (const p of offset([r.outer], D / 2, 0.002)) add(outs, 'outline', -1, t, D, ring(p)); for (const h of r.holes) for (const p of offset([h.slice().reverse()], -D / 2, 0.002)) add(holes, 'hole', -1, t, D, ring(p)); }
  // Nearest next, so the bit doesn't fly back and forth across the sheet.
  let at = [0, md.h];
  const order = (list, keep) => {
    const byG = new Map(); for (const p of list) { const k = keep ? 'x' : `${p.g}|${p.kind}`; if (!byG.has(k)) byG.set(k, []); byG.get(k).push(p); }
    const out = [];
    for (const l of byG.values()) {
      if (l.length > 1500) { out.push(...l); continue; }
      const left = new Set(l);
      while (left.size) { let best = null, bd = Infinity; for (const p of left) { const d = (p.pts[0][0] - at[0]) ** 2 + (p.pts[0][1] - at[1]) ** 2; if (d < bd) { bd = d; best = p; } } left.delete(best); out.push(best); at = best.pts[best.pts.length - 1]; }
    }
    return out;
  };
  const paths = [...order(first), ...order(holes), ...order(outs, true)];
  // The sheet around the parts, and the pieces that drop out of big holes.
  const pad = Math.max(D * 2.5, Math.min(1.5, Math.max(md.w, md.h) * 0.05));
  const sheet = { x: -pad, y: -pad, w: md.w + 2 * pad, h: md.h + 2 * pad };
  const rect = up([[-pad, -pad], [md.w + pad, -pad], [md.w + pad, md.h + pad], [-pad, md.h + pad]]);
  const grown = offset(union(mat), D, 0.003), rest = minus([rect], grown.filter((p) => C.Clipper.Area(p) > 0));
  const scrap = new Mesh(), side = new Mesh(), drops = [];
  if (!md.laser) for (const x of regions(through)) if (areaOf(whole(x)) >= CLEAR) drops.push(...offset(whole(x), -D, 0.003));
  if (md.laser) drops.push(...offset(through, -D, 0.003));
  const waste = union(rest, drops);
  fill(scrap, waste, t, null, 0); walls(side, waste, t, 0, t);
  return { paths, sheet, waste: { face: scrap.done(), wall: side.done() }, total: paths.reduce((s, p) => s + p.len, 0) };
}
