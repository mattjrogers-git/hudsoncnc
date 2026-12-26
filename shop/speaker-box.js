// Speaker cabinet builder (Matt, 2026-12-26): box sizes in, cut panels out. speaker-boxes.html shows it and prices the drawing it makes
// with the same code as an upload; the order carries that drawing, so checkout and the weekly batch treat it like any customer file.
//
// How the box goes together: the two sides hold everything. Each has 1/4" deep rabbets on its inside face, and the front, back, top,
// and bottom sit in them; the front and back cover the ends of the top and bottom. Only the sides (rabbets) and the front (driver recess)
// have pockets, each on one face, so no panel is ever turned over. That holds for a sloped front too:
//   - the front's top edge is beveled from its front face, level with the top; its bottom edge stays square, and the sides' toes are trimmed to match
//   - the bottom is beveled from its inside face and the top from its outside face, so each lies flat against the back of the front
// A slope is the V bit's half angle: 15 degrees from the 30 degree bit, 30 from the 60 (pricing.js, BEVEL).
//
// All sizes in inches. t is the sheet's real thickness (actualThickness in pricing.js), so the rabbets follow what Matt measures.
import { parseDrawing, measure, splitParts, partOps, withCarve, previewPath } from './drawing.js';

export const JOINT = { deep: 0.25, room: 0.010, over: 0.17 };   // rabbet depth; extra rabbet width (Matt's slot clearance); how far pockets run off the part's edge: more than the 8 mm bit's radius, so no
// round corners are left there, and never over 0.35" at a corner, because the next part on the sheet is 10 mm (0.394") away
export const LIMITS = { w: [6, 36], h: [6, 47], d: [5, 30], top: 4, slopes: [0, 15, 30], recess: [1 / 16, 3 / 8], edge: 0.25, apart: 0.4 };
const { deep: R, room: C, over: O } = JOINT;
const rad = (a) => (a * Math.PI) / 180, r4 = (n) => Math.round(n * 1e4) / 1e4;
export const inch = (n) => `${Math.round(n * 100) / 100}″`;

// The sizes everything else is worked out from. Seen from the side: x runs front to back, z up from the floor. The front leans back.
export function frame({ w, h, d, slope = 0, t }) {
  const a = rad(slope), s = Math.sin(a), c = Math.cos(a), T = Math.tan(a);
  const toe = [0, t * s], floor = [t * c, 0];                      // the front's bottom edge: front corner, back corner
  const topX = (h - t * s) * T;                                    // where the front's face meets the top
  const back = (z) => t * c + z * T;                               // the back of the front panel, at height z
  return { w, h, d, slope, t, a, s, c, T, toe, floor, topX, back, topDepth: d - topX,
    L: w - 2 * (t - R),                                            // every panel between the sides: rabbet floor to rabbet floor
    face: h / c - t * T, faceBack: h / c,                          // the front's height up its slope, on its front and on its back
    inW: w - 2 * t, inH: h - 2 * t, lo: t / c, hi: (h - t) / c };  // inside width and height; the clear stretch of the front, up its slope
}

// Where the round holes in the front go: their own height where one is given, else spread evenly, top to bottom in the order listed.
// Heights are measured up the face of the front from its bottom edge to the hole's center.
export function placeFront(f, list) {
  const size = (o) => Math.max(o.cut || 0, o.recess || 0), auto = list.filter((o) => !(o.up > 0));
  const gap = (f.hi - f.lo - list.reduce((n, o) => n + size(o), 0)) / (list.length + 1);
  let y = f.hi - gap;
  return list.map((o) => { const at = y - size(o) / 2; y -= size(o) + gap; return { ...o, up: o.up > 0 ? o.up : r4(at), auto: auto.includes(o) }; });
}

