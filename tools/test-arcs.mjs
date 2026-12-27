// Checks that the batch DXFs and LightBurn files carry true curves: curves read as short segments go back out as arcs, real corners stay corners.
//   node tools/test-arcs.mjs
import { withArcs, toDxf, itemGeometry } from '../worker/nest.js';
import { toLbrn2 } from '../worker/lbrn2.js';

let bad = 0;
const check = (name, ok, got = '') => { if (!ok) bad++; console.log(ok ? 'ok  ' : 'FAIL', name, ok ? '' : got); };
const run = (cx, cy, r, from, to, n) => Array.from({ length: n + 1 }, (_, i) => { const t = ((from + ((to - from) * i) / n) * Math.PI) / 180; return [cx + r * Math.cos(t), cy + r * Math.sin(t)]; });
const arcs = (v) => v.filter((p) => p[2]);

// A 10 x 8 plate with 3" corners, as drawing.js reads it (16 steps to a corner), both ways around.
const plate = [...run(7, 3, 3, -90, 0, 16), ...run(7, 5, 3, 0, 90, 16), ...run(3, 5, 3, 90, 180, 16), ...run(3, 3, 3, 180, 270, 16)];
for (const [name, pts] of [['rounded plate', plate], ['rounded plate, reversed', [...plate].reverse()]]) {
  const v = withArcs(pts, true), a = arcs(v);
  check(`${name}: 4 quarter arcs`, a.length === 4 && a.every((p) => Math.abs(Math.abs(p[2]) - Math.tan(Math.PI / 8)) < 1e-6), JSON.stringify(v));
  check(`${name}: every arc turns the same way`, new Set(a.map((p) => Math.sign(p[2]))).size === 1);
}
const hole = withArcs(run(0, 0, 1.75, 0, 360, 64).slice(0, -1), true);
check('circle: two half arcs', hole.length === 2 && hole.every((p) => Math.abs(p[2] - 1) < 1e-6), JSON.stringify(hole));
check('open arc keeps its end', (() => { const v = withArcs(run(0, 0, 2, 0, 90, 16), false); return v.length === 2 && v[0][2] > 0 && Math.abs(v[1][1] - 2) < 1e-9; })());
check('square stays square', arcs(withArcs([[0, 0], [4, 0], [4, 4], [0, 4]], true)).length === 0);
check('24-sided shape stays as drawn', arcs(withArcs(run(0, 0, 3, 0, 360, 24).slice(0, -1), true)).length === 0);
const oval = Array.from({ length: 128 }, (_, i) => { const t = (i / 128) * Math.PI * 2; return [6 * Math.cos(t), 2 * Math.sin(t)]; });
check('oval keeps its points on the curve', withArcs(oval, true).every((p) => Math.abs((p[0] / 6) ** 2 + (p[1] / 2) ** 2 - 1) < 1e-9));

// From an uploaded DXF through to the batch file.
const b = Math.tan(Math.PI / 8), L = [[3, 0, 0], [7, 0, b], [10, 3, 0], [10, 5, b], [7, 8, 0], [3, 8, b], [0, 5, 0], [0, 3, b]];
const dxf = ['0', 'SECTION', '2', 'HEADER', '9', '$INSUNITS', '70', '1', '0', 'ENDSEC', '0', 'SECTION', '2', 'ENTITIES', '0', 'LWPOLYLINE', '8', 'CUT', '90', '8', '70', '1', ...L.flatMap(([x, y, k]) => ['10', x, '20', y, '42', k]), '0', 'ENDSEC', '0', 'EOF'].join('\n');
const g = await itemGeometry({ kind: 'file', fileId: 'x', fileName: 'plate.dxf', rev: 2, units: 'auto', material: 'birch', thickness: '0.375', ops: ['t'], qty: 1 }, async () => dxf);
for (const turn of [0, 1, 2, 3]) {
  const w = turn % 2 ? g.h : g.w, h = turn % 2 ? g.w : g.h;
  const out = toDxf({ W: 48, H: 96, sheets: [{ placed: [{ x: 1, y: 1, w, h, turn, rot: turn === 1, part: { ...g, label: 'a' } }] }] }, 'test', [], 1).split('\r\n');
  let n = 0; for (let i = 0; i + 1 < out.length; i += 2) if (out[i] === '42') { n++; if (Math.abs(Math.abs(+out[i + 1]) - b) > 1e-6) n = NaN; }
  check(`uploaded plate, turned ${turn * 90}: 4 arcs in the batch DXF`, n === 4, n);
  // In mm: the units say so, the sheet is 1219.2 x 2438.4, and the 10 x 8 plate is 254 x 203.2 with its corner at 25.4, 25.4.
  const val = (k) => out[out.indexOf(k) + 2], box = (layer) => { const xs = [], ys = []; for (let i = 0; i + 1 < out.length; i += 2) if (out[i + 1] === 'VERTEX' && out[i + 3] === layer) { xs.push(+out[i + 5]); ys.push(+out[i + 7]); } return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]; };
  const near = (a, w2) => a.every((v, i) => Math.abs(v - w2[i]) < 0.001), sheet = [...new Set(out.filter((l) => /^SHEET/.test(l)))][0];
  check(`uploaded plate, turned ${turn * 90}: in mm`, val('$INSUNITS') === '4' && near(box(sheet), [0, 0, 1219.2, 2438.4]) && near(box('CUT_OUTSIDE'), [25.4, 25.4, 25.4 + w * 25.4, 25.4 + h * 25.4]), `${val('$INSUNITS')} ${box(sheet)} ${box('CUT_OUTSIDE')}`);
}
// The same plate as a LightBurn file: 8 curves (two to a corner), each point with a curve leaving has a c0 handle and each one with a
// curve arriving a c1, and the middle of every curve is 3" from its corner's center.
{
  const x = toLbrn2({ W: 20, H: 20, placed: [{ x: 0, y: 0, w: g.w, h: g.h, turn: 0, part: { ...g, label: 'a' } }] });
  const [, vl, pl] = [...x.matchAll(/<VertList>(.*?)<\/VertList>\s*<PrimList>(.*?)<\/PrimList>/g)].at(-1);
  const V = [...vl.matchAll(/V([-\d.]+) ([-\d.]+)c0x([-\d.]+)(?:c0y([-\d.]+))?c1x([-\d.]+)(?:c1y([-\d.]+))?/g)].map((m) => m.slice(1).map((n) => (n === undefined ? NaN : +n / 25.4)));
  const B = [...pl.matchAll(/B(\d+) (\d+)/g)].map((m) => [V[+m[1]], V[+m[2]]]);
  const centers = [[3, 3], [7, 3], [7, 5], [3, 5]];
  const off = B.map(([p, q]) => { const m = [0, 1].map((i) => (p[i] + 3 * p[2 + i] + 3 * q[4 + i] + q[i]) / 8); return Math.min(...centers.map((c) => Math.abs(Math.hypot(m[0] - c[0], m[1] - c[1]) - 3))); });
  check('LightBurn file: 8 true curves on the plate', B.length === 8 && off.every((d) => d < 1e-4), JSON.stringify(off));
  check('LightBurn file: closed all the way around', [...pl.matchAll(/[LB]\d+ \d+/g)].length === V.length && pl.endsWith(' 0'), pl);
}
console.log(bad ? `${bad} failed` : 'all good');
process.exitCode = bad ? 1 : 0;
