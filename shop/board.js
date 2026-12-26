// Spoilboard builder (Matt, 2026-12-26): spoilboards, MFT-style tops, and vacuum boards. Sizes in, one cut drawing out. cnc-spoilboard.html
// shows it and prices the drawing with the same code as an upload; the order carries that drawing, so checkout and the weekly batch treat it
// like any customer file.
//
// Everything is cut from the top face, so no board is ever turned over: outline and through holes on CUT, counterbores, T-track slots,
// and vacuum grooves on POCKET_<depth>in, and the optional ruled lines on ENGRAVE. No two shapes on one pocket layer overlap.
//
// All sizes in inches. x runs left to right and y front to back, from the board's front left corner. t is the sheet's real thickness.
import { parseDrawing, measure, withCarve, previewPath } from './drawing.js';

export const LIMITS = { size: [1.5, 95.5], edge: 0.18, rim: 0.1, web: 0.125, holes: 1500, tracks: 12, under: 0.1875, floor: 0.1875, zone: 4 };
export const SHALLOW = 0.25;       // the deepest counterbore in a 1/2" sheet (Matt, 2026-12-26)
export const TRACK_ROOM = 0.010;   // added to a T-track slot's width and depth, Matt's slot clearance
const r4 = (n) => Math.round(n * 1e4) / 1e4, r3 = (n) => Math.round(n * 1e3) / 1e3, e = 1e-6;
export const inch = (n) => `${Math.round(n * 1000) / 1000}″`;

// Hole sizes makers print for their own threaded inserts ("Spoil board library" in Drive, Features tab).
export const INSERTS = [
  { id: 'm6-hex', name: 'M6, E-Z Hex', dia: 9.13 / 25.4 }, { id: 'm6-knife', name: 'M6, E-Z Knife', dia: 9.92 / 25.4 }, { id: 'm6-accu', name: 'M6, Accu', dia: 8.5 / 25.4 },
  { id: '14-hex', name: '1/4-20, E-Z Hex', dia: 9.13 / 25.4 }, { id: '14-knife', name: '1/4-20, E-Z Knife', dia: 9.92 / 25.4 },
  { id: 'm5-accu', name: 'M5, Accu', dia: 7.5 / 25.4 }, { id: 'm5-knife', name: 'M5, E-Z Knife', dia: 9.92 / 25.4 },
  { id: 'm8-hex', name: 'M8 or 5/16-18, E-Z Hex', dia: 11.11 / 25.4 },
];
// T-track by the bolt it takes: the track's own width and depth (Veritas, Rockler).
export const TRACKS = [{ id: '14', name: '1/4″ T-bolt track', w: 0.75, deep: 0.375 }, { id: '516', name: '5/16″ T-bolt track', w: 0.875, deep: 0.4375 }];
// Outside diameters of the PVC pipe that goes in a vacuum port (ASTM D1785).
export const PIPES = [{ id: '1', name: '1″ PVC pipe', dia: 1.315 }, { id: '1.5', name: '1 1/2″ PVC pipe', dia: 1.9 }, { id: '2', name: '2″ PVC pipe', dia: 2.375 }];
export const PIPE_ROOM = 0.02;

// Bolt holes in even rows: n across and m deep, the outer ones inset from the edges. ring: only the ones around the outside.
export function boltRows({ w, h }, { nx = 2, ny = 2, ix = 0.75, iy = 0.75, ring = false } = {}) {
  const line = (n, size, inset) => (n < 2 ? [size / 2] : Array.from({ length: n }, (_, i) => r4(inset + (i * (size - 2 * inset)) / (n - 1))));
  const xs = line(nx, w, ix), ys = line(ny, h, iy);
  return ys.flatMap((y, j) => xs.map((x, i) => [x, y, i, j])).filter(([, , i, j]) => !ring || i === 0 || j === 0 || i === nx - 1 || j === ny - 1).map(([x, y]) => [x, y]);
}
// "1.5, 2" on each line -> [[1.5, 2], ...]; read turns one number into inches (NaN when it can't).
export function readSpots(text, read) {
  const out = [], bad = [];
  String(text || '').split(/\n|;/).forEach((l, i) => { const s = l.trim(); if (!s) return; const q = s.split(/\s*,\s*|\t+|\s{2,}/).filter(Boolean), p = (q.length === 2 ? q : s.split(/\s+/)).map((v) => read(v)); if (p.length === 2 && p.every((n) => n >= 0)) out.push(p.map(r4)); else bad.push(i + 1); });
  return { spots: out, bad };
}

