// Turns paid order items into cut files: each part's shapes sorted onto layers (outside cut, inside cut,
// pockets by depth, engraving), every copy laid out on sheets, and written as one DXF per material.
// VCarve and LightBurn both read the layers and colors, so toolpaths can be set per layer.
import { parseDrawing, measure } from '../shop/drawing.js';
import { MATERIALS, vDepth, HOLE_LAYOUTS, routerPlan, maxSize, fmtFrac, holeSpots, shapePoints } from '../shop/pricing.js';

// Layer name -> DXF color (1 red, 2 yellow, 3 green, 4 cyan, 5 blue, 6 magenta, 8 gray).
// TRIM: square-off cuts after the parts (open lines, cut on the line, down to the onion skin).
// OFFCUT_NEW: the pieces those cuts leave that go into the offcut inventory (never cut).
// SHEET_OFFCUT_<id>: replaces SHEET when the sheet is an inventory offcut. The G-code page relies on these names.
export const LAYERS = { CUT_OUTSIDE: 1, CUT_INSIDE: 6, ENGRAVE: 5, VCARVE: 4, TRIM: 2, OFFCUT_NEW: 8, SHEET: 8, LABELS: 8 };
export const pocketLayer = (d) => `POCKET_${fmtFrac(d).replace('″', 'in').replace(/[ /]/g, (c) => (c === '/' ? '-' : '_'))}`;
const layerColor = (name) => LAYERS[name] || (name.startsWith('POCKET') ? 3 : name.startsWith('VCARVE') ? 4 : name.startsWith('SHEET') ? 8 : 7);
export const sheetLayer = (s) => (s.offcut ? `SHEET_OFFCUT_${s.offcut}` : 'SHEET');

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

// ---------- layout: copies placed in rows on as many sheets as it takes ----------
// parts: [{ key, label, w, h, contours, qty, gap }]; gap (optional) is extra room a part needs, e.g. for tabs.
// vertical: the sheet stands with its long side along Y, the way it sits on the router table (Matt, 2026-12-06);
// the laser keeps its sheets landscape. Parts go in rows along X, filling from low Y up, so the vacuum zones
// can be switched on one after another.
// opts.offcuts: inventory pieces of this material, [{ id, xIn, yIn }] (long side on Y). They are filled first,
//   smallest first, and only used when at least one part fits. Then full sheets.
// opts.keep(w, h): true when a leftover piece that size is worth keeping. With it, each router sheet gets
//   square-off cuts (TRIM) after the parts: one full-width cut above the parts, plus at most one side piece.
// opts.bit: the router bit diameter, so the kept pieces are measured inside the cut.
// Returns { sheets: [{ W, H, offcut, placed: [...], trims: [[pt, pt]...], keep: [{ x, y, w, h }] }],
//   sheetL, sheetW, W, H, spacing }, where W x H is a full sheet as drawn (X by Y).
export function layout(parts, sheetL, sheetW, spacing, margin = 0.5, vertical = false, opts = {}) {
  const W = vertical ? sheetW : sheetL, H = vertical ? sheetL : sheetW;
  let rest = [];
  for (const p of parts) for (let c = 0; c < p.qty; c++) rest.push({ part: p, copy: c + 1 });
  const sheets = [];
  const stock = (opts.offcuts || []).filter((o) => o.xIn > 0 && o.yIn > 0).slice().sort((a, b) => a.xIn * a.yIn - b.xIn * b.yIn);
  for (const o of stock) {
    if (!rest.length) break;
    const sw = Math.min(o.xIn, o.yIn), sh = Math.max(o.xIn, o.yIn);
    const r = fillSheet(rest, vertical ? sw : sh, vertical ? sh : sw, spacing, margin, vertical, false);
    if (r.placed.length) { sheets.push({ W: vertical ? sw : sh, H: vertical ? sh : sw, offcut: o.id, placed: r.placed }); rest = r.rest; }
  }
  while (rest.length) {
    const r = fillSheet(rest, W, H, spacing, margin, vertical, true);
    sheets.push({ W, H, offcut: null, placed: r.placed });
    rest = r.rest;
  }
  for (const s of sheets) Object.assign(s, opts.keep ? squareOff(s, spacing, opts.bit || 0, opts.keep) : { trims: [], keep: [] });
  return { sheets, sheetL, sheetW, W, H, spacing };
}

