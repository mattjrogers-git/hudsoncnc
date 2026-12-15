// Sheet offcuts: the rectangles left after a router batch, kept in R2 so the next weekly batch cuts from them first.
//
// R2 key offcuts/inventory.json, schema "hvcnc-offcuts/1":
//   { schema, offcuts: [{ id, material, thickness, xIn, yIn, outline, status, added, from, usedOn, note }] }
//   material and thickness are MATERIALS keys (shop/pricing.js); xIn x yIn in inches with the long side on Y,
//   the way the piece sits on the router table; outline is the piece as [[x, y], ...] inches from its corner
//   (a rectangle, or the stepped shape of a sheet kept whole after a batch); cutouts (shaped pieces only) are the
//   rectangles of the bounding box that are gone, [[x, y, w, h], ...], which the nesting treats as used; grain is 'y' or 'x', the way the face grain runs with the piece long side on Y;
//   status is available, used, or discarded.
//   Shaped pieces are turned so the bulk of the material is at 0,0 (Matt, 2026-12-13): cut files and nesting start
//   from 0,0, and a sheet's leftover is at its far end (top and right), so it is turned 180 degrees and its missing
//   corner ends up at the top right. See orientPiece.
import { MATERIALS } from '../shop/pricing.js';

export const KEY = 'offcuts/inventory.json';
export const SCHEMA = 'hvcnc-offcuts/1';

// Smallest piece worth keeping (Matt, 2026-12-06): 12" x 12" in every material, the smallest he'd use on the laser.
export function offcutMin() { return { side: 12, area: 144 }; }
// Square blanks cut from the waste between parts (Matt, 2026-12-06): 12", then 8", then 6" on acrylic; wood and PVC
// only 12" (PVC is treated as wood).
export function blankSizes(material) { const mat = MATERIALS[material]; return mat && mat.group === 'Acrylic' ? [12, 8, 6] : [12]; }
// When the rest of a router sheet is kept whole, as one shaped offcut, instead of squaring it off and cutting blanks
// (Matt, 2026-12-06): more than 2 sq ft left, with a section at least 12" wide (a 12" x 12" square fits in it).
export const KEEP_WHOLE = { area: 288, side: 12 };
export const keeper = (material) => { const m = offcutMin(material); return (w, h) => Math.min(w, h) >= m.side - 1e-6 && w * h >= m.area - 1e-6; };

export async function loadInventory(env) {
  const o = await env.FILES.get(KEY);
  const inv = o ? await o.json() : null;
  if (!inv || !Array.isArray(inv.offcuts)) return { schema: SCHEMA, offcuts: [] };
  // Pieces stored before 2026-12-13 kept the sheet's orientation (missing corner at 0,0): turn them now. The change is
  // saved with the next change to the inventory.
  for (const x of inv.offcuts) if (x.status === 'available') orientStored(x);
  return inv;
}
export const saveInventory = (env, inv) => env.FILES.put(KEY, JSON.stringify({ ...inv, schema: SCHEMA, updated: new Date().toISOString() }, null, 1), { httpMetadata: { contentType: 'application/json' } });

export const available = (inv, material, thickness) => inv.offcuts.filter((o) => o.status === 'available' && o.material === material && o.thickness === thickness);

