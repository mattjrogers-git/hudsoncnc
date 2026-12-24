// Fits parts together by their true shape, the way VCarve's nesting does (Matt, 2026-12-24: "nest the parts like I would on
// VCarve so we don't have to do it again"). nest.js decides what to nest, what's left worth keeping, and which of the
// layouts tried here is best.
//
// Everything sits on a fine grid (CELL inches) that starts at the sheet's margin corner. A part is the set of cells its
// solid shape touches (holes are filled: nothing is nested in a cutout, which would come loose). A placed part also takes
// every cell closer to it than the spacing. For each part still to place, `blocked` has one bit per grid spot, set when
// the part can't go there; placing a part sets the bits it rules out. The next spot is then the lowest clear bit. Rounding
// always goes the safe way, so parts are never closer than the spacing.

// The cells a shape touches, or comes within s of: one list of [from, to) runs per row. rings: closed outlines (filled) and
// open lines, in inches, inside 0..w x 0..h. Rows start at row0 (negative when s > 0).
export function mask(rings, w, h, cell, s = 0) {
  const pad = s > 0 ? Math.ceil(s / cell - 1e-9) : 0, n = Math.max(1, Math.ceil(h / cell - 1e-7)), rows = [];
  const segs = [];
  for (const { pts, closed } of rings) for (let i = 0; i + (closed ? 0 : 1) < pts.length; i++) segs.push([pts[i], pts[(i + 1) % pts.length], closed]);
  for (let j = -pad; j < n + pad; j++) {
    const y0 = j * cell, y1 = y0 + cell, ym = (y0 + y1) / 2, iv = [], cross = [];
    for (const [p, q, closed] of segs) {
      const r = reach(p, q, y0, y1, s, closed);
      if (r) iv.push(r);
      if (closed && (p[1] <= ym) !== (q[1] <= ym)) cross.push(p[0] + ((ym - p[1]) * (q[0] - p[0])) / (q[1] - p[1]));
    }
    cross.sort((a, b) => a - b);
    for (let i = 0; i + 1 < cross.length; i += 2) iv.push([cross[i], cross[i + 1]]);
    // An outline that touches a grid line exactly doesn't take the next cell.
    const runs = iv.map(([a, b]) => { const f = Math.floor(a / cell + 1e-6); return [f, Math.max(f + 1, Math.ceil(b / cell - 1e-6))]; }).sort((a, b) => a[0] - b[0]);
    const out = [];
    for (const [a, b] of runs) { const l = out[out.length - 1]; if (l && a <= l[1]) l[1] = Math.max(l[1], b); else out.push([a, b]); }
    rows.push(out);
  }
  return { rows, row0: -pad, key: JSON.stringify(rows) };
}
// The x-range of the points in the strip y0..y1 that are on the line p-q (s = 0) or closer than s to it, or null.
function reach(p, q, y0, y1, s, closed) {
  let [ax, ay] = p, [bx, by] = q;
  if (ay > by) [ax, ay, bx, by] = [bx, by, ax, ay];
  const flat = by - ay < 1e-9, k = flat ? 0 : (bx - ax) / (by - ay), at = (y) => ax + (y - ay) * k;
  if (s <= 0) {
    // An edge along a grid line is the end of a shape, not part of the next row; a loose line is kept in both.
    if (flat) return (closed ? ay > y0 + 1e-6 && ay < y1 - 1e-6 : ay >= y0 - 1e-9 && ay <= y1 + 1e-9) ? [Math.min(ax, bx), Math.max(ax, bx)] : null;
    if (by <= y0 + 1e-6 || ay >= y1 - 1e-6) return null;
    const u = at(Math.max(ay, y0)), v = at(Math.min(by, y1));
    return [Math.min(u, v), Math.max(u, v)];
  }
  s -= 1e-6;
  let lo = Infinity, hi = -Infinity;
  const see = (x, d) => { const r = Math.sqrt(Math.max(0, s * s - d * d)); if (x - r < lo) lo = x - r; if (x + r > hi) hi = x + r; };
  if (flat) { const d = Math.max(0, y0 - ay, ay - y1); if (d >= s) return null; see(ax, d); see(bx, d); return [lo, hi]; }
  const u = Math.max(ay, y0), v = Math.min(by, y1);
  if (u <= v) { see(at(u), 0); see(at(v), 0); }
  // The parts of the line above and below the strip that are close enough: their ends, and where the reach peaks.
  const peak = (Math.abs(k) * s) / Math.sqrt(1 + k * k);
  const beyond = (d0, d1, x) => { if (d0 >= d1) return; for (const d of [d0, d1, peak]) if (d >= d0 && d <= d1) see(x(d), d); };
  beyond(Math.max(0, ay - y1), Math.min(s, by - y1), (d) => at(y1 + d));
  beyond(Math.max(0, y0 - by), Math.min(s, y0 - ay), (d) => at(y0 - d));
  return hi >= lo ? [lo, hi] : null;
}
// A part's shapes turned by quarter turns (counterclockwise), and turned over top to bottom for a sheet worked upside down.
export function turned(rings, w, h, turn, over) {
  const f = [(x, y) => [x, y], (x, y) => [h - y, x], (x, y) => [w - x, h - y], (x, y) => [y, w - x]][turn], H = turn % 2 ? w : h;
  return rings.map((r) => ({ closed: r.closed, pts: r.pts.map(([x, y]) => { const q = f(x, y); return over ? [q[0], H - q[1]] : q; }) }));
}

