// Speaker cabinet builder (Matt, 2026-12-26): box sizes in, cut panels out. speaker-boxes.html shows it and prices the drawing it makes
// with the same code as an upload; the order carries that drawing, so checkout and the weekly batch treat it like any customer file.
//
// How the box goes together: the two sides hold everything. Each has 1/4" deep rabbets on its inside face, and the front, back, top,
// and bottom sit in them; the front and back cover the ends of the top and bottom. Only the sides (rabbets) and the front (driver recess)
// have pockets, each on one face, so no panel is ever turned over. That holds for a sloped front too:
//   - the front's top edge is beveled from its front face, level with the top; its bottom edge stays square, and the sides' toes are trimmed to match
//   - the bottom is beveled from its inside face and the top from its outside face, so each lies flat against the back of the front
// A slope is the bit's half angle: 10 degrees from the 20 degree edge bit, 15 from the 30 degree V bit, 30 from the 60, 45 from the 90 (pricing.js, BEVEL). A bit too narrow
// for the whole edge cuts it in steps (Matt, 2026-12-26).
//
// All sizes in inches. t is the sheet's real thickness (actualThickness in pricing.js), so the rabbets follow what Matt measures.
import { parseDrawing, measure, splitParts, partOps, withCarve, previewPath } from './drawing.js';

export const JOINT = { deep: 0.25, room: 0.010, over: 0.17 };   // rabbet depth; extra rabbet width (Matt's slot clearance); how far pockets run off the part's edge: more than the 8 mm bit's radius, so no
// round corners are left there, and never over 0.35" at a corner, because the next part on the sheet is 10 mm (0.394") away
export const LIMITS = { w: [6, 36], h: [6, 47], d: [5, 30], top: 4, slopes: [0, 10, 15, 30, 45], recess: [1 / 16, 3 / 8], edge: 0.25, rim: 0.1, apart: 0.4, drivers: 8 };   // edge: wood left around a cut; rim: how near the front's edge a frame can sit when nothing is cut for it
// Screw holes for the drivers. Pilots are 1/8" (Matt's small bit), 3/8" deep below the recess and never through, so they can't leak air.
export const SCREWS = { pilot: 0.125, deep: 0.375, leave: 0.125, bolt: 0.25 };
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

// Where the round holes in the front go, in rows from the top: drivers in the order listed, `per` to a row, then the port in a row of its own.
// Rows and holes are spread evenly. A hole with its own height keeps it. up is measured up the face of the front from its bottom edge to the
// hole's center, and x across from the middle of the box.
export const across = (o) => Math.max(o.cut || 0, o.recess || 0, o.circle > 0 ? o.circle + 0.3 : 0);   // the room a hole needs: its frame, whether or not that sits in a recess
export function placeFront(f, list, per = 1) {
  const rows = [], drivers = list.filter((o) => !o.port);
  for (let i = 0; i < drivers.length; i += per) rows.push(drivers.slice(i, i + per));
  for (const o of list.filter((q) => q.port)) rows.push([o]);
  const high = rows.map((r) => Math.max(...r.map(across))), gap = (f.hi - f.lo - high.reduce((n, h) => n + h, 0)) / (rows.length + 1), where = new Map();
  let y = f.hi;
  rows.forEach((r, k) => {
    y -= gap + high[k] / 2;
    const side = (f.inW - r.reduce((n, o) => n + across(o), 0)) / (r.length + 1); let x = -f.inW / 2;
    for (const o of r) { x += side + across(o) / 2; where.set(o, { x: r.length === 1 ? 0 : r4(x), up: o.up > 0 ? o.up : r4(y) }); x += across(o) / 2; }
    y -= high[k] / 2;
  });
  return list.map((o) => ({ ...o, ...where.get(o) }));
}
// The screw holes around a driver: [[x, y] from its center]. The first sits half a step from straight up, which puts 4 on the diagonals.
export const boltSpots = (o) => (o.bolts > 0 && o.circle > 0 ? Array.from({ length: o.bolts }, (_, k) => { const a = ((k + 0.5) * 2 * Math.PI) / o.bolts; return [(o.circle / 2) * Math.sin(a), (o.circle / 2) * Math.cos(a)]; }) : []);

