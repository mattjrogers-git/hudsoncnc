// Turns paid order items into cut files: each part's shapes sorted onto layers (outside cut, inside cut,
// pockets by depth, engraving), every copy laid out on sheets, and written as one DXF per material.
// VCarve and LightBurn both read the layers and colors, so toolpaths can be set per layer.
import { parseDrawing, measureItem, splitParts } from '../shop/drawing.js';
import { MATERIALS, vDepth, bevelOf, BEVEL, actualThickness, HOLE_LAYOUTS, routerPlan, holeSpots, shapePoints, LASER } from '../shop/pricing.js';
import { Table } from './pack.js';
import { shapeGrid, gridPiece, orientPiece, cornerGone, laserFit, pieceOf } from './offcuts.js';

// Layer name -> DXF color (1 red, 2 yellow, 3 green, 4 cyan, 5 blue, 6 magenta, 8 gray).
// TRIM: square-off cuts after the parts (open lines, cut on the line, down to the onion skin).
// OFFCUT_NEW: the pieces those cuts leave that go into the offcut inventory (never cut).
// SHEET_OFFCUT_<id>: replaces SHEET when the sheet is an inventory offcut. The Job to G-code page relies on these names.
export const LAYERS = { CUT_OUTSIDE: 1, CUT_INSIDE: 6, ENGRAVE: 5, VCARVE: 4, TRIM: 2, CUT_BLANK: 30, OFFCUT_NEW: 8, SHEET: 8, LABELS: 8, NOTES: 8, DONE_NOCUT: 9 };
// A depth that isn't a common fraction (6 mm = 0.236″) keeps three decimals, so the layer name gives the depth to cut.
// The cut files are in mm (Matt, 2026-12-27); everything here is worked out in inches and turned to mm as a file is written.
export const MM = 25.4;
export const mmText = (inches, places = 2) => {   // 0.709 is 18 mm, not 18.01: a hair off a tenth of a mm is that tenth
  const v = inches * MM, tenth = Math.round(v * 10) / 10;
  return `${Math.abs(v - tenth) < 0.015 ? tenth : +v.toFixed(places)}`;
};
export const pocketLayer = (d) => `POCKET_${mmText(d)}mm`;
const layerColor = (name) => LAYERS[name] || (name.startsWith('POCKET') ? 3 : name.startsWith('VCARVE') ? 4 : name.startsWith('BEVEL') ? 40 : name.startsWith('SHEET') ? 8 : 7);
export const sheetLayer = (s) => (s.offcut ? `SHEET_OFFCUT_${s.offcut}` : 'SHEET');
const fmtKeep = (n) => String(Math.floor(n * 8 + 1e-6) / 8);

// ---------- one part's geometry, in inches, y up, corner at 0,0 ----------
function arc(cx, cy, r, a0, a1, n) { const out = []; for (let i = 0; i <= n; i++) { const a = a0 + ((a1 - a0) * i) / n; out.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]); } return out; }
function circle(cx, cy, r) { const p = arc(cx, cy, r, 0, Math.PI * 2, 96); p.pop(); return p; }

function shapeGeometry(it) {
  const w = it.width, h = it.height, cs = [];
  const poly = shapePoints(it);
  if (poly) cs.push({ pts: poly.map(([x, y]) => [x, h - y]), closed: true, layer: 'CUT_OUTSIDE' });
  else if (it.shape === 'circle') cs.push({ pts: circle(w / 2, h / 2, w / 2), closed: true, layer: 'CUT_OUTSIDE' });
  else if (it.shape === 'oval') { const p = []; for (let i = 0; i < 128; i++) { const t = (i / 128) * Math.PI * 2; p.push([w / 2 + (w / 2) * Math.cos(t), h / 2 + (h / 2) * Math.sin(t)]); } cs.push({ pts: p, closed: true, layer: 'CUT_OUTSIDE' }); }
  else if (it.shape === 'rounded') {
    const r = Math.min(it.radius, w / 2, h / 2), n = 16;
    const pts = [...arc(w - r, r, r, -Math.PI / 2, 0, n), ...arc(w - r, h - r, r, 0, Math.PI / 2, n), ...arc(r, h - r, r, Math.PI / 2, Math.PI, n), ...arc(r, r, r, Math.PI, Math.PI * 1.5, n)];
    cs.push({ pts, closed: true, layer: 'CUT_OUTSIDE' });
  } else cs.push({ pts: [[0, 0], [w, 0], [w, h], [0, h]], closed: true, layer: 'CUT_OUTSIDE' });
  const hr = parseFloat(it.holeSize) / 2;
  for (const [x, y] of holeSpots(it)) cs.push({ pts: circle(x, h - y, hr), closed: true, layer: 'CUT_INSIDE' });
  return cs;
}
function fileGeometry(it, text, numbered = false) {
  const d = parseDrawing(text, it.fileName);
  const m = measureItem(d, it);
  if (!m) return null;
  // Both SVG and DXF drawings are measured y-down (parseDxf turns DXF over), so both are turned back to y-up here. Until 2026-12-21
  // DXF drawings weren't, and came out of the batch mirrored.
  const k = m.scale, b = m.bounds;
  const ops = it.ops || [];
  const cs = [];
  m.contours.forEach((c, i) => {
    const g = m.groupOf[i], role = m.role[i];
    const op = g >= 0 ? ops[g] : 't';
    let layer;
    if (role === 'outline' || g < 0) layer = 'CUT_OUTSIDE';
    else if (typeof op === 'number') layer = pocketLayer(op);
    else if (bevelOf(op)) layer = `BEVEL_${bevelOf(op)}`;
    else if (op === 'e' || vDepth(op)) { if (role !== 'feature') return; layer = vDepth(op) ? `VCARVE_MAX_${mmText(vDepth(op))}mm` : 'ENGRAVE'; }
    else layer = role === 'island' ? 'CUT_OUTSIDE' : c.closed ? 'CUT_INSIDE' : 'ENGRAVE';
    const pts = c.pts.map(([x, y]) => [(x - b.x) * k, (b.y + b.h - y) * k]);
    if (c.closed && pts.length > 2) { const a = pts[0], z = pts[pts.length - 1]; if (Math.hypot(a[0] - z[0], a[1] - z[1]) < 1e-6) pts.pop(); }
    cs.push({ pts, closed: c.closed, layer, ...(numbered ? { i } : {}) });
  });
  const strips = clearings(cs, actualThickness(it.material, it.thickness));
  if (!strips.length) return { contours: cs, w: m.width, h: m.height };
  // With strips, the room the part takes on the sheet is bigger than the part (own: the part's own size).
  const all = [...cs, ...strips], xs = all.flatMap((c) => c.pts.map((q) => q[0])), ys = all.flatMap((c) => c.pts.map((q) => q[1])), x0 = Math.min(...xs), y0 = Math.min(...ys);
  return { contours: all.map((c) => ({ ...c, pts: c.pts.map(([x, y]) => [x - x0, y - y0]) })), w: Math.max(...xs) - x0, h: Math.max(...ys) - y0, own: { w: m.width, h: m.height } };
}
// The strips to pocket out beside edges beveled with a wide edge bit (BEVEL.clear in pricing.js), on the outside of the part and half the bit's room past
// each end, on the pocket layer for the full thickness. clear marks them, so other parts stay out of them (ringsOf).
function clearings(cs, t) {
  const rings = cs.filter((c) => c.layer === 'CUT_OUTSIDE' && c.closed).map((c) => c.pts), out = [];
  const inside = ([x, y]) => rings.some((P) => { let on = false; for (let i = 0, j = P.length - 1; i < P.length; j = i++) if ((P[i][1] > y) !== (P[j][1] > y) && x < ((P[j][0] - P[i][0]) * (y - P[i][1])) / (P[j][1] - P[i][1]) + P[i][0]) on = !on; return on; });
  for (const c of cs) {
    const wide = c.layer.startsWith('BEVEL_') ? BEVEL.clear[+c.layer.slice(6)] : 0; if (!wide) continue;
    const pts = c.closed ? [...c.pts, c.pts[0]] : c.pts;
    for (let k = 1; k < pts.length; k++) {
      const [ax, ay] = pts[k - 1], [bx, by] = pts[k], len = Math.hypot(bx - ax, by - ay); if (len < 0.05) continue;
      const u = [(bx - ax) / len, (by - ay) / len], flip = inside([(ax + bx) / 2 - u[1] * 0.03, (ay + by) / 2 + u[0] * 0.03]) ? -1 : 1, n = [-u[1] * flip, u[0] * flip], e = wide / 2;
      const p = [ax - u[0] * e, ay - u[1] * e], q = [bx + u[0] * e, by + u[1] * e];
      out.push({ pts: [p, q, [q[0] + n[0] * wide, q[1] + n[1] * wide], [p[0] + n[0] * wide, p[1] + n[1] * wide]], closed: true, layer: pocketLayer(t), clear: true, ...('i' in c ? { i: c.i } : {}) });
    }
  }
  return out;
}
// The separate parts in one drawing (Matt, 2026-12-24: they're nested one by one, not as one block), biggest first:
// [{ letter, n (how many are the same), contours, w, h }], or null when it's one part, or can't be taken apart safely (loose
// lines outside every outline). it.part is one part of a file the customer ordered apart already.
export function piecesIn(it, text) {
  if (it.kind !== 'file' || it.rev !== 2 || Number.isInteger(it.part)) return null;
  const d = parseDrawing(text, it.fileName), m = measureItem(d, it), sp = m && splitParts(d, it.units || 'auto');
  if (!sp || sp.reduce((t, p) => t + p.n, 0) < 2) return null;
  const all = fileGeometry(it, text, true).contours;
  return sp.map((p) => {
    const own = new Set(p.from), cs = all.filter((c) => own.has(c.i)), pts = cs.flatMap((c) => c.pts);
    const x0 = Math.min(...pts.map((q) => q[0])), y0 = Math.min(...pts.map((q) => q[1]));
    const span = (list, a) => Math.max(...list.map((q) => q[a])) - Math.min(...list.map((q) => q[a])), bare = cs.filter((c) => !c.clear).flatMap((c) => c.pts);
    return { n: p.n, w: span(pts, 0), h: span(pts, 1), ...(bare.length < pts.length ? { own: { w: span(bare, 0), h: span(bare, 1) } } : {}), contours: cs.map(({ i, ...c }) => ({ ...c, pts: c.pts.map(([x, y]) => [x - x0, y - y0]) })) };
  }).sort((a, b) => b.w * b.h - a.w * a.h).map((p, i) => ({ letter: letterOf(i), ...p }));
}
export const letterOf = (i) => (i >= 26 ? String.fromCharCode(96 + Math.floor(i / 26)) : '') + String.fromCharCode(97 + (i % 26));
// Geometry for one order item. getText(fileId) returns the stored drawing (or null).
export async function itemGeometry(it, getText) {
  if (it.kind === 'file') {
    const text = await getText(it.fileId);
    if (!text) return null;
    return fileGeometry(it, text);
  }
  return { contours: shapeGeometry(it), w: it.width, h: it.height };
}