const rect = (x, y) => [[0, 0], [x, 0], [x, y], [0, y]];
const r8 = (n) => Math.floor(n * 8 + 1e-6) / 8;   // round down to 1/8"
// Tracking numbers run OC-0001, OC-0002, ... (Matt, 2026-12-06: a unique number on a printed sticker).
// Numbers are never reused: used and discarded pieces stay in the inventory.
export function newId(existing) {
  const n = Math.max(0, ...existing.map((o) => /^OC-(\d+)$/.exec(o.id)).filter(Boolean).map((m) => parseInt(m[1], 10)));
  return `OC-${String(n + 1).padStart(4, '0')}`;
}
// A new piece, long side on Y.
// grainX: the face grain runs along X as the piece was measured (w x h). Turning it long side on Y flips that.
// shape (optional): { outline, cutouts } of a piece kept whole, measured as w x h from its bottom left corner. It is
// turned with orientPiece, so the bulk of it sits at 0,0.
export function makeOffcut(inv, { material, thickness, w, h, from, note, grainX = false, shape = null }) {
  const o = { id: newId(inv.offcuts), material, thickness, ...pieceOf({ w, h, grainX, shape }), status: 'available', added: new Date().toISOString(), from: from || '', usedOn: null };
  if (note) o.note = String(note).slice(0, 200);
  inv.offcuts.push(o);
  return o;
}
// A piece as it is stored (xIn, yIn, outline, cutouts, grain), without an id: what makeOffcut writes.
export function pieceOf({ w, h, grainX = false, shape = null }) {
  let turned = w > h, piece = null;
  if (shape) {
    piece = orientPiece({ w, h, outline: shape.outline, cutouts: shape.cutouts || [] });
    ({ w, h, turned } = piece);
  }
  const xIn = r8(Math.min(w, h)), yIn = r8(Math.max(w, h));
  return { xIn, yIn, outline: piece && piece.cutouts.length ? piece.outline : rect(xIn, yIn), ...(piece && piece.cutouts.length ? { cutouts: piece.cutouts } : {}), grain: grainX !== turned ? 'x' : 'y' };
}
export function setStatus(inv, id, status, why) {
  const o = inv.offcuts.find((x) => x.id === id);
  if (!o || !['available', 'used', 'discarded'].includes(status)) return null;
  o.status = status;
  o.usedOn = status === 'available' ? null : new Date().toISOString();
  if (why) o.usedFor = why;
  return o;
}