const reach = (m) => Math.max(m.bore || 0, m.slot ? Math.max(...m.slot) : m.through) / 2;   // how far a bolt hole goes from its center
const ofRect = (x, y, [x0, y0, x1, y1]) => Math.hypot(Math.max(x0 - x, 0, x - x1), Math.max(y0 - y, 0, y - y1));

// b: { w, h, t, wood (true for plywood, which can be cut thinner under a track), r (corner radius), say,
//      mount: { at: [[x, y]], through | slot: [long, short], bore, deep, makerT } | null,
//      grid: { dia, step, x, y (first hole; 0 = centered), edge, what } | null,
//      tracks: { n, along: 'x' | 'y', w, deep } | null, lines: step | 0,
//      vac: { zones: 1 | 2 | 4, step, gw, gd, port, gasket: { w, deep } | null, border } | null }
export function design(b) {
  const say = b.say || inch, errors = [], warnings = [], { w, h, t } = b, L = LIMITS, r = b.r > 0 ? b.r : 0;
  const none = { ok: false, errors, warnings, w, h, t, r, mounts: [], holes: [], tracks: [], zones: [], lines: [], grid: null, left: t };
  for (const [n, name] of [[w, 'Width'], [h, 'Depth']]) if (!(n >= L.size[0] - e && n <= L.size[1] + e)) errors.push(`${name} can be ${say(L.size[0])} to ${say(L.size[1])}.`);
  if (r > Math.min(w, h) / 2 + e || Number.isNaN(b.r)) errors.push('The corner radius is too big for this board.');
  if (errors.length) return none;
  let left = t;
  const pocket = (d, keep, what) => { if (!(d >= 1 / 32 - e)) errors.push(`Enter how deep ${what} should be.`); else if (t - d < keep - e) errors.push(`${what[0].toUpperCase() + what.slice(1)} can be up to ${say(Math.floor((t - keep) * 1000) / 1000)} deep in this sheet.`); left = Math.min(left, t - d); return r3(d); };

  // ---------- bolt holes ----------
  const mounts = [];
  if (b.mount && b.mount.at.length) {
    const m = b.mount, wide = m.slot ? Math.max(...m.slot) : m.through;
    if (!(m.slot ? Math.min(...m.slot) : m.through) || !(wide >= 0.125 - e)) errors.push(`Bolt holes can be ${say(0.125)} or bigger.`);
    else if (m.bore > 0 && m.bore < wide + 0.04) errors.push('The counterbore has to be wider than the bolt hole.');
    // The maker's screws are sized for the maker's board: keep the same wood under the head in ours.
    let deep = m.bore > 0 ? m.deep : 0;
    if (deep > 0 && m.makerT > 0) { if (t < m.makerT - 0.08) errors.push(`This machine’s board is ${say(m.makerT)} thick. Pick a thicker sheet, so your screws still fit.`); else deep = Math.max(1 / 32, t - (m.makerT - m.deep)); }
    if (m.bore > 0) deep = pocket(deep, t < 0.6 ? Math.max(L.under, t - SHALLOW) : L.under, 'the counterbores');
    if (!errors.length) for (const [x, y] of m.at) {
      const one = { x, y, ...(m.slot ? { slot: m.slot } : { through: m.through }), ...(m.bore > 0 ? { bore: m.bore, deep } : {}) }, q = reach(one), room = Math.min(x, y, w - x, h - y);
      if (room - q < L.rim - e || room - (m.slot ? Math.min(...m.slot) : m.through) / 2 < L.edge - e) { errors.push(`The bolt hole at ${say(x)}, ${say(y)} is off the board or too close to its edge.`); break; }
      const near = mounts.find((o) => Math.hypot(o.x - x, o.y - y) < reach(o) + q + L.web - e);
      if (near) { errors.push(`The bolt holes at ${say(near.x)}, ${say(near.y)} and ${say(x)}, ${say(y)} are too close together.`); break; }
      mounts.push(one);
    }
  }

  // ---------- T-track slots, open at both ends, spread evenly and moved aside where they would hit a bolt hole ----------
  const tracks = [];
  if (b.tracks && b.tracks.n > 0) {
    const k = b.tracks, up = k.along === 'y', span = up ? w : h, len = up ? h : w, sw = k.w + TRACK_ROOM;
    if (!(k.w >= 0.35 && k.w <= 2)) errors.push('Enter the width of your T-track.');
    else if (!(k.deep > 0)) errors.push('Enter the depth of your T-track.');
    else if (k.n > L.tracks) errors.push(`Up to ${L.tracks} tracks here. For more, ask us.`);
    else if (b.wood ? t - k.deep - TRACK_ROOM < 0.3125 - e : t < 2 * k.deep - e) errors.push(`This sheet is too thin for a ${say(k.deep)} deep track. ${b.wood ? 'Pick a thicker one.' : `In MDF it takes a sheet at least ${say(2 * k.deep)} thick.`}`);
    else {
      const deep = pocket(k.deep + TRACK_ROOM, 0.25, 'the T-track slots'), gap = span / k.n; let moved = 0;
      const clear = (c) => c - sw / 2 >= 0.375 - e && c + sw / 2 <= span - 0.375 + e && mounts.every((m) => Math.abs((up ? m.x : m.y) - c) >= sw / 2 + reach(m) + 0.25 - e) && tracks.every((o) => Math.abs(o.c - c) >= sw + 0.5 - e);
      for (let i = 0; i < k.n && !errors.length; i++) {
        const want = (i + 0.5) * gap; let c = null;
        for (let d = 0; d <= gap * 0.45 && c === null; d += 1 / 32) c = clear(want - d) ? want - d : clear(want + d) ? want + d : null;
        if (c === null) { errors.push(k.n * (sw + 0.5) + 0.25 > span ? 'There isn’t room for that many tracks.' : 'A track would run through the bolt holes. Try another number of tracks, or run them the other way.'); break; }
        if (Math.abs(c - want) > e) moved++;
        tracks.push({ c: r4(c), deep, box: (up ? [c - sw / 2, 0, c + sw / 2, len] : [0, c - sw / 2, len, c + sw / 2]).map(r4) });
      }
      if (moved && !errors.length) warnings.push(`${moved === 1 ? 'One track sits' : `${moved} tracks sit`} off the even spacing to miss the bolt holes.`);
    }
  }

  // ---------- the grid of clamp, dog, or pin holes ----------
  const holes = []; let grid = null;
  if (b.grid) {
    const g = b.grid, R = g.dia / 2, keep = Math.max(g.edge || 0, R + 0.25), what = g.what || 'holes';
    if (!(g.dia >= 0.125 - e && g.dia <= 3)) errors.push(`Enter a hole size of ${say(0.125)} or more.`);
    else if (!(g.step >= g.dia + 0.25 - e)) errors.push(`Space the ${what} at least ${say(r3(g.dia + 0.25))} apart.`);
    else {
      const line = (size, first) => { if (first > 0) { const n = Math.floor((size - first - Math.min(first, keep)) / g.step + 1e-3) + 1; return n > 0 ? Array.from({ length: n }, (_, i) => r4(first + i * g.step)) : []; } const n = Math.floor((size - 2 * keep) / g.step + 1e-3) + 1; return n > 0 ? Array.from({ length: n }, (_, i) => r4((size - (n - 1) * g.step) / 2 + i * g.step)) : []; };
      const xs = line(w, g.x), ys = line(h, g.y);
      if (xs.length && (xs[0] < R + L.edge - e || ys[0] < R + L.edge - e)) errors.push(`The first ${what.replace(/s$/, '')} is too close to the edge.`);
      else if (!xs.length || !ys.length) errors.push(`The board is too small for those ${what}.`);
      else if (xs.length * ys.length > L.holes) errors.push(`That’s ${(xs.length * ys.length).toLocaleString('en-US')} holes. Space them farther apart, or ask us for a quote.`);
      else {
        let out = 0;
        for (const y of ys) for (const x of xs) {
          if (mounts.some((m) => Math.hypot(m.x - x, m.y - y) < reach(m) + R + L.web - e) || tracks.some((k) => ofRect(x, y, k.box) < R + L.web - e)) { out++; continue; }
          holes.push([x, y]);
        }
        grid = { cols: xs.length, rows: ys.length, step: g.step, dia: g.dia, first: [xs[0], ys[0]], out };
        if (!holes.length) errors.push('None of those holes miss the tracks and bolt holes. Change the spacing.');
        else if (out) warnings.push(`${out} ${out === 1 ? 'hole is' : 'holes are'} left out where ${tracks.length && mounts.length ? 'the tracks and bolt holes are' : tracks.length ? 'the tracks are' : 'the bolt holes are'}.`);
      }
    }
  }

  // ---------- vacuum zones: one connected groove each, a spine with ribs, so it cuts as a single pocket and every rib reaches the port ----------
  const zones = [];
  if (b.vac) {
    const v = b.vac, g = v.gasket, land = 0.375, many = v.zones;
    const border = Math.max(v.border || 1, mounts.length ? Math.max(...mounts.map((m) => Math.min(m.x, w - m.x, m.y, h - m.y) + reach(m))) + 0.25 : 0), between = g ? 0.5 : 0.75;
    if (!(v.gw >= 0.34 && v.gw <= 1)) errors.push(`Grooves can be ${say(0.375)} to ${say(1)} wide.`);
    if (!(v.step >= v.gw + 0.375 - e)) errors.push(`Space the grooves at least ${say(r3(v.gw + 0.375))} apart.`);
    if (!(v.port >= 0.25)) errors.push('Enter the size of the vacuum port.');
    if (g && !(g.w >= 0.125 - e && g.w <= 0.75)) errors.push(`The gasket groove can be ${say(0.125)} to ${say(0.75)} wide.`);
    const gd = pocket(v.gd, L.floor, 'the grooves'), sd = g ? pocket(g.deep, L.floor, 'the gasket groove') : 0;
    const nx = many === 4 ? (w > 2.2 * h ? 4 : h > 2.2 * w ? 1 : 2) : many === 2 && w >= h ? 2 : 1, ny = many / nx;
    const zw = (w - 2 * border - (nx - 1) * between) / nx, zh = (h - 2 * border - (ny - 1) * between) / ny;
    if (!errors.length && Math.min(zw, zh) < Math.max(L.zone, v.port + 1.5 + (g ? 2 * (g.w + land) : 0))) errors.push(many > 1 ? 'The zones come out too small. Use fewer, or make the board bigger.' : 'The board is too small for that port and border.');
    if (!errors.length) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const x0 = border + i * (zw + between), y0 = border + j * (zh + between), ring = g ? { outer: [x0, y0, x0 + zw, y0 + zh].map(r4), inner: [x0 + g.w, y0 + g.w, x0 + zw - g.w, y0 + zh - g.w].map(r4), deep: sd } : null;
      const q = g ? g.w + land : 0, f = [x0 + q, y0 + q, x0 + zw - q, y0 + zh - q];
      zones.push({ ring, deep: gd, ...ribs(f, v.gw, v.step), port: [r4((f[0] + f[2]) / 2), r4((f[1] + f[3]) / 2), v.port + PIPE_ROOM] });
    }
  }

  // ---------- ruled lines ----------
  const lines = [];
  if (b.lines > 0) {
    const inset = 0.25, s = b.lines;
    if (w / s + h / s > 240) errors.push('Those lines are too close together for a board this size.');
    else for (const [size, far, up] of [[w, h, true], [h, w, false]]) { const n = Math.floor((size / 2 - inset - 0.1) / s); for (let i = -n; i <= n; i++) { const c = r4(size / 2 + i * s); lines.push(up ? [c, inset, c, r4(far - inset)] : [inset, c, r4(far - inset), c]); } }
  }
  if (errors.length) return { ...none, errors: [...new Set(errors)] };
  return { ok: true, errors, warnings, w, h, t, r, mounts, holes, tracks, zones, lines, grid, left: r3(left) };
}

