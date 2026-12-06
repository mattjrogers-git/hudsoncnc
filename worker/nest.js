// Turns paid order items into cut files: each part's shapes sorted onto layers (outside cut, inside cut,
// pockets by depth, engraving), every copy laid out on sheets, and written as one DXF per material.
// VCarve and LightBurn both read the layers and colors, so toolpaths can be set per layer.
import { parseDrawing, measure } from '../shop/drawing.js';
import { MATERIALS, vDepth, HOLE_LAYOUTS, routerPlan, maxSize, fmtFrac, holeSpots, shapePoints } from '../shop/pricing.js';

// Layer name -> DXF color (1 red, 2 yellow, 3 green, 4 cyan, 5 blue, 6 magenta, 8 gray).
export const LAYERS = { CUT_OUTSIDE: 1, CUT_INSIDE: 6, ENGRAVE: 5, VCARVE: 4, SHEET: 8, LABELS: 8 };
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

// ---------- layout: copies placed in rows on as many sheets as it takes ----------
// parts: [{ key, label, w, h, contours, qty, gap }]; gap (optional) is extra room a part needs, e.g. for tabs.
// vertical: the sheet stands with its long side along Y, the way it sits on the router table (Matt, 2026-12-06);
// the laser keeps its sheets landscape. Returns { sheets: [{ placed: [...] }], sheetW, sheetL, W, H, spacing },
// where W x H is the sheet as drawn (X by Y).
export function layout(parts, sheetL, sheetW, spacing, margin = 0.5, vertical = false) {
  const W = vertical ? sheetW : sheetL, H = vertical ? sheetL : sheetW;
  const copies = [];
  for (const p of parts) for (let c = 0; c < p.qty; c++) {
    // Lay each part flat: its long side along the sheet's long side, unless it only fits the other way.
    let rot = vertical ? p.w > p.h : p.h > p.w;
    let w = rot ? p.h : p.w, h = rot ? p.w : p.h;
    if (w > W - 2 * margin || h > H - 2 * margin) { rot = !rot; [w, h] = [h, w]; }
    copies.push({ part: p, copy: c + 1, rot, w, h });
  }
  copies.sort((a, b) => b.h - a.h || b.w - a.w);
  const sheets = [];
  let sheet = null, x = 0, y = 0, rowH = 0;
  const newSheet = () => { sheet = { placed: [] }; sheets.push(sheet); x = margin; y = margin; rowH = 0; };
  newSheet();
  for (const c of copies) {
    const sp = Math.max(spacing, c.part.gap || 0);
    if (x + c.w > W - margin + 1e-9) { x = margin; y += rowH; rowH = 0; }
    if (y + c.h > H - margin + 1e-9) { if (sheet.placed.length) newSheet(); }
    sheet.placed.push({ ...c, x, y });
    x += c.w + sp; rowH = Math.max(rowH, c.h + sp);
  }
  return { sheets: sheets.filter((s) => s.placed.length), sheetL, sheetW, W, H, spacing };
}
function place(pt, c) {
  // rotate 90° (x, y) -> (h - y, x) inside the part's box, then move to its spot on the sheet
  const [px, py] = c.rot ? [c.part.h - pt[1], pt[0]] : pt;
  return [c.x + px, c.y + py];
}

// ---------- DXF (R12, inches) ----------
export function toDxf(lay, title) {
  const out = [];
  const e = (...kv) => { for (let i = 0; i < kv.length; i += 2) out.push(String(kv[i]), String(kv[i + 1])); };
  const f = (n) => (Math.round(n * 10000) / 10000).toString();
  const used = new Set(['SHEET', 'LABELS']);
  for (const s of lay.sheets) for (const c of s.placed) for (const k of c.part.contours) used.add(k.layer);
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
  lay.sheets.forEach((s, si) => {
    const ox = si * (lay.W + 6);
    poly([[ox, 0], [ox + lay.W, 0], [ox + lay.W, lay.H], [ox, lay.H]], true, 'SHEET');
    text(ox + lay.W / 2, lay.H + 1, 1, `${title} - sheet ${si + 1} of ${lay.sheets.length}`);
    for (const c of s.placed) {
      for (const k of c.part.contours) poly(k.pts.map((p) => { const [x, y] = place(p, c); return [ox + x, y]; }), k.closed, k.layer);
      text(ox + c.x + c.w / 2, c.y + c.h / 2, Math.max(0.12, Math.min(0.4, c.h / 6)), c.part.label);
    }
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

// Sheets side by side, left to right, each drawn as it sits on the machine (origin bottom left).
export function layoutSvg(lay, width = 900, height = 620) {
  const s = Math.min(width / lay.W, height / lay.H), gap = 24;
  const sw = lay.W * s, total = lay.sheets.length * (sw + gap) - gap + 2;
  let out = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total.toFixed(0)} ${(lay.H * s + 24).toFixed(0)}" width="100%" style="max-width:${total.toFixed(0)}px">`;
  lay.sheets.forEach((sh, si) => {
    const ox = 1 + si * (sw + gap), oy = 22;
    out += `<text x="${ox - 1}" y="${oy - 7}" font-family="monospace" font-size="12" fill="#545c63">Sheet ${si + 1} of ${lay.sheets.length}</text>`;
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

// Sheet size and spacing for a material group.
export function sheetFor(material, thickness, process) {
  const mat = MATERIALS[material], th = mat.thicknesses[thickness];
  const lim = maxSize(mat, th, process);
  const bit = process === 'laser' ? 0 : routerPlan({ material, thickness, kind: 'shape', holes: 'none', width: 10, height: 10 }).bit;
  return { sheetL: lim.l, sheetW: lim.w, spacing: process === 'laser' ? 0.125 : bit + 0.25, vertical: process !== 'laser' };
}
export { HOLE_LAYOUTS };