// Where part b can't go around a placed part a: runs of offsets (b's corner less a's), in cells, as a flat list of
// [row, from, to) in row order.
function keepOff(a, b) {
  const flat = [], A = a.near, B = b.solid, first = A.row0 - (B.rows.length - 1);
  for (let dy = first; dy < A.row0 + A.rows.length; dy++) {
    const iv = [];
    for (let i = Math.max(0, A.row0 - dy); i < B.rows.length; i++) {
      const j = dy + i - A.row0;
      if (j >= A.rows.length) break;
      const ra = A.rows[j], rb = B.rows[i];
      for (let m = 0; m < ra.length; m++) for (let n = 0; n < rb.length; n++) {
        const lo = ra[m][0] - rb[n][1] + 1, hi = ra[m][1] - rb[n][0], l = iv[iv.length - 1];
        if (l && lo <= l[1] && hi >= l[0]) { if (lo < l[0]) l[0] = lo; if (hi > l[1]) l[1] = hi; } else iv.push([lo, hi]);
      }
    }
    iv.sort((p, q) => p[0] - q[0]);
    let l = null;
    for (const q of iv) if (l && q[0] <= l[1]) l[1] = Math.max(l[1], q[1]); else { if (l) flat.push(dy, l[0], l[1]); l = q; }
    if (l) flat.push(dy, l[0], l[1]);
  }
  return Int16Array.from(flat);
}