// { ok, errors, warnings, f (frame), holes, brace, volume (cubic inches, empty box), panels }
// box: { w, h, d, slope, t, drivers: [{ name, cut, recess, deep, up }], port: { dia, side, up } | null, terminal: dia | 0, brace, say (how sizes read in messages) }
export function design(box) {
  const say = box.say || inch, errors = [], warnings = [], f = frame(box), { w, h, d, t } = f, L = LIMITS;
  for (const [k, name] of [['w', 'Width'], ['h', 'Height'], ['d', 'Depth']]) if (!(box[k] >= L[k][0] && box[k] <= L[k][1])) errors.push(`${name} can be ${say(L[k][0])} to ${say(L[k][1])} here. For another size, send us the plan.`);
  if (errors.length) return { ok: false, errors, warnings, f, panels: [], holes: [] };
  if (f.topDepth < L.top) return { ok: false, errors: [`With that slope the top is only ${say(Math.max(0, f.topDepth))} deep. Make the box deeper or shorter, or pick less slope.`], warnings, f, panels: [], holes: [] };

  const port = box.port && box.port.dia > 0 ? { ...box.port, name: 'Port', cut: box.port.dia, port: true } : null;
  const front = placeFront(f, [...(box.drivers || []), ...(port && port.side !== 'back' ? [port] : [])]);
  const out = (o) => Math.max(o.cut || 0, o.recess || 0), e = 1e-6;
  for (const o of front) {
    if (!(o.cut >= 0.5)) { errors.push(`Enter the ${o.name.toLowerCase()} cutout diameter.`); continue; }
    if (o.recess > 0 && o.recess < o.cut + 0.25) errors.push(`The ${o.name.toLowerCase()} frame has to be wider than its cutout.`);
    if (o.recess > 0 && !(o.deep >= L.recess[0] - e && o.deep <= L.recess[1] + e)) errors.push(`Recesses can be ${say(L.recess[0])} to ${say(L.recess[1])} deep.`);
    if (o.cut > f.inW - 2 * L.edge + e || out(o) > f.L - 2 * L.edge + e) errors.push(`The ${o.name.toLowerCase()} (${say(out(o))}) is too wide for a ${say(w)} box. The inside is ${say(f.inW)} wide.`);
    else if (o.up - o.cut / 2 < f.lo + L.edge - e || o.up + o.cut / 2 > f.hi - L.edge + e || o.up - out(o) / 2 < L.edge - e || o.up + out(o) / 2 > f.face - L.edge + e) errors.push(front.length > 1 ? `The ${o.name.toLowerCase()} doesn’t fit on the front at that height.` : `The ${o.name.toLowerCase()} is too big for the front.`);
  }
  for (let i = 0; i < front.length; i++) for (let j = 0; j < i; j++) if (Math.abs(front[i].up - front[j].up) < (out(front[i]) + out(front[j])) / 2 + L.apart - e && !errors.length) errors.push(`The ${front[j].name.toLowerCase()} and ${front[i].name.toLowerCase()} are too close together. Make the box taller, or use smaller holes.`);

  // The brace: a window frame standing in a groove in each side, halfway between the front and the back.
  let brace = null;
  if (box.brace) {
    const near = f.back(h - t), x = r4((near + d - t) / 2), clear = x - t / 2 - near, rim = 1.75;
    const win = [f.inW - 2 * (rim - R), f.inH - 2 * rim];
    if (clear < 1) warnings.push('There’s no room for a brace in a box this shallow, so it’s left out.');
    else brace = { x, win: win[0] >= 2 && win[1] >= 2 ? win.map(r4) : null, clear: x - t / 2 - f.back(h / 2) };
  }
  const backHoles = [];
  if (box.terminal > 0) backHoles.push({ name: 'Terminal hole', cut: box.terminal, up: r4(Math.max(t + L.edge + box.terminal / 2 + 0.5, h * 0.22)) });
  if (port && port.side === 'back') backHoles.push({ ...port, up: port.up > 0 ? port.up : r4(h * 0.68) });
  for (const o of backHoles) if (o.cut > f.inW - 2 * L.edge + e || o.up - o.cut / 2 < t + L.edge - e || o.up + o.cut / 2 > h - t - L.edge + e) errors.push(`The ${o.name.toLowerCase()} doesn’t fit on the back.`);
  if (backHoles.length === 2 && Math.abs(backHoles[0].up - backHoles[1].up) < (backHoles[0].cut + backHoles[1].cut) / 2 + L.apart) errors.push('The port and the terminal hole overlap on the back.');

  const area = (d - t - t * f.c) * f.inH - f.T * ((h - t) ** 2 - t * t) / 2;
  const solid = brace ? t * (f.inW * f.inH - (brace.win ? brace.win[0] * brace.win[1] : 0)) : 0;
  const panels = errors.length ? [] : panelsOf(f, { front, brace, backHoles });
  return { ok: !errors.length, errors: [...new Set(errors)], warnings, f, front, backHoles, brace, volume: area * f.inW - solid, panels };
}