// { ok, errors, warnings, f (frame), holes, brace, volume (cubic inches, empty box), panels }
// box: { w, h, d, slope, t, per (drivers to a row), drivers, port: { dia, side, up } | null, terminal: dia | 0, brace, screws: 'none' | 'pilot' | 'bolt', boltDia, say (how sizes read in messages) }
// A driver: { name, cut, recess (its frame's outside diameter), deep (how far the frame is set in; 0 = on the surface), up, circle, bolts (screw circle and count), depth (front of the frame to the back of the magnet) }
export function design(box) {
  const say = box.say || inch, errors = [], grow = new Set(), more = (k, msg) => { grow.add(k); errors.push(msg); }, warnings = [], f = frame(box), { w, h, d, t } = f, L = LIMITS;
  for (const [k, name] of [['w', 'Width'], ['h', 'Height'], ['d', 'Depth']]) if (!(box[k] >= L[k][0] && box[k] <= L[k][1])) errors.push(`${name} can be ${say(L[k][0])} to ${say(L[k][1])} here. For another size, send us the plan.`);
  if (errors.length) return { ok: false, errors, warnings, f, panels: [], holes: [] };
  if (f.topDepth < L.top) return { ok: false, grow: ['d'], errors: [`With that slope the top is only ${say(Math.max(0, f.topDepth))} deep. Make the box deeper or shorter, or pick less slope.`], warnings, f, panels: [], holes: [] };

  const port = box.port && box.port.dia > 0 ? { ...box.port, name: 'Port', cut: box.port.dia, port: true } : null;
  const per = Math.max(1, box.per || 1), screws = box.screws === 'pilot' || box.screws === 'bolt' ? box.screws : 'none', dia = screws === 'bolt' ? box.boltDia || SCREWS.bolt : SCREWS.pilot;
  const front = placeFront(f, [...(box.drivers || []).map((o) => ({ ...o, deep: o.deep > 0 ? o.deep : 0 })), ...(port && port.side !== 'back' ? [port] : [])], per);
  const e = 1e-6, low = (o) => (/^Driver \d/.test(o.name) ? o.name.toLowerCase() : `the ${/^(Driver|Woofer|Tweeter|Midrange|Port)$/.test(o.name) ? o.name.toLowerCase() : o.name}`), The = (o) => low(o)[0].toUpperCase() + low(o).slice(1);
  if ((box.drivers || []).length > L.drivers) errors.push(`Up to ${L.drivers} drivers here. For more, send us the plan.`);
  for (const o of front) {
    const n = low(o), wide = across(o), rim = o.deep > 0 ? L.edge : L.rim, r = front.filter((q) => Math.abs(q.up - o.up) < e && !q.port && !o.port).length;
    if (!(o.cut >= 0.5)) { errors.push(`Enter the cutout diameter for ${n}.`); continue; }
    if (o.recess > 0 && o.recess < o.cut + 0.25) errors.push(`${The(o)} needs a frame wider than its cutout.`);
    if (o.deep > 0 && !(o.recess > 0)) errors.push(`Enter the frame size for ${n}, or clear its recess depth.`);
    if (o.deep > 0 && !(o.deep >= L.recess[0] - e && o.deep <= L.recess[1] + e)) errors.push(`Recesses can be ${say(L.recess[0])} to ${say(L.recess[1])} deep.`);
    if (screws !== 'none' && !o.port && (o.bolts > 0) !== (o.circle > 0)) errors.push(o.circle > 0 ? `Enter the number of screws for ${n}, or clear its screw circle.` : `Enter the screw circle for ${n}, or clear its number of screws.`);
    if (screws !== 'none' && !o.port && o.bolts > 0 && o.circle > 0) {
      if (o.bolts > 16 || o.bolts < 3 || o.bolts % 1) errors.push('A driver can have 3 to 16 screws.');
      else if (o.circle - dia < o.cut + 0.08) errors.push(`${The(o)} has a screw circle too close to its cutout.`);
      else if (o.recess > 0 && o.circle + dia > o.recess - 0.02) errors.push(`${The(o)} has a screw circle outside its frame.`);
    }
    if (Math.abs(o.x) + o.cut / 2 > f.inW / 2 - L.edge + e || Math.abs(o.x) + wide / 2 > f.L / 2 - rim + e) more('w', r > 1 ? `These drivers are too wide to sit side by side. The box is ${say(f.inW)} wide inside.` : `${The(o)} is ${say(wide)} wide, and the box is only ${say(f.inW)} wide inside.`);
    else if (o.up - o.cut / 2 < f.lo + L.edge - e || o.up + o.cut / 2 > f.hi - L.edge + e || o.up - wide / 2 < rim - e || o.up + wide / 2 > f.face - rim + e) more('h', front.length > 1 ? `${The(o)} doesn’t fit on the front at that height. Make the box taller, or move it.` : `${The(o)} is too big for the front.`);
  }
  for (let i = 0; i < front.length; i++) for (let j = 0; j < i; j++) if (Math.hypot(front[i].up - front[j].up, front[i].x - front[j].x) < (across(front[i]) + across(front[j])) / 2 + L.apart - e && !errors.length) more(Math.abs(front[i].up - front[j].up) < e ? 'w' : 'h', `${The(front[j])} and ${low(front[i])} are too close together. Make the box bigger, or use smaller ones.`);

  // The brace: a window frame standing in a groove in each side, halfway between the front and the back.
  let brace = null;
  if (box.brace) {
    const near = f.back(h - t), x = r4((near + d - t) / 2), clear = x - t / 2 - near, rim = 1.75;
    const win = [f.inW - 2 * (rim - R), f.inH - 2 * rim];
    if (clear < 1) warnings.push('There’s no room for a brace in a box this shallow, so it’s left out.');
    else brace = { x, win: win[0] >= 2 && win[1] >= 2 ? win.map(r4) : null, clear: x - t / 2 - f.back(h / 2) };
  }
  // Does the magnet clear? A driver's depth runs from the front of its frame, straight back from the face of the front.
  for (const o of front) if (o.depth > 0 && !errors.length) {
    const reach = f.toe[0] + f.s * o.up + f.c * o.depth, z = f.toe[1] + f.c * o.up - f.s * o.depth, half = o.cut / 2;
    if (reach > d - t - 0.25) more('d', `${The(o)} is ${say(o.depth)} deep and would hit the back. Make the box deeper.`);
    else if (brace && reach > brace.x - t / 2 - 0.25 && !(brace.win && Math.abs(o.x) + half < brace.win[0] / 2 && Math.abs(z - h / 2) + half < brace.win[1] / 2)) more('d', `${The(o)} is ${say(o.depth)} deep and would hit the brace. Leave the brace out, or make the box deeper.`);
  }
  const backHoles = [];
  if (box.terminal > 0) backHoles.push({ name: 'Terminal hole', cut: box.terminal, up: r4(Math.max(t + L.edge + box.terminal / 2 + 0.5, h * 0.22)) });
  if (port && port.side === 'back') backHoles.push({ ...port, up: port.up > 0 ? port.up : r4(h * 0.68) });
  for (const o of backHoles) if (o.cut > f.inW - 2 * L.edge + e || o.up - o.cut / 2 < t + L.edge - e || o.up + o.cut / 2 > h - t - L.edge + e) errors.push(`The ${o.name.toLowerCase()} doesn’t fit on the back.`);
  if (backHoles.length === 2 && Math.abs(backHoles[0].up - backHoles[1].up) < (backHoles[0].cut + backHoles[1].cut) / 2 + L.apart) errors.push('The port and the terminal hole overlap on the back.');

  const area = (d - t - t * f.c) * f.inH - f.T * ((h - t) ** 2 - t * t) / 2;
  const solid = brace ? t * (f.inW * f.inH - (brace.win ? brace.win[0] * brace.win[1] : 0)) : 0;
  const panels = errors.length ? [] : panelsOf(f, { front, brace, backHoles, screws, dia });
  return { ok: !errors.length, errors: [...new Set(errors)], grow: [...grow], warnings, f, front, backHoles, brace, screws, dia, volume: area * f.inW - solid, panels };
}