// ---------- layout: every copy packed onto as few sheets as it takes ----------
// parts: [{ key, label, w, h, contours, qty, gap, grain }]; grain: the part must lie with its long side along Y. gap (optional) is the room a part needs between it and its
// neighbors when that is more than the usual spacing, e.g. tabbed parts (SHOP.tabExtra).
// W x H is the sheet as it sits on the machine: X across, Y away from you, origin at the bottom left.
// Router sheets stand with the long side along Y (Matt, 2026-12-06). Parts are packed into the lowest free
// spot first (rows along X, then up Y), so a small batch only covers the vacuum zones nearest the origin.
// FILL 'x' packs the other way: up Y first, then along X.
// Each part may turn 90 degrees to fit better; later, smaller parts fill gaps on earlier sheets.
// Returns { sheets: [{ placed: [...] }], W, H, spacing, warnings }.
export const FILL = 'y';
// Inventory offcuts (router and laser) fill from their upper left corner instead (Matt, 2026-12-21): the top row
// left to right, then the next row down. Each offcut sheet is packed and finished (trims, kept pieces, blanks, the
// rest kept whole) upside down, so the usual bottom-up rules apply, then turned back (flipSheet); s.top marks it.
// Full sheets still fill from the origin. opts.offcutTop false keeps the old bottom-up fill (groups locked before then).
export const OFFCUT_FROM_TOP = true;
// The router's vacuum table: 5 zones stacked along Y over a 4' x 8' sheet (Matt, 2026-12-06), zone 1 at the origin.
export const ZONES = { count: 5, length: 96 };
// Zones a router sheet needs, counted from the origin: the highest part edge decides.
export function zonesUsed(sheet) {
  const top = Math.max(0, ...sheet.placed.map((c) => c.y + c.h));
  return Math.min(ZONES.count, Math.max(1, Math.ceil(top / (ZONES.length / ZONES.count) - 1e-9)));
}
// opts.offcuts: inventory pieces of this material, [{ id, xIn, yIn, grain }] (long side on Y; grain 'x' when the
//   face grain runs across the piece). They come before full sheets, smallest first, and are kept only if a part fits.
// opts.keep(w, h): true when a leftover piece that size is worth keeping. With it, each sheet gets square-off cuts
//   (TRIM) after the parts: one full-width cut above the parts, plus at most one side piece.
// opts.bit: the router bit diameter, so kept pieces are measured inside the cut.
// opts.keepWhole: { area, side }: the rest of the sheet is kept whole when it is more than `area` square inches and
//   a `side` x `side` square fits in it (Matt, 2026-12-06: 2 sq ft and 12"). Then the sheet gets no square-off cuts and no blanks: the remnant goes back as one
//   shaped offcut, its outline stepping around the cut parts (s.remnant = { outline, area, label, piece }).
// opts.fit(o) (the laser): the part of an inventory piece that goes on the machine, laid as it sits there
//   ({ W, H, cutouts, outline, grainX, ... }, offcuts.js laserFit); it is kept on the sheet as s.fit.
// opts.fresh: extra properties for each full sheet (the laser: { grainX }).
// opts.landscape: sheets wider than long can be kept whole too (the laser bed); opts.trimExt: how far trim lines run
//   past the sheet edge (1/4" on the router; 0 on the laser, whose sheet edge can be the edge of its bed).
// Shaped offcuts carry cutouts, [[x, y, w, h], ...] inches: the parts of their bounding box that are gone. They are
//   stored turned to start at 0,0 (offcuts.js orientPiece), so the cutouts are usually at the top (the far end), and the
//   parts fill the full-width end at 0,0 first, like on a full sheet.
export function layout(parts, W, H, spacing, margin = 0.5, fill = FILL, opts = {}) {
  const copies = [];
  for (const p of parts) for (let c = 0; c < p.qty; c++) copies.push({ part: p, copy: c + 1, sp: Math.max(spacing, p.gap || 0) });
  copies.sort((a, b) => b.part.w * b.part.h - a.part.w * a.part.h || Math.max(b.part.w, b.part.h) - Math.max(a.part.w, a.part.h));
  // Each part carries half its spacing on every side, so two parts end up a full spacing apart and a part with
  // the usual spacing sits exactly `margin` from the sheet edge.
  const inset = Math.max(0, margin - spacing / 2);
  const sheets = [], warnings = [];
  const addSheet = (sw, sh, extra = {}) => { const s = { W: sw, H: sh, placed: [], free: [{ x: inset, y: inset, w: sw - 2 * inset, h: sh - 2 * inset }], ...extra }; sheets.push(s); return s; };
  for (const b of offcutSheets(margin, opts)) {
    const s = addSheet(b.W, b.H, b);
    // A cut edge is held off like the sheet edge: parts sit `margin` from it.
    for (const [x, y, w, h] of s.cutouts) split(s, { x: x - inset, y: y - inset, w: w + 2 * inset, h: h + 2 * inset });
  }
  const best = (s, c) => bestSpot(s, c, fill);
  for (const c of copies) {
    let s = null, pick = null;
    for (const sh of sheets) { if (sh.alone) continue; pick = best(sh, c); if (pick) { s = sh; break; } }
    if (!pick) { s = addSheet(W, H, opts.fresh); pick = best(s, c); }
    if (!pick) {
      // Too big to fit with a margin: if it fits the bare sheet, it gets a sheet of its own at the origin.
      s.free = [];
      const msg = putAlone(s, c, W, H);
      if (!warnings.includes(msg)) warnings.push(msg);
      continue;
    }
    s.placed.push({ part: c.part, copy: c.copy, rot: pick.rot, w: pick.w, h: pick.h, sp: c.sp, x: pick.r.x + c.sp / 2, y: pick.r.y + c.sp / 2 });
    split(s, pick.r);
  }
  for (const s of sheets) delete s.free;
  const used = sheets.filter((s) => s.placed.length);
  for (const s of used) finishSheet(s, opts, inset, spacing);
  for (const s of used) if (s.top) flipSheet(s);
  return { sheets: used, W, H, spacing, warnings };
}
// The offcuts to nest on, smallest first, as empty sheets laid the way they're worked (upside down when filled from the top).
function offcutSheets(margin, opts) {
  return (opts.offcuts || []).filter((o) => o.xIn > 2 * margin && o.yIn > 2 * margin).slice().sort((a, b) => offcutArea(a) - offcutArea(b)).map((o) => {
    const f = opts.fit ? opts.fit(o) : null;
    const cut = f ? f.cutouts : Array.isArray(o.cutouts) ? o.cutouts : [];
    const s = f ? { W: f.W, H: f.H, offcut: o.id, grainX: f.grainX, cutouts: cut, outline: cut.length ? f.outline : null, fit: f }
      : { W: Math.min(o.xIn, o.yIn), H: Math.max(o.xIn, o.yIn), offcut: o.id, grainX: o.grain === 'x', cutouts: cut, outline: cut.length ? o.outline : null };
    if (opts.offcutTop ?? OFFCUT_FROM_TOP) { s.top = true; flipSheet(s); }
    return s;
  });
}
// A part too big to nest: on a bare sheet by itself. Returns what to tell the shop.
function putAlone(s, c, W, H) {
  const rot = !(c.part.w <= W + 1e-9 && c.part.h <= H + 1e-9);
  const w = rot ? c.part.h : c.part.w, h = rot ? c.part.w : c.part.h;
  s.alone = true;
  s.placed.push({ part: c.part, copy: c.copy, rot, turn: rot ? 1 : 0, w, h, sp: c.sp, x: Math.max(0, (W - w) / 2), y: Math.max(0, (H - h) / 2) });
  return w <= W + 1e-9 && h <= H + 1e-9 ? `${c.part.label} (${round(c.part.w)}" x ${round(c.part.h)}") leaves no margin on a ${W}" x ${H}" sheet: it gets a sheet to itself. Trim it from the full sheet.` : `${c.part.label} (${round(c.part.w)}" x ${round(c.part.h)}") is bigger than a ${W}" x ${H}" sheet. Cut it from bigger stock or quote it separately.`;
}

