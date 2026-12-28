// Looks for slots drawn for the wrong sheet: a 0.75" slot for plywood that measures 0.709", or a slot with no room in it at all.
// It only warns. It never changes a drawing, and it can't tell whether a whole piece will go together.
//   fitCheck(m, ops, { t, sure }) -> [{ width, n, groups, runs, tight, loose, snug }]   sizes in inches
// m comes from measure() in drawing.js, ops says what each group of shapes is, t is what the sheet measures, sure whether that's known.
const NOMINAL = [1 / 8, 3 / 16, 1 / 4, 3 / 8, 1 / 2, 5 / 8, 3 / 4, 1];
export const ROOM = 0.01;          // how much wider than the sheet a slot should be (the drawing rules say the same)
const LOOSE = 0.019, SNUG = 0.003; // looser than this is worth a warning, and so is less room than this

// Straight edges: runs of points on one line, joined.
function edges(pts) {
  const n = pts.length, p = [];
  for (let i = 0; i < n; i++) { const q = pts[i], l = p[p.length - 1]; if (!l || Math.hypot(q[0] - l[0], q[1] - l[1]) > 1e-4) p.push(q); }
  while (p.length > 2 && Math.hypot(p[0][0] - p[p.length - 1][0], p[0][1] - p[p.length - 1][1]) < 1e-4) p.pop();
  if (p.length < 4) return [];
  const flat = (a, b, c) => { const x = b[0] - a[0], y = b[1] - a[1], L = Math.hypot(x, y) || 1; return Math.abs((c[0] - a[0]) * y - (c[1] - a[1]) * x) / L < 5e-4 && (c[0] - b[0]) * x + (c[1] - b[1]) * y > 0; };
  let from = p.findIndex((_, i) => !flat(p[(i - 1 + p.length) % p.length], p[i], p[(i + 1) % p.length])); if (from < 0) return [];
  const q = [...p.slice(from), ...p.slice(0, from), p[from]], out = [];
  for (let i = 0; i < q.length - 1;) { let j = i + 1; while (j < q.length - 1 && flat(q[i], q[j], q[j + 1])) j++; const [a, b] = [q[i], q[j]], L = Math.hypot(b[0] - a[0], b[1] - a[1]); out.push({ a, b, L, x: (b[0] - a[0]) / L, y: (b[1] - a[1]) / L }); i = j; }
  return out;
}
const areaOf = (p) => { let s = 0; for (let i = 0, j = p.length - 1; i < p.length; j = i++) s += p[j][0] * p[i][1] - p[i][0] * p[j][1]; return s / 2; };

// Pairs of straight edges that face each other across empty space. air: which side of an edge is empty (1: its left, y down).
function gaps(pts, air, min, max) {
  const e = edges(pts), found = [], side = areaOf(pts) > 0 ? air : -air;
  for (let i = 0; i < e.length; i++) for (let j = i + 1; j < e.length; j++) {
    const A = e[i], B = e[j]; if (A.L < min || B.L < min || A.x * B.x + A.y * B.y > -0.9998) continue;
    const nx = -A.y * side, ny = A.x * side, d = (B.a[0] - A.a[0]) * nx + (B.a[1] - A.a[1]) * ny; if (d < min || d > max) continue;
    const at = (p) => (p[0] - A.a[0]) * A.x + (p[1] - A.a[1]) * A.y, lo = Math.max(0, Math.min(at(B.a), at(B.b))), hi = Math.min(A.L, Math.max(at(B.a), at(B.b)));
    if (hi - lo < 1.2 * d) continue;
    found.push({ i, j, d, lo, hi, A, nx, ny, e });
  }
  return found;
}
// One end of an open notch must be closed off by the drawing itself, with everything between the two sides staying inside the notch.
function closed(g) {
  const { e, i, j, d, A, nx, ny, lo, hi } = g, n = e.length;
  const between = (a, b) => { let len = 0; for (let k = (a + 1) % n, c = 0; k !== b && c < n; k = (k + 1) % n, c++) { len += e[k].L; for (const p of [e[k].a, e[k].b]) { const v = (p[0] - A.a[0]) * nx + (p[1] - A.a[1]) * ny; if (v < -0.35 * d || v > 1.35 * d) return false; } if (len > 5 * d + 2 * (hi - lo)) return false; } return len > 0; };
  return between(i, j) || between(j, i);
}

export function fitCheck(m, ops, { t, sure = true }) {
  if (!sure || !(t > 0)) return [];
  const k = m.scale, b = m.bounds, near = NOMINAL.reduce((a, x) => (Math.abs(x - t) < Math.abs(a - t) ? x : a)), found = [];
  if (m.contours.reduce((s, c) => s + c.pts.length, 0) > 60000) return [];
  m.contours.forEach((c, i) => {
    if (!c.closed || c.pts.length < 4 || c.pts.length > 4000) return;
    const role = m.role[i], g = m.groupOf[i], out = role === 'outline' || role === 'island', op = out ? 't' : ops[g];
    if (!out && op !== 't' && typeof op !== 'number') return;
    const pts = c.pts.map(([x, y]) => [(x - b.x) * k, (y - b.y) * k]);
    let best = gaps(pts, out ? -1 : 1, t * 0.9, Math.max(near, t) + 0.03);
    // A hole is a slot when it's little more than the space between its two long sides. A notch is one when it's deeper than it is wide:
    // the short notches of a box corner are as deep as the sheet is thick, and their width has nothing to do with it.
    if (out) best = best.filter((x) => x.hi - x.lo >= 1.5 * x.d && Math.abs(x.hi - x.lo - t) > 0.06 && closed(x));
    else { const a = Math.abs(areaOf(pts)); best = best.filter((x) => a < x.d * (x.hi - x.lo) * 1.35).sort((x, y) => (y.hi - y.lo) - (x.hi - x.lo)).slice(0, 1); }
    for (const x of best) {
      const loose = Math.abs(x.d - near) < 0.02 && x.d - t > LOOSE, tight = x.d < t + SNUG; if (!loose && !tight) continue;
      const P = (s, v) => [x.A.a[0] + x.A.x * s + x.nx * v, x.A.a[1] + x.A.y * s + x.ny * v];
      found.push({ width: x.d, loose, tight, g, run: [P(x.lo, 0), P(x.hi, 0), P(x.hi, x.d), P(x.lo, x.d), P(x.lo, 0)] });
    }
  });
  const by = new Map();
  for (const f of found) { const w = Math.round(f.width * 500) / 500, key = `${f.loose}${w}`; if (!by.has(key)) by.set(key, { width: Math.round(f.width * 1000) / 1000, n: 0, groups: [], runs: [], loose: f.loose, tight: f.tight, snug: Math.round((t + ROOM) * 1000) / 1000 }); const x = by.get(key); x.n++; x.runs.push(f.run); if (f.g >= 0 && !x.groups.includes(f.g)) x.groups.push(f.g); }
  return [...by.values()].sort((a, c) => c.n - a.n);
}

// What the page says about them, in plain words.
export function fitWords(list, { t, name }) {
  const three = (v) => `${v.toFixed(3).replace(/0$/, '')}″`;
  return list.map((f) => {
    const one = f.n === 1, them = one ? 'it' : 'them', wide = three(f.width);
    const what = `${one ? 'One slot is' : `${f.n} slots are`} ${wide} wide, and ${name} measures ${three(t)}.`;
    return `${what} If a piece of this sheet goes in ${them}, ${f.loose ? 'it will be loose' : f.width < t - 5e-4 ? 'it won’t fit' : 'there’s no room for it to slide in'}. A snug slot is ${three(f.snug)}.`;
  });
}