// Every panel, drawn with the face that is up on the router facing you: { name, n, w, h, cut: [path...], holes: [[x, y, dia]], pockets: { depth: [points | circle] }, bevel }
// Points run in the panel's own inches, y down, from the top-left corner of its outline.
function panelsOf(f, { front, brace, backHoles }) {
  const { h, d, t, L, slope } = f, out = [], rect = (w, hh) => [[0, 0], [w, 0], [w, hh], [0, hh]];
  // A side, front edge to the left. (x, z) -> (x, h - z).
  const y = (z) => h - z, u = [f.s, f.c], n = [f.c, -f.s];
  const outline = slope ? [f.floor, f.toe, [f.topX, h], [d, h], [d, 0]] : [[0, 0], [0, h], [d, h], [d, 0]];
  const at = (along, deep) => [f.toe[0] + u[0] * along + n[0] * deep, f.toe[1] + u[1] * along + n[1] * deep];
  const line = (deep, z) => at((z - f.toe[1] - n[1] * deep) / u[1], deep);                       // the spot at height z on a line parallel to the front, deep in from it
  const strip = (x0, z0, x1, z1) => [[x0, z0], [x1, z0], [x1, z1], [x0, z1]], W = t + C;
  const strips = [
    [at(-O, -O), line(-O, h + O), line(W, h + O), at(-O, W)],                                    // the front sits here
    strip(d - W, -O, d + O, h + O),                                                              // the back
    slope ? [line(t / 2, W), at(-O, t / 2), at(-O, t + (O * (1 - f.c)) / f.s), [d + O, -O], [d + O, W]] : strip(-O, -O, d + O, W),   // the bottom, starting inside the front's
    [line(-O, h - W), [d + O, h - W], [d + O, h + O], line(-O, h + O)],                          // the top
    ...(brace ? [strip(brace.x - W / 2, -O, brace.x + W / 2, h + O)] : []),
  ].map((p) => p.map(([x, z]) => [x, y(z)]));
  const side = (mirror) => { const m = (p) => p.map(([x, yy]) => [mirror ? d - x : x, yy]); return { w: d, h, outline: m(outline.map(([x, z]) => [x, y(z)])), holes: [], pockets: strips.map((p) => ({ deep: R, pts: m(p) })) }; };
  if (slope) out.push({ name: 'Left side', n: 1, ...side(false) }, { name: 'Right side', n: 1, ...side(true) });
  else out.push({ name: 'Side', n: 2, ...side(false) });

  // The front, its front face up. Its outline is the back face, which is taller by the bevel along the top.
  const fh = f.faceBack, up = (o) => [L / 2, fh - o.up, o.cut];
  out.push({ name: 'Front', n: 1, w: L, h: fh, outline: rect(L, fh), holes: front.map(up), pockets: front.filter((o) => o.recess > 0).map((o) => ({ deep: r4(o.deep), circle: [L / 2, fh - o.up, o.recess] })), ...(slope ? { bevel: [[0, 0], [L, 0]] } : {}) });
  out.push({ name: 'Back', n: 1, w: L, h, outline: rect(L, h), holes: backHoles.map((o) => [L / 2, h - o.up, o.cut]), pockets: [] });
  // The top and bottom, their front edges at the top of the drawing.
  if (!slope) out.push({ name: 'Top and bottom', n: 2, w: L, h: d - 2 * t - C, outline: rect(L, d - 2 * t - C), holes: [], pockets: [] });
  else for (const [name, z] of [['Top', h - t], ['Bottom', 0]]) { const len = d - t - f.back(z) - C; out.push({ name, n: 1, w: L, h: len, outline: rect(L, len), holes: [], pockets: [], bevel: [[0, 0], [L, 0]] }); }
  if (brace) { const bh = f.inH - C; out.push({ name: 'Window brace', n: 1, w: L, h: bh, outline: rect(L, bh), holes: [], pockets: [], window: brace.win && [(L - brace.win[0]) / 2, (bh - brace.win[1]) / 2, ...brace.win] }); }
  return out;
}

