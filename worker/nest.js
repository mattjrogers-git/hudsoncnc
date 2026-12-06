// Turns paid order items into cut files: each part's shapes sorted onto layers (outside cut, inside cut,
// pockets by depth, engraving), every copy laid out on sheets, and written as one DXF per material.
// VCarve and LightBurn both read the layers and colors, so toolpaths can be set per layer.
import { parseDrawing, measure } from '../shop/drawing.js';
import { MATERIALS, vDepth, HOLE_LAYOUTS, routerPlan, fmtFrac, holeSpots, shapePoints, LASER } from '../shop/pricing.js';

// Layer name -> DXF color (1 red, 2 yellow, 3 green, 4 cyan, 5 blue, 6 magenta, 8 gray).
export const LAYERS = { CUT_OUTSIDE: 1, CUT_INSIDE: 6, ENGRAVE: 5, VCARVE: 4, SHEET: 8, LABELS: 8, NOTES: 8 };
export const pocketLayer = (d) => `POCKET_${fmtFrac(d).replace('″', 'in').replace(/[ /]/g, (c) => (c === '/' ? '-' : '_'))}`;
const layerColor = (name) => LAYERS[name] || (name.startsWith('POCKET') ? 3 : name.startsWith('VCARVE') ? 4 : 7);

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
function fileGeometry(it, text) {
  const d = parseDrawing(text, it.fileName);
  const m = measure(d, it.units || 'auto');
  const k = m.scale, b = m.bounds, flip = d.kind === 'svg';
  const ops = it.ops || [];
  const cs = [];
  m.contours.forEach((c, i) => {
    const g = m.groupOf[i], role = m.role[i];
    const op = g >= 0 ? ops[g] : 't';
    let layer;
    if (role === 'outline' || g < 0) layer = 'CUT_OUTSIDE';
    else if (typeof op === 'number') layer = pocketLayer(op);
    else if (op === 'e' || vDepth(op)) { if (role !== 'feature') return; layer = vDepth(op) ? `VCARVE_MAX_${fmtFrac(vDepth(op)).replace('″', 'in').replace(/[ /]/g, (c) => (c === '/' ? '-' : '_'))}` : 'ENGRAVE'; }
    else layer = role === 'island' ? 'CUT_OUTSIDE' : c.closed ? 'CUT_INSIDE' : 'ENGRAVE';
    const pts = c.pts.map(([x, y]) => [(x - b.x) * k, flip ? (b.y + b.h - y) * k : (y - b.y) * k]);
    if (c.closed && pts.length > 2) { const a = pts[0], z = pts[pts.length - 1]; if (Math.hypot(a[0] - z[0], a[1] - z[1]) < 1e-6) pts.pop(); }
    cs.push({ pts, closed: c.closed, layer });
  });
  return { contours: cs, w: m.width, h: m.height };
}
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
// The router's vacuum table: 5 zones stacked along Y over a 4' x 8' sheet (Matt, 2026-12-06), zone 1 at the origin.
export const ZONES = { count: 5, length: 96 };
// Zones a router sheet needs, counted from the origin: the highest part edge decides.
export function zonesUsed(sheet) {
  const top = Math.max(0, ...sheet.placed.map((c) => c.y + c.h));
  return Math.min(ZONES.count, Math.max(1, Math.ceil(top / (ZONES.length / ZONES.count) - 1e-9)));
}
export function layout(parts, W, H, spacing, margin = 0.5, fill = FILL) {
  const copies = [];
  for (const p of parts) for (let c = 0; c < p.qty; c++) copies.push({ part: p, copy: c + 1, sp: Math.max(spacing, p.gap || 0) });
  copies.sort((a, b) => b.part.w * b.part.h - a.part.w * a.part.h || Math.max(b.part.w, b.part.h) - Math.max(a.part.w, a.part.h));
  // Each part carries half its spacing on every side, so two parts end up a full spacing apart and a part with
  // the usual spacing sits exactly `margin` from the sheet edge.
  const inset = Math.max(0, margin - spacing / 2);
  const sheets = [], warnings = [];
  const newSheet = () => { const s = { placed: [], free: [{ x: inset, y: inset, w: W - 2 * inset, h: H - 2 * inset }] }; sheets.push(s); return s; };
  const best = (s, c) => {
    let pick = null;
    for (const f of s.free) for (const rot of [false, true]) {
      const w = rot ? c.part.h : c.part.w, h = rot ? c.part.w : c.part.h;
      // Long plywood parts keep the face grain (the sheet's long side) along their length (Matt, 2026-12-06).
      if (c.part.grain && w > h + 1e-9) continue;
      const fw = w + c.sp, fh = h + c.sp;
      if (fw > f.w + 1e-9 || fh > f.h + 1e-9) continue;
      const score = fill === 'x' ? [f.x + fw, f.y] : [f.y + fh, f.x];
      if (!pick || score[0] < pick.score[0] - 1e-9 || (Math.abs(score[0] - pick.score[0]) < 1e-9 && score[1] < pick.score[1])) pick = { score, rot, w, h, r: { x: f.x, y: f.y, w: fw, h: fh } };
    }
    return pick;
  };
  for (const c of copies) {
    let s = null, pick = null;
    for (const sh of sheets) { if (sh.alone) continue; pick = best(sh, c); if (pick) { s = sh; break; } }
    if (!pick) { s = newSheet(); pick = best(s, c); }
    if (!pick) {
      // Too big to fit with a margin: if it fits the bare sheet, it gets a sheet of its own at the origin.
      const rot = !(c.part.w <= W + 1e-9 && c.part.h <= H + 1e-9);
      const w = rot ? c.part.h : c.part.w, h = rot ? c.part.w : c.part.h;
      s.alone = true; s.free = [];
      s.placed.push({ part: c.part, copy: c.copy, rot, w, h, x: Math.max(0, (W - w) / 2), y: Math.max(0, (H - h) / 2) });
      const msg = w <= W + 1e-9 && h <= H + 1e-9 ? `${c.part.label} (${round(c.part.w)}" x ${round(c.part.h)}") leaves no margin on a ${W}" x ${H}" sheet: it gets a sheet to itself. Trim it from the full sheet.` : `${c.part.label} (${round(c.part.w)}" x ${round(c.part.h)}") is bigger than a ${W}" x ${H}" sheet. Cut it from bigger stock or quote it separately.`;
      if (!warnings.includes(msg)) warnings.push(msg);
      continue;
    }
    s.placed.push({ part: c.part, copy: c.copy, rot: pick.rot, w: pick.w, h: pick.h, x: pick.r.x + c.sp / 2, y: pick.r.y + c.sp / 2 });
    split(s, pick.r);
  }
  for (const s of sheets) delete s.free;
  return { sheets: sheets.filter((s) => s.placed.length), W, H, spacing, warnings };
}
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
function place(pt, c) {
  // rotate 90° (x, y) -> (h - y, x) inside the part's box, then move to its spot on the sheet
  const [px, py] = c.rot ? [c.part.h - pt[1], pt[0]] : pt;
  return [c.x + px, c.y + py];
}

