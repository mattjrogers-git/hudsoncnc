// One laser sheet of the weekly batch as a LightBurn project (.lbrn2), written the way the HVCNC LightBurn bridge writes
// them (Drive: 02 Hudson Valley CNC / LightBurn bridge, server/lbrn2.js): mm, 0,0 at the bed's front left corner, Y up,
// the bed outline on tool layer T1 (it never burns). Matt (2026-12-14): the batch keeps its DXF too, with the same layers.
//
// Each batch layer gets its own LightBurn layer, in the DXF's colors, cut in this order: ENGRAVE scores, any pockets
// (fill), CUT_INSIDE, CUT_OUTSIDE, CUT_BLANK, then TRIM last. The cut settings are placeholders at low power and high
// speed, so nothing cuts through by mistake: set each layer from the LightBurn material library before running.
// The sheet outline, OFFCUT_NEW and a recut's DONE_NOCUT go on a REFERENCE layer with output off. Part labels are
// left out (they are in the DXF and on the batch page).
import { place, withArcs } from './nest.js';

const TOOL_T1 = 30;
const PLACEHOLDER = { speed: 100, power: 10 };   // mm/s and %: set the real numbers from the material library
// Batch layer -> LightBurn layer (index = LightBurn color C00-C29: 1 blue, 2 red, 4 yellow, 5 orange, 7 magenta, 8 gray).
const FIXED = {
  ENGRAVE: { index: 1, name: 'ENGRAVE score', order: 0 },
  CUT_INSIDE: { index: 7, name: 'CUT_INSIDE', order: 2 },
  CUT_OUTSIDE: { index: 2, name: 'CUT_OUTSIDE', order: 3 },
  CUT_BLANK: { index: 5, name: 'CUT_BLANK', order: 4 },
  TRIM: { index: 4, name: 'TRIM', order: 5 },
  REFERENCE: { index: 8, name: 'REFERENCE no output', order: 9, output: false },
};

const fmt = (n) => { const v = Number(Number(n).toFixed(4)); return Object.is(v, -0) ? '0' : String(v); };
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/\r?\n/g, '&#10;');
const MM = 25.4;
// Runs of short segments go back to true curves, like the DXF (withArcs in nest.js). LightBurn has no arcs, only bezier curves
// between two points (B a b), shaped by the first point's c0 handle and the second's c1. Each one is at most an eighth of a circle,
// which keeps it round to about 0.00002" on a 5" corner. Returns [{ x, y, c0, c1, curve }] in inches; curve: the way on from
// this point is a curve.
function curvePoints(pts, closed) {
  const A = withArcs(pts, closed), v = [];
  let c1 = null;   // the handle an arc leaves for the point after it
  A.forEach(([x, y, b], i) => {
    const p = { x, y }; if (c1) p.c1 = c1; c1 = null; v.push(p);
    if (!b) return;
    const [ex, ey] = A[(i + 1) % A.length], th = 4 * Math.atan(b), dx = ex - x, dy = ey - y, r = Math.hypot(dx, dy) / (2 * Math.sin(th / 2));
    const h = (r * Math.cos(th / 2)) / Math.hypot(dx, dy), cx = (x + ex) / 2 - dy * h, cy = (y + ey) / 2 + dx * h, R = Math.abs(r);
    const n = Math.max(1, Math.ceil(Math.abs(th) / (Math.PI / 4) - 1e-3)), d = th / n, k = (4 / 3) * Math.tan(d / 4), a0 = Math.atan2(y - cy, x - cx);
    for (let j = 0; j < n; j++) {
      const a = a0 + d * j, z = a + d, from = v[v.length - 1];
      from.curve = true;
      from.c0 = [cx + R * (Math.cos(a) - k * Math.sin(a)), cy + R * (Math.sin(a) + k * Math.cos(a))];
      c1 = [cx + R * (Math.cos(z) + k * Math.sin(z)), cy + R * (Math.sin(z) - k * Math.cos(z))];
      if (j < n - 1) { v.push({ x: cx + R * Math.cos(z), y: cy + R * Math.sin(z), c1 }); c1 = null; }
    }
  });
  if (c1) v[0].c1 = c1;
  return v;
}