// One zone's groove as a single closed outline: a spine up the middle of the long way, and ribs across it no more than step apart.
function ribs([x0, y0, x1, y1], gw, step) {
  const tall = y1 - y0 >= x1 - x0, A = tall ? [x0, x1] : [y0, y1], B = tall ? [y0, y1] : [x0, x1], mid = (A[0] + A[1]) / 2, len = B[1] - B[0] - gw;
  const n = Math.max(2, Math.ceil(len / step - e) + 1), at = Array.from({ length: n }, (_, i) => B[0] + (i * len) / (n - 1)), right = [], left = [];
  for (const s of at) { right.push([mid + gw / 2, s], [A[1], s], [A[1], s + gw], [mid + gw / 2, s + gw]); left.push([mid - gw / 2, s], [A[0], s], [A[0], s + gw], [mid - gw / 2, s + gw]); }
  const pts = [...right.slice(1, -1), ...left.reverse().slice(1, -1)];
  return { groove: pts.map(([a, b]) => (tall ? [a, b] : [b, a]).map(r4)), ribs: n, apart: len / (n - 1) };
}

// ---------- the drawing: one SVG at full size, y down, 1 inch of room around the board ----------
export function toSvg(D) {
  const layers = new Map(), put = (k, s) => { if (!layers.has(k)) layers.set(k, []); layers.get(k).push(s); };
  const X = (x) => r4(x + 1), Y = (y) => r4(D.h - y + 1), dot = (x, y, dia) => `<circle cx="${X(x)}" cy="${Y(y)}" r="${r4(dia / 2)}"/>`;
  const rect = ([x0, y0, x1, y1], rx = 0) => `<rect x="${X(x0)}" y="${Y(y1)}" width="${r4(x1 - x0)}" height="${r4(y1 - y0)}"${rx ? ` rx="${r4(rx)}"` : ''}/>`;
  const over = 0.17;   // slots run this far past the board's edges, so the bit clears the ends (as in speaker-box.js)
  put('CUT', rect([0, 0, D.w, D.h], D.r));
  for (const m of D.mounts) { put('CUT', m.slot ? rect([m.x - m.slot[0] / 2, m.y - m.slot[1] / 2, m.x + m.slot[0] / 2, m.y + m.slot[1] / 2], Math.min(...m.slot) / 2) : dot(m.x, m.y, m.through)); if (m.bore) put(`POCKET_${m.deep}in`, dot(m.x, m.y, m.bore)); }
  for (const [x, y] of D.holes) put('CUT', dot(x, y, D.grid.dia));
  for (const k of D.tracks) { const [a, b, c, d] = k.box; put(`POCKET_${k.deep}in`, rect(a === 0 ? [-over, b, c + over, d] : [a, -over, c, d + over])); }
  for (const z of D.zones) {
    put('CUT', dot(...z.port));
    if (z.ring) { put(`POCKET_${z.ring.deep}in`, rect(z.ring.outer, 0.5)); put(`POCKET_${z.ring.deep}in`, rect(z.ring.inner, 0.25)); }
    put(`POCKET_${z.deep}in`, `<path d="M${z.groove.map(([x, y]) => `${X(x)},${Y(y)}`).join('L')}Z"/>`);
  }
  for (const [a, b, c, d] of D.lines) put('ENGRAVE', `<path d="M${X(a)},${Y(b)}L${X(c)},${Y(d)}"/>`);
  const W = r4(D.w + 2), H = r4(D.h + 2);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}in" height="${H}in" viewBox="0 0 ${W} ${H}" fill="none" stroke="#000" stroke-width="0.02">\n${[...layers].map(([k, a]) => `<g id="${k}">${a.join('')}</g>`).join('\n')}\n</svg>\n`;
}
export const isPlain = (D) => !D.mounts.length && !D.holes.length && !D.tracks.length && !D.zones.length && !D.lines.length;
export const fileName = (D, what = 'board') => `${what}-${[D.w, D.h].map((n) => Math.round(n * 100) / 100).join('x')}in.svg`;