// Puts as many copies as fit on one W x H sheet: tallest first, first row they fit in, new rows going up in Y.
// force: place the first copy even if it is too big for the sheet (a full sheet must take something).
function fillSheet(copies, W, H, spacing, margin, vertical, force) {
  const orient = (p) => {
    let rot = vertical ? p.w > p.h : p.h > p.w;
    let w = rot ? p.h : p.w, h = rot ? p.w : p.h;
    const fits = (a, b) => a <= W - 2 * margin + 1e-9 && b <= H - 2 * margin + 1e-9;
    if (!fits(w, h)) { rot = !rot; [w, h] = [h, w]; if (!fits(w, h)) return null; }
    return { rot, w, h };
  };
  const cand = copies.map((c, i) => ({ c, i, o: orient(c.part) }));
  cand.sort((a, b) => (b.o ? b.o.h : 0) - (a.o ? a.o.h : 0) || (b.o ? b.o.w : 0) - (a.o ? a.o.w : 0) || a.i - b.i);
  const rows = [], placed = [], used = new Set();
  for (const { c, i, o } of cand) {
    if (!o) continue;
    const sp = Math.max(spacing, c.part.gap || 0);
    let row = rows.find((r) => r.x + o.w <= W - margin + 1e-9 && o.h <= r.h + 1e-9);
    if (!row) {
      const y = rows.length ? rows[rows.length - 1].next : margin;
      if (y + o.h > H - margin + 1e-9) continue;
      row = { y, x: margin, h: o.h, next: y }; rows.push(row);
    }
    placed.push({ ...c, ...o, x: row.x, y: row.y });
    row.x += o.w + sp; row.next = Math.max(row.next, row.y + o.h + sp);
    used.add(i);
  }
  if (!placed.length && force && copies.length) {
    const c = copies[0], p = c.part, rot = vertical ? p.w > p.h : p.h > p.w;
    placed.push({ ...c, rot, w: rot ? p.h : p.w, h: rot ? p.w : p.h, x: margin, y: margin });
    used.add(0);
  }
  return { placed, rest: copies.filter((_, i) => !used.has(i)) };
}

// Square-off cuts for one sheet. The cut lines run down the middle of the part gap; kept pieces are measured
// inside the cut (half a bit off each cut edge). Lines run 1/4" past the sheet edge so the piece comes free.
function squareOff(s, spacing, bit, keep) {
  const { W, H, placed } = s, out = { trims: [], keep: [] };
  if (!placed.length) return out;
  const r = bit / 2, ext = 0.25, g = spacing / 2;
  const top = Math.max(...placed.map((c) => c.y + c.h));
  const yCut = top + g;
  if (yCut + r >= H) return out;
  const right = Math.max(...placed.map((c) => c.x + c.w)) + g;
  const lastY = Math.max(...placed.map((c) => c.y));
  const last = placed.filter((c) => Math.abs(c.y - lastY) < 1e-6);
  const lastRight = Math.max(...last.map((c) => c.x + c.w)) + g;
  const lastBottom = lastY - g;
  const topPiece = { x: 0, y: yCut + r, w: W, h: H - yCut - r };
  const topOk = keep(topPiece.w, topPiece.h);
  const yEnd = topOk ? yCut : H + ext;     // a side piece stops at the top cut, or runs the full height
  const yHi = topOk ? yCut - r : H;
  const sides = [];
  if (right + r < W) sides.push({ piece: { x: right + r, y: 0, w: W - right - r, h: yHi }, lines: [[[right, -ext], [right, yEnd]]] });
  if (lastBottom > g + 1e-6 && lastRight + r < W && lastRight < right - 1e-6) sides.push({ piece: { x: lastRight + r, y: lastBottom + r, w: W - lastRight - r, h: yHi - lastBottom - r },
    lines: [[[lastRight, lastBottom], [lastRight, yEnd]], [[lastRight, lastBottom], [W + ext, lastBottom]]] });
  const side = sides.filter((x) => x.piece.h > 0 && keep(x.piece.w, x.piece.h)).sort((a, b) => b.piece.w * b.piece.h - a.piece.w * a.piece.h)[0];
  if (topOk || side) {
    if (topOk) { out.trims.push([[-ext, yCut], [W + ext, yCut]]); out.keep.push(topPiece); }
    if (side) { out.trims.push(...side.lines); out.keep.push(side.piece); }
  }
  for (const k of out.keep) for (const n of ['x', 'y', 'w', 'h']) k[n] = Math.round(k[n] * 1000) / 1000;
  return out;
}
function place(pt, c) {
  // rotate 90° (x, y) -> (h - y, x) inside the part's box, then move to its spot on the sheet
  const [px, py] = c.rot ? [c.part.h - pt[1], pt[0]] : pt;
  return [c.x + px, c.y + py];
}