// s: a sheet from nest.js layout (or a recut view). opts: { bed: [W, H] mm, notes: [lines] }.
export function toLbrn2(s, { bed = [1000, 800], notes = [] } = {}) {
  const layers = new Map(), shapes = [];
  let extra = 10;   // pockets and V-carves: one fill layer per depth, from C10 up
  const layerFor = (name) => {
    if (layers.has(name)) return layers.get(name).index;
    let L = FIXED[name];
    if (!L) L = { index: extra++, name: name.replace(/_/g, ' '), order: 1, scan: true };
    layers.set(name, L);
    return L.index;
  };
  // A path in inches on the sheet, written in mm. pts: [[x, y], ...].
  const path = (pts, closed, layer, into = shapes) => {
    const p = pts.slice();
    if (closed && p.length > 2 && p[0][0] === p[p.length - 1][0] && p[0][1] === p[p.length - 1][1]) p.pop();
    if (p.length < 2) return;
    into.push({ layer: layerFor(layer), pts: curvePoints(p, closed), closed });
  };
  const rect = (x, y, w, h, layer) => path([[x, y], [x + w, y], [x + w, y + h], [x, y + h]], true, layer);
  const W = s.W, H = s.H;
  path(s.outline || [[0, 0], [W, 0], [W, H], [0, H]], true, 'REFERENCE');
  if (s.remnant) path(s.remnant.outline, true, 'REFERENCE');
  for (const k of s.keep || []) rect(k.x, k.y, k.w, k.h, 'REFERENCE');
  for (const c of s.done || []) for (const k of c.part.contours) path(k.pts.map((q) => place(q, c)), k.closed, 'REFERENCE');
  for (const q of s.doneRects || []) rect(q.x, q.y, q.w, q.h, 'REFERENCE');
  for (const t of s.doneLines || []) path(t, false, 'REFERENCE');
  // Parts: each copy as one group, so it moves as one piece in LightBurn.
  const groups = [];
  for (const c of s.placed) {
    const g = [];
    for (const k of c.part.contours) path(k.pts.map((q) => place(q, c)), k.closed, k.layer, g);
    if (g.length) groups.push(g);
  }
  for (const b of s.blanks || []) rect(b.x, b.y, b.size, b.size, 'CUT_BLANK');
  for (const t of s.trims || []) path(t.map(([x, y]) => [Math.max(0, Math.min(W, x)), Math.max(0, Math.min(H, y))]), false, 'TRIM');

  const L = [...layers.values()].sort((a, b) => a.order - b.order || a.index - b.index);
  L.forEach((l, i) => { l.priority = i; });
  const v = (tag, val) => `        <${tag} Value="${esc(val)}"/>\n`;
  let x = '<?xml version="1.0" encoding="UTF-8"?>\n';
  x += '<LightBurnProject AppVersion="1.7.03" FormatVersion="1" MaterialHeight="0" MirrorX="False" MirrorY="False">\n';
  x += '    <VariableText>\n        <Start Value="0"/>\n        <End Value="999"/>\n        <Current Value="0"/>\n        <Increment Value="1"/>\n        <AutoAdvance Value="0"/>\n    </VariableText>\n';
  x += '    <UIPrefs>\n' + [['Optimize_ByLayer', 0], ['Optimize_ByGroup', -1], ['Optimize_ByPriority', 1], ['Optimize_WhichDirection', 0], ['Optimize_InnerToOuter', 1],
    ['Optimize_ByDirection', 0], ['Optimize_ReduceTravel', 1], ['Optimize_HideBacklash', 0], ['Optimize_ReduceDirChanges', 0], ['Optimize_ChooseCorners', 0],
    ['Optimize_AllowReverse', 1], ['Optimize_RemoveOverlaps', 0], ['Optimize_OptimalEntryPoint', 1], ['Optimize_OverlapDist', 0.025]].map(([k, val]) => `        <${k} Value="${val}"/>\n`).join('') + '    </UIPrefs>\n';
  for (const l of [...L].sort((a, b) => a.index - b.index)) {
    x += `    <CutSetting type="${l.scan ? 'Scan' : 'Cut'}">\n`;
    x += v('index', l.index) + v('name', l.output === false ? l.name : `${l.name} - set from library`);
    x += v('minPower', PLACEHOLDER.power) + v('maxPower', PLACEHOLDER.power) + v('speed', PLACEHOLDER.speed) + v('priority', l.priority) + v('numPasses', 1);
    x += v('runBlower', 1) + v('doOutput', l.output === false ? 0 : 1);
    if (l.scan) x += v('scanOpt', 'mergeAll') + v('bidir', 1) + v('crossHatch', 0) + v('overscan', 1) + v('overscanPercent', 2.5) + v('interval', 0.1) + v('angle', 0);
    x += '    </CutSetting>\n';
  }
  x += `    <CutSetting type="Tool">\n        <index Value="${TOOL_T1}"/>\n        <name Value="T1"/>\n        <frame Value="0"/>\n        <priority Value="0"/>\n    </CutSetting>\n`;
  x += `    <Shape Type="Rect" CutIndex="${TOOL_T1}" Locked="1" W="${fmt(bed[0])}" H="${fmt(bed[1])}" Cr="0">\n        <XForm>1 0 0 1 ${fmt(bed[0] / 2)} ${fmt(bed[1] / 2)}</XForm>\n    </Shape>\n`;
  const handle = (n, c) => (c ? `c${n}x${fmt(c[0] * MM)}c${n}y${fmt(c[1] * MM)}` : `c${n}x1`);
  const verts = (it) => it.pts.map((q) => `V${fmt(q.x * MM)} ${fmt(q.y * MM)}${handle(0, q.c0)}${handle(1, q.c1)}`).join('');
  const prims = ({ pts, closed }) => (closed && !pts.some((q) => q.curve) ? 'LineClosed' : pts.slice(0, closed ? pts.length : -1).map((q, i) => `${q.curve ? 'B' : 'L'}${i} ${(i + 1) % pts.length}`).join(''));
  const shapeXml = (it, ind) => `${ind}<Shape Type="Path" CutIndex="${it.layer}">\n${ind}    <XForm>1 0 0 1 0 0</XForm>\n${ind}    <VertList>${verts(it)}</VertList>\n${ind}    <PrimList>${prims(it)}</PrimList>\n${ind}</Shape>\n`;
  for (const it of shapes) x += shapeXml(it, '    ');
  for (const g of groups) {
    if (g.length === 1) { x += shapeXml(g[0], '    '); continue; }
    x += `    <Shape Type="Group" CutIndex="${g[0].layer}">\n        <XForm>1 0 0 1 0 0</XForm>\n        <Children>\n`;
    for (const it of g) x += shapeXml(it, '            ');
    x += '        </Children>\n    </Shape>\n';
  }
  const all = [...notes, 'Cut settings are low-power placeholders: set each layer from the material library before running. Set Start From to Absolute Coords.'];
  x += `    <Notes ShowOnLoad="1" Notes="${esc(all.join('\n'))}"/>\n`;
  return x + '</LightBurnProject>\n';
}