// ---------- shaped pieces ----------
// A shaped piece is its box (w x h, origin at the bottom left) less its cutouts. On a grid made from the box and every
// cutout edge, each cell either holds material or doesn't, whatever side the cutouts are on.
const r3 = (n) => Math.round(n * 1000) / 1000;
export function shapeGrid(W, H, gone) {
  const lines = (hi, vals) => [...new Set([0, r3(hi), ...vals.map((v) => r3(Math.max(0, Math.min(hi, v))))])].sort((a, b) => a - b);
  const xs = lines(W, gone.flatMap(([x, , w]) => [x, x + w])), ys = lines(H, gone.flatMap(([, y, , h]) => [y, y + h]));
  const fill = ys.slice(1).map((_, j) => xs.slice(1).map((_, i) => {
    const mx = (xs[i] + xs[i + 1]) / 2, my = (ys[j] + ys[j + 1]) / 2;
    return !gone.some(([x, y, w, h]) => mx > x && mx < x + w && my > y && my < y + h);
  }));
  return { xs, ys, fill };
}
// The rectangles of material in a grid that can't grow in any direction, [{ x, y, w, h }].
function openRects(xs, ys, on) {
  const nx = xs.length - 1, ny = ys.length - 1, out = [];
  const rowFull = (j, a, b) => j >= 0 && j < ny && on[j].slice(a, b + 1).every(Boolean);
  for (let j0 = 0; j0 < ny; j0++) {
    const ok = Array(nx).fill(true);
    for (let j1 = j0; j1 < ny; j1++) {
      for (let i = 0; i < nx; i++) ok[i] = ok[i] && on[j1][i];
      for (let a = 0; a < nx; a++) {
        if (!ok[a] || (a > 0 && ok[a - 1])) continue;
        let b = a; while (b + 1 < nx && ok[b + 1]) b++;
        if (!rowFull(j0 - 1, a, b) && !rowFull(j1 + 1, a, b)) out.push({ x: xs[a], y: ys[j0], w: r3(xs[b + 1] - xs[a]), h: r3(ys[j1 + 1] - ys[j0]) });
      }
      if (!ok.some(Boolean)) break;
    }
  }
  return out;
}
// The biggest connected run of material in a grid, as a piece: its box corner on the grid (x, y), size (w, h), outline
// and cutouts measured from that corner, area, and its open rectangles (rects, from the corner too).
export function gridPiece({ xs, ys, fill }) {
  const nx = xs.length - 1, ny = ys.length - 1, seen = fill.map((r) => r.map(() => false));
  let best = null;
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    if (!fill[j][i] || seen[j][i]) continue;
    const cells = [], stack = [[i, j]];
    let area = 0;
    seen[j][i] = true;
    while (stack.length) {
      const [a, b] = stack.pop();
      cells.push([a, b]); area += (xs[a + 1] - xs[a]) * (ys[b + 1] - ys[b]);
      for (const [c, d] of [[a + 1, b], [a - 1, b], [a, b + 1], [a, b - 1]]) if (c >= 0 && c < nx && d >= 0 && d < ny && fill[d][c] && !seen[d][c]) { seen[d][c] = true; stack.push([c, d]); }
    }
    if (!best || area > best.area + 1e-9) best = { cells, area };
  }
  if (!best) return null;
  const on = fill.map((r) => r.map(() => false));
  for (const [a, b] of best.cells) on[b][a] = true;
  const i0 = Math.min(...best.cells.map((c) => c[0])), i1 = Math.max(...best.cells.map((c) => c[0]));
  const j0 = Math.min(...best.cells.map((c) => c[1])), j1 = Math.max(...best.cells.map((c) => c[1]));
  const X = xs[i0], Y = ys[j0], at = (a, b) => a >= 0 && a < nx && b >= 0 && b < ny && on[b][a];
  // The outline: every cell edge with material on one side only, walked counterclockwise; the longest loop wins.
  const next = new Map(), add = (p, q) => { const k = p.join(); if (!next.has(k)) next.set(k, []); next.get(k).push(q); };
  for (const [a, b] of best.cells) {
    const x0 = xs[a], x1 = xs[a + 1], y0 = ys[b], y1 = ys[b + 1];
    if (!at(a, b - 1)) add([x0, y0], [x1, y0]);
    if (!at(a + 1, b)) add([x1, y0], [x1, y1]);
    if (!at(a, b + 1)) add([x1, y1], [x0, y1]);
    if (!at(a - 1, b)) add([x0, y1], [x0, y0]);
  }
  let loop = null;
  for (const k of next.keys()) {
    if (!next.get(k).length) continue;
    const pts = [];
    let p = k.split(',').map(Number);
    while (next.has(p.join()) && next.get(p.join()).length) { pts.push(p); p = next.get(p.join()).pop(); }
    const a2 = pts.reduce((t, q, n) => { const r = pts[(n + 1) % pts.length]; return t + q[0] * r[1] - r[0] * q[1]; }, 0);
    if (!loop || a2 > loop.a2) loop = { pts, a2 };
  }
  const pts = loop.pts.filter((p, n, a) => { const q = a[(n - 1 + a.length) % a.length], r = a[(n + 1) % a.length]; return !((q[0] === p[0] && p[0] === r[0]) || (q[1] === p[1] && p[1] === r[1])); });
  // Start the outline at the corner nearest 0,0, the way the older pieces were written.
  const s = pts.reduce((m, p, n) => (p[0] + p[1] < pts[m][0] + pts[m][1] - 1e-9 ? n : m), 0);
  const outline = [...pts.slice(s), ...pts.slice(0, s)].map(([x, y]) => [r3(x - X), r3(y - Y)]);
  // Cutouts: the empty cells of the box, joined along X and then along Y, so they never overlap.
  const runs = [];
  for (let b = j0; b <= j1; b++) for (let a = i0; a <= i1; a++) {
    if (on[b][a]) continue;
    let e = a; while (e + 1 <= i1 && !on[b][e + 1]) e++;
    const prev = runs.find((q) => q.a === a && q.e === e && q.y1 === ys[b]);
    if (prev) prev.y1 = ys[b + 1]; else runs.push({ a, e, y0: ys[b], y1: ys[b + 1] });
    a = e;
  }
  const cutouts = runs.map((q) => [r3(xs[q.a] - X), r3(q.y0 - Y), r3(xs[q.e + 1] - xs[q.a]), r3(q.y1 - q.y0)]);
  const rects = openRects(xs, ys, on).map((r) => ({ ...r, x: r3(r.x - X), y: r3(r.y - Y) }));
  return { x: X, y: Y, w: r3(xs[i1 + 1] - X), h: r3(ys[j1 + 1] - Y), outline, cutouts, area: best.area, rects };
}
// ---------- laser pieces ----------
// The laser takes at most its bed from a piece (Matt, 2026-12-14). A piece that fits goes on as it is. A bigger one, or a
// full sheet, is cut down on the CNC to a rectangle the size of the bed or smaller, from its 0,0 corner, and the rest
// goes back as an offcut. The piece goes on the laser as stored, or turned a quarter turn clockwise when that leaves more
// material on the bed (a tie stays as stored, so a 4' x 8' sheet gives three 1000 x 800 mm blanks across its width).
// o: a piece as stored ({ xIn, yIn, cutouts, grain }, long side on Y) or a full sheet. bed: [X, Y] inches.
// opts: { bit: the router bit that cuts it down, keep(w, h): worth keeping, side: the narrowest strip worth keeping }.
// Returns { W, H, cutouts, outline } of the sheet as it sits on the bed, grainX (face grain along X there), turned,
// pieceGrainX (the piece's own grain along its X), piece ([xIn, yIn]), cut ([w, h] cut from the piece's 0,0 corner, in its own frame, or
// null when it fits as it is), and rests: what's left of the piece once that rectangle is cut out, each piece worth
// keeping measured from its own box ({ w, h, at: [x, y] in the piece, outline, cutouts, area }), biggest first (a
// shaped piece can fall into two); rest is the biggest, or null. Strips narrower than `side` beside or above the
// rectangle are scrap.
export function laserFit(o, [BW, BH], { bit = 0, keep = () => true, side = 12 } = {}) {
  const X = o.xIn, Y = o.yIn, cut = Array.isArray(o.cutouts) ? o.cutouts : [];
  const inside = ([aw, ah], [x, y, w, h]) => { const x0 = Math.max(x, 0), y0 = Math.max(y, 0), x1 = Math.min(x + w, aw), y1 = Math.min(y + h, ah); return x1 > x0 + 1e-6 && y1 > y0 + 1e-6 ? [x0, y0, x1 - x0, y1 - y0] : null; };
  const fits = [[Math.min(X, BW), Math.min(Y, BH), false], [Math.min(X, BH), Math.min(Y, BW), true]].map(([rw, rh, turned]) => {
    const gone = cut.map((c) => inside([rw, rh], c)).filter(Boolean);
    return { rw, rh, turned, gone, area: rw * rh - gone.reduce((t, c) => t + c[2] * c[3], 0) };
  });
  const f = fits[1].area > fits[0].area + 1 ? fits[1] : fits[0];
  // On the bed: as it is, or turned a quarter turn clockwise, (x, y) -> (y, rw - x): its bottom right corner at 0,0.
  const W = f.turned ? f.rh : f.rw, H = f.turned ? f.rw : f.rh;
  const cutouts = f.turned ? f.gone.map(([x, y, w, h]) => [r3(y), r3(f.rw - x - w), r3(h), r3(w)]) : f.gone.map((c) => c.map(r3));
  let outline = null;
  if (cutouts.length) { const p = gridPiece(shapeGrid(W, H, cutouts)); outline = p ? p.outline.map(([x, y]) => [r3(x + p.x), r3(y + p.y)]) : null; }
  const pieceGrainX = o.grain === 'x', bigger = X > f.rw + 1e-6 || Y > f.rh + 1e-6;
  const rests = [];
  if (bigger) {
    const bw = Math.min(X, f.rw + bit), bh = Math.min(Y, f.rh + bit), gone = [...cut, [0, 0, bw, bh]];
    if (X - bw > 1e-6 && X - bw < side - 1e-6) gone.push([bw, 0, X - bw, bh]);
    if (Y - bh > 1e-6 && Y - bh < side - 1e-6) gone.push([0, bh, X, Y - bh]);
    for (let k = 0; k < 4; k++) {
      const p = gridPiece(shapeGrid(X, Y, gone));
      if (!p) break;
      if (p.rects.some((r) => keep(r.w, r.h))) rests.push({ w: p.w, h: p.h, at: [p.x, p.y], outline: p.outline, cutouts: p.cutouts, area: p.area });
      gone.push(...p.rects.map((r) => [r.x + p.x, r.y + p.y, r.w, r.h]));
    }
  }
  return { W: r3(W), H: r3(H), cutouts, outline, grainX: pieceGrainX !== f.turned, turned: f.turned, pieceGrainX, piece: [X, Y], cut: bigger ? [r3(f.rw), r3(f.rh)] : null, rests, rest: rests[0] || null };
}