const fmtIn = (n) => String(Math.floor(n * 8) / 8);

// ---------- DXF (R12, inches) ----------
export function toDxf(lay, title) {
  const out = [];
  const e = (...kv) => { for (let i = 0; i < kv.length; i += 2) out.push(String(kv[i]), String(kv[i + 1])); };
  const f = (n) => (Math.round(n * 10000) / 10000).toString();
  const used = new Set(['LABELS']);
  for (const s of lay.sheets) {
    used.add(sheetLayer(s));
    if (s.trims && s.trims.length) used.add('TRIM');
    if (s.keep && s.keep.length) used.add('OFFCUT_NEW');
    for (const c of s.placed) for (const k of c.part.contours) used.add(k.layer);
  }
  e(0, 'SECTION', 2, 'HEADER', 9, '$ACADVER', 1, 'AC1009', 9, '$INSUNITS', 70, 1, 0, 'ENDSEC');
  e(0, 'SECTION', 2, 'TABLES', 0, 'TABLE', 2, 'LAYER', 70, used.size);
  for (const name of used) e(0, 'LAYER', 2, name, 70, 0, 62, layerColor(name), 6, 'CONTINUOUS');
  e(0, 'ENDTAB', 0, 'ENDSEC', 0, 'SECTION', 2, 'ENTITIES');
  const poly = (pts, closed, layer) => {
    e(0, 'POLYLINE', 8, layer, 62, layerColor(layer), 66, 1, 70, closed ? 1 : 0, 10, 0, 20, 0, 30, 0);
    for (const [x, y] of pts) e(0, 'VERTEX', 8, layer, 10, f(x), 20, f(y), 30, 0);
    e(0, 'SEQEND', 8, layer);
  };
  const text = (x, y, hgt, s) => e(0, 'TEXT', 8, 'LABELS', 62, 8, 10, f(x), 20, f(y), 30, 0, 40, f(hgt), 1, s.replace(/[\r\n]/g, ' '), 72, 1, 11, f(x), 21, f(y), 31, 0);
  let ox = 0;
  lay.sheets.forEach((s, si) => {
    const W = s.W || lay.W, H = s.H || lay.H;
    poly([[ox, 0], [ox + W, 0], [ox + W, H], [ox, H]], true, sheetLayer(s));
    text(ox + W / 2, H + 1, 1, `${title} - sheet ${si + 1} of ${lay.sheets.length}${s.offcut ? ` (offcut ${s.offcut})` : ''}`);
    for (const t of s.trims || []) poly(t.map(([x, y]) => [ox + x, y]), false, 'TRIM');
    for (const k of s.keep || []) {
      poly([[ox + k.x, k.y], [ox + k.x + k.w, k.y], [ox + k.x + k.w, k.y + k.h], [ox + k.x, k.y + k.h]], true, 'OFFCUT_NEW');
      text(ox + k.x + k.w / 2, k.y + k.h / 2, 1, `keep ${fmtIn(k.w)} x ${fmtIn(k.h)}`);
    }
    for (const c of s.placed) {
      for (const k of c.part.contours) poly(k.pts.map((p) => { const [x, y] = place(p, c); return [ox + x, y]; }), k.closed, k.layer);
      text(ox + c.x + c.w / 2, c.y + c.h / 2, Math.max(0.12, Math.min(0.4, c.h / 6)), c.part.label);
    }
    ox += W + 6;
  });
  e(0, 'ENDSEC', 0, 'EOF');
  return out.join('\r\n') + '\r\n';
}

// ---------- SVG pictures (for the order page and the batch page) ----------
const STYLE = {
  CUT_OUTSIDE: 'fill="none" stroke="#c0392b" stroke-width="1.4"',
  CUT_INSIDE: 'fill="none" stroke="#8e44ad" stroke-width="1.2"',
  ENGRAVE: 'fill="none" stroke="#1d4fd0" stroke-width="1" stroke-dasharray="4 3"',
  POCKET: 'fill="rgba(39,174,96,.28)" stroke="#27ae60" stroke-width="1"',
};
const styleFor = (layer) => STYLE[layer] || (layer.startsWith('POCKET') ? STYLE.POCKET : STYLE.CUT_OUTSIDE);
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