// ---------- nesting by shape (Matt, 2026-12-24) ----------
// What VCarve's nesting does, so the shop doesn't have to nest again: parts fit together by their true outlines, `spacing`
// apart, turned by quarter turns unless their grain matters (part.grain: long side with the grain). Many layouts are
// tried and the cheapest is kept: the fewest new sheets first, because offcuts are used up before new material, then the
// lowest total, in square feet, of the material used (what goes on the machine less what comes back), NEST.load for each
// sheet to load, NEST.piece for each offcut left on the rack, and NEST.corner for each corner of a leftover's edge. A shaped
// leftover counts for the average of its area and its biggest rectangle, so a clean edge beats deep notches. A big
// leftover is worth more by the foot than a small one (NEST.big), so one sheet is filled before the next is started, and
// small offcuts are used up before big ones are broken into.
// parts and opts are as for layout() (gap isn't used). It gives the same answer every time for the same parts and offcuts.
// opts.effort: how much searching to do (NEST.effort: a second or two for a usual batch).
// lay.plan is the layout as plain data, for a lock or the cache: [{ o: offcut id or null, alone, p: [[label, copy, turn, x, y]] }],
// measured the way each sheet is worked. fromPlan() makes the same sheets from it.
export const NEST = { v: 2, cell: 1 / 16, load: 1.5, piece: 2, corner: 0.06, big: 0.02, effort: 4e8 };
export function nest(parts, W, H, spacing, margin = 0.5, opts = {}) {
  const effort = opts.effort || NEST.effort, copies = [];
  parts.forEach((p, k) => { for (let c = 0; c < p.qty; c++) copies.push({ k, copy: c + 1 }); });
  const turns = (p) => (s) => (!p.grain ? [0, 1, 2, 3] : (p.w > p.h) === !!s.grainX ? [0, 2] : [1, 3]);
  const fresh = { W, H, cutouts: [], ...(opts.fresh || {}) }, offs = offcutSheets(margin, opts);
  const fits = (p, s) => turns(p)(s).some((t) => (t % 2 ? p.h : p.w) <= s.W - 2 * margin + 1e-9 && (t % 2 ? p.w : p.h) <= s.H - 2 * margin + 1e-9);
  const alone = copies.filter((c) => !fits(parts[c.k], fresh)), todo = copies.filter((c) => fits(parts[c.k], fresh));
  const finish = (used) => { const inset = Math.max(0, margin - spacing / 2); for (const s of used) finishSheet(s, opts, inset, spacing); return used; };
  const area = (p) => p.w * p.h, total = todo.reduce((t, c) => t + area(parts[c.k]), 0);
  let best = null;
  if (todo.length) {
    const nf = Math.min(todo.length, Math.ceil((2.5 * total) / ((W - 2 * margin) * (H - 2 * margin))) + 1);
    // A 1/16" grid for the usual batch. A very big one gets a coarser grid, so its tables (a bit per grid spot, for every
    // part, turn and sheet) stay small enough for a Worker.
    const ways = [...new Set(todo.map((c) => c.k))].reduce((t, k) => t + (parts[k].grain ? 2 : 4) * (parts[k].qty > 1 ? 2 : 1), 0), inches = offs.reduce((t, s) => t + s.W * s.H, 0) + nf * W * H;
    let cell = NEST.cell;
    while ((ways * inches) / (cell * cell) / 8 > 48e6 && cell < 0.5) cell *= 2;
    const table = new Table(parts.map((p) => ({ rings: ringsOf(p), w: p.w, h: p.h, turns: turns(p) })), [...offs, ...Array(nf).fill(fresh)].map((s) => ({ ...s, over: !!s.top })), { margin, spacing, cell });
    const full = Array.from({ length: nf }, (_, i) => offs.length + i);
    const attempt = (order, use, lean = 1) => {
      const r = table.run(order, [...use, ...full], lean);
      if (r.left.length) return null;
      const used = r.sheets.map((list, i) => (list.length ? { ...(offs[i] || fresh), placed: list.map((q) => ({ part: parts[q.c.of ?? q.c.k], copy: q.n ? q.c.other : q.c.copy, turn: q.turn, rot: q.turn % 2 === 1, w: q.w, h: q.h, sp: spacing, x: r6(q.x), y: r6(q.y) })) } : null)).filter(Boolean);
      return { order, use, lean, used: finish(used), cost: costOf(used) };
    };
    const keep = (t) => { if (t && (!best || t.cost < best.cost - 1e-6)) { best = t; return true; } return false; };
    // Parts that nest well with a copy of themselves can go down two at a time: { k: the pair, of: the part, copy, other }.
    const paired = new Map();
    for (const k of new Set(todo.map((c) => c.k))) if (parts[k].qty > 1) { const p = table.pairOf(k); if (p) { paired.set(k, table.shapes.length); table.shapes.push(p); } }
    const couple = (list) => {
      const out = [], one = new Map();
      for (const c of list) {
        if (!paired.has(c.k)) out.push(c);
        else if (one.has(c.k)) { const i = one.get(c.k); out[i] = { k: paired.get(c.k), of: c.k, copy: out[i].copy, other: c.copy }; one.delete(c.k); } else { one.set(c.k, out.length); out.push(c); }
      }
      return out;
    };
    // First tries: biggest first by a few measures, on every offcut (smallest first), and starting from each offcut that
    // could hold it all; with pairs and without; by lowest top edge and by lowest spot.
    const box = (c) => table.shapes[c.k];
    const sorted = (list, f) => list.slice().sort((a, b) => f(box(b)) - f(box(a)) || area(box(b)) - area(box(a)) || a.k - b.k || a.copy - b.copy);
    const by = [area, (p) => Math.max(p.w, p.h), (p) => Math.min(p.w, p.h), (p) => p.w + p.h];
    const lists = paired.size ? [couple(todo), todo] : [todo];
    const all = offs.map((_, i) => i), solid = todo.reduce((t, c) => t + ringArea(parts[c.k]), 0);
    const roomy = all.filter((i) => sheetArea(offs[i]) > solid).slice(0, 8);
    const pool = [], enter = (t) => { if (!t) return; keep(t); pool.push(t); };
    for (const list of lists) for (const f of by) for (const lean of [1, 0.4]) if (table.work < effort / 3 || !best) enter(attempt(sorted(list, f), all, lean));
    for (const i of roomy) for (const list of lists) if (table.work < effort / 2) enter(attempt(sorted(list, area), [i, ...all.filter((x) => x !== i)]));
    // The plain rectangle layout too: exact sizes can beat the grid when parts are cut to fill a sheet.
    { const old = layout(parts.map((p) => ({ ...p, gap: 0, qty: fits(p, fresh) ? p.qty : 0 })), W, H, spacing, margin, undefined, opts).sheets.map((s) => (s.top ? flipSheet(s) : s)); keep({ order: sorted(todo, area), use: all, lean: 1, used: old, cost: costOf(old) }); }
    // Then shuffle, from the three best starts in turn: leave out or bring in an offcut, swap or move parts, turn one, pair
    // or part two, or change the lean, and keep what's no worse.
    pool.sort((a, b) => a.cost - b.cost);
    const starts = pool.slice(0, 3), rand = seeded(todo.length * 7919 + offs.length), begun = table.work, share = Math.max(0, effort - begun) / (starts.length + 1);
    if (!starts.length && best) starts.push(best);
    const climb = (cur, until) => {
      for (let stale = 0; table.work < until && stale < 80 + 20 * todo.length;) {
        const order = cur.order.slice(), n = order.length, a = Math.floor(rand() * n), b = Math.floor(rand() * n), roll = rand();
        let { use, lean } = cur;
        stale++;
        if (offs.length > 1 && (roll < 0.12 || n < 2)) {
          const on = [...new Set(cur.used.map((s) => offs.findIndex((o) => o.offcut === s.offcut)).filter((x) => x >= 0))], x = rand() < 0.6 && on.length ? on[Math.floor(rand() * on.length)] : Math.floor(rand() * offs.length);
          use = use.includes(x) ? use.filter((y) => y !== x) : rand() < 0.5 ? [x, ...use] : [...use, x];
        } else if (roll < 0.3) { const ways = turns(parts[order[a].of ?? order[a].k])(fresh); order[a] = { ...order[a], turn: rand() < 0.3 ? undefined : ways[Math.floor(rand() * ways.length)] }; }
        else if (roll < 0.36) lean = [1, 0.7, 0.4, 0.2][Math.floor(rand() * 4)];
        else if (roll < 0.46 && paired.size) {
          const c = order[a];
          if (c.of !== undefined) order.splice(a, 1, { k: c.of, copy: c.copy }, { k: c.of, copy: c.other });
          else { const j = paired.has(c.k) ? order.findIndex((q, i) => i !== a && q.k === c.k) : -1; if (j < 0) continue; const q = order[j]; order[a] = { k: paired.get(c.k), of: c.k, copy: c.copy, other: q.copy }; order.splice(j, 1); }
        } else if (roll < 0.75) { if (order[a].k === order[b].k && order[a].turn === order[b].turn) continue; [order[a], order[b]] = [order[b], order[a]]; } else order.splice(b, 0, order.splice(a, 1)[0]);
        const t = attempt(order, use, lean);
        if (t && t.cost <= cur.cost + 1e-6) { if (t.cost < cur.cost - 1e-6) stale = 0; cur = t; keep(t); }
      }
      return cur;
    };
    const ends = starts.map((t, i) => climb(t, begun + share * (i + 1)));
    if (ends.length) climb(ends.reduce((m, t) => (t.cost < m.cost ? t : m)), effort);
  }
  const plan = (best ? best.used : []).map((s) => ({ o: s.offcut || null, p: s.placed.map((c) => [c.part.label, c.copy, c.turn ?? (c.rot ? 1 : 0), r6(c.x), r6(c.y)]) }));
  for (const c of alone) plan.push({ o: null, alone: true, p: [[parts[c.k].label, c.copy, 0, 0, 0]] });
  // Made from the plan, so a saved plan gives the same sheets to the last digit.
  return fromPlan(plan, parts, W, H, spacing, margin, opts);
}
export function fromPlan(plan, parts, W, H, spacing, margin = 0.5, opts = {}) {
  const offs = offcutSheets(margin, opts), byLabel = new Map(parts.map((p) => [p.label, p])), warnings = [], inset = Math.max(0, margin - spacing / 2);
  const sheets = plan.map((x) => {
    const s = { ...(x.o ? offs.find((o) => o.offcut === x.o) || { W, H, offcut: x.o, cutouts: [] } : { W, H, cutouts: [], ...(opts.fresh || {}) }), placed: [] };
    for (const [label, copy, turn, px, py] of x.p) {
      const part = byLabel.get(label);
      if (!part) continue;
      if (x.alone) { const msg = putAlone(s, { part, copy, sp: spacing }, W, H); if (!warnings.includes(msg)) warnings.push(msg); continue; }
      s.placed.push({ part, copy, turn, rot: turn % 2 === 1, w: turn % 2 ? part.h : part.w, h: turn % 2 ? part.w : part.h, sp: spacing, x: px, y: py });
    }
    if (s.placed.length) finishSheet(s, opts, inset, spacing);
    return s;
  }).filter((s) => s.placed.length);
  for (const s of sheets) if (s.top) flipSheet(s);
  return { sheets, W, H, spacing, warnings, plan, shapes: true };
}
const r6 = (n) => Math.round(n * 1e6) / 1e6;
const sheetArea = (s) => s.W * s.H - (s.cutouts || []).reduce((t, c) => t + c[2] * c[3], 0);
// The outlines a part is nested by: its outside cuts, the strips cleared beside its bevels, any loose lines, or its box when it has neither.
function ringsOf(p) {
  const out = p.contours.filter((c) => (c.closed ? c.layer === 'CUT_OUTSIDE' || c.clear : true) && c.pts.length > 1);
  return out.some((c) => c.closed) ? out : [{ closed: true, pts: [[0, 0], [p.w, 0], [p.w, p.h], [0, p.h]] }];
}
const ringArea = (p) => { const a = ringsOf(p).filter((c) => c.closed).map((c) => Math.abs(c.pts.reduce((t, q, i) => { const r = c.pts[(i + 1) % c.pts.length]; return t + q[0] * r[1] - r[0] * q[1]; }, 0)) / 2); return Math.min(p.w * p.h, a.reduce((t, x) => t + x, 0)); };
function costOf(sheets) {
  let cost = 0;
  for (const s of sheets) {
    const back = s.remnant ? [(s.remnant.area + s.remnant.clear) / 2] : [...(s.keep || []).map((k) => k.w * k.h), ...(s.blanks || []).map((b) => b.size * b.size)];
    const worth = (a) => a / 144 + NEST.big * (a / 144) ** 2;
    cost += (s.offcut ? 0 : 1000) + worth(sheetArea(s)) - back.reduce((t, x) => t + worth(x), 0) + NEST.load + NEST.piece * (back.length - (s.offcut ? 1 : 0));
    cost += NEST.corner * (s.remnant ? s.remnant.outline.length : 4 * back.length) + 1e-4 * Math.max(...s.placed.map((c) => c.y + c.h));
  }
  return cost;
}
// A repeatable run of numbers from 0 to 1, so the same batch always gets the same layout.
function seeded(a) { return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

// Turn a sheet's layout upside down (y -> H - y), in place but with new arrays and objects, so nothing it shared is
// changed. Doing it twice gives back what it was. Parts aren't mirrored: only where their boxes sit.
export function flipSheet(s) {
  const H = s.H, fy = (y) => r4(H - y), pts = (a, h = H) => a.map(([x, y]) => [x, r4(h - y)]);
  const ring = (a, h) => pts(a, h).reverse();   // a closed outline keeps its winding
  const box = (c) => ({ ...c, y: r4(H - c.y - c.h) });
  if (s.placed) s.placed = s.placed.map(box);
  if (s.recut) s.recut = s.recut.map(box);
  if (s.cutouts) s.cutouts = s.cutouts.map(([x, y, w, h]) => [x, r4(H - y - h), w, h]);
  if (s.outline) s.outline = ring(s.outline);
  if (s.trims) s.trims = s.trims.map((t) => pts(t));
  if (s.keep) s.keep = s.keep.map(box);
  if (s.blanks) s.blanks = s.blanks.map((b) => ({ ...b, y: r4(H - b.y - b.size) }));
  if (s.remnant) {
    const r = s.remnant, p = r.piece;
    s.remnant = { ...r, outline: ring(r.outline), trims: r.trims.map((t) => pts(t)), label: { ...r.label, y: fy(r.label.y) },
      piece: { ...p, outline: ring(p.outline, p.h), cutouts: (p.cutouts || []).map(([x, y, w, h]) => [x, r4(p.h - y - h), w, h]) } };
  }
  return s;
}
const r4 = (n) => Math.round(n * 1e4) / 1e4;
// The lowest free spot for a copy (rows along X, then up Y; or the other way with fill 'x'), turned if that fits better.
function bestSpot(s, c, fill = FILL) {
  let pick = null;
  for (const f of s.free) for (const rot of [false, true]) {
    const w = rot ? c.part.h : c.part.w, h = rot ? c.part.w : c.part.h;
    // Long plywood parts keep the face grain along their length (Matt, 2026-12-06): along Y on a sheet,
    // along X on an offcut that was turned to stand long side on Y.
    if (c.part.grain && (s.grainX ? h > w + 1e-9 : w > h + 1e-9)) continue;
    const fw = w + c.sp, fh = h + c.sp;
    if (fw > f.w + 1e-9 || fh > f.h + 1e-9) continue;
    const score = fill === 'x' ? [f.x + fw, f.y] : [f.y + fh, f.x];
    if (!pick || score[0] < pick.score[0] - 1e-9 || (Math.abs(score[0] - pick.score[0]) < 1e-9 && score[1] < pick.score[1])) pick = { score, rot, w, h, r: { x: f.x, y: f.y, w: fw, h: fh } };
  }
  return pick;
}
// What's left of a used sheet: kept whole, or square-off cuts and blanks. Parts placed by a recut count too.
function finishSheet(s, opts, inset, spacing) {
  const t = s.recut && s.recut.length ? { ...s, placed: [...s.placed, ...s.recut] } : s;
  const ext = opts.trimExt ?? 0.25;
  s.remnant = opts.keepWhole && !s.alone && (s.W <= s.H + 1e-9 || opts.landscape) ? remnant(t, opts.bit || 0, opts.keepWhole, ext) : null;
  if (s.remnant) { Object.assign(s, { trims: s.remnant.trims, keep: [], blanks: [] }); return; }
  Object.assign(s, opts.keep && !s.alone ? squareOff(t, opts.bit || 0, opts.keep, ext) : { trims: [], keep: [] });
  s.blanks = opts.blanks && !s.alone ? blanks(t, inset, spacing, opts.blanks, opts.tabGap || spacing) : [];
}

// ---------- recuts ----------
// Copies of parts that came out bad, nested into what's left of a sheet that was already cut, in the sheet's own
// position, so the leftover stays put on the table (Matt, 2026-12-13). Everything already cut is in the way: the
// parts and any earlier recuts, blanks, kept pieces and trim lines, and a shaped offcut's missing corners. A sheet that
// was kept whole is finished again with the recut parts in it: what's left gets smaller, or is squared off when it's no
// longer worth keeping whole. Changes s (s.recut gets the new copies) and returns { placed, missed, before, fresh }:
// the copies placed and the ones that didn't fit, what had been cut before this recut (trims, keep, blanks), and
// whether the sheet's new trims, kept pieces and blanks are to be cut now (true when it had been kept whole).
// An offcut that was filled from the top (s.top) takes its recuts the same way: worked upside down, then turned back.
export function recutSheet(s, parts, spacing, margin = 0.5, opts = {}) {
  if (!s.top) return recutCore(s, parts, spacing, margin, opts);
  const before = { trims: s.trims || [], keep: s.keep || [], blanks: s.blanks || [] }, n0 = (s.recut || []).length;
  flipSheet(s);
  const res = recutCore(s, parts, spacing, margin, opts);
  flipSheet(s);
  return { ...res, placed: s.recut.slice(n0), before };
}
function recutCore(s, parts, spacing, margin = 0.5, opts = {}) {
  const inset = Math.max(0, margin - spacing / 2);
  const before = { trims: s.trims || [], keep: s.keep || [], blanks: s.blanks || [] }, wasWhole = !!s.remnant;
  const copies = [];
  for (const p of parts) for (let c = 0; c < p.qty; c++) copies.push({ part: p, copy: c + 1, sp: Math.max(spacing, p.gap || 0) });
  copies.sort((a, b) => b.part.w * b.part.h - a.part.w * a.part.h || Math.max(b.part.w, b.part.h) - Math.max(a.part.w, a.part.h));
  const t = { free: s.alone ? [] : [{ x: inset, y: inset, w: s.W - 2 * inset, h: s.H - 2 * inset }], grainX: s.grainX };
  for (const [x, y, w, h] of s.cutouts || []) split(t, { x: x - inset, y: y - inset, w: w + 2 * inset, h: h + 2 * inset });
  for (const c of [...s.placed, ...(s.recut || [])]) split(t, { x: c.x - c.sp / 2, y: c.y - c.sp / 2, w: c.w + c.sp, h: c.h + c.sp });
  for (const b of before.blanks) split(t, { x: b.x - b.sp / 2, y: b.y - b.sp / 2, w: b.size + b.sp, h: b.size + b.sp });
  const g = spacing / 2 + 1;
  for (const k of before.keep) split(t, { x: k.x - g, y: k.y - g, w: k.w + 2 * g, h: k.h + 2 * g });
  const r = (opts.bit || 0) / 2 + spacing / 2;
  for (const line of before.trims) {
    const xs = line.map((q) => q[0]), ys = line.map((q) => q[1]);
    split(t, { x: Math.min(...xs) - r, y: Math.min(...ys) - r, w: Math.max(...xs) - Math.min(...xs) + 2 * r, h: Math.max(...ys) - Math.min(...ys) + 2 * r });
  }
  const placed = [], missed = [];
  for (const c of copies) {
    const pick = bestSpot(t, c, opts.fill || FILL);
    if (!pick) { missed.push(c); continue; }
    placed.push({ part: c.part, copy: c.copy, rot: pick.rot, w: pick.w, h: pick.h, sp: c.sp, x: pick.r.x + c.sp / 2, y: pick.r.y + c.sp / 2, recut: true });
    split(t, pick.r);
  }
  s.recut = [...(s.recut || []), ...placed];
  if (placed.length && wasWhole) finishSheet(s, opts, inset, spacing);
  return { placed, missed, before, fresh: wasWhole };
}
// opts.blanks: square sizes (inches, biggest first) to cut from the waste left between and around the parts, e.g.
// [12, 8, 6]. They go in the free space that isn't parts or a kept piece, bottom-left first, and are cut out like
// parts (CUT_BLANK layer). Squares under SHOP.tabsUnder get the tab gap.
function blanks(s, inset, spacing, sizes, tabGap) {
  const free = { free: [{ x: inset, y: inset, w: s.W - 2 * inset, h: s.H - 2 * inset }] };
  for (const c of s.placed) split(free, { x: c.x - c.sp / 2, y: c.y - c.sp / 2, w: c.w + c.sp, h: c.h + c.sp });
  for (const [x, y, w, h] of s.cutouts || []) split(free, { x, y, w, h });
  const g = s.placed.length ? Math.max(...s.placed.map((c) => c.sp)) / 2 : spacing / 2;
  for (const k of s.keep || []) split(free, { x: k.x - g - 1, y: k.y - g - 1, w: k.w + 2 * g + 2, h: k.h + 2 * g + 2 });
  const out = [];
  for (const size of sizes) {
    const sp = size < 8 ? Math.max(spacing, tabGap) : spacing, fw = size + sp;
    for (;;) {
      let pick = null;
      for (const f of free.free) if (fw <= f.w + 1e-9 && fw <= f.h + 1e-9 && (!pick || f.y < pick.y - 1e-9 || (Math.abs(f.y - pick.y) < 1e-9 && f.x < pick.x))) pick = f;
      if (!pick) break;
      out.push({ x: pick.x + sp / 2, y: pick.y + sp / 2, size, sp });
      split(free, { x: pick.x, y: pick.y, w: fw, h: fw });
    }
  }
  return out;
}
// Square-off cuts for one sheet (from PR 7). The cut runs down the middle of the gap above the parts; kept pieces
// are measured inside the cut (half a bit off the cut edge). Lines run ext (1/4") past the sheet edge so the piece comes free.
// One full-width cut above the parts, plus at most one side piece: right of all the parts, or right of the top row.
function squareOff(s, bit, keep, ext = 0.25) {
  // A shaped offcut's missing corners along the bottom count as parts here, so the cuts stay clear of them. Its other
  // missing corners (the stepped far end, at the top once it's turned to start at 0,0) cap the full-width piece above
  // the parts: that piece gets a second cut just under them, and there's no side piece.
  const { W, H } = s, out = { trims: [], keep: [] };
  const cut = s.cutouts || [], high = cut.filter((c) => c[1] >= 1e-6);
  const placed = [...s.placed, ...cut.filter((c) => c[1] < 1e-6).map(([x, y, w, h]) => ({ x, y, w, h, sp: 0 }))];
  const r = bit / 2;
  const g = Math.max(...placed.map((c) => c.sp)) / 2;
  const yCut = Math.max(...placed.map((c) => c.y + c.h)) + g;
  if (high.length) {
    const roof = Math.min(...high.map((c) => c[1])), piece = { x: 0, y: yCut + r, w: W, h: roof - r - yCut - r };
    if (piece.h > 0 && keep(piece.w, piece.h)) {
      out.trims.push([[-ext, yCut], [W + ext, yCut]], [[-ext, roof], [W + ext, roof]]);
      out.keep.push(Object.fromEntries(Object.entries(piece).map(([k, v]) => [k, Math.round(v * 1000) / 1000])));
    }
    return out;
  }
  if (yCut + r >= H) return out;
  const right = Math.max(...placed.map((c) => c.x + c.w)) + g;
  // The top row: parts whose top is within a gap of the highest one.
  const top = yCut - g;
  const row = placed.filter((c) => c.y + c.h > top - (c.h + 2 * g) / 2);
  const rowBottom = Math.min(...row.map((c) => c.y)) - g;
  const below = placed.filter((c) => !row.includes(c));
  const rowRight = Math.max(...row.map((c) => c.x + c.w)) + g;
  const topPiece = { x: 0, y: yCut + r, w: W, h: H - yCut - r };
  const topOk = keep(topPiece.w, topPiece.h);
  const yEnd = topOk ? yCut : H + ext, yHi = topOk ? yCut - r : H;
  const sides = [];
  if (right + r < W) sides.push({ piece: { x: right + r, y: 0, w: W - right - r, h: yHi }, lines: [[[right, -ext], [right, yEnd]]] });
  if (below.length && rowRight + r < W && rowRight < right - 1e-6 && below.every((c) => c.y + c.h + g <= rowBottom + 1e-6))
    sides.push({ piece: { x: rowRight + r, y: rowBottom + r, w: W - rowRight - r, h: yHi - rowBottom - r }, lines: [[[rowRight, rowBottom], [rowRight, yEnd]], [[rowRight, rowBottom], [W + ext, rowBottom]]] });
  const side = sides.filter((x) => x.piece.h > 0 && keep(x.piece.w, x.piece.h)).sort((a, b) => b.piece.w * b.piece.h - a.piece.w * a.piece.h)[0];
  if (topOk) { out.trims.push([[-ext, yCut], [W + ext, yCut]]); out.keep.push(topPiece); }
  if (side) { out.trims.push(...side.lines); out.keep.push(side.piece); }
  for (const k of out.keep) for (const n of ['x', 'y', 'w', 'h']) k[n] = Math.round(k[n] * 1000) / 1000;
  return out;
}
// The rest of a sheet kept whole: everything above the cut parts, stepping down around them. Each part takes the
// sheet up to one bit width past its edge (the slot); notches under 3" wide are left with the waste. On a shaped offcut
// its own missing corners stay missing. The biggest connected run of what's left is kept, cropped to its own box.
// Returns null when it is too small to keep (rule: { area, side }), else { outline (on the sheet), area, label, trims, piece }:
// piece is the shape measured from its own bottom left corner, for makeOffcut, which turns it to start at 0,0.
function remnant(s, bit, rule, ext = 0.25) {
  const { W, H } = s, cut = s.cutouts || [];
  const obs = [...s.placed.map((c) => { const o = bit || c.sp / 2; return [c.x - o, c.x + c.w + o, c.y + c.h + o]; }), ...cut.filter((c) => c[1] < 1e-6).map(([x, y, w, h]) => [x, x + w, y + h])];
  const xs = [...new Set([0, W, ...obs.flatMap(([a, b]) => [a, b]).map((x) => Math.max(0, Math.min(W, x)))])].sort((a, b) => a - b);
  let iv = [];
  for (let i = 0; i + 1 < xs.length; i++) {
    const a = xs[i], b = xs[i + 1], mid = (a + b) / 2;
    if (b - a < 1e-6) continue;
    iv.push({ a, b, h: Math.max(0, ...obs.filter((o) => o[0] < mid && o[1] > mid).map((o) => Math.min(H, o[2]))) });
  }
  for (let changed = true; changed;) {
    changed = false;
    iv.forEach((v, i) => {
      const nb = [iv[i - 1], iv[i + 1]].filter(Boolean).map((n) => n.h);
      if (v.b - v.a < 3 && nb.length && nb.every((h) => h > v.h + 1e-9)) { v.h = Math.min(...nb); changed = true; }
    });
    iv = iv.reduce((m, v) => { const l = m[m.length - 1]; if (l && Math.abs(l.h - v.h) < 1e-9) l.b = v.b; else m.push({ ...v }); return m; }, []);
  }
  // What's left, and its widest-open section (for the label): the biggest rectangle that a side x side square fits in.
  const rest = (steps) => {
    const gone = [...steps.filter((v) => v.h > 0).map((v) => [v.a, 0, v.b - v.a, v.h]), ...cut.filter((c) => c[1] >= 1e-6)];
    const p = gridPiece(shapeGrid(W, H, gone));
    if (!p || p.area <= rule.area + 1e-9) return null;
    p.best = p.rects.filter((q) => Math.min(q.w, q.h) >= rule.side - 1e-9).sort((a, b) => b.w * b.h - a.w * a.h)[0];
    return p.best ? p : null;
  };
  // No real corner at 0,0 whichever way it's turned (a shaped offcut used again: its old missing corner at the top,
  // the new parts at the bottom).
  const cornerless = (p) => cornerGone(orientPiece(p).cutouts);
  let p = rest(iv), trims = [];
  if (p && cornerless(p)) {
    // A strip narrower than `side` beside the parts at either end then holds the rest off 0,0. One short trim line
    // just above the parts next to it cuts it off, so the rest starts with a real corner at 0,0 (Matt, 2026-12-13).
    const ends = [...new Set([0, iv.length - 1])].filter((i) => { const n = iv[i ? i - 1 : 1]; return n && iv[i].b - iv[i].a < rule.side - 1e-9 && n.h > iv[i].h + 1e-9; });
    const steps = iv.map((v) => ({ ...v })), lines = [];
    for (const i of ends) {
      const y = iv[i ? i - 1 : 1].h;
      steps[i].h = y;
      lines.push(i ? [[iv[i].a, y], [W + ext, y]] : [[-ext, y], [iv[i].b, y]]);
    }
    const q = ends.length ? rest(steps) : null;
    if (q && !cornerless(q)) { p = q; trims = lines; }
  }
  if (!p) return null;
  const r3 = (n) => Math.round(n * 1000) / 1000, best = p.best;
  return {
    outline: p.outline.map(([x, y]) => [r3(x + p.x), r3(y + p.y)]), area: p.area, trims,
    label: { x: p.x + best.x + best.w / 2, y: p.y + best.y + best.h / 2, size: Math.min(best.w, best.h) }, clear: best.w * best.h,
    piece: { w: p.w, h: p.h, outline: p.outline, cutouts: p.cutouts },
  };
}
// Usable area of an inventory offcut (its box less any cutouts), square inches.
export const offcutArea = (o) => o.xIn * o.yIn - (Array.isArray(o.cutouts) ? o.cutouts.reduce((t, c) => t + c[2] * c[3], 0) : 0);
const round = (n) => Math.round(n * 100) / 100;
// MaxRects: cut the used rectangle out of every free rectangle it overlaps, then drop free rectangles
// that sit entirely inside another.
function split(s, r) {
  const out = [];
  for (const f of s.free) {
    if (r.x >= f.x + f.w - 1e-9 || r.x + r.w <= f.x + 1e-9 || r.y >= f.y + f.h - 1e-9 || r.y + r.h <= f.y + 1e-9) { out.push(f); continue; }
    if (r.x > f.x) out.push({ x: f.x, y: f.y, w: r.x - f.x, h: f.h });
    if (r.x + r.w < f.x + f.w) out.push({ x: r.x + r.w, y: f.y, w: f.x + f.w - r.x - r.w, h: f.h });
    if (r.y > f.y) out.push({ x: f.x, y: f.y, w: f.w, h: r.y - f.y });
    if (r.y + r.h < f.y + f.h) out.push({ x: f.x, y: r.y + r.h, w: f.w, h: f.y + f.h - r.y - r.h });
  }
  const ok = out.filter((a) => a.w > 0.05 && a.h > 0.05);
  s.free = ok.filter((a, i) => !ok.some((b, j) => j !== i && b.x <= a.x + 1e-9 && b.y <= a.y + 1e-9 && b.x + b.w >= a.x + a.w - 1e-9 && b.y + b.h >= a.y + a.h - 1e-9
    && (j < i || b.w * b.h > a.w * a.h + 1e-9)));
}
// One sign centered on the blank it's bought on (ColorCore, ColorBoard), for its own DXF. blank: '12x24'; the blank lies the way the sign reads.
export function onBlank(g, blank, label, qty = 1) {
  const [a, b] = String(blank).split('x').map(Number).sort((x, y) => x - y), [W, H] = g.w > g.h ? [b, a] : [a, b];
  const part = { label, w: g.w, h: g.h, contours: g.contours };
  return { W, H, spacing: 0, warnings: [], sheets: [{ title: `blank ${mmText(W, 0)} x ${mmText(H, 0)} mm${qty > 1 ? `, cut ${qty}` : ''}`, placed: [{ part, x: (W - g.w) / 2, y: (H - g.h) / 2, w: g.w, h: g.h, turn: 0 }] }] };
}
export function place(pt, c) {
  // c.turn quarter turns counterclockwise inside the part's box (c.rot: one), then to its spot on the sheet
  const { w, h } = c.part, [x, y] = pt, t = c.turn ?? (c.rot ? 1 : 0);
  const [px, py] = t === 1 ? [h - y, x] : t === 2 ? [w - x, h - y] : t === 3 ? [y, w - x] : pt;
  return [c.x + px, c.y + py];
}

// ---------- DXF (R12, mm) ----------
// VCarve and LightBurn read R12 text as Windows-1252, so labels and notes are kept to plain ASCII.
const ascii = (s) => String(s).replace(/[\r\n]/g, ' ').replace(/[″“”]/g, '"').replace(/[′‘’]/g, "'").replace(/[   ]/g, ' ').replace(/[·•]/g, '-').replace(/[–—]/g, '-').replace(/×/g, 'x').replace(/[^\x20-\x7e]/g, '');
// sheet: a sheet number (from 1) for one sheet on its own at the origin, ready to import as one VCarve job;
// leave it out for every sheet side by side. notes: lines written beside the sheet on the NOTES layer.
// Drawings are read as short straight segments (arcPoints in drawing.js: 64 to a full circle), which leaves flats you can feel on
// a big radius (Matt, 2026-12-27: a 5" corner). Runs that lie on one circle go into the DXF as true arcs: [x, y, bulge], the bulge
// being for the segment that starts there. Every point of the run has to be on the arc to 0.0005", or it stays as drawn. Turns over
// 6 degrees are left alone (real polygons).
const ARC_FIT = { turn: Math.PI / 30, off: 5e-4, min: 3 };
export function withArcs(pts, closed) {
  const P = closed && pts.length > 1 ? [...pts, pts[0]] : pts, out = [];
  const seg = (i) => Math.hypot(P[i + 1][0] - P[i][0], P[i + 1][1] - P[i][1]);
  const turn = (i) => { const [a, b, c] = [P[i], P[i + 1], P[i + 2]], ux = b[0] - a[0], uy = b[1] - a[1], vx = c[0] - b[0], vy = c[1] - b[1]; return Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy); };
  // The bulge of the arc through points i to j, or 0 when they aren't on one.
  const fit = (i, j) => {
    let sum = 0; for (let k = i; k <= j - 2; k++) sum += turn(k);
    const th = (sum * (j - i)) / (j - i - 1), [ax, ay] = P[i], [bx, by] = P[j], dx = bx - ax, dy = by - ay, ch = Math.hypot(dx, dy);
    if (!ch || Math.abs(th) > Math.PI + 1e-3) return 0;
    const r = ch / (2 * Math.sin(th / 2)), h = r * Math.cos(th / 2), cx = (ax + bx) / 2 - (dy / ch) * h, cy = (ay + by) / 2 + (dx / ch) * h;
    for (let k = i + 1; k < j; k++) if (Math.abs(Math.hypot(P[k][0] - cx, P[k][1] - cy) - Math.abs(r)) > ARC_FIT.off) return 0;
    return Math.tan(th / 4);
  };
  let i = 0;
  while (i < P.length - 1) {
    let j = i + 1, b = 0;
    if (i + ARC_FIT.min < P.length) {
      const t = turn(i), L = seg(i), tolL = Math.max(2e-4, L * 0.01), tolT = Math.max(1e-3, Math.abs(t) * 0.02);
      if (Math.abs(t) > 1e-3 && Math.abs(t) <= ARC_FIT.turn) {
        while (j + 1 < P.length && Math.abs(seg(j) - L) <= tolL && Math.abs(turn(j - 1) - t) <= tolT && Math.abs(t) * (j + 1 - i) <= Math.PI + 1e-3) j++;
        while (j - i >= ARC_FIT.min && !(b = fit(i, j))) j--;
      }
    }
    if (!b) j = i + 1;
    out.push([...P[i], b]);
    i = j;
  }
  if (!closed && P.length) out.push([...P[P.length - 1], 0]);
  return out;
}
export function toDxf(lay, title, notes = [], sheet = 0) {
  const out = [];
  const e = (...kv) => { for (let i = 0; i < kv.length; i += 2) out.push(String(kv[i]), String(kv[i + 1])); };
  const f = (n) => (Math.round(n * MM * 10000) / 10000).toString();   // inches in, mm out
  const which = sheet ? [[lay.sheets[sheet - 1], sheet - 1]].filter(([s]) => s) : lay.sheets.map((s, i) => [s, i]);
  const used = new Set(['LABELS', 'NOTES']);
  for (const [s] of which) {
    used.add(sheetLayer(s));
    if (s.trims && s.trims.length) used.add('TRIM');
    if ((s.keep && s.keep.length) || s.remnant) used.add('OFFCUT_NEW');
    if (s.blanks && s.blanks.length) used.add('CUT_BLANK');
    if ((s.done && s.done.length) || (s.doneRects && s.doneRects.length) || (s.doneLines && s.doneLines.length)) used.add('DONE_NOCUT');
    for (const c of s.placed) for (const k of c.part.contours) used.add(k.layer);
  }
  const maxH = Math.max(...which.map(([s]) => s.H || lay.H));
  e(0, 'SECTION', 2, 'HEADER', 9, '$ACADVER', 1, 'AC1009', 9, '$INSUNITS', 70, 4, 9, '$MEASUREMENT', 70, 1, 9, '$EXTMIN', 10, 0, 20, 0, 30, 0, 9, '$EXTMAX', 10, f(which.length === 1 ? (which[0][0].W || lay.W) : lay.W), 20, f(maxH), 30, 0, 0, 'ENDSEC');
  e(0, 'SECTION', 2, 'TABLES', 0, 'TABLE', 2, 'LAYER', 70, used.size);
  for (const name of used) e(0, 'LAYER', 2, name, 70, 0, 62, layerColor(name), 6, 'CONTINUOUS');
  e(0, 'ENDTAB', 0, 'ENDSEC', 0, 'SECTION', 2, 'ENTITIES');
  const poly = (pts, closed, layer) => {
    e(0, 'POLYLINE', 8, layer, 62, layerColor(layer), 66, 1, 70, closed ? 1 : 0, 10, 0, 20, 0, 30, 0);
    for (const [x, y, b] of withArcs(pts, closed)) e(0, 'VERTEX', 8, layer, 10, f(x), 20, f(y), 30, 0, ...(b ? [42, b.toFixed(8)] : []));
    e(0, 'SEQEND', 8, layer);
  };
  const text = (layer, x, y, hgt, s, center = true) => center
    ? e(0, 'TEXT', 8, layer, 62, layerColor(layer), 10, f(x), 20, f(y), 30, 0, 40, f(hgt), 1, ascii(s), 72, 1, 73, 2, 11, f(x), 21, f(y), 31, 0)
    : e(0, 'TEXT', 8, layer, 62, layerColor(layer), 10, f(x), 20, f(y), 30, 0, 40, f(hgt), 1, ascii(s));
  let ox = 0;
  which.forEach(([s, si]) => {
    const W = s.W || lay.W, H = s.H || lay.H;
    poly(s.outline ? s.outline.map(([x, y]) => [ox + x, y]) : [[ox, 0], [ox + W, 0], [ox + W, H], [ox, H]], true, sheetLayer(s));
    if (s.remnant) {
      const r = s.remnant;
      poly(r.outline.map(([x, y]) => [ox + x, y]), true, 'OFFCUT_NEW');
      const L = r.label, th = Math.min(1, L.size / 28);
      text('OFFCUT_NEW', ox + L.x, L.y, th, (s.trims || []).length ? 'keep the rest whole (cut the short TRIM line)' : 'keep the rest of the sheet whole (no trim)');
      text('OFFCUT_NEW', ox + L.x, L.y - 1.6 * th, th * 0.6, `${(r.area * MM * MM / 1e6).toFixed(2)} sq m, label it after Mark all cut`);
    }
    text('NOTES', ox + W / 2, H + 1, Math.min(1, W / 40), `${title} - ${s.title || `sheet ${si + 1} of ${lay.sheets.length}`}${s.offcut ? ` (offcut ${s.offcut})` : ''}`);
    for (const b of s.blanks || []) {
      poly([[ox + b.x, b.y], [ox + b.x + b.size, b.y], [ox + b.x + b.size, b.y + b.size], [ox + b.x, b.y + b.size]], true, 'CUT_BLANK');
      text('LABELS', ox + b.x + b.size / 2, b.y + b.size / 2, Math.min(0.5, b.size / 12), `blank ${mmText(b.size, 0)} x ${mmText(b.size, 0)} mm`);
    }
    // A recut sheet: what was already cut, for reference only.
    for (const c of s.done || []) for (const k of c.part.contours) poly(k.pts.map((p) => { const [x, y] = place(p, c); return [ox + x, y]; }), k.closed, 'DONE_NOCUT');
    for (const q of s.doneRects || []) poly([[ox + q.x, q.y], [ox + q.x + q.w, q.y], [ox + q.x + q.w, q.y + q.h], [ox + q.x, q.y + q.h]], true, 'DONE_NOCUT');
    for (const t of s.doneLines || []) poly(t.map(([x, y]) => [ox + x, y]), false, 'DONE_NOCUT');
    for (const t of s.trims || []) poly(t.map(([x, y]) => [ox + x, y]), false, 'TRIM');
    for (const k of s.keep || []) {
      poly([[ox + k.x, k.y], [ox + k.x + k.w, k.y], [ox + k.x + k.w, k.y + k.h], [ox + k.x, k.y + k.h]], true, 'OFFCUT_NEW');
      text('OFFCUT_NEW', ox + k.x + k.w / 2, k.y + k.h / 2, Math.min(1, k.h / 4), `keep ${Math.floor(k.w * MM + 1e-6)} x ${Math.floor(k.h * MM + 1e-6)} mm`);
    }
    for (const c of s.placed) {
      for (const k of c.part.contours) poly(k.pts.map((p) => { const [x, y] = place(p, c); return [ox + x, y]; }), k.closed, k.layer);
      const [lx, ly] = c.turn === undefined ? [c.x + c.w / 2, c.y + c.h / 2] : labelSpot(c);
      text('LABELS', ox + lx, ly, Math.max(0.12, Math.min(0.4, Math.min(c.w, c.h) / 6)), c.part.label);
    }
    ox += W + 6;
  });
  const nx = ox - 4;
  notes.forEach((line, i) => text('NOTES', nx, maxH - 1 - i * 0.9, 0.5, line, false));
  e(0, 'ENDSEC', 0, 'EOF');
  return out.join('\r\n') + '\r\n';
}