// The order lines: the board, and for a vacuum board its MDF top sheets. { name, text, lines: [{ name, item, preview }] }. A plain board and the
// top sheets are plain shapes in the price tool, with no drawing and no drawing setup charge, so text is null when there's nothing to upload.
export function orderLines(D, { material, thickness, qty = 1, what = 'board', label = 'Board', note = '', tops = 0, topThickness = '0.5' }) {
  const sheet = (m, t, n, words) => ({ kind: 'shape', shape: D.r > 0 ? 'rounded' : 'rect', ...(D.r > 0 ? { radius: D.r } : {}), width: D.w, height: D.h, holes: 'none', material: m, thickness: t, process: 'router', edge: 'cut', qty: n, note: words });
  const lines = [], name = fileName(D, what); let text = null;
  if (isPlain(D)) lines.push({ name: label, item: sheet(material, thickness, qty, note || label), preview: () => undefined });
  else {
    text = toSvg(D);
    const m = measure(parseDrawing(text, name), 'auto', { rev: 2 }), ops = m.fileOps;
    lines.push({ name: label, m, preview: () => previewPath(m, 4000), item: { kind: 'file', rev: 2, fileName: name, units: 'auto', ops, material, thickness, process: 'router', edge: 'cut', qty, note: note || label,
      width: m.width, height: m.height, cutLength: m.cutLength, pierces: m.pierces, insideRadius: m.insideRadius, groups: withCarve(m, ops), ...(m.tooMany ? { tooMany: true } : {}) } });
  }
  if (tops > 0) lines.push({ name: 'Top sheet', item: sheet('mdf', topThickness, tops * qty, 'Vacuum board top sheet'), preview: () => undefined });
  return { name, text, lines };
}