// The smallest bigger box, in half inches, that holds what this one can't. null when size isn't the problem or no box here is big enough.
export function growToFit(box) {
  const b = { ...box, drivers: (box.drivers || []).map((o) => ({ ...o })) };
  for (let i = 0; i < 200; i++) { const r = design(b); if (r.ok) return i ? { w: b.w, h: b.h, d: b.d } : null; if (!r.grow || !r.grow.length) return null; for (const k of r.grow) b[k] = Math.floor(b[k] * 2 + 1 + 1e-9) / 2; }
  return null;
}

// Every panel, drawn with the face that is up on the router facing you: { name, n, w, h, cut: [path...], holes: [[x, y, dia]], pockets: { depth: [points | circle] }, bevel }
// Points run in the panel's own inches, y down, from the top-left corner of its outline.
function panelsOf(f, { front, brace, backHoles, screws, dia }) {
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
  const fh = f.faceBack, mid = (o) => [L / 2 + (o.x || 0), fh - o.up], spots = screws === 'none' ? [] : front.filter((o) => !o.port).flatMap((o) => boltSpots(o).map(([x, yy]) => ({ at: [mid(o)[0] + x, mid(o)[1] - yy], deep: o.deep })));
  out.push({ name: 'Front', n: 1, w: L, h: fh, outline: rect(L, fh), holes: [...front.map((o) => [...mid(o), o.cut]), ...(screws === 'bolt' ? spots.map((b) => [...b.at, dia]) : [])],
    pockets: [...front.filter((o) => o.recess > 0 && o.deep > 0).map((o) => ({ deep: r4(o.deep), circle: [...mid(o), o.recess] })), ...(screws === 'pilot' ? spots.map((b) => ({ deep: Math.round(Math.min(b.deep + SCREWS.deep, t - SCREWS.leave) * 1000) / 1000, circle: [...b.at, dia], pilot: true })) : [])], ...(slope ? { bevel: [[0, 0], [L, 0]] } : {}) });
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