// ---------- SVG pictures (for the order page and the batch page) ----------
const STYLE = {
  CUT_OUTSIDE: 'fill="none" stroke="#c0392b" stroke-width="1.4"',
  CUT_INSIDE: 'fill="none" stroke="#8e44ad" stroke-width="1.2"',
  ENGRAVE: 'fill="none" stroke="#1d4fd0" stroke-width="1" stroke-dasharray="4 3"',
  POCKET: 'fill="rgba(39,174,96,.28)" stroke="#27ae60" stroke-width="1"',
  VCARVE: 'fill="rgba(0,165,184,.18)" stroke="#00a5b8" stroke-width="1"',
  BEVEL: 'fill="none" stroke="#e67e22" stroke-width="3"',
};
const styleFor = (layer) => STYLE[layer] || (layer.startsWith('POCKET') ? STYLE.POCKET : layer.startsWith('VCARVE') ? STYLE.VCARVE : layer.startsWith('BEVEL') ? STYLE.BEVEL : STYLE.CUT_OUTSIDE);
const pathD = (pts, closed, tx) => 'M' + pts.map((p) => tx(p).map((n) => n.toFixed(3)).join(',')).join('L') + (closed ? 'Z' : '');

export function partSvg(g, size = 220) {
  const pad = 8, s = Math.min((size - 2 * pad) / g.w, (size - 2 * pad) / g.h);
  const W = g.w * s + 2 * pad, H = g.h * s + 2 * pad;
  const tx = ([x, y]) => [pad + x * s, H - pad - y * s];
  const byLayer = {};
  for (const c of g.contours) (byLayer[c.layer] = byLayer[c.layer] || []).push(pathD(c.pts, c.closed, tx));
  const order = Object.keys(byLayer).sort((a, b) => (a.startsWith('POCKET') ? 0 : 1) - (b.startsWith('POCKET') ? 0 : 1));
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W.toFixed(1)} ${H.toFixed(1)}" width="${W.toFixed(0)}" height="${H.toFixed(0)}">${order.map((l) => `<path d="${byLayer[l].join('')}" ${styleFor(l)} fill-rule="evenodd" vector-effect="non-scaling-stroke"/>`).join('')}</svg>`;
}