// Open rectangles of a stored piece, [{ x, y, w, h }] from its corner: the whole piece, or for a shaped one every
// biggest rectangle that fits in it.
export function pieceRects(o) {
  if (!Array.isArray(o.cutouts) || !o.cutouts.length) return [{ x: 0, y: 0, w: o.xIn, h: o.yIn }];
  const [W, H] = boxOf(o), p = gridPiece(shapeGrid(W, H, o.cutouts));
  return p ? p.rects.map((r) => ({ ...r, x: r.x + p.x, y: r.y + p.y })) : [];
}
const boxOf = (o) => (Array.isArray(o.outline) && o.outline.length > 2 ? [Math.max(...o.outline.map((p) => p[0])), Math.max(...o.outline.map((p) => p[1]))] : [o.xIn, o.yIn]);

// Turn a shaped piece to stand long side on Y (90 degrees, if it's wider than long), then spin it 180 degrees if that
// puts more of it at 0,0: first a real corner at 0,0, then the material's middle nearest the 0,0 end along Y, then X.
// Both keep the good face up. p: { w, h, outline, cutouts }. Returns the same plus turned (90 degrees) and spun (180).
export function orientPiece(p) {
  let q = { w: p.w, h: p.h, outline: p.outline, cutouts: p.cutouts || [] }, turned = false;
  if (q.w > q.h + 1e-6) {
    q = { w: q.h, h: q.w, outline: q.outline.map(([x, y]) => [r3(q.h - y), x]), cutouts: q.cutouts.map(([x, y, w, h]) => [r3(q.h - y - h), x, h, w]) };
    turned = true;
  }
  const s = { w: q.w, h: q.h, outline: q.outline.map(([x, y]) => [r3(q.w - x), r3(q.h - y)]), cutouts: q.cutouts.map(([x, y, w, h]) => [r3(q.w - x - w), r3(q.h - y - h), w, h]) };
  const spun = before(rank(s), rank(q));
  const out = spun ? s : q;
  // Keep the outline starting at the corner nearest 0,0.
  const k = out.outline.reduce((m, pt, n, a) => (pt[0] + pt[1] < a[m][0] + a[m][1] - 1e-9 ? n : m), 0);
  return { ...out, outline: [...out.outline.slice(k), ...out.outline.slice(0, k)], turned, spun };
}
// True when a piece has no real corner at 0,0: the point 1" in from both edges is in a cutout (a shallower step from
// parts of slightly different heights doesn't count).
export const cornerGone = (cutouts) => cutouts.some(([x, y, w, h]) => x < 1 && x + w > 1 && y < 1 && y + h > 1);
// How well a piece starts at 0,0 (lower is better): [corner missing, middle of the material along Y, along X].
function rank({ w, h, cutouts }) {
  const corner = cornerGone(cutouts) ? 1 : 0;
  const gone = cutouts.reduce((t, c) => t + c[2] * c[3], 0), area = w * h - gone;
  if (area <= 1e-9) return [corner, 0, 0];
  const mid = (k, size) => (w * h * size / 2 - cutouts.reduce((t, c) => t + c[2] * c[3] * (c[k] + c[k + 2] / 2), 0)) / area;
  return [corner, mid(1, h), mid(0, w)];
}
const before = (a, b) => { for (let i = 0; i < a.length; i++) { if (a[i] < b[i] - 0.01) return true; if (a[i] > b[i] + 0.01) return false; } return false; };

// A stored shaped piece written the older way (or not cropped to its material): crop it, turn it, write it back.
// Returns true when it changed.
export function orientStored(o) {
  if (!Array.isArray(o.cutouts) || !o.cutouts.length || !Array.isArray(o.outline) || o.outline.length < 3) return false;
  const [W, H] = boxOf(o), p = gridPiece(shapeGrid(W, H, o.cutouts));
  if (!p) return false;
  const cropped = p.x > 1e-3 || p.y > 1e-3 || Math.abs(p.w - W) > 1e-3 || Math.abs(p.h - H) > 1e-3;
  const q = orientPiece(cropped ? p : { w: W, h: H, outline: o.outline, cutouts: o.cutouts });
  if (!cropped && !q.turned && !q.spun) return false;
  o.xIn = r8(Math.min(q.w, q.h)); o.yIn = r8(Math.max(q.w, q.h));
  o.outline = q.outline;
  if (q.cutouts.length) o.cutouts = q.cutouts; else delete o.cutouts;
  if (q.turned) o.grain = o.grain === 'x' ? 'y' : 'x';
  o.reoriented = new Date().toISOString().slice(0, 10);   // shown on the offcuts page: its old label is drawn the other way round
  return true;
}