// ---------- DXF (R12, inches) ----------
// VCarve and LightBurn read R12 text as Windows-1252, so labels and notes are kept to plain ASCII.
const ascii = (s) => String(s).replace(/[\r\n]/g, ' ').replace(/[″“”]/g, '"').replace(/[′‘’]/g, "'").replace(/[   ]/g, ' ').replace(/[·•]/g, '-').replace(/[–—]/g, '-').replace(/×/g, 'x').replace(/[^\x20-\x7e]/g, '');
// sheet: a sheet number (from 1) for one sheet on its own at the origin, ready to import as one VCarve job;
// leave it out for every sheet side by side. notes: lines written beside the sheet on the NOTES layer.
export function toDxf(lay, title, notes = [], sheet = 0) {
  const out = [];
  const e = (...kv) => { for (let i = 0; i < kv.length; i += 2) out.push(String(kv[i]), String(kv[i + 1])); };
  const f = (n) => (Math.round(n * 10000) / 10000).toString();
  const which = sheet ? [[lay.sheets[sheet - 1], sheet - 1]].filter(([s]) => s) : lay.sheets.map((s, i) => [s, i]);
  const used = new Set(['SHEET', 'LABELS', 'NOTES']);
  for (const [s] of which) for (const c of s.placed) for (const k of c.part.contours) used.add(k.layer);
  e(0, 'SECTION', 2, 'HEADER', 9, '$ACADVER', 1, 'AC1009', 9, '$INSUNITS', 70, 1, 9, '$EXTMIN', 10, 0, 20, 0, 30, 0, 9, '$EXTMAX', 10, f(lay.W), 20, f(lay.H), 30, 0, 0, 'ENDSEC');
  e(0, 'SECTION', 2, 'TABLES', 0, 'TABLE', 2, 'LAYER', 70, used.size);
  for (const name of used) e(0, 'LAYER', 2, name, 70, 0, 62, layerColor(name), 6, 'CONTINUOUS');
  e(0, 'ENDTAB', 0, 'ENDSEC', 0, 'SECTION', 2, 'ENTITIES');
  const poly = (pts, closed, layer) => {
    e(0, 'POLYLINE', 8, layer, 62, layerColor(layer), 66, 1, 70, closed ? 1 : 0, 10, 0, 20, 0, 30, 0);
    for (const [x, y] of pts) e(0, 'VERTEX', 8, layer, 10, f(x), 20, f(y), 30, 0);
    e(0, 'SEQEND', 8, layer);
  };
  const text = (layer, x, y, hgt, s, center = true) => center
    ? e(0, 'TEXT', 8, layer, 62, layerColor(layer), 10, f(x), 20, f(y), 30, 0, 40, f(hgt), 1, ascii(s), 72, 1, 73, 2, 11, f(x), 21, f(y), 31, 0)
    : e(0, 'TEXT', 8, layer, 62, layerColor(layer), 10, f(x), 20, f(y), 30, 0, 40, f(hgt), 1, ascii(s));
  which.forEach(([s, si], n) => {
    const ox = n * (lay.W + 6);
    poly([[ox, 0], [ox + lay.W, 0], [ox + lay.W, lay.H], [ox, lay.H]], true, 'SHEET');
    text('NOTES', ox + lay.W / 2, lay.H + 1, 1, `${title} - sheet ${si + 1} of ${lay.sheets.length}`);
    for (const c of s.placed) {
      for (const k of c.part.contours) poly(k.pts.map((p) => { const [x, y] = place(p, c); return [ox + x, y]; }), k.closed, k.layer);
      text('LABELS', ox + c.x + c.w / 2, c.y + c.h / 2, Math.max(0.12, Math.min(0.4, Math.min(c.w, c.h) / 6)), c.part.label);
    }
  });
  const nx = which.length * (lay.W + 6) - 4;
  notes.forEach((line, i) => text('NOTES', nx, lay.H - 1 - i * 0.9, 0.5, line, false));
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
};
const styleFor = (layer) => STYLE[layer] || (layer.startsWith('POCKET') ? STYLE.POCKET : layer.startsWith('VCARVE') ? STYLE.VCARVE : STYLE.CUT_OUTSIDE);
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
export function layoutSvg(lay, width = 900, height = 620) {
  const s = Math.min(width / lay.W, height / lay.H), gap = 24;
  const sw = lay.W * s, total = lay.sheets.length * (sw + gap) - gap + 2;
  let out = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total.toFixed(0)} ${(lay.H * s + 24).toFixed(0)}" width="100%" style="max-width:${total.toFixed(0)}px">`;
  lay.sheets.forEach((sh, si) => {
    const ox = 1 + si * (sw + gap), oy = 22;
    out += `<text x="${ox - 1}" y="${oy - 7}" font-family="monospace" font-size="12" fill="#545c63">Sheet ${si + 1} of ${lay.sheets.length}${lay.zones ? ` · vacuum zones 1–${zonesUsed(sh)}` : ''}</text>`;
    out += `<rect x="${ox}" y="${oy}" width="${sw}" height="${lay.H * s}" fill="#f7f6f2" stroke="#9aa1a6"/>`;
    for (const c of sh.placed) {
      const tx = (p) => { const [x, y] = place(p, c); return [ox + x * s, oy + (lay.H - y) * s]; };
      const byLayer = {};
      for (const k of c.part.contours) (byLayer[k.layer] = byLayer[k.layer] || []).push(pathD(k.pts, k.closed, tx));
      for (const [l, ds] of Object.entries(byLayer)) out += `<path d="${ds.join('')}" ${styleFor(l)} fill-rule="evenodd" vector-effect="non-scaling-stroke"/>`;
      const fs = Math.max(7, Math.min(12, c.h * s / 4));
      out += `<text x="${(ox + (c.x + c.w / 2) * s).toFixed(1)}" y="${(oy + (lay.H - c.y - c.h / 2) * s + fs / 3).toFixed(1)}" text-anchor="middle" font-family="monospace" font-size="${fs.toFixed(1)}" fill="#0f1316">${c.part.label}</text>`;
    }
  });
  return out + '</svg>';
}

// Sheet size, spacing, and cutting plan for a material group. The router nests on the true stock sheet (most stock
// is 4' x 8', the 12 mm poplar is 5' x 5'); the laser nests on its 39" x 31" bed.
export function sheetFor(material, thickness, process) {
  const mat = MATERIALS[material], th = mat.thicknesses[thickness];
  if (process === 'laser') return { W: LASER.maxL, H: LASER.maxW, spacing: 0.125, laser: true };
  const [W, H] = th.sheet || mat.sheet || [48, 96];
  const plan = routerPlan({ material, thickness, kind: 'shape', holes: 'none', width: 10, height: 10 });
  // Room between parts: the bit plus 2 mm (Matt, 2026-12-06: 10 mm for an 8 mm bit, 8 mm for a 6 mm bit).
  return { W, H, spacing: Math.round((plan.bit + 2 / 25.4) * 1000) / 1000, plan, laser: false };
}
export { HOLE_LAYOUTS };