// The panels as one SVG at full size: CUT, POCKET_<depth>in, and BEVEL_<angle> groups, every copy of every panel laid side by side.
export function toSvg(des) {
  const layers = new Map(), put = (k, s) => { if (!layers.has(k)) layers.set(k, []); layers.get(k).push(s); };
  const path = (pts, x, close = true) => `<path d="M${pts.map(([a, b]) => `${r4(a + x)},${r4(b + 1)}`).join('L')}${close ? 'Z' : ''}"/>`;
  const circle = ([a, b, dia], x) => `<circle cx="${r4(a + x)}" cy="${r4(b + 1)}" r="${r4(dia / 2)}"/>`;
  let x = 1, high = 0;
  for (const p of des.panels) for (let i = 0; i < p.n; i++) {
    put('CUT', path(p.outline, x));
    for (const o of p.holes) put('CUT', circle(o, x));
    if (p.window) { const [a, b, w, h] = p.window; put('CUT', `<rect x="${r4(a + x)}" y="${r4(b + 1)}" width="${r4(w)}" height="${r4(h)}" rx="1"/>`); }
    for (const k of p.pockets) put(`POCKET_${k.deep}in`, k.circle ? circle(k.circle, x) : path(k.pts, x));
    if (p.bevel) put(`BEVEL_${des.f.slope}`, path(p.bevel, x, false));
    x += p.w + 1; high = Math.max(high, p.h);
  }
  const W = r4(x), H = r4(high + 2);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}in" height="${H}in" viewBox="0 0 ${W} ${H}" fill="none" stroke="#000" stroke-width="0.02">\n${[...layers].map(([k, a]) => `<g id="${k}">${a.join('')}</g>`).join('\n')}\n</svg>\n`;
}
export const fileName = (f) => `speaker-cabinet-${[f.w, f.h, f.d].map((n) => Math.round(n * 100) / 100).join('x')}in${f.slope ? `-${f.slope}deg` : ''}.svg`;

// The order lines for these panels, measured and split the way an uploaded file is: [{ item, m (its measurements), name }]. Each line's note says which panel it is.
export function orderLines(des, { material, thickness, qty = 1 }) {
  const name = fileName(des.f), text = toSvg(des), drawing = parseDrawing(text, name), m = measure(drawing, 'auto', { rev: 2 }), split = splitParts(drawing, 'auto', m);
  const spots = []; let x = 1;
  for (const p of des.panels) for (let i = 0; i < p.n; i++) { spots.push([x, x + p.w, p.name]); x += p.w + 1; }
  return { name, text, lines: split.map((p, k) => {
    const names = [...new Set(p.at.map(([cx]) => (spots.find(([a, b]) => cx > a && cx < b) || [])[2]).filter(Boolean))], ops = partOps(m, p, m.fileOps);
    const note = `Speaker cabinet: ${names.join(', ').toLowerCase()}`;
    return { name: names.join(', '), m: p.m, preview: () => previewPath(p.m, 600), item: { kind: 'file', rev: 2, fileName: name, units: 'auto', ops, material, thickness, process: 'router', edge: 'cut', qty: p.n * qty, part: k, parts: split.length, note,
      width: p.m.width, height: p.m.height, cutLength: p.m.cutLength, pierces: p.m.pierces, insideRadius: p.m.insideRadius, groups: withCarve(p.m, ops) } };
  }) };
}