// A nesting table: the shapes and sheets are set up once, then run() lays the copies out in the order given, as often as
// it's asked. shapes: [{ rings, w, h, turns(sheet) }]; sheets: [{ W, H, cutouts, over }].
export class Table {
  constructor(shapes, sheets, { margin, spacing, cell }) {
    Object.assign(this, { shapes, sheets, margin, spacing, cell, work: 0, kept: 0, poses: new Map(), offs: new Map(), live: new Map(), ways: new Map() });
  }
  // One way to lay a shape: which shape, how it's turned, and whether the sheet is worked upside down.
  pose(k, turn, over) {
    const id = `${k}:${turn}:${over ? 1 : 0}`;
    let p = this.poses.get(id);
    if (!p) {
      const { rings, w, h } = this.shapes[k], r = turned(rings, w, h, turn, over), pw = turn % 2 ? h : w, ph = turn % 2 ? w : h;
      p = { id, k, turn, w: pw, h: ph, solid: mask(r, pw, ph, this.cell), near: mask(r, pw, ph, this.cell, this.spacing) };
      this.poses.set(id, p);
    }
    return p;
  }
  // The ways a shape may lie on a sheet, without the ones that look the same.
  waysOn(k, si) {
    const s = this.sheets[si], id = `${k}@${s.grainX ? 1 : 0}${s.over ? 1 : 0}`;
    if (!this.ways.has(id)) {
      const seen = new Set();
      this.ways.set(id, this.shapes[k].turns(s).map((t) => this.pose(k, t, s.over)).filter((p) => { const q = `${p.w.toFixed(4)} ${p.h.toFixed(4)} ${p.solid.key}`; if (seen.has(q)) return false; seen.add(q); return true; }));
    }
    return this.ways.get(id);
  }
  off(a, b) {
    const id = `${a.id}|${b.id}`;
    let r = this.offs.get(id);
    if (!r) {
      r = keepOff(a, b);
      this.work += a.near.rows.length * b.solid.rows.length * 4;
      // Workers have 128 MB: start this list over when it gets big.
      if ((this.kept += r.length) > 8e6) { this.offs.clear(); this.kept = r.length; }
      this.offs.set(id, r);
    }
    return r;
  }
  // Two of a shape nested as one block, one of them turned over end for end (or not): the pair with the smallest box, when
  // it's clearly smaller than two boxes. Triangles, tapers and L shapes go down in pairs this way. Returns a shape for the
  // table, with of: [{ k, turn, x, y, w, h }], or null.
  pairOf(k) {
    const a = this.pose(k, 0, false), { w, h, rings, turns } = this.shapes[k], c = this.cell;
    let best = null;
    for (const t of [2, 0]) {
      const b = this.pose(k, t, false), off = this.off(a, b), see = (dx, dy) => {
        const W = Math.max(w, dx * c + w) - Math.min(0, dx * c), H = Math.max(h, dy * c + h) - Math.min(0, dy * c), area = W * H;
        if (!best || area < best.area - 1e-6) best = { t, dx, dy, W, H, area };
      };
      for (let r = 0; r < off.length; r += 3) { see(off[r + 1] - 1, off[r]); see(off[r + 2], off[r]); }
      see(0, off[off.length - 3] + 1);
    }
    if (!best || best.area > 1.8 * w * h) return null;
    const { t, dx, dy, W, H } = best, x0 = Math.max(0, -dx * c), y0 = Math.max(0, -dy * c), x1 = x0 + dx * c, y1 = y0 + dy * c;
    const move = (rs, x, y) => rs.map((r) => ({ closed: r.closed, pts: r.pts.map((q) => [q[0] + x, q[1] + y]) }));
    return { rings: [...move(rings, x0, y0), ...move(turned(rings, w, h, t, false), x1, y1)], w: W, h: H, turns, of: [{ k, turn: 0, x: x0, y: y0, w, h }, { k, turn: t, x: x1, y: y1, w, h }] };
  }
  board(state, si, p) {
    let b = state[si].boards.get(p.id);
    if (b) return b;
    const s = this.sheets[si], nx = Math.floor((s.W - 2 * this.margin - p.w) / this.cell + 1e-6) + 1, ny = Math.floor((s.H - 2 * this.margin - p.h) / this.cell + 1e-6) + 1;
    if (nx < 1 || ny < 1) b = { none: true };
    else {
      const words = (nx + 31) >> 5, id = `${si}#${p.id}`;
      let bits = this.live.get(id);
      if (bits) bits.fill(0); else this.live.set(id, bits = new Uint32Array(words * ny));
      b = { bits, words, nx, ny, y: 0, done: 0 };
      if (nx & 31) for (let y = 0; y < ny; y++) bits[y * words + words - 1] = (0xffffffff << (nx & 31)) >>> 0;
      (s.cutouts || []).forEach(([x, y, w, h], n) => {
        // A cut edge is held off like the sheet edge.
        const m = this.margin, c = this.cell, x0 = x - 2 * m, y0 = y - 2 * m, j0 = Math.floor(y0 / c + 1e-6), i0 = Math.floor(x0 / c + 1e-6), cut = `${si}!${n}|${p.id}`;
        let off = this.offs.get(cut);
        if (!off) { const run = [[0, Math.ceil((x0 + w + 2 * m) / c - 1e-6) - i0]]; this.offs.set(cut, off = keepOff({ near: { row0: 0, rows: Array(Math.ceil((y0 + h + 2 * m) / c - 1e-6) - j0).fill(run) } }, p)); this.kept += off.length; }
        this.block(b, off, i0, j0);
      });
      this.work += bits.length;
    }
    state[si].boards.set(p.id, b);
    return b;
  }
  block(b, off, X, Y) {
    const { bits, words, nx, ny } = b;
    for (let r = 0; r < off.length; r += 3) {
      const y = Y + off[r];
      if (y < 0) continue;
      if (y >= ny) break;
      const lo = Math.max(0, X + off[r + 1]), hi = Math.min(nx, X + off[r + 2]);
      if (hi <= lo) continue;
      const w0 = lo >> 5, w1 = (hi - 1) >> 5, at = y * words, m0 = 0xffffffff << (lo & 31), m1 = 0xffffffff >>> (31 - ((hi - 1) & 31));
      if (w0 === w1) bits[at + w0] |= m0 & m1;
      else { bits[at + w0] |= m0; for (let w = w0 + 1; w < w1; w++) bits[at + w] = 0xffffffff; bits[at + w1] |= m1; }
      this.work += w1 - w0 + 2;
    }
  }
  // The lowest spot for a pose on a sheet as it stands, leftmost in its row, or null.
  spot(state, si, p) {
    const b = this.board(state, si, p);
    if (b.none) return null;
    const placed = state[si].placed;
    for (; b.done < placed.length; b.done++) this.block(b, this.off(placed[b.done].p, p), placed[b.done].X, placed[b.done].Y);
    const { bits, words, ny } = b;
    // Spots only ever fill up, so rows found full stay full.
    for (; b.y < ny; b.y++) for (let w = 0, at = b.y * words; w < words; w++) {
      const v = ~bits[at + w];
      if (v) return { X: (w << 5) + 31 - Math.clz32(v & -v), Y: b.y };
    }
    return null;
  }
  // order: [{ k, ... }], the copies to lay out; tries: the sheet numbers to use, in order (the first with room takes the
  // part). Returns { sheets: per sheet [{ c, p, x, y }], left: the copies with no room }.
  run(order, tries, lean = 1) {
    const state = this.sheets.map(() => ({ boards: new Map(), placed: [] })), left = [];
    for (const c of order) {
      let hit = null;
      for (const si of tries) {
        for (const p of this.waysOn(c.k, si)) {
          if (c.turn !== undefined && p.turn !== c.turn && this.waysOn(c.k, si).some((q) => q.turn === c.turn)) continue;
          const at = this.spot(state, si, p);
          if (!at) continue;
          const top = at.Y * this.cell + lean * p.h;
          if (!hit || top < hit.top - 1e-6 || (top < hit.top + 1e-6 && at.X < hit.X)) hit = { ...at, top, p, si };
        }
        if (hit) break;
      }
      if (hit) state[hit.si].placed.push({ c, p: hit.p, X: hit.X, Y: hit.Y }); else left.push(c);
    }
    return { left, sheets: state.map((s, si) => s.placed.flatMap(({ c, p, X, Y }) => {
      const x = this.margin + X * this.cell, y = this.margin + Y * this.cell, of = this.shapes[p.k].of;
      if (!of) return [{ c, n: 0, turn: p.turn, w: p.w, h: p.h, x, y }];
      // A pair: each part's own box, turned with the pair (and upside down with a sheet worked that way).
      const { w: W, h: H } = this.shapes[p.k];
      return of.map((q, n) => {
        const odd = p.turn % 2, w = odd ? q.h : q.w, h = odd ? q.w : q.h, [bx, by] = [[q.x, q.y], [H - q.y - q.h, q.x], [W - q.x - q.w, H - q.y - q.h], [q.y, W - q.x - q.w]][p.turn];
        return { c, n, turn: (q.turn + p.turn) % 4, w: q.turn % 2 ? h : w, h: q.turn % 2 ? w : h, x: x + bx, y: y + (this.sheets[si].over ? p.h - by - h : by) };
      });
    })) };
  }
}