// Sheets side by side, left to right, each drawn as it sits on the machine (origin bottom left). All sheets
// share one scale, so an offcut looks as small as it is. Trim cuts are dashed yellow, kept pieces hatched gray.
export function layoutSvg(lay, width = 900, height = 620) {
  const s = Math.min(width / lay.W, height / lay.H), gap = 24;
  const total = lay.sheets.reduce((t, sh) => t + (sh.W || lay.W) * s + gap, 0) - gap + 2;
  let out = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total.toFixed(0)} ${(lay.H * s + 24).toFixed(0)}" width="100%" style="max-width:${total.toFixed(0)}px">`;
  let ox = 1;
  lay.sheets.forEach((sh, si) => {
    const W = sh.W || lay.W, H = sh.H || lay.H, oy = 22 + (lay.H - H) * s;
    out += `<text x="${ox - 1}" y="${oy - 7}" font-family="monospace" font-size="12" fill="#545c63">Sheet ${si + 1} of ${lay.sheets.length}${sh.offcut ? ` · offcut ${esc(sh.offcut)}` : ''}</text>`;
    out += `<rect x="${ox}" y="${oy}" width="${W * s}" height="${H * s}" fill="${sh.offcut ? '#fff7e0' : '#f7f6f2'}" stroke="${sh.offcut ? '#c08a12' : '#9aa1a6'}"/>`;
    const sx = (x) => (ox + x * s).toFixed(1), sy = (y) => (oy + (H - y) * s).toFixed(1);
    for (const k of sh.keep || []) {
      out += `<rect x="${sx(k.x)}" y="${sy(k.y + k.h)}" width="${(k.w * s).toFixed(1)}" height="${(k.h * s).toFixed(1)}" fill="rgba(120,128,134,.18)" stroke="#9aa1a6" stroke-dasharray="2 2"/>`;
      out += `<text x="${sx(k.x + k.w / 2)}" y="${sy(k.y + k.h / 2)}" text-anchor="middle" font-family="monospace" font-size="11" fill="#545c63">keep ${fmtIn(k.w)}″ × ${fmtIn(k.h)}″</text>`;
    }
    for (const t of sh.trims || []) out += `<path d="M${t.map(([x, y]) => `${sx(Math.max(0, Math.min(W, x)))},${sy(Math.max(0, Math.min(H, y)))}`).join('L')}" fill="none" stroke="#d4a017" stroke-width="1.6" stroke-dasharray="6 3"/>`;
    for (const c of sh.placed) {
      const tx = (p) => { const [x, y] = place(p, c); return [ox + x * s, oy + (H - y) * s]; };
      const byLayer = {};
      for (const k of c.part.contours) (byLayer[k.layer] = byLayer[k.layer] || []).push(pathD(k.pts, k.closed, tx));
      for (const [l, ds] of Object.entries(byLayer)) out += `<path d="${ds.join('')}" ${styleFor(l)} fill-rule="evenodd" vector-effect="non-scaling-stroke"/>`;
      const fs = Math.max(7, Math.min(12, c.h * s / 4));
      out += `<text x="${(ox + (c.x + c.w / 2) * s).toFixed(1)}" y="${(oy + (H - c.y - c.h / 2) * s + fs / 3).toFixed(1)}" text-anchor="middle" font-family="monospace" font-size="${fs.toFixed(1)}" fill="#0f1316">${esc(c.part.label)}</text>`;
    }
    ox += W * s + gap;
  });
  return out + '</svg>';
}
const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// Sheet size and spacing for a material group.
export function sheetFor(material, thickness, process) {
  const mat = MATERIALS[material], th = mat.thicknesses[thickness];
  const lim = maxSize(mat, th, process);
  const bit = process === 'laser' ? 0 : routerPlan({ material, thickness, kind: 'shape', holes: 'none', width: 10, height: 10 }).bit;
  return { sheetL: lim.l, sheetW: lim.w, bit, spacing: process === 'laser' ? 0.125 : bit + 0.25, vertical: process !== 'laser' };
}
export { HOLE_LAYOUTS };