// Sheets side by side, left to right, each drawn as it sits on the machine (origin bottom left).
// All sheets share one scale, so an offcut looks as small as it is. Trim cuts are dashed yellow, kept pieces hatched gray.
// opts.pick: every part copy (and recut copy) is a tappable group, data-id "sheet:n" (n counts s.placed, then s.recut),
// for the "Anything to recut?" page. Recut copies are drawn on a green tint; a recut sheet's done parts in gray.
// Where a part's label goes on the sheet: the middle of its box, or for a shape with no material there (an L, a triangle)
// the middle of its widest stretch nearby.
export function labelSpot(c) {
  const rings = ringsOf(c.part).filter((k) => k.closed).map((k) => k.pts.map((p) => place(p, c)));
  let best = null;
  for (const f of [0.5, 0.4, 0.6, 0.3, 0.7, 0.2, 0.8]) {
    const y = c.y + c.h * f, xs = [];
    for (const r of rings) r.forEach((p, i) => { const q = r[(i + 1) % r.length]; if ((p[1] <= y) !== (q[1] <= y)) xs.push(p[0] + ((y - p[1]) * (q[0] - p[0])) / (q[1] - p[1])); });
    xs.sort((a, b) => a - b);
    for (let i = 0; i + 1 < xs.length; i += 2) if (!best || xs[i + 1] - xs[i] > best.w * 1.35) best = { w: xs[i + 1] - xs[i], at: [(xs[i] + xs[i + 1]) / 2, y] };
  }
  return best ? best.at : [c.x + c.w / 2, c.y + c.h / 2];
}
export function layoutSvg(lay, width = 900, height = 620, opts = {}) {
  const s = Math.min(width / lay.W, height / lay.H), gap = 24;
  // Each sheet's column is at least as wide as its title, so a narrow offcut's title isn't covered by the next sheet.
  const title = (sh, si) => `Sheet ${si + 1} of ${lay.sheets.length}${sh.offcut ? ` · offcut ${esc(sh.offcut)}${sh.fit && sh.fit.cut ? ', cut down' : ''}` : ''}${sh.from ? ` · blank ${sh.from.blank} of full sheet ${sh.from.sheet}` : ''}${lay.zones ? ` · zones 1–${zonesUsed(sh)}` : ''}`;
  const colW = (sh, si) => Math.max((sh.W || lay.W) * s, title(sh, si).length * 7.3);
  const total = lay.sheets.reduce((t, sh, si) => t + colW(sh, si) + gap, 0) - gap + 2;
  let out = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total.toFixed(0)} ${(lay.H * s + 24).toFixed(0)}" width="100%" style="max-width:${total.toFixed(0)}px">`;
  let ox = 1;
  lay.sheets.forEach((sh, si) => {
    const W = sh.W || lay.W, H = sh.H || lay.H, oy = 22 + (lay.H - H) * s;
    out += `<text x="${ox - 1}" y="${oy - 7}" font-family="monospace" font-size="12" fill="#545c63">${title(sh, si)}</text>`;
    const sx = (x) => (ox + x * s).toFixed(1), sy = (y) => (oy + (H - y) * s).toFixed(1);
    const polyD = (pts) => 'M' + pts.map(([x, y]) => `${sx(x)},${sy(y)}`).join('L') + 'Z';
    if (sh.outline) out += `<rect x="${ox}" y="${oy}" width="${W * s}" height="${H * s}" fill="none" stroke="#e2c98a" stroke-dasharray="3 3"/><path d="${polyD(sh.outline)}" fill="#fff7e0" stroke="#c08a12"/>`;
    else out += `<rect x="${ox}" y="${oy}" width="${W * s}" height="${H * s}" fill="${sh.offcut ? '#fff7e0' : '#f7f6f2'}" stroke="${sh.offcut ? '#c08a12' : '#9aa1a6'}"/>`;
    if (sh.remnant) {
      const r = sh.remnant;
      out += `<path d="${polyD(r.outline)}" fill="rgba(120,128,134,.18)" stroke="#545c63" stroke-width="1.2" stroke-dasharray="4 2"/>`;
      const lx = Math.max(ox + 66, +sx(r.label.x)).toFixed(1);   // on a narrow piece the words start at its left edge
      out += `<text x="${lx}" y="${sy(r.label.y)}" text-anchor="middle" font-family="monospace" font-size="11" fill="#545c63">keep the rest whole</text><text x="${lx}" y="${(+sy(r.label.y) + 14).toFixed(1)}" text-anchor="middle" font-family="monospace" font-size="10" fill="#545c63">${(r.area / 144).toFixed(1)} sq ft, shaped</text>`;
    }
    for (const k of sh.keep || []) {
      out += `<rect x="${sx(k.x)}" y="${sy(k.y + k.h)}" width="${(k.w * s).toFixed(1)}" height="${(k.h * s).toFixed(1)}" fill="rgba(120,128,134,.18)" stroke="#9aa1a6" stroke-dasharray="2 2"/>`;
      out += `<text x="${sx(k.x + k.w / 2)}" y="${sy(k.y + k.h / 2)}" text-anchor="middle" font-family="monospace" font-size="11" fill="#545c63">keep ${fmtKeep(k.w)}″ × ${fmtKeep(k.h)}″</text>`;
    }
    for (const b of sh.blanks || []) {
      out += `<rect x="${sx(b.x)}" y="${sy(b.y + b.size)}" width="${(b.size * s).toFixed(1)}" height="${(b.size * s).toFixed(1)}" fill="rgba(212,124,23,.12)" stroke="#d47c17" stroke-width="1.2"/>`;
      out += `<text x="${sx(b.x + b.size / 2)}" y="${sy(b.y + b.size / 2)}" text-anchor="middle" font-family="monospace" font-size="10" fill="#8a5a12">${b.size}″ blank</text>`;
    }
    for (const t of sh.trims || []) out += `<path d="M${t.map(([x, y]) => `${sx(Math.max(0, Math.min(W, x)))},${sy(Math.max(0, Math.min(H, y)))}`).join('L')}" fill="none" stroke="#d4a017" stroke-width="1.6" stroke-dasharray="6 3"/>`;
    for (const c of sh.done || []) {
      const tx = (p) => { const [x, y] = place(p, c); return [ox + x * s, oy + (H - y) * s]; };
      out += `<path d="${c.part.contours.map((k) => pathD(k.pts, k.closed, tx)).join('')}" fill="rgba(120,128,134,.12)" stroke="#b5bbc0" stroke-width="1" fill-rule="evenodd" vector-effect="non-scaling-stroke"/>`;
    }
    for (const q of sh.doneRects || []) out += `<rect x="${sx(q.x)}" y="${sy(q.y + q.h)}" width="${(q.w * s).toFixed(1)}" height="${(q.h * s).toFixed(1)}" fill="none" stroke="#b5bbc0" stroke-dasharray="2 2"/>`;
    [...sh.placed, ...(sh.recut || [])].forEach((c, n) => {
      const tx = (p) => { const [x, y] = place(p, c); return [ox + x * s, oy + (H - y) * s]; };
      const byLayer = {};
      for (const k of c.part.contours) (byLayer[k.layer] = byLayer[k.layer] || []).push(pathD(k.pts, k.closed, tx));
      const box = `x="${sx(c.x)}" y="${sy(c.y + c.h)}" width="${(c.w * s).toFixed(1)}" height="${(c.h * s).toFixed(1)}"`;
      if (opts.pick) out += `<g class="pk" data-id="${si}:${n}" data-label="${esc(c.part.label)}"><path class="hit" d="${ringsOf(c.part).map((k) => pathD(k.pts, true, tx)).join('')}" fill="${c.recut ? 'rgba(39,174,96,.16)' : 'rgba(0,0,0,0)'}"/>`;
      else if (c.recut) out += `<rect ${box} fill="rgba(39,174,96,.16)"/>`;
      for (const [l, ds] of Object.entries(byLayer)) out += `<path d="${ds.join('')}" ${styleFor(l)} fill-rule="evenodd" vector-effect="non-scaling-stroke"/>`;
      // The label runs along a tall, narrow part, and shrinks to fit a small one.
      const words = `${esc(c.part.label)}${c.recut ? ' R' : ''}`, up = c.h > c.w * 1.3 && c.w * s < words.length * 7.2, along = (up ? c.h : c.w) * s, over = (up ? c.w : c.h) * s;
      const fs = Math.max(4.5, Math.min(12, over / 1.6, along / (words.length * 0.62))), at = labelSpot(c), lx = ox + at[0] * s, ly = oy + (H - at[1]) * s;
      out += `<text x="${lx.toFixed(1)}" y="${(ly + fs / 3).toFixed(1)}" text-anchor="middle" font-family="monospace" font-size="${fs.toFixed(1)}" fill="#0f1316"${up ? ` transform="rotate(-90 ${lx.toFixed(1)} ${ly.toFixed(1)})"` : ''}>${words}</text>`;
      if (opts.pick) out += '</g>';
    });
    ox += colW(sh, si) + gap;
  });
  return out + '</svg>';
}
const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// Sheet size, spacing, margin, and cutting plan for a material group. The router nests on the true stock sheet (most
// stock is 4' x 8', the 12 mm poplar is 5' x 5'), 1/2" in from the edges. The laser nests on its 1000 x 800 mm bed
// (Matt, 2026-12-14), 5 mm in from the edges: W x H is the blank a full stock sheet gives (the whole bed, unless the
// stock is smaller), and cutBit is the router bit that cuts sheets and offcuts down to it.
// wide: a group of Baltic birch parts too wide for a 4' x 8' sheet, cut from 5' x 5' ones (Matt, 2026-12-26).
export function sheetFor(material, thickness, process, wide = false) {
  const mat = MATERIALS[material], th = mat.thicknesses[thickness];
  const stock = (process === 'laser' && th.laserSheet) || (wide && th.wide) || th.sheet || mat.sheet || [48, 96];   // laser: the 5x5 birch
  const plan = routerPlan({ material, thickness, kind: 'shape', holes: 'none', width: 10, height: 10 });
  if (process === 'laser') {
    const bed = LASER.bedMm.map((n) => n / 25.4), f = laserFit({ xIn: stock[0], yIn: stock[1], grain: 'y' }, bed);
    return { W: f.W, H: f.H, bed, stock, freshGrainX: f.grainX, spacing: LASER.spacing, margin: LASER.marginMm / 25.4, bit: 0, cutBit: plan.bit, laser: true };
  }
  const [W, H] = stock;
  // Room between parts: the bit plus 2 mm (Matt, 2026-12-06: 10 mm for an 8 mm bit, 8 mm for a 6 mm bit).
  return { W, H, stock, spacing: Math.round((plan.bit + 2 / 25.4) * 1000) / 1000, margin: 0.5, plan, bit: plan.bit, laser: false };
}
// Room between the parts of a group with beveled edges. At the top of the sheet a V bit is as wide as the thickness times the tangent of the bevel
// on each side of its line, so a neighbor closer than that would lose its corner. 1 mm is left over.
export function spacingFor(sh, parts, material, thickness) {
  const angle = Math.max(0, ...parts.flatMap((p) => p.contours.map((c) => (c.layer.startsWith('BEVEL_') ? +c.layer.slice(6) : 0))));
  return angle ? Math.max(sh.spacing, Math.ceil((actualThickness(material, thickness) * Math.tan((angle * Math.PI) / 180) + 1 / 25.4) * 1000) / 1000) : sh.spacing;
}
// The margin for a router group: 1/2", or 1/4" when a part only fits its sheet that way (47.5 x 95.5 on a 4' x 8', Matt 2026-12-26).
export const TIGHT_MARGIN = 0.25;
export function marginFor(sh, parts) {
  const fits = (p, m) => [[p.w, p.h], [p.h, p.w]].some(([a, b]) => a <= sh.W - 2 * m + 1e-6 && b <= sh.H - 2 * m + 1e-6);
  return !sh.laser && parts.some((p) => !fits(p, sh.margin) && fits(p, TIGHT_MARGIN)) ? TIGHT_MARGIN : sh.margin;
}
// Laser sheets that aren't offcuts come from full stock sheets, cut down on the CNC one blank at a time from the 0,0
// corner of what's left (Matt, 2026-12-14). A stock sheet gives blanks until what's left can't give a whole one; that
// rest goes back as an offcut. Marks each such sheet s.from = { sheet, blank } and returns, per stock sheet used,
// { n, blanks: [sheet indexes], rests (what goes back, laserFit rests, measured in the piece they came from), restGrainX }.
export function stockCuts(lay, sh, fitOpts = {}) {
  const out = [];
  let cur = null;
  lay.sheets.forEach((s, i) => {
    if (s.offcut) return;
    for (let tries = 0; tries < 2; tries++) {
      if (!cur) { cur = { n: out.length + 1, blanks: [], rests: [], extra: [], restGrainX: false, piece: { xIn: sh.stock[0], yIn: sh.stock[1], grain: 'y' } }; out.push(cur); }
      const f = laserFit(cur.piece, sh.bed, fitOpts);
      if (Math.abs(f.W - s.W) < 1e-3 && Math.abs(f.H - s.H) < 1e-3 && !f.cutouts.length && f.grainX === !!s.grainX) {
        s.from = { sheet: cur.n, blank: cur.blanks.length + 1 };
        cur.blanks.push(i);
        // The next blank comes from the biggest piece left; any other piece goes back as it is.
        cur.rests = [...cur.extra, ...f.rests]; cur.extra.push(...f.rests.slice(1)); cur.restGrainX = f.pieceGrainX;
        cur.piece = f.rest ? pieceOf({ w: f.rest.w, h: f.rest.h, grainX: f.pieceGrainX, shape: f.rest }) : null;
        if (!cur.piece) cur = null;
        return;
      }
      cur = null;   // what's left of this sheet can't give a whole blank: start the next one
    }
  });
  return out.map(({ piece, extra, ...c }) => c);
}
export { HOLE_LAYOUTS };
