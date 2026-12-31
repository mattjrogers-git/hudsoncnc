// Custom-cut shop: materials, price formula, lead times, and shipping, in one file.
// The Custom Cut page (custom-cut.html) uses this to show prices as you type, and the server
// (worker/index.js) runs the SAME code again at checkout, so the price a customer pays is always
// recalculated here and never taken from the browser.
//
// To change a price, use the Prices page at /admin/prices (it saves your numbers over the ones below, see the end of
// this file), or edit the numbers below and push. To add a material, copy one entry in
// MATERIALS and change it. Money is in US dollars, sizes in inches.
// Material costs are estimates from December 2026; check them against your supplier invoices.

export const SHOP = {
  currency: 'usd',
  orderMinimum: 40,          // orders under this (parts only) are charged this much, like Acme's $100 minimum
  materialMarkup: 2.2,       // material cost is multiplied by this on cheap stock...
  // ...sliding down to 1.5x on expensive stock, so thick acrylic and 24 mm birch stay competitive (Matt, 2026-12-05).
  // [cost per sq ft, markup]; costs in between are blended.
  markupTaper: [[5, 2.2], [12, 1.5]],
  waste: 0.15,               // extra material for offcuts and nesting (15%)
  gap: 0.125,                // inches between parts, on top of the bit's width
  setup: 8.0,                // per simple part: nesting and machine setup, spread over the quantity
  fileSetup: 15.0,           // for each different material and thickness cut from uploaded drawings: file check and setup, however many parts (Matt, 2026-12-26)
  drawingFee: 10,            // once per design made without an uploaded drawing, when needsDrawing() says so. Set on /admin/prices; 0 = no fee.
  // Which parts built in the tool pay the drawing fee: 'holes' = only shapes with holes (plain preset shapes are free),
  // 'all' = every part made without an uploaded file, 'none' = never. Uploaded SVG and DXF files never pay it.
  drawingFeeFor: 'holes',
  machineRate: 120,          // dollars per hour of cutting time
  moveFactor: 1.15,          // extra time for ramping in, and slowing down in corners and on curves (15%)
  rapidIpm: 1496,            // rapid moves between cuts: 38 m/min (Matt, 2026-12-05)
  pierceMin: 0.1,            // minutes per separate cut path: plunge, lead-in, and retract
  handling: 1.0,             // per piece: sorting and packing
  handlingPerLb: 1.5,        // per pound of material: loading, unloading, and moving heavier sheets
  cleanup: 0.08,             // per square inch of cut edge (length x thickness): deburring, unmasking, and light sanding
  // Small router parts are held in the sheet with tabs, so they need extra material around them.
  tabsUnder: 8,              // parts smaller than 8" x 8" get tabs
  tabExtra: 1.5,             // inches added to the width and the height of a tabbed part
  tabRemoval: 0.4,           // per tabbed piece: breaking out and sanding the tabs
  // Big parts (Matt, 2026-12-08): if the strip left beside a part is under fullWidthStrip, charge the sheet's full width;
  // if the length left past it is also under fullSheetStrip, charge the whole sheet. On a 4' x 8': over 36" x 36", over 72" x 36".
  fullWidthStrip: 12,
  fullSheetStrip: 24,
  // Matt, 2026-12-08: big parts get the quote-policy markup instead of the small-part one, and a full sheet pays at
  // least fullSheetCutMin for cutting (per piece, since each such part takes its own sheet).
  fullWidthMarkup: 2.0,      // part charged the sheet's full width (about half a 4x8)
  fullSheetMarkup: 1.4,      // part charged a whole sheet
  fullSheetCutMin: 50,
  fullSheetHandling: 25,     // per piece charged a full sheet or the full width: loading and moving a whole sheet
  // When an inside corner or hole is tighter than the main bit can reach, a second, smaller bit finishes it.
  secondTool: 8.0,           // per part: bit change and setup, spread over the quantity
  secondToolTime: 0.3,       // the cut takes 30% longer
  minPiece: 1.5,             // no single piece costs less than this
  breaks: [[100, 0.25], [50, 0.20], [25, 0.15], [10, 0.10]],  // [quantity of one part, discount]. 10% to 25% (Matt, 2026-12-23)
  maxQty: 500,
  batch: 'We cut online orders once a week, grouped by material.',
};

// Lead times, shown on the page and at checkout.
export const LEAD = {
  stock: { label: 'In stock', text: 'Cut in the next weekly batch, 7–10 days after you order. Shipping adds 2–5 days.', days: [7, 10] },
  order: { label: 'Ordered in', text: 'We order this material in for your job, so it’s cut in about 2–3 weeks. Shipping adds 2–5 days.', days: [14, 21] },
};

// ---------- Rush orders ----------
// Picked in the cart (Matt, 2026-12-27): ready in 3 business days for 50% more on the parts and setup, $50 at least. Only when
// every part can be cut from stock, and no more than perWeek of them come due in one week (Monday to Sunday). A cart that takes
// more than maxSheets is quoted instead (0 = no limit).
export const RUSH = { on: true, pct: 0.5, min: 50, days: 3, perWeek: 5, maxSheets: 3 };
// Matt, 2026-12-27. Said wherever a date is promised, and in section 6 of the terms.
export const RUSH_PROMISE = 'If we miss that date, we refund the rush charge.';
// Rush orders already due, by the Monday of that week: { '2026-12-28': 2 }. From the server (worker/rush.js).
let rushDue = {};
export function applyRush(r) { rushDue = (r && r.due && typeof r.due === 'object') ? r.due : {}; }
const plusDays = (d, n) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const weekday = (d) => new Date(`${d}T12:00:00Z`).getUTCDay();   // 0 = Sunday
// Weekends and the six holidays UPS and most shops close for.
export function shopClosed(d) {
  const w = weekday(d), md = d.slice(5), day = +d.slice(8), mo = +d.slice(5, 7);
  return w === 0 || w === 6 || ['01-01', '07-04', '12-25'].includes(md) || (mo === 5 && w === 1 && day > 24) || (mo === 9 && w === 1 && day < 8) || (mo === 11 && w === 4 && day > 21 && day < 29);
}
// The day a rush order placed now is ready, in New York: the day it's placed doesn't count. { by: '2026-12-31', days: 4 }
export function rushBy(now = new Date()) {
  const today = shopToday(now);
  let by = today, days = 0;
  for (let left = Math.max(1, RUSH.days); left > 0;) { by = plusDays(by, 1); days++; if (!shopClosed(by)) left--; }
  return { by, days };
}
export const rushWeek = (by) => plusDays(by, -((weekday(by) + 6) % 7));
export const rushDay = (by) => new Date(`${by}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
const rushLead = ({ by, days }) => ({ label: 'Rush', text: `Rush order: ready by ${rushDay(by)}. Shipping adds 2–5 days.`, days: [days, days], by });
// About how many sheets a cart takes: each part's width x height laid in rows on its material's stock sheet, 10 mm apart. The last
// sheet of each material counts for the length used, so small parts in several materials don't add up to several sheets. The batch
// page nests by true outline, so a real batch often takes a little less.
export const sheetsUsed = (lines) => sheetGroups(lines).reduce((t, g) => t + (g.th.board ? g.sheets * g.own[0] * g.own[1] / (48 * 96) : g.sheets), 0);   // a board is a narrow strip of a sheet
function sheetGroups(lines) {
  const groups = new Map();
  for (const { item: it } of lines) { const k = [it.material, it.thickness, it.process, !!it.wide].join('/'); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(it); }
  return [...groups.values()].map((items) => {
    const it = items[0], th = MATERIALS[it.material].thicknesses[it.thickness], own = it.wide && th.wide ? th.wide : stockSheet(th, it.process === 'laser'), gap = 10 / 25.4;
    const room = (m) => [Math.min(...own) - 2 * m, Math.max(...own) - 2 * m], fits = (p, [W, L]) => Math.min(p.width, p.height) <= W + 1e-6 && Math.max(p.width, p.height) <= L + 1e-6;
    const [W, L] = room(items.every((p) => fits(p, room(0.5))) ? 0.5 : ROUTER.trim / 2), many = (a, b) => Math.floor((a + gap + 1e-6) / (b + gap));
    // Each part lies whichever way gets more of it on a sheet, tallest rows first.
    const parts = items.map((p) => { const [a, b] = [[p.width, p.height], [p.height, p.width]].sort((x, y) => many(W, y[0]) * many(L, y[1]) - many(W, x[0]) * many(L, x[1]))[0]; return { w: Math.min(a, W), h: Math.min(b, L), left: p.qty }; }).sort((x, y) => y.h - x.h);
    const rows = [], used = [];   // rows: { x: width used }; used: length used on each sheet
    for (const p of parts) {
      for (const r of rows) { if (!p.left) break; const n = Math.min(p.left, many(W - r.x, p.w)); if (n > 0) { r.x += n * (p.w + gap); p.left -= n; } }
      while (p.left > 0) {
        let s = used.findIndex((y) => y + p.h <= L + 1e-6); if (s < 0) s = used.push(0) - 1;
        const n = Math.min(p.left, Math.max(1, many(W, p.w)));
        used[s] += p.h + gap; rows.push({ x: n * (p.w + gap) }); p.left -= n;
      }
    }
    return { items, th, own, sheets: used.length - 1 + Math.min(1, (used[used.length - 1] - gap) / L) };
  });
}
// Whether the free sheets on /admin/stock, and the free offcuts big enough for the parts, cover the whole cart. A standard order has
// a week to restock; a rush order doesn't. Wide parts have their own count (wideInStock), and an untracked thickness always passes.
function enoughFor(lines) {
  const short = new Map();   // sheets still needed, by thickness
  for (const g of sheetGroups(lines)) if (g.th.stock && !g.items[0].wide) { const s = short.get(g.th) || { items: [], own: g.own, need: 0 }; s.items.push(...g.items); s.need += g.sheets; short.set(g.th, s); }
  return [...short].every(([th, { items, own, need }]) => {
    const left = need - th.stock.free, a = Math.max(...items.map((p) => Math.min(p.width, p.height))) + 1.5, b = Math.max(...items.map((p) => Math.max(p.width, p.height))) + 1.5;
    if (left <= 1e-6) return true;
    return th.stock.offcuts.filter(([w, h]) => Math.min(w, h) >= a && Math.max(w, h) >= b).reduce((t, [w, h]) => t + w * h, 0) * 0.8 >= left * own[0] * own[1];
  });
}
// Whether this cart can be a rush order, and what that adds. why: 'order' (a part needs material we order in), 'big' (more than
// maxSheets), 'stock' (not enough of it on hand) or 'full'.
function rushOffer(lines, lead, subtotal, now) {
  if (!RUSH.on || !lines.length) return { ok: false, why: '' };
  const when = rushBy(now);
  if (lead === LEAD.order) return { ok: false, why: 'order' };
  if (RUSH.maxSheets > 0 && sheetsUsed(lines) > RUSH.maxSheets + 1e-6) return { ok: false, why: 'big' };
  if (!enoughFor(lines)) return { ok: false, why: 'stock' };
  if ((rushDue[rushWeek(when.by)] || 0) >= RUSH.perWeek) return { ok: false, why: 'full' };
  return { ok: true, why: '', fee: round2(Math.max(RUSH.min, subtotal * RUSH.pct)), ...when };
}

// Router bits by thickness: [up to this thickness, bit diameter]. Thicker stock needs a bigger bit, which
// is wider (more waste between parts) and can't reach corners tighter than its radius.
// Matt (2026-12-06): 2-4 mm sheets get a 1/8″ bit, 5-8 mm a 6 mm bit, 9-25 mm an 8 mm bit. 3/16″ (4.5 mm) acrylic counts as thin.
export const ROUTER_BITS = [[0.18, 0.125], [0.335, 6 / 25.4], [1, 8 / 25.4]];
// Bits Matt keeps for holes (2026-12-06): 1/8″, 6 mm, and 12 mm downcut in wood; 1/8″, 6 mm, and 8 mm in plastic.
// The standard inside corner a bit leaves: half its width (1/16″, 3 mm, 4 mm).
export function fmtRadius(b) { const n = fmtBit(b); return n.endsWith('mm') ? `${Math.round(b * 25.4 * 50) / 100}\u00a0mm` : fmtFrac(b / 2); }
export const HOLE_BITS = { wood: [0.125, 6 / 25.4, 12 / 25.4], plastic: [0.125, 6 / 25.4, 8 / 25.4] };
// A bit's name: metric bits in mm (6 mm), inch bits as fractions (1/8″).
export function fmtBit(b) {
  const mm = b * 25.4;
  const half = Math.round(mm * 2) / 2;   // 1.5 mm too
  return Math.abs(mm - half) < 0.02 && Math.abs(b * 64 - Math.round(b * 64)) > 0.01 ? `${half}\u00a0mm` : fmtFrac(b);
}
// The laser bed (Matt, 2026-12-14): 1000 × 800 mm, X across and Y front to back, 0,0 at the front left (as in LightBurn).
// The weekly batch nests laser parts on sheets cut down to that size or smaller, 5 mm in from the edges (the LightBurn
// bridge's margin) and 1/8″ apart. maxW × maxL is the largest laser part: it fits inside that margin (990 × 790 mm).
export const LASER = { bedMm: [1000, 800], marginMm: 5, spacing: 0.125, maxW: 31, maxL: 38.875, kerf: '0.008″ (0.2 mm)' };
// No laser orders until the new laser is in (Matt, 2026-12-22). Laser parts are refused on the price page, at checkout, and by
// the connector until this moment, midnight New York time; then they open again by themselves. If the date moves, change it
// here and in the notes on src/pages/laser.html and src/pages/custom-cut.html.
export const LASER_BACK = { at: '2027-02-01T05:00:00Z', day: 'February 1' };
export const laserPaused = () => Date.now() < Date.parse(LASER_BACK.at);
// The machine a customer starts on: the laser for acrylic it can cut, else the router.
export const startMachine = (m, th) => (th && th.laserOnly || (m.group === 'Acrylic' && (!th || th.laser) && !laserPaused()) ? 'laser' : 'router');
// The largest router part (Matt, 2026-12-26): 47.5 × 95.5 from a 4′ × 8′ sheet, or 59.5 × 59.5 from a 5′ × 5′ one, so 1/4″ is
// left on every side. Anything bigger is quoted. trim: what comes off a stock sheet's size.
export const ROUTER = { maxW: 47.5, maxL: 95.5, trim: 0.5, minRadius: 1 / 16 };
// Baltic birch is cut from 4′ × 8′ sheets, and parts too wide for those from 5′ × 5′ ones (Matt, 2026-12-26). A thickness with
// `wide` takes them. Those sheets have their own count on /admin/stock (th.wideFree: how many are free), and a part that needs more
// than that, or a thickness with no count, has the ordered-in lead time.
const WIDE = [60, 60];

// Each material: router feed (inches per minute) and passes ([up to this thickness, number of passes]).
// Matt's numbers (2026-12-05): wood and PVC at 400 ipm, acrylic at 150; wood 2 passes up to 1/2″ and
// 3 passes for 3/4″ and 1″; PVC always 1 pass. Acrylic uses the same passes as wood. Each thickness: label, cost ($ per sq ft we pay), maxW x maxL (largest part,
// inches), lbPerSqFt (for shipping and handling), laser: true where the laser can cut it, laserOnly: true where only the laser does (none now),
// and fine: a bit smaller than the 1/8″ one that this sheet can be finished with (holes and corners too tight for 1/8″).
// Price is worked out as a router job on either machine. The one difference: a laser job pays for material at laserCost
// where a thickness has one (Baltic birch 1/8″ and 1/4″, priced from 5x5 sheets).
export const MATERIALS = {
  'acrylic-clear': {
    priceFactor: 1.25,   // Matt 2026-12-06: still 30-40% under Prince Fabrication, so raise acrylic 25% to start
    name: 'Clear cast acrylic', short: 'Clear acrylic', group: 'Acrylic', lead: 'stock',
    router: { ipm: 150, passes: [[0.5, 2], [1, 3]] },
    blurb: 'Cast, not extruded: clearer, flatter, and it laser-cuts with a glossy edge. Sheets run a little under nominal (1/4″ is 5.5 mm) and can vary up to 10%, so leave room in tight slots.',
    edges: ['cut', 'polished'], tones: ['#dff1f6', '#b9dbe6'],
    thicknesses: {
      // Keys are actual thicknesses (1/4″ cast is 5.5 mm, 1″ is 24 mm). Grimco 4x8 cast sheets (Matt, 2026-12-05): 1/8″ $100, 1/4″ $187, 1/2″ $411 (drops to $275 when
      // ordering 10 sheets at a time), 1″ $885. Cost is the sheet price divided by 32 sq ft.
      '0.118': { label: '1/8″ (3 mm)', cost: 3.13, maxW: 47.5, maxL: 95.5, lbPerSqFt: 0.75, laser: true },
      '0.217': { label: '1/4″ (5.5 mm)', cost: 5.84, maxW: 47.5, maxL: 95.5, lbPerSqFt: 1.5, laser: true },
      '0.472': { pf: 1.15, label: '1/2″ (12 mm)', cost: 12.84, maxW: 47.5, maxL: 95.5, lbPerSqFt: 3.0 },
      '0.945': { pf: 1.05, label: '1″ (24 mm)', cost: 27.66, maxW: 47.5, maxL: 95.5, lbPerSqFt: 6.2 },
    },
  },
  'acrylic-black': {
    priceFactor: 1.25,   // Matt 2026-12-06: still 30-40% under Prince Fabrication, so raise acrylic 25% to start
    name: 'Black acrylic', short: 'Black acrylic', group: 'Acrylic', lead: 'stock',
    router: { ipm: 150, passes: [[0.5, 2], [1, 3]] },
    blurb: 'Gloss black cast acrylic, opaque. Engraves to a clean frosted line.',
    edges: ['cut', 'polished'], tones: ['#2a2e33', '#111417'],
    thicknesses: {
      // Only 3/16″ black for now: $288 per 4x8 sheet (Matt, 2026-12-05).
      '0.177': { label: '3/16″ (4.5 mm)', cost: 9.0, maxW: 47.5, maxL: 95.5, lbPerSqFt: 1.1, laser: true },
    },
  },
  'acrylic-white': {
    priceFactor: 1.25,   // Matt 2026-12-06: still 30-40% under Prince Fabrication, so raise acrylic 25% to start
    name: 'White acrylic', short: 'White acrylic', group: 'Acrylic', lead: 'stock',
    router: { ipm: 150, passes: [[0.5, 2], [1, 3]] },
    blurb: 'Opaque white cast acrylic, for signs, letters, and light panels.',
    edges: ['cut', 'polished'], tones: ['#fbfbfa', '#e3e6e4'],
    thicknesses: {
      // Only 1/8″ white for now: $125 per 4x8 sheet (Matt, 2026-12-05).
      '0.118': { label: '1/8″ (3 mm)', cost: 3.91, maxW: 47.5, maxL: 95.5, lbPerSqFt: 0.75, laser: true },
    },
  },
  'baltic-birch': {
    name: 'Baltic birch plywood', short: 'Baltic birch', group: 'Wood', lead: 'stock',
    router: { ipm: 400, passes: [[0.5, 2], [1, 3]] },
    blurb: 'BB grade: void-free, many-ply birch with light, smooth faces and an occasional small patch or pin knot. Strong and flat, and it takes engraving and paint well. Need a large, clear panel? Ask us for B grade.',
    edges: ['cut', 'sanded'], tones: ['#ecd7b4', '#d9bd8f'],
    thicknesses: {
      // True metric sizes. LeNoble quote 323806 (Sasha, 2026-12-15), BB/BB grade, plus 15% (Matt). The router cuts from 4x8
      // sheets: 1/4″ $51.52, 1/2″ $90.16, 3/4″ $121.44. Laser jobs are priced from 5x5 sheets only (Matt 2026-12-15): 1/4″
      // $31.63 (laserCost, laserSheet). 3 mm comes in 5x5 only, at $18.98 a sheet, for both machines. It was laser only until
      // Matt turned it on for the router (2026-12-29): a 1/8″ compression bit, and a 1.5 mm one (fine) for tight corners.
      // Named 3 mm, its nominal size, and pf 1.25 like the other birch (Matt 2026-12-29).
      // Cost is the sheet price over 25 or 32 sq ft. 9 mm is still an estimate; 24 mm: $215 a sheet from Atlantic.
      // 6 mm: priced the same as 1/4″, router and laser (Matt 2026-12-15).
      // measured: what the sheets on hand measure, in mm (Matt 2026-12-22). A number typed on /admin/prices replaces it.
      '0.118': { pf: 1.25, label: '3\u00a0mm', measured: 2.9 / 25.4, cost: 0.7592, maxW: 59.5, maxL: 59.5, lbPerSqFt: 0.4, laser: true, sheet: [60, 60], fine: 1.5 / 25.4 },
      '0.236': { pf: 1.25, label: '6\u00a0mm', cost: 1.61, maxW: 47.5, maxL: 95.5, lbPerSqFt: 0.8, laser: true, laserCost: 1.2652, laserSheet: [60, 60], wide: WIDE },
      '0.25':  { pf: 1.25, label: '6.35\u00a0mm (1/4″)', cost: 1.61, maxW: 47.5, maxL: 95.5, lbPerSqFt: 0.85, laser: true, laserCost: 1.2652, laserSheet: [60, 60], wide: WIDE },
      '0.354': { pf: 1.25, label: '9\u00a0mm (3/8″)', measured: 9 / 25.4, cost: 2.6, maxW: 47.5, maxL: 95.5, lbPerSqFt: 1.2, wide: WIDE },
      '0.472': { pf: 1.25, label: '12\u00a0mm (1/2″)', measured: 12.2 / 25.4, cost: 2.8175, maxW: 47.5, maxL: 95.5, lbPerSqFt: 1.6, wide: WIDE },
      '0.709': { pf: 1.25, label: '18\u00a0mm (3/4″)', measured: 18 / 25.4, cost: 3.795, maxW: 47.5, maxL: 95.5, lbPerSqFt: 2.4, wide: WIDE },
      '0.945': { pf: 1.25, label: '24\u00a0mm (1″)', cost: 6.72, maxW: 47.5, maxL: 95.5, lbPerSqFt: 3.2, wide: WIDE },
    },
  },
  'baltic-birch-utility': {
    name: 'Utility Baltic birch plywood', short: 'Utility birch', group: 'Wood', lead: 'stock',
    router: { ipm: 400, passes: [[0.5, 2], [1, 3]] },
    blurb: 'Same many-ply birch build as BB, with more knots and patches on the faces. Sound and strong, and it costs less. Not finish sanded. Router-cut only.',
    edges: ['cut', 'sanded'], tones: ['#e6cfa6', '#cdb083'],
    thicknesses: {
      // Matt 2026-12-08: 30 sheets on hand, 5x5, true 12.3 mm because it isn't finish sanded. $45 a 5x5 sheet (Matt, Nov 2026).
      '0.484': { pf: 1.25, label: '12.3 mm (1/2″)', cost: 1.8, maxW: 59.5, maxL: 59.5, lbPerSqFt: 1.6, sheet: [60, 60] },
    },
  },
  'acx': {
    name: 'ACX plywood', short: 'ACX plywood', group: 'Wood', lead: 'stock',
    router: { ipm: 400, passes: [[0.5, 2], [1, 3]] },
    blurb: 'Cabinet-grade softwood plywood with one smooth, paintable A face and a rougher C back. Less than Baltic birch, but the core can have small voids. Router-cut only.',
    edges: ['cut', 'sanded'], tones: ['#e8cf9f', '#cfae74'],
    thicknesses: {
      // Home Depot 4x8 sheet, actual 23/32″ (0.703″). $60 a sheet is Claude's estimate (2026-12-05): check the receipt.
      '0.703': { pf: 1.25, label: '3/4″ (23/32″)', cost: 1.88, maxW: 47.5, maxL: 95.5, lbPerSqFt: 2.2 },
    },
  },
  'poplar-ply': {
    name: 'Italian poplar plywood', short: 'Poplar plywood', group: 'Wood', lead: 'stock',
    router: { ipm: 400, passes: [[0.5, 2], [1, 3]] },
    blurb: 'Light, flat, smooth-faced plywood with a pale, even grain. Lighter and less costly than Baltic birch. Router-cut only.',
    edges: ['cut', 'sanded'], tones: ['#f1e3c6', '#dcc89f'],
    thicknesses: {
      // 5x5 sheets, so parts up to 59.5″ × 59.5″. Priced at 80% of 12 mm Baltic birch (Matt, 2026-12-05).
      '0.472': { pf: 1.25, label: '12\u00a0mm (1/2″)', cost: 2.48, maxW: 59.5, maxL: 59.5, lbPerSqFt: 1.1, sheet: [60, 60] },   // sheet: the stock sheet's size [X, Y] for the weekly batch; every other stock is 48 × 96
    },
  },
  'white-pine': {
    name: 'Eastern white pine', short: 'White pine', group: 'Wood', lead: 'stock',
    grain: true,   // solid wood: long parts keep the grain along their length in the weekly batch, like plywood
    router: { ipm: 400, passes: [[0.5, 2], [1, 3]] },
    blurb: 'Solid pine boards: light, soft, and easy to carve, for signs and for painted or stained parts. Cut from 11″-wide boards, so parts go up to 10″ wide. Router-cut only.',
    edges: ['cut', 'sanded'], tones: ['#f2e0b8', '#ddc28e'],
    thicknesses: {
      // Boards 11″ × 8′, $2 a linear foot (Matt, 2026-12-15): $16 a board, $2 × 12/11 per sq ft. Parts up to 10″ wide (Matt),
      // which keeps 1/2″ off each edge; 95″ long by the same rule. board: priced by the share of the board's width a part uses.
      '0.5':  { pf: 1.25, label: '1/2″ (12.7\u00a0mm)', cost: 2.1818, maxW: 10, maxL: 95, lbPerSqFt: 1.1, sheet: [11, 96], board: true },
      '0.75': { pf: 1.25, label: '3/4″ (19\u00a0mm)', cost: 2.1818, maxW: 10, maxL: 95, lbPerSqFt: 1.6, sheet: [11, 96], board: true },
    },
  },
  // Solid maple for signs (Matt, 2026-12-27: "1 inch thick. Charge $50 per square foot for material."). flat: cost is what the customer pays per
  // square foot of the finished sign, with no markup or waste added; machine time and setup come on top as for any part. only: 'signs' keeps it off
  // the quote page and the pricing connector; the sign designer offers it. The size limit is a placeholder until Matt gives one.
  'solid-maple': {
    only: 'signs', name: 'Solid maple', short: 'Solid maple', group: 'Wood', lead: 'order', grain: true,
    router: { ipm: 400, passes: [[0.5, 2], [1, 3]] },
    blurb: 'Solid hard maple: pale, dense, and smooth, and it carves crisply.',
    edges: ['cut', 'sanded'], tones: ['#f3e3c8', '#e3cba4'],
    thicknesses: {
      '1': { label: '1″', cost: 50, flat: true, maxW: 23.5, maxL: 47.5, lbPerSqFt: 3.7, sheet: [24, 48] },
    },
  },
  'mdf': {
    name: 'MDF', short: 'MDF', group: 'Wood', lead: 'stock',
    router: { ipm: 400, passes: [[0.5, 2], [1, 3]] },
    // Matt, 2026-12-26: 1/2″ and 3/4″ are Ranger Board Premium; the 1/4″ is a cheaper standard grade, so never put the Ranger name on it.
    // range: the maker's thickness tolerance, ±0.005″ (West Fraser, Ranger Board Premium MDF Specifications, 2024). Not measured here.
    blurb: 'Smooth and stable, for painted parts and templates. The 1/2″ and 3/4″ are Ranger Board Premium MDF. The maker specifies 0.495″ to 0.505″ for the 1/2″ and 0.745″ to 0.755″ for the 3/4″. The 1/4″ is a less expensive standard-grade MDF.',
    edges: ['cut', 'sanded'], tones: ['#c9a77c', '#b38f64'],
    thicknesses: {
      '0.25': { pf: 1.3, label: '1/4″ (6 mm) standard grade', cost: 1.0, maxW: 47.5, maxL: 95.5, lbPerSqFt: 1.0, laser: true },
      '0.5':  { pf: 1.1, label: '1/2″ (12.7 mm) Ranger Board Premium', range: '0.495″ to 0.505″', cost: 1.4, maxW: 47.5, maxL: 95.5, lbPerSqFt: 2.0 },
      '0.75': { pf: 1.1, label: '3/4″ (19 mm) Ranger Board Premium', range: '0.745″ to 0.755″', cost: 1.75, maxW: 47.5, maxL: 95.5, lbPerSqFt: 3.0 },
    },
  },
  'pvc': {
    name: 'White PVC board', short: 'PVC board', group: 'Plastic', lead: 'stock',
    router: { ipm: 400, passes: [[1, 1]] },
    blurb: 'Lightweight expanded PVC that won’t rot. Indoor and outdoor signs, letters, and trim. Router-cut only.',
    edges: ['cut'], tones: ['#ffffff', '#eceeed'],
    colors: ['Smooth', 'Textured'], colorLabel: 'Face',
    thicknesses: {
      // 4x8 sheets (Matt, 2026-12-05): Sintra 6 mm $95 and 12.7 mm $133 (better board, but not made
      // thicker than 1/2"); Palight 19 mm $245. Cost is the sheet price divided by 32 sq ft.
      '0.25': { pf: 1.25, label: '1/4″ (6 mm) Sintra', cost: 2.97, maxW: 47.5, maxL: 95.5, lbPerSqFt: 0.7 },
      '0.5':  { pf: 1.25, label: '1/2″ (12.7 mm) Sintra', cost: 4.16, maxW: 47.5, maxL: 95.5, lbPerSqFt: 1.4 },
      '0.75': { pf: 1.25, label: '3/4″ (19 mm) Palight', cost: 7.66, maxW: 47.5, maxL: 95.5, lbPerSqFt: 1.9 },
    },
  },
};

// Sign blanks (Matt, 2026-12-16): King ColorCore and ColorBoard are bought for each order, one blank per sign, in these
// nominal sizes (inches), so every color can be offered. The customer picks the blank; we scale their design to the size
// they ask for inside it. Raw blanks run about 1/4″ under nominal; the page promises 1/2″ under nominal, so that's the
// border. Price: square feet of the blank's nominal size, rounded up, times the thickness's sqftRate (set on /admin/prices),
// covering outline, engraving, V-carve, and pockets. No quantity breaks: every sign takes its own blank.
// 12x48 dropped for now (Matt, 2026-12-16: pending availability at BuyPlastic). minimum: no sign costs less than this.
export const SIGN = { blanks: ['12x12', '12x24', '24x24', '24x36', '24x48'], under: 0.5, minimum: 120 };
export const blankDims = (b) => String(b).split('x').map(Number);
export const blankUsable = (b) => blankDims(b).map((n) => n - SIGN.under);
export const blankSqFt = (b) => { const [a, c] = blankDims(b); return Math.ceil((a * c) / 144 - 1e-9); };
export const isSign = (it) => !!(it && MATERIALS[it.material] && MATERIALS[it.material].sign);
// The smallest blank a w x h sign fits in (either way round), or '' if none does.
export function blankFor(w, h) {
  const lo = Math.min(w, h), hi = Math.max(w, h);
  return SIGN.blanks.map((b) => [b, blankUsable(b)]).filter(([, [a, c]]) => lo <= Math.min(a, c) + 1e-6 && hi <= Math.max(a, c) + 1e-6)
    .sort((x, y) => blankSqFt(x[0]) - blankSqFt(y[0]))[0]?.[0] || '';
}
const fitsBlank = (b, w, h) => { const [a, c] = blankUsable(b); return Math.min(w, h) <= Math.min(a, c) + 1e-6 && Math.max(w, h) <= Math.max(a, c) + 1e-6; };
// ColorCore color combos are face/core/face. Prices don't change with color.
const CC_COLORS = ['Black/White/Black', 'White/Black/White', 'Blue/White/Blue', 'White/Blue/White', 'Red/White/Red', 'White/Red/White',
  'Green/White/Green', 'White/Green/White', 'Brown/White/Brown', 'White/Brown/White', 'Tan/Green/Tan', 'Green/Tan/Green',
  'Brown/Tan/Brown', 'Tan/Brown/Tan', 'Black/Yellow/Black', 'Yellow/Black/Yellow', 'Red/Black/Red', 'Black/Red/Black'];
// sqftRate: the price per square foot of blank (Matt sets these on the Prices page). cost: what a blank costs us per sq ft
// with shipping to New Paltz, for reference only (BuyPlastic, Dec 2026). HDPE weighs about 5 lb per sq ft per inch.
const signThicknesses = () => ({
  // BuyPlastic Dec 16, 2026, ColorCore with shipping to 12561, per sq ft: 1/4″ 12x12 $26.75, 12x24 $20.68, 24x24 $15.12,
  // 24x36 $12.83, 24x48 $16.26; 1/2″ $37.68 / $29.36 / $22.58 / $20.05 / $23.07; 3/4″ $47.22 / $36.99 / $29.77 / $27.28 /
  // $30.69 (12x48 pending availability; 1/2″ shipping partly estimated). ColorBoard runs about 5% less. cost = the 24x24 figure.
  '0.25': { label: '1/4″', sqftRate: 60, cost: 15.12, maxW: 23.5, maxL: 47.5, lbPerSqFt: 1.25 },
  '0.5':  { label: '1/2″', sqftRate: 60, cost: 22.58, maxW: 23.5, maxL: 47.5, lbPerSqFt: 2.5 },
  '0.75': { label: '3/4″', sqftRate: 75, cost: 29.77, maxW: 23.5, maxL: 47.5, lbPerSqFt: 3.75 },
});
Object.assign(MATERIALS, {
  'colorcore': {
    sign: true, name: 'King ColorCore two-color HDPE', short: 'ColorCore', group: 'Sign blank', lead: 'order',
    router: { ipm: 400, passes: [[1, 1]] },
    blurb: 'Two-color sign board: a thin face color over a contrasting core, so carved letters show the core color. Weatherproof and never needs paint. Pick a blank size below; we size your design inside it. Router-cut only.',
    edges: ['cut'], tones: ['#1f2a44', '#f2f2ee'], colors: CC_COLORS, colorLabel: 'Colors (face/core/face)',
    thicknesses: signThicknesses(),
  },
  'colorboard': {
    sign: true, name: 'King ColorBoard solid-color HDPE', short: 'ColorBoard', group: 'Sign blank', lead: 'order',
    router: { ipm: 400, passes: [[1, 1]] },
    blurb: 'Solid-color HDPE sign board that matches ColorCore: weatherproof, colorfast, and never needs paint. Pick a blank size below; we size your design inside it. Router-cut only.',
    edges: ['cut'], tones: ['#c8352d', '#e0574d'], colors: ['Red', 'Orange', 'Yellow', 'Green', 'Blue', 'Tan'],
    thicknesses: signThicknesses(),
  },
});

export const EDGES = {
  // perIn is for 1/4" stock; thicker edges cost more in proportion.
  cut:      { label: 'As cut', note: 'Laser or router edge, cleaned up', perIn: 0 },
  polished: { label: 'Polished', note: 'Flame-polished to a glass-clear edge', perIn: 0.08 },
  sanded:   { label: 'Sanded', note: 'Edges sanded smooth and eased', perIn: 0.05 },
};
// Roundovers and chamfers, a paid option on router parts (Matt, 2026-12-31). The bit's bearing rides on the part's edge, so enough of the
// edge has to stay flat for it: the thickness minus the size, once for each side that's worked, must leave at least "flat". That gives
// Matt's list: none on 3 mm; 1/8″ on one side of 6 mm; 1/8″ on both sides or 1/4″ on one side of 9 mm; 1/4″ on both sides, or 3/8″ or
// 1/2″ on one side, of 18 mm. In an item: profile 'r0.25x1' (r roundover, c chamfer; size; sides), and profileIn when the cutouts get it too.
// perIn: what the customer pays per inch of edge, per side, before quantity breaks. setup: per part, spread over the quantity.
// bearing: a cutout has to be at least this plus twice the size across, or the bit doesn't fit in it.
export const EDGEWORK = { perIn: { '0.125': 0.06, '0.25': 0.08, '0.375': 0.1, '0.5': 0.12 }, setup: 10, flat: 0.09, bearing: 0.5 };
const PROFILE_KINDS = { r: 'roundover', c: 'chamfer' };
export function profileOf(v) {
  const m = /^([rc])(0\.\d+)x([12])$/.exec(String(v || ''));
  return m && Object.hasOwn(EDGEWORK.perIn, m[2]) ? { kind: m[1], key: m[2], size: +m[2], sides: +m[3] } : null;
}
// "1/4″ roundover, both sides"
export const profileName = (v) => { const p = profileOf(v); return p ? `${fmtFrac(p.size)} ${PROFILE_KINDS[p.kind]}, ${p.sides === 2 ? 'both sides' : 'one side'}` : ''; };
// Every profile this sheet has the thickness for, by what it really measures.
export function profilesFor(material, thickness) {
  const mat = MATERIALS[material], th = mat && mat.thicknesses[thickness];
  if (!th || mat.sign || mat.only || th.laserOnly) return [];
  const t = actualThickness(material, thickness), sizes = Object.keys(EDGEWORK.perIn).sort((a, b) => a - b);
  return ['r', 'c'].flatMap((k) => [1, 2].flatMap((n) => sizes.filter((s) => t - n * s >= EDGEWORK.flat - 1e-6).map((s) => `${k}${s}x${n}`)));
}
export const profileCutout = (v) => { const p = profileOf(v); return p ? EDGEWORK.bearing + 2 * p.size : Infinity; };   // the narrowest cutout the bit fits in
// Inches of edge a profile runs along, on one side: around the outside, and around the cutouts that are cut through and wide enough.
export function profileLength(it, cutouts = !!it.profileIn) {
  const min = profileCutout(it.profile);
  if (it.kind === 'file') {
    const all = it.groups || [], out = Math.max(0, it.cutLength - all.reduce((t, g) => t + g.len * g.n, 0));
    return out + (cutouts ? all.reduce((t, g, i) => t + (g.closed && ((it.ops || [])[i] || 't') === 't' && Math.min(g.w, g.h) >= min - 1e-6 ? g.len * g.n : 0), 0) : 0);
  }
  const n = HOLE_LAYOUTS[it.holes].count, d = parseFloat(it.holeSize);
  return perimeter(it) + (cutouts && n && d >= min - 1e-6 ? n * Math.PI * d : 0);
}
// What a customer can do with each feature (hole, cutout, or loose line) in an uploaded drawing.
// In an item, ops[i] goes with groups[i]: 't' cut through, 'e' engrave a line, 'v0.25' V-carve up to that deep (router), 'b15' bevel along that
// line, 15 degrees off square (router), or a number: pocket that deep (inches).
export const FEATURE_OPS = {
  t: { label: 'Cut through' },
  p: { label: 'Pocket', router: true },
  e: { label: 'Engrave line', laserLabel: 'Score line' },
  v: { label: 'V-carve', router: true },
};
// Engraving and V-carving (Matt, 2026-12-06): engraving runs at 100 ipm at most, with lots of starts and stops, and
// takes programming time (and sometimes a clearance tool) that simple cutouts don't. V-carving runs at 200 ipm,
// up to 3/4" deep; the customer picks the deepest it may go.
export const ENGRAVE = { ipm: 100, startMin: 0.15, setup: 15 };     // setup: per part design, spread over the quantity
// Matt, 2026-12-21: a 90 degree V-carve never goes deeper than 2/3 through the material (flatAt). Anywhere the shape is too
// wide for that, or for the depth the customer picked, gets a flat bottom, and that area is priced as a pocket (vFlat).
export const VCARVE = { ipm: 200, stepDown: 0.25, max: 0.75, flatAt: 2 / 3, def: 0.125, depths: [0.0625, 0.125, 0.1875, 0.25, 0.375, 0.5, 0.75] };
// How thick the sheets on hand are, in inches: what Matt measured when they came in (Prices page), or else the listed thickness.
// The key (0.709) never changes, so prices, stock, offcuts and old orders stay attached to it, and prices don't move with a measurement.
export function actualThickness(material, thickness) {
  const m = MATERIALS[material], th = m && m.thicknesses[thickness];
  return (th && th.measured) || parseFloat(thickness);
}
// The name shown for a thickness (Matt, 2026-12-21): the nominal size first, then the actual thickness in parentheses, "3/4″ (18 mm, 0.709″)".
// Made from the label written with each thickness, its key (the listed thickness in inches), and what Matt measured, if he has. A size sold
// only in mm keeps that name: "6 mm (0.236″)". Where a label's mm and the key disagree (MDF: 6 mm or 0.25″) it says "about" until it's
// measured, and a size with nothing but its nominal name gets no parentheses. sure: whether the actual thickness is known.
export function thicknessLabel(raw, key, measured) {
  const t = String(raw).replace(/[\u201d"]/g, '\u2033'), listed = parseFloat(key), nb = '\u00a0';
  const inch = (/(?:\d+ )?\d+\/\d+\u2033|\d+(?:\.\d+)?\u2033/.exec(t) || [])[0], said = (/([\d.]+)\s*mm/.exec(t) || [])[1];
  const mm = (v) => String(Math.round(v * 254) / 10), three = (v) => `${Math.round(v * 1000) / 1000}\u2033`;
  const name = inch ? inch.replace(' ', nb) : said ? `${said}${nb}mm` : '';
  if (!name) return { text: `${t} (${mm(measured || listed)}${nb}mm, ${three(measured || listed)})`, sure: true };
  const rest = t.replace(/\([^)]*\)/g, '').replace(inch || '', '').replace(/[\d.]+\s*mm/, '').replace(/\s+/g, ' ').trim();
  const frac = inch && /^(?:(\d+) )?(\d+)\/(\d+)/.exec(inch), nominal = !inch ? null : frac ? (+frac[1] || 0) + frac[2] / frac[3] : parseFloat(inch);
  let real = '', sure = true;
  if (measured) real = `${mm(measured)}${nb}mm, ${three(measured)}`;
  else if (said && Math.abs(said - listed * 25.4) >= 0.3) { real = `about ${said}${nb}mm`; sure = false; }
  else if (!inch) real = three(listed);
  else if (!said && Math.abs(nominal - listed) < 1e-6) sure = false;
  else real = `${said || mm(listed)}${nb}mm, ${three(listed)}`;
  return { text: `${name}${real ? ` (${real})` : ''}${rest ? ` ${rest}` : ''}`, sure };
}
export function maxVcarve(thickness) { return Math.min(VCARVE.max, Math.floor(parseFloat(thickness) * VCARVE.flatAt * 64 + 1e-6) / 64); }
// Beveled edges (Matt, 2026-12-26: he has 30, 60, and 90 degree V bits). A V bit cuts half its angle off square, so those give 15, 30, and 45
// degree edges. The bit runs once around at full depth in steps, with its tip on the line, which is the edge of the part's bottom face; the
// slope runs up into the part, so the face that is up comes out shorter. Drawn as a line on a layer named BEVEL_10, BEVEL_15, BEVEL_30, or BEVEL_45.
// 10 degrees comes from a 20 degree edge cutting bit that is too wide to plunge along the line (Matt, 2026-12-26): a strip beside the edge is pocketed
// all the way through first so the bit can get in. clear: how wide that strip is, in inches. It runs half that far past each end of the edge.
export const BEVEL = { ipm: 200, stepDown: 0.25, angles: [10, 15, 30, 45], clear: { 10: 1 } };
export const bevelOf = (o) => (typeof o === 'string' && o[0] === 'b' && BEVEL.angles.includes(+o.slice(1)) ? +o.slice(1) : null);
export const bevelClear = (o) => BEVEL.clear[bevelOf(o)] || 0;
export const vDepth = (o) => (typeof o === 'string' && o[0] === 'v' ? parseFloat(o.slice(1)) || VCARVE.def : null);
// The flat-bottomed part of one V-carved shape cut to depth d: its area, and how wide it is at the widest. g.wide comes from
// withCarve() in drawing.js: the area more than i/64 inch from the edge. null when the V bit does it all.
export function vFlat(g, d) {
  const w = (g && g.wide) || [], x = d * 64, i = Math.floor(x + 1e-9);
  if (i >= w.length) return null;
  const a = w[i], b = w[i + 1] || 0, area = a + (b - a) * (x - i);
  const wide = (2 * (w.length - 1 - x)) / 64;   // a flat under 1/32 inch wide is left to the V bit
  return area > 0.02 && wide >= 1 / 32 ? { area, w: wide } : null;
}
export const POCKET = { min: 1 / 32, leave: 1 / 16, stepover: 0.4, depths: [0.0625, 0.125, 0.1875, 0.25, 0.375, 0.5] };
export function maxPocket(thickness) { return Math.round((parseFloat(thickness) - POCKET.leave) * 1000) / 1000; }

// Raised signs (Matt, 2026-12-27: "Raised is more $$"): the background is cleared with the main bit like any pocket, then a 1/8" bit clears
// the last 1/4" around everything left standing, in a second program. Same shop rates as the rest: the carving setup, a bit change, and machine time.
export const RAISED = { bit: 0.125, band: 0.25 };
export const raisedMinutes = (mat, len, depth) => (len * RAISED.band / (RAISED.bit * POCKET.stepover)) * pocketPasses(mat, depth) / mat.router.ipm * SHOP.moveFactor;

export const SHAPES = {
  rect: { label: 'Rectangle' }, rounded: { label: 'Rounded corners' }, circle: { label: 'Circle' }, oval: { label: 'Oval' },
  polygon: { label: 'Polygon' }, star: { label: 'Star' }, heart: { label: 'Heart' },
};
// Polygons: 3 to 12 sides (4 is a diamond, point up). Stars: 4 to 12 points.
export const SIDES = { polygon: [3, 12, 6], star: [4, 12, 5] };   // [min, max, default]
export const POLY_NAMES = { 3: 'triangle', 4: 'diamond', 5: 'pentagon', 6: 'hexagon', 7: 'heptagon', 8: 'octagon', 9: 'nonagon', 10: 'decagon', 12: 'dodecagon' };
export function shapeName(it) {
  if (it.shape === 'polygon') return POLY_NAMES[it.sides] || `${it.sides}-sided polygon`;
  if (it.shape === 'star') return `${it.sides}-point star`;
  return it.shape === 'rect' ? 'rectangle' : it.shape;
}

// Outline points for polygons, stars, and hearts, stretched to fill width x height exactly
// (x right, y down, from the top-left corner). Circles, ovals, and rectangles are drawn exactly elsewhere.
// Height ÷ width of a figure drawn to its natural (regular) proportions, e.g. 0.866 for a flat-top hexagon.
export function figureAspect(shape, sides) {
  const p = figurePoints({ shape, sides });
  if (!p) return 1;
  const xs = p.map((q) => q[0]), ys = p.map((q) => q[1]);
  return (Math.max(...ys) - Math.min(...ys)) / (Math.max(...xs) - Math.min(...xs));
}
export function shapePoints(it) {
  const pts = figurePoints(it);
  if (!pts) return null;
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  const x0 = Math.min(...xs), y0 = Math.min(...ys), sx = it.width / (Math.max(...xs) - x0), sy = it.height / (Math.max(...ys) - y0);
  return pts.map(([x, y]) => [(x - x0) * sx, (y - y0) * sy]);
}
function figurePoints(it) {
  let pts = [];
  if (it.shape === 'polygon' || it.shape === 'star') {
    const n = it.sides, star = it.shape === 'star';
    const k = star ? 2 * n : n;
    // Point up for odd polygons, stars, and the diamond; flat top for other even polygons.
    const rot = !star && n % 2 === 0 && n !== 4 ? Math.PI / n : 0;
    const inner = star ? (n === 5 ? 0.42 : n === 4 ? 0.45 : 0.55) : 1;
    for (let i = 0; i < k; i++) {
      const a = -Math.PI / 2 + rot + (i * 2 * Math.PI) / k;
      const r = star && i % 2 ? inner : 1;
      pts.push([r * Math.cos(a), r * Math.sin(a)]);
    }
  } else if (it.shape === 'heart') {
    for (let i = 0; i < 120; i++) {
      const t = (i / 120) * 2 * Math.PI;
      pts.push([16 * Math.sin(t) ** 3, -(13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t))]);
    }
  } else return null;
  return pts;
}
function polyLength(p) { let L = 0; for (let i = 0; i < p.length; i++) { const a = p[i], b = p[(i + 1) % p.length]; L += Math.hypot(b[0] - a[0], b[1] - a[1]); } return L; }
function insidePoly(p, x, y) {
  let c = false;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    if ((p[i][1] > y) !== (p[j][1] > y) && x < ((p[j][0] - p[i][0]) * (y - p[i][1])) / (p[j][1] - p[i][1]) + p[i][0]) c = !c;
  }
  return c;
}
function distToPoly(p, x, y) {
  let d = Infinity;
  for (let i = 0; i < p.length; i++) {
    const [ax, ay] = p[i], [bx, by] = p[(i + 1) % p.length], dx = bx - ax, dy = by - ay;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
    d = Math.min(d, Math.hypot(x - ax - t * dx, y - ay - t * dy));
  }
  return d;
}
export const HOLE_LAYOUTS = {
  none:    { label: 'No holes', count: 0, desc: '' },
  center:  { label: '1 in the center', count: 1, desc: '1 hole in the center' },
  top1:    { label: '1 at the top', count: 1, desc: '1 hole at the top' },
  top2:    { label: '2 at the top', count: 2, desc: '2 holes at the top' },
  corners: { label: '4 in the corners', count: 4, desc: '4 holes in the corners' },
};
// Common hole sizes, offered as suggestions; any size from 1/8″ up is allowed if it fits the part.
export const HOLE_SIZES = { '0.125': '1/8″', '0.1875': '3/16″', '0.25': '1/4″', '0.375': '3/8″', '0.5': '1/2″', '1': '1″', '2': '2″' };
export const HOLE_MIN = 0.125;
export const HOLE_EDGE = 0.25;   // solid material left between a hole and the outside edge

// Where the holes go on a simple part, as [x, y] centers in inches from the top-left corner.
// Used by the order page, the server, and the cut file, so they always agree.
export function autoInset(it) { return Math.max(0.5, Math.min(1, Math.min(it.width, it.height) * 0.08), (parseFloat(it.holeSize) || 0) / 2 + 0.375); }
export const INSET_SHAPES = ['rect', 'rounded'];   // shapes where the customer can set how far holes sit from the edge
export function holeSpots(it) {
  const w = it.width, h = it.height, r = (parseFloat(it.holeSize) || 0) / 2;
  // Corner and top holes sit this far in from the edges (to the hole's center); the customer can set it.
  const inset = it.holeInset > 0 ? it.holeInset : autoInset(it);
  const round = it.shape === 'circle' || it.shape === 'oval';
  if (shapePoints(it)) {
    // Polygons, stars, and hearts: holes go inside the shape, toward the middle.
    const cy = it.shape === 'heart' ? h * 0.45 : it.shape === 'polygon' && it.sides === 3 ? h * 0.62 : h / 2;
    switch (it.holes) {
      case 'center': return [[w / 2, cy]];
      case 'top1': return [[w / 2, it.shape === 'heart' ? h * 0.4 : h * 0.3]];
      case 'top2': return it.shape === 'heart' ? [[w * 0.3, h * 0.3], [w * 0.7, h * 0.3]] : [[w * 0.35, cy - h * 0.12], [w * 0.65, cy - h * 0.12]];
      case 'corners': return [[w * 0.35, cy - h * 0.12], [w * 0.65, cy - h * 0.12], [w * 0.35, cy + h * 0.12], [w * 0.65, cy + h * 0.12]];
      default: return [];
    }
  }
  switch (it.holes) {
    case 'center': return [[w / 2, h / 2]];
    case 'top1': return round ? [[w / 2, Math.max(h * 0.18, r + 0.4)]] : [[w / 2, inset]];
    case 'top2': return round ? [[w * 0.3, h * 0.25], [w * 0.7, h * 0.25]] : [[inset, inset], [w - inset, inset]];
    case 'corners': return round
      ? [45, 135, 225, 315].map((a) => [w / 2 + Math.cos(a * Math.PI / 180) * w * 0.34, h / 2 + Math.sin(a * Math.PI / 180) * h * 0.34])
      : [[inset, inset], [w - inset, inset], [inset, h - inset], [w - inset, h - inset]];
    default: return [];
  }
}
// True if every hole sits inside the part with HOLE_EDGE of material around it (and holes don't overlap).
function holesFit(it) {
  const r = parseFloat(it.holeSize) / 2, e = HOLE_EDGE, w = it.width, h = it.height;
  const spots = holeSpots(it);
  const poly = shapePoints(it);
  for (const [x, y] of spots) {
    if (poly) { if (!insidePoly(poly, x, y) || distToPoly(poly, x, y) < r + e - 1e-9) return false; }
    else if (it.shape === 'circle' || it.shape === 'oval') {
      const a = w / 2 - e - r, b = h / 2 - e - r;
      if (a <= 0 || b <= 0 || ((x - w / 2) / a) ** 2 + ((y - h / 2) / b) ** 2 > 1 + 1e-9) return false;
    } else if (x - r < e - 1e-9 || y - r < e - 1e-9 || x + r > w - e + 1e-9 || y + r > h - e + 1e-9) return false;
  }
  for (let i = 0; i < spots.length; i++) for (let j = i + 1; j < spots.length; j++)
    if (Math.hypot(spots[i][0] - spots[j][0], spots[i][1] - spots[j][1]) < 2 * r + e) return false;
  return true;
}

// Pickup is always offered. Shipping is offered only when enabled and when every part fits flat in one of the boxes below, in a
// wrap cut to fit from a flat cardboard sheet, or in an oversize box up to UPS's limits (Matt, 2026-12-23).
// The smallest box that fits is used; an order too heavy or too deep for one box goes in several (Matt, 2026-12-22), each up
// to maxLb packed, at most maxBoxes. A file priced as one layout ships as its separate parts. No local delivery online.
export const SHIPPING = {
  pickup:   { label: 'Pickup at the shop, 30 Crispell Lane, New Paltz', amount: 0 },
  ups: {
    enabled: true,           // set to false to offer only pickup
    label: 'Shipping',
    perLb: 0.6,              // flat rates only: per pound on top of the box price
    maxLb: 49,               // heaviest box, packed (Matt, 2026-12-22)
    maxBoxes: 6,             // more than this goes by freight
    // Four box sizes. Each holds parts up to l x w lying flat, h deep. The smallest box that fits is used.
    //   h, tareLb: inside depth and the weight of the box and packing, for live label prices (Matt, 2026-12-15)
    //   packing:   added to the live label price for the box and packing (Matt, 2026-12-15)
    //   price:     the flat rate (plus perLb) used when live prices are off or EasyPost doesn't answer
    boxes: [
      { name: 'Mailer', l: 12, w: 9, h: 1, tareLb: 0.25, packing: 2, price: 9, maxLb: 5 },         // padded flat mailer
      { name: 'Small box', l: 18, w: 12, h: 4, tareLb: 1, packing: 4, price: 15, maxLb: 20 },
      { name: 'Medium box', l: 24, w: 24, h: 4, tareLb: 2, packing: 6, price: 26, maxLb: 40 },
      { name: 'Large box', l: 36, w: 24, h: 4, tareLb: 3, packing: 10, price: 42, maxLb: 46 },
    ],
    // Parts too big for those boxes: a wrap cut from a cardboard sheet, so its size follows the parts and no boxes are stocked.
    //   fits:      the most it holds, [length, width, depth] of the parts. Each stays inside UPS's limits for no handling fee once it's
    //              wrapped: 48" long, 30" wide, 105" length plus girth, 50 lb. Carriers round each side up to a whole inch.
    //   pad, padH: cardboard and padding on each side, and on the top and the bottom; minH: thin parts are priced as this deep, for a stiff sheet on each side
    wrap: { on: true, name: 'Large flat box', fits: [[46.5, 24.5, 1.5], [46.5, 22.5, 3.5]], pad: 0.75, padH: 0.25, minH: 2, tareLb: 5, packing: 10, price: 52, maxLb: 44 },
    // Anything bigger, up to what UPS takes (Matt, 2026-12-23): $25 packing and 10 lb of packaging a box, at UPS's live price only,
    // which includes its big-package fees. There is no flat price: without a live one, shipping isn't sold.
    //   limits: the most a packed box measures outside. UPS takes 108" long, 165" length plus girth, and 150 lb, and charges about
    //           $1,900 over that, so length and girth stop a little short.
    //   maxLb:  heaviest box, packed. A single part that weighs more still ships by itself, up to limits.lb.
    over: { on: true, name: 'Oversize box', limits: { l: 107, girth: 162, lb: 150 }, pad: 1, padH: 0.5, minH: 2, tareLb: 10, packing: 25, maxLb: 49 },
    days: [2, 5],            // transit days for flat rates, added to the lead time ("then 2–5 days to ship")
  },
  // Offered instead of UPS when an order is over UPS's size limit, or too heavy for maxBoxes boxes (Matt, 2026-12-26). The
  // parts are paid for at checkout. The shop then emails the freight price ($250 a pallet plus the carrier's charge), which is
  // paid before the order ships. amount is always 0 and quoted marks it, so nothing shows it as free.
  freight: { label: 'Freight, priced separately', perPallet: 250 },
  // Live label prices (Matt, 2026-12-15): the cart asks for the customer's ZIP, and the server (worker/shiprate.js) asks
  // EasyPost for the label price of the chosen box from the shop to that ZIP. The cheaper of the services below is
  // charged, plus the box's packing amount. Labels are bought on the order page (worker/labels.js). Needs the EASYPOST_API_KEY secret
  // on the Worker; without it, or when EasyPost doesn't answer, the flat box prices above are used.
  live: {
    enabled: true,
    from: { street1: '30 Crispell Lane', city: 'New Paltz', state: 'NY', zip: '12561', country: 'US', phone: '845-384-2994', email: 'hudsonvalleycnc@gmail.com' },
    services: [
      { carrier: 'UPS', service: 'Ground', label: 'UPS Ground' },
      { carrier: 'USPS', service: 'GroundAdvantage', label: 'USPS Ground Advantage' },
    ],
  },
};

const round2 = (n) => Math.round(n * 100) / 100;
const num = (v) => (typeof v === 'number' ? v : parseFloat(v));

// "Cutouts too" stays only on a part that has cutouts the bit fits in.
const realCutouts = (it) => { if (it.profileIn && !(it.width > 0 && it.height > 0 && profileLength(it, true) > profileLength(it, false) + 1e-6)) delete it.profileIn; return it; };

// Check one part and fill in defaults. Returns { ok, item, errors }.
// opts.shop: a part the shop adds to the weekly batch itself (worker/jobs.js), so the rules that are only for selling online don't apply:
// hidden materials and the paused laser are fine, a pocket can go all the way through (his way to clear a small cutout), and a file with
// a whole layout in it only has to fit part by part, the way it's nested.
export function normalize(raw, opts) {
  const shop = !!(opts && opts.shop === true);
  const errors = [];
  const r = raw || {};
  const mat = Object.hasOwn(MATERIALS, String(r.material)) ? MATERIALS[r.material] : null;
  if (!mat || mat.deleted || (mat.hidden && !shop)) return { ok: false, errors: ['Pick a material.'] };
  const th = Object.hasOwn(mat.thicknesses, String(r.thickness)) ? mat.thicknesses[r.thickness] : null;
  if (!th || (th.hidden && !shop)) return { ok: false, errors: ['Pick a thickness.'] };
  const kind = r.kind === 'file' ? 'file' : 'shape';
  const color = mat.colors ? (mat.colors.includes(r.color) ? r.color : mat.colors[0]) : '';
  const edge = mat.edges.includes(r.edge) ? r.edge : mat.edges[0];
  let qty = Math.floor(num(r.qty));
  if (!(qty >= 1)) qty = 1;
  if (qty > SHOP.maxQty) errors.push(`For more than ${SHOP.maxQty} pieces, ask for a quote.`);
  const note = typeof r.note === 'string' ? r.note.replace(/\s+/g, ' ').slice(0, 200) : '';
  const process = th.laserOnly || (r.process === 'laser' && th.laser) ? 'laser' : 'router';
  const tight = process === 'router' && (r.tight === true || r.tight === 'true');
  const base = { kind, material: r.material, thickness: r.thickness, process, color, edge, qty, note, ...(tight ? { tight } : {}) };
  const profile = profileOf(r.profile);
  if (profile) {
    if (process === 'laser') errors.push('Roundovers and chamfers are for parts cut on the router. Pick the CNC router, or leave the edges square.');
    else if (!profilesFor(r.material, r.thickness).includes(r.profile)) errors.push(`A ${profileName(r.profile)}, doesn’t leave enough flat edge on ${th.label.split(' ')[0]} ${mat.short}. Pick a smaller one, or one side.`);
    else { base.profile = r.profile; if (r.profileIn === true || r.profileIn === 'true') base.profileIn = true; }
  }
  if (mat.sign) {
    // A sign blank: the drawing (or shape) is the size the customer wants, and it has to fit inside the blank's border.
    const w0 = num(r.width), h0 = num(r.height);
    const want = SIGN.blanks.includes(r.blank) ? r.blank : '';
    if (w0 > 0 && h0 > 0) {
      const big = SIGN.blanks[SIGN.blanks.length - 1], [ua, ub] = blankUsable(big);
      if (!blankFor(w0, h0)) errors.push(`Signs go up to ${fmtIn(ua)} × ${fmtIn(ub)} online (a ${blankDims(big).join('″ × ')}″ blank). Bigger signs are quoted: send us the drawing.`);
      else if (want && !fitsBlank(want, w0, h0)) { const [a, c] = blankUsable(want); errors.push(`A ${fmtIn(round2(w0))} × ${fmtIn(round2(h0))} sign doesn’t fit a ${blankDims(want).join('″ × ')}″ blank (${fmtIn(a)} × ${fmtIn(c)} inside the border). Pick ${blankDims(blankFor(w0, h0)).join('″ × ')}″ or bigger, or change your size.`); }
    }
    base.blank = want || blankFor(w0 > 0 ? w0 : 1, h0 > 0 ? h0 : 1) || SIGN.blanks[0];
    base.process = 'router'; delete base.tight;
  }
  const fits = (w, h) => {
    if (mat.sign) { if (Math.min(w, h) < 0.25) errors.push('Parts must be at least 1/4″ across.'); return; }
    const lo = Math.min(w, h), hi = Math.max(w, h);
    const lim = maxSize(mat, th, process);
    const on = (s) => !!s && lo <= s.w + 1e-6 && hi <= s.l + 1e-6, router = process === 'laser' && !th.laserOnly && maxSize(mat, th, 'router');
    if (!on(lim) && on(lim.wide)) base.wide = true;   // cut from a 5′ × 5′ sheet
    else if (!on(lim)) errors.push(router && (on(router) || on(router.wide))
      ? `The laser takes parts up to ${sizeText(lim)}. Pick the router for this size.`
      : `${th.label.split(' ')[0]} ${mat.short} goes up to ${sizeText(lim)} online. Larger parts are quoted: send us the drawing.`);
    if (lo < 0.25) errors.push('Parts must be at least 1/4″ across.');
  };

  if (base.process === 'laser' && laserPaused() && !shop) errors.push(th.laserOnly ? `${th.label.split(' ')[0]} ${mat.short} is cut on the laser, and laser cutting is paused until ${LASER_BACK.day}. Pick another thickness.` : `Laser cutting is paused until ${LASER_BACK.day}. Pick the CNC router to order now.`);

  if (kind === 'file') {
    const width = round2(num(r.width)), height = round2(num(r.height)), cutLength = round2(num(r.cutLength));
    const pierces = Math.max(1, Math.floor(num(r.pierces)) || 1);
    const sizes = shop && Array.isArray(r.pieces) && r.pieces.length ? r.pieces.map((p) => [num(p && p.w), num(p && p.h)]) : [[width, height]];
    if (!(width > 0 && height > 0 && cutLength > 0)) errors.push('We could not measure this drawing.');
    else for (const [w, h] of sizes) fits(w, h);
    const fileName = String(r.fileName || 'drawing').replace(/[^\w.() -]+/g, '_').slice(0, 80);
    const fileId = typeof r.fileId === 'string' && /^[a-z0-9-]{8,64}$/.test(r.fileId) ? r.fileId : '';
    const units = typeof r.units === 'string' ? r.units.slice(0, 8) : 'auto';
    const ir = num(r.insideRadius);
    const insideRadius = ir >= 0 ? Math.round(ir * 1000) / 1000 : null;
    const groups = (Array.isArray(r.groups) ? r.groups : []).slice(0, 150).map((g) => ({
      closed: !!(g && g.closed), n: Math.max(1, Math.floor(num(g && g.n)) || 1),
      w: Math.max(0, num(g && g.w) || 0), h: Math.max(0, num(g && g.h) || 0), len: Math.max(0, num(g && g.len) || 0), area: Math.max(0, num(g && g.area) || 0),
      ...(g && num(g.raised) > 0 ? { raised: num(g.raised) } : {}),
      ...(g && Array.isArray(g.wide) ? { wide: g.wide.slice(0, 65).map((a) => Math.max(0, num(a) || 0)), inner: Math.max(0, num(g.inner) || 0) } : {}),
    }));
    const real = actualThickness(r.material, r.thickness), deep = shop ? Math.round(real * 1000) / 1000 : maxPocket(real);
    let badDepth = false, laserPocket = false, laserV = false, laserBevel = false, badV = 0;
    const ops = groups.map((g, i) => {
      const o = Array.isArray(r.ops) ? r.ops[i] : 't';
      if (o === 'e') return 'e';
      if (bevelOf(o)) { if (process === 'laser') { laserBevel = true; return 'e'; } return o; }
      if (typeof o === 'string' && /^v[0-9.]*$/.test(o)) {
        if (process === 'laser') { laserV = true; return 'e'; }
        const vmax = maxVcarve(real), d = Math.round((parseFloat(o.slice(1)) || VCARVE.def) * 10000) / 10000;
        if (!(d >= POCKET.min) || d > vmax + 2e-3) { badV = vmax; return `v${Math.min(Math.max(d || POCKET.min, POCKET.min), vmax)}`; }
        return `v${d}`;
      }
      if (typeof o === 'number' || (typeof o === 'string' && /^[0-9.]+$/.test(o))) {
        const d = Math.round(num(o) * 1000) / 1000;
        if (!g.closed) return 'e';
        if (process === 'laser') { laserPocket = true; return 't'; }
        if (shop && d > deep && d <= deep + 0.03) return deep;   // drawn a hair past the bottom, to be sure it cuts through
        if (!(d >= POCKET.min) || d > deep) { badDepth = true; return Math.min(Math.max(d || POCKET.min, POCKET.min), deep); }
        return d;
      }
      return 't';
    });
    if (badDepth) errors.push(`Pockets in ${th.label.split(' ')[0]} stock can be ${fmtFrac(POCKET.min)} to ${fmtFrac(deep)} deep.`);
    if (badV) errors.push(`V-carving in ${th.label.split(' ')[0]} stock can go ${fmtFrac(POCKET.min)} to ${fmtFrac(badV)} deep.`);
    if (laserV) errors.push('V-carving is done on the router. Pick the router, or set those features to score or cut through.');
    if (laserBevel) errors.push('Beveled edges are cut on the router. Pick the router.');
    // A strip cleared beside a bevel, on either side of the part, has to be on the sheet too.
    const room = 2 * Math.max(0, ...ops.map(bevelClear));
    if (room) for (const [w, h] of sizes) {
      const lo = Math.min(w, h), hi = Math.max(w, h), lim = maxSize(mat, th, process), on = (s) => !!s && lo <= s.w - room + 1e-6 && hi <= s.l - room + 1e-6;
      if (!on(lim) && on(lim.wide)) base.wide = true;
      else if (!on(lim)) errors.push(`With a ${bevelOf(ops.find(bevelClear))}° bevel, parts go up to ${sizeText({ w: lim.w - room, l: lim.l - room })} online. Larger parts are quoted: send us the drawing.`);
    }
    if (laserPocket) errors.push('Pockets are cut on the router. Pick the router, or set those features to cut through.');
    // rev 2: the drawing's layer names were read, and part is which of the file's separate parts this is (splitParts in drawing.js).
    const rev = r.rev === 2 ? { rev: 2 } : {}, part = Math.floor(num(r.part)), parts = Math.floor(num(r.parts));
    if (rev.rev && part >= 0 && parts > part && parts <= 400) Object.assign(rev, { part, parts });
    // A file priced as one layout: its separate parts, so they can be packed (the server measures them again from the file).
    const pieces = rev.rev && rev.part === undefined && Array.isArray(r.pieces) ? r.pieces.slice(0, 400).map((p) => ({ n: Math.max(1, Math.floor(num(p && p.n)) || 1), w: round2(num(p && p.w)), h: round2(num(p && p.h)) })).filter((p) => p.w > 0 && p.h > 0) : [];
    if (r.tooMany) errors.push('This drawing has too many different pocketed or engraved shapes to price online. Send it for a quote.');
    return { ok: errors.length === 0, errors, item: realCutouts({ ...base, fileId, fileName, units, ...rev, width, height, cutLength, pierces, insideRadius, groups, ops, ...(pieces.length ? { pieces } : {}) }) };
  }

  const shape = SHAPES[r.shape] ? r.shape : 'rect';
  let w = num(r.width), h = num(shape === 'circle' ? r.width : r.height);
  if (!(w > 0) || !(h > 0)) { errors.push('Enter a width and height.'); w = w > 0 ? w : 0; h = h > 0 ? h : 0; }
  w = round2(w); h = round2(h);
  if (w > 0 && h > 0) fits(w, h);
  const lo = Math.min(w, h);
  let radius = 0;
  if (shape === 'rounded') { radius = num(r.radius); if (!(radius > 0)) radius = 0.5; radius = Math.min(round2(radius), lo / 2); }
  let sides = 0;
  if (SIDES[shape]) { const [a, b, d] = SIDES[shape]; sides = Math.round(num(r.sides)); if (!(sides >= a && sides <= b)) sides = d; }
  const holes = HOLE_LAYOUTS[r.holes] ? r.holes : 'none';
  let hs = Math.round(num(r.holeSize) * 10000) / 10000;
  if (!(hs > 0)) hs = 0.1875;
  if (holes !== 'none' && hs < HOLE_MIN) errors.push(`Holes can be ${fmtFrac(HOLE_MIN)} or bigger.`);
  const holeSize = String(Math.max(hs, HOLE_MIN));
  let holeInset = 0;
  if (INSET_SHAPES.includes(shape) && holes !== 'none' && holes !== 'center') { const v = num(r.holeInset); if (v > 0) holeInset = Math.round(v * 10000) / 10000; }
  const item = realCutouts({ ...base, shape, width: w, height: shape === 'circle' ? w : h, radius, sides, holes, holeSize, holeInset });
  if (holeInset && holeInset > Math.min(w, h) / 2 - hs / 2) errors.push(`Holes ${fmtFrac(holeInset)} from the edge would pass the middle of this part. Use a smaller distance.`);
  else if (holes !== 'none' && w > 0 && h > 0 && !holesFit(item)) errors.push(`${holes === 'center' ? 'That hole doesn’t' : 'Those holes don’t'} fit with at least ${fmtFrac(HOLE_EDGE)} of material around ${holes === 'center' ? 'it' : 'them'}. Try a smaller hole or a bigger part.`);
  return { ok: errors.length === 0, errors, item };
}

// Outside edge length of a part, in inches (for a drawing, every cut path).
export function perimeter(it) {
  if (it.kind === 'file') return it.cutLength;
  if (it.shape === 'circle') return Math.PI * it.width;
  const poly = shapePoints(it);
  if (poly) return polyLength(poly);
  if (it.shape === 'oval') { const a = it.width / 2, b = it.height / 2; return Math.PI * (3 * (a + b) - Math.sqrt((3 * a + b) * (a + 3 * b))); }
  const p = 2 * (it.width + it.height);
  return it.shape === 'rounded' ? p - it.radius * (8 - 2 * Math.PI) : p;
}

// Largest part for a material, thickness, and machine.
// { w, l }, plus wide: { w, l } where bigger squares come from a second stock size (Baltic birch on 5′ × 5′ sheets).
export function maxSize(mat, th, process) {
  const [sw, sl] = [...stockSheet(th)].sort((a, b) => a - b);
  const w = Math.min(th.maxW, sw - ROUTER.trim), l = Math.min(th.maxL, sl - ROUTER.trim);
  if (process === 'laser') return { w: Math.min(w, LASER.maxW), l: Math.min(l, LASER.maxL) };
  return { w, l, ...(th.wide ? { wide: { w: th.wide[0] - ROUTER.trim, l: th.wide[1] - ROUTER.trim } } : {}) };
}
// "47.5″ × 95.5″ or 59.5″ × 59.5″"
export const sizeText = (s) => `${s.w}″ × ${s.l}″${s.wide ? ` or ${s.wide.w}″ × ${s.wide.l}″` : ''}`;
// What we pay per sq ft for a 5′ × 5′ sheet of a thickness with `wide`: its own price where there is one (the laser's 1/4″), else
// the same as the 4′ × 8′ sheet.
export const wideCost = (th) => (th.laserCost && th.laserSheet && th.laserSheet[0] === 60 ? th.laserCost : th.cost);

// How many passes the router takes to cut this deep in this material.
export function passesFor(mat, depth) {
  const p = mat.router.passes;
  return (p.find(([upTo]) => depth <= upTo + 1e-6) || p[p.length - 1])[1];
}
// Pockets: 1 pass up to 1/4″ deep, then the same passes as a through cut (always 1 in PVC).
export function pocketPasses(mat, depth) { return depth <= 0.25 + 1e-6 ? 1 : passesFor(mat, depth); }
// Pockets use the same bit as the outline unless the pocket is narrower than twice the bit; then the
// biggest bit that fits, down to 1/8″.
export function pocketBit(plan, g) {
  const narrow = Math.min(g.w || 0, g.h || 0);
  const fits = ROUTER_BITS.map(([, b]) => b).filter((b) => b <= plan.bit && 2 * b <= narrow + 1e-6);
  return fits.length ? Math.max(...fits) : ROUTER_BITS[0][1];
}

// The tightest inside corner the router leaves in a sheet: 1/16″ radius, or less where it can be finished with a smaller bit (th.fine).
export const minCorner = (th) => (th && th.fine ? th.fine / 2 : ROUTER.minRadius);
// The router bit for a thickness, how many passes it takes, and whether a second, smaller bit is needed.
export function routerPlan(it) {
  const mat = MATERIALS[it.material], t = parseFloat(it.thickness), th = mat.thicknesses[it.thickness], tightest = minCorner(th);
  const bit = (ROUTER_BITS.find(([upTo]) => t <= upTo) || ROUTER_BITS[ROUTER_BITS.length - 1])[1];
  const passes = passesFor(mat, t);
  const small = (th && th.fine) || ROUTER_BITS[0][1];
  // A second, smaller bit is needed for holes and slots narrower than the main bit, and, only when the customer asks
  // for them (it.tight), for inside corners tighter than the main bit's radius. Otherwise inside corners come out at
  // the standard radius, half the bit (Matt, 2026-12-06).
  // Holes use Matt's hole bits for the material (HOLE_BITS); corners use the cutting bits. The second bit is the
  // biggest one that fits (a 6 mm bit for a 1/4″ hole), else the smallest.
  let narrow = Infinity, corner = Infinity;
  if (it.kind === 'file') {
    (it.groups || []).forEach((g, i) => { const o = (it.ops || [])[i]; if (g.closed && o !== 'e' && !vDepth(o) && !bevelOf(o) && g.h > 0 && g.h < bit - 1e-6) narrow = Math.min(narrow, g.h); });
    if (it.tight && it.insideRadius != null && it.insideRadius < bit / 2 - 1e-6) corner = 2 * Math.max(it.insideRadius, tightest);
  } else {
    if (HOLE_LAYOUTS[it.holes].count > 0 && parseFloat(it.holeSize) < bit) narrow = parseFloat(it.holeSize);
    if (it.tight && it.shape === 'star') corner = 2 * tightest;
  }
  const tight = narrow < Infinity || corner < Infinity;
  const pool = corner < Infinity || it.kind === 'file' ? ROUTER_BITS.map(([, b]) => b) : HOLE_BITS[mat.group === 'Wood' ? 'wood' : 'plastic'];
  const fit = pool.filter((b) => b < bit && b < narrow - 1e-6 && b <= corner + 1e-6);
  const second = fit.length ? Math.max(...fit) : small;
  return { bit, passes, secondBit: tight && bit > small ? second : 0, tabs: Math.max(it.width, it.height) < SHOP.tabsUnder };
}

// Material markup for a sheet cost per sq ft: 2.2x up to $5, sliding to 1.5x at $12 and above.
export function markupFor(cost) {
  const [[c0, m0], [c1, m1]] = SHOP.markupTaper;
  if (cost <= c0) return m0;
  if (cost >= c1) return m1;
  return m0 + (m1 - m0) * (cost - c0) / (c1 - c0);
}

export function priceItem(it, floor = true) {
  const mat = MATERIALS[it.material], th = mat.thicknesses[it.thickness];
  if (mat.sign) return priceSign(it, mat, th);
  const t = parseFloat(it.thickness);
  const plan = routerPlan(it);
  // Material: the part plus the space around it (bit width and a gap), plus tab material on small parts.
  const extra = plan.bit + SHOP.gap + (plan.tabs ? SHOP.tabExtra : 0);
  // Big parts leave offcuts too narrow to reuse reliably (Matt, 2026-12-08). On a 4' x 8' sheet: a part over 36" x 36"
  // is charged the full 48" width times its length, and one over 72" x 36" is charged the whole sheet. Measured on the
  // part itself, laid with its long side along the sheet's long side. No waste factor then: the offcut is already paid for.
  const own = it.wide && th.wide ? th.wide : th.sheet, [sw, sl] = own ? [Math.min(...own), Math.max(...own)] : [48, 96];
  const shortSide = Math.min(it.width, it.height), longSide = Math.max(it.width, it.height);
  let sqft = ((it.width + extra) * (it.height + extra)) / 144, waste = SHOP.waste, sheetUse = '';
  if (th.flat) { sqft = (it.width * it.height) / 144; waste = 0; }
  else if (th.board) {
    // Narrow boards (the 11″ pine): a part pays for its share of the board's width along its length: the whole width when
    // only one fits across, half when two do, and so on, with 1/2″ kept off each edge as in the weekly batch.
    const across = Math.max(1, Math.floor((sw - 1 + extra) / (shortSide + extra)));
    sqft = (sw / across) * (longSide + extra) / 144;
  }
  else if (it.process !== 'laser' && (it.wide || shortSide > sw - SHOP.fullWidthStrip)) {
    // A wide part always takes a whole 5′ × 5′ sheet.
    if (it.wide || longSide > sl - SHOP.fullSheetStrip) { sqft = (sw * sl) / 144; sheetUse = 'sheet'; }
    else { sqft = (sw * Math.min(sl, longSide + extra)) / 144; sheetUse = 'width'; }
    waste = 0;
  }
  const cost = it.wide ? wideCost(th) : costFor(th, it.process);
  const markup = sheetUse === 'sheet' ? SHOP.fullSheetMarkup : sheetUse === 'width' ? SHOP.fullWidthMarkup : th.flat ? 1 : markupFor(cost);
  let material = sqft * cost * (1 + waste) * markup;
  // The strips cleared beside some beveled edges use up sheet too.
  const strips = it.kind === 'file' ? (it.groups || []).reduce((n, g, i) => { const c = bevelClear((it.ops || [])[i]); return n + (c ? g.n * c * (g.len + c) : 0); }, 0) : 0;
  if (strips && sheetUse !== 'sheet') material += strips / 144 * cost * (1 + SHOP.waste) * markup;
  // A full-width part never pays more for material than a whole sheet would.
  if (sheetUse === 'width' || th.board) material = Math.min(material, (sw * sl) / 144 * cost * SHOP.fullSheetMarkup);   // nor a board part more than the whole board
  // Machine time: every pass around every cut path, slower in hard or thick stock, plus pierces.
  let cutLen, pierces, setupFee;
  let featureMin = 0, carving = false, clearBit = false;
  if (it.kind === 'file') {
    cutLen = it.cutLength; pierces = it.pierces; setupFee = 0;   // the file setup is charged once per material and thickness, in priceCart
    // Features set to pocket or engrave are not cut through: take them out of the through-cut, then add their own time.
    (it.groups || []).forEach((g, i) => {
      const o = (it.ops || [])[i];
      if (o === undefined || o === 't') return;
      cutLen -= (g.len + (vDepth(o) ? g.inner || 0 : 0)) * g.n;
      if (o === 'e') { featureMin += g.n * (g.len / ENGRAVE.ipm * SHOP.moveFactor + ENGRAVE.startMin); carving = true; }
      else if (bevelOf(o)) { featureMin += g.n * (g.len * Math.ceil(actualThickness(it.material, it.thickness) / BEVEL.stepDown - 1e-9) / BEVEL.ipm * SHOP.moveFactor + ENGRAVE.startMin); carving = true;
        const c = bevelClear(o), long = g.len + c;   // clearing the strip for a wide edge bit: a pocket through the sheet
        if (c) featureMin += g.n * ((c * long / (pocketBit(plan, { w: c, h: long }) * POCKET.stepover) + 2 * (c + long)) * pocketPasses(mat, t) / mat.router.ipm * SHOP.moveFactor + SHOP.pierceMin);
      }
      else if (vDepth(o)) {
        const passes = Math.ceil(vDepth(o) / VCARVE.stepDown - 1e-9);
        const vLen = g.len + (g.inner || 0);
        featureMin += g.n * (vLen * passes / VCARVE.ipm * SHOP.moveFactor + ENGRAVE.startMin); carving = true;
        // Too wide for the V bit alone: clear the flat bottom like a pocket, area over stepover plus a lap around it.
        const flat = vFlat(g, vDepth(o));
        if (flat) {
          const fit = ROUTER_BITS.map(([, b]) => b).filter((b) => b <= plan.bit && b <= flat.w + 1e-6), pb = fit.length ? Math.max(...fit) : ROUTER_BITS[0][1];
          if (pb < plan.bit - 1e-6) clearBit = true;
          featureMin += g.n * ((flat.area / (pb * POCKET.stepover) + vLen) * pocketPasses(mat, vDepth(o)) / mat.router.ipm * SHOP.moveFactor + SHOP.pierceMin);
        }
      }
      else {
        // Clearing a pocket: its area divided by the stepover, plus one lap around the edge, on every pass.
        const pb = pocketBit(plan, g), passes = pocketPasses(mat, o);
        featureMin += g.n * ((g.area / (pb * POCKET.stepover) + g.len) * passes / mat.router.ipm) * SHOP.moveFactor;
        if (g.raised > 0) { featureMin += raisedMinutes(mat, g.raised, o); carving = true; clearBit = true; }
      }
    });
    cutLen = Math.max(cutLen, 0);
    if (carving) setupFee += ENGRAVE.setup;   // programming the engraving or V-carve toolpaths
  }
  else {
    const holeCount = HOLE_LAYOUTS[it.holes].count;
    cutLen = perimeter(it) + holeCount * Math.PI * parseFloat(it.holeSize);
    pierces = 1 + holeCount; setupFee = SHOP.setup;
  }
  let cutMin = (cutLen * plan.passes / mat.router.ipm) * SHOP.moveFactor;
  if (plan.secondBit) cutMin *= 1 + SHOP.secondToolTime;
  // Each separate cut path: a plunge, lead-in, and retract, plus a rapid move of about half the part's diagonal.
  const pierceMin = pierces * SHOP.pierceMin;
  const rapidMin = pierces * (Math.hypot(it.width, it.height) / 2) / SHOP.rapidIpm;
  const minutes = cutMin + featureMin + pierceMin + rapidMin;
  const cutting = Math.max(minutes * SHOP.machineRate / 60, sheetUse === 'sheet' ? SHOP.fullSheetCutMin : 0);
  // Finishing: cleaning up the cut edge grows with how thick it is; tabs have to be broken out and sanded.
  const cleanup = cutLen * t * SHOP.cleanup + (plan.tabs ? SHOP.tabRemoval : 0);
  const edge = perimeter(it) * EDGES[it.edge].perIn * Math.max(1, t / 0.25);
  const partLb = (it.width * it.height / 144) * th.lbPerSqFt;
  const handling = SHOP.handling + partLb * SHOP.handlingPerLb + (sheetUse ? SHOP.fullSheetHandling : 0);
  const setup = (setupFee + (plan.secondBit || clearBit ? SHOP.secondTool : 0)) / it.qty;
  let base = Math.max(SHOP.minPiece, material + cutting + cleanup + edge + handling + setup) * (mat.priceFactor || 1) * (th.pf || 1);   // pf: per-thickness price adjustment (Matt 2026-12-06, after the competitor study)
  // Roundovers and chamfers are priced as the customer pays them, so no material factor.
  const pro = profileOf(it.profile), edgework = pro ? profileLength(it) * pro.sides * EDGEWORK.perIn[pro.key] + EDGEWORK.setup / it.qty : 0;
  base += edgework;
  // A sale on this material and thickness (set on the admin page, e.g. to use up offcuts): a share off the whole part.
  const sale = activeSale(th);
  if (sale) base *= 1 - sale.off;
  // Small router parts get tabs and cost more, so a part just over the tab size could cost less than one just under it.
  // Keep prices from dropping as a part grows: a narrow part never costs less than the same part shortened to just
  // under the tab size (a 1 1/4" x 8" strip costs at least what a 1 1/4" x 7.99" strip does, an 8" x 8" at least a 7.99" x 7.99").
  if (floor && !plan.tabs && it.process !== 'laser') {
    const L = SHOP.tabsUnder - 0.01;
    const smaller = { ...it, width: Math.min(it.width, L), height: Math.min(it.height, L) };
    base = Math.max(base, priceItem(smaller, false).listUnit);
  }
  const brk = SHOP.breaks.find(([q]) => it.qty >= q);
  const discount = brk ? brk[1] : 0;
  const unit = round2(base * (1 - discount));
  return {
    unit, total: round2(unit * it.qty), discount, listUnit: round2(base), sale: sale ? { off: sale.off, until: sale.until } : null,
    weightLb: round2(partLb * it.qty), plan, sheetUse,
    minutes: { cut: round2(cutMin), features: round2(featureMin), pierces: round2(pierceMin), rapids: round2(rapidMin), total: round2(minutes) },
    parts: { material: round2(material), cutting: round2(cutting), cleanup: round2(cleanup), edge: round2(edge), ...(edgework ? { edgework: round2(edgework) } : {}), handling: round2(handling), setup: round2(setup) },
  };
}

// A sign blank: whole square feet of the blank times the thickness's rate, everything on it included.
function priceSign(it, mat, th) {
  const sqft = blankSqFt(it.blank), [a, c] = blankDims(it.blank);
  let base = sqft * (th.sqftRate || 0);
  const sale = activeSale(th);
  if (sale) base *= 1 - sale.off;
  // The blank's rate covers carved letters. Clearing the whole background for raised ones is extra: machine time and the second program.
  const plan = routerPlan(it), at = (it.groups || []).findIndex((g, i) => g.raised > 0 && typeof (it.ops || [])[i] === 'number');
  let raised = 0, raisedMin = 0;
  if (at >= 0) {
    const g = it.groups[at], o = it.ops[at];
    raisedMin = (g.area / (pocketBit(plan, g) * POCKET.stepover) + g.len) * pocketPasses(mat, o) / mat.router.ipm * SHOP.moveFactor + raisedMinutes(mat, g.raised, o);
    raised = round2(raisedMin * SHOP.machineRate / 60 + (ENGRAVE.setup + SHOP.secondTool) / it.qty);
  }
  const unit = round2(base + raised);
  return {
    unit, total: round2(unit * it.qty), discount: 0, listUnit: unit, sale: sale ? { off: sale.off, until: sale.until } : null,
    weightLb: round2((a * c) / 144 * th.lbPerSqFt * it.qty), plan, sheetUse: '', sign: { blank: it.blank, sqft, rate: th.sqftRate, ...(raised ? { raised } : {}) },
    minutes: { cut: 0, features: round2(raisedMin), pierces: 0, rapids: 0, total: round2(raisedMin) },
    parts: { material: round2(base), cutting: raised, cleanup: 0, edge: 0, handling: 0, setup: 0 },
  };
}

// 0.125 -> 1/8″, 1.5 -> 1 1/2″; anything that isn't a 64th falls back to decimals.
export function fmtFrac(n) {
  const t = Math.round(n * 64);
  if (Math.abs(t / 64 - n) > 1e-4 || n <= 0) return fmtIn(n);
  const whole = Math.floor(t / 64); let num = t % 64, den = 64;
  while (num && num % 2 === 0) { num /= 2; den /= 2; }
  return (whole ? whole + (num ? ' ' : '') : '') + (num ? `${num}/${den}` : '') + '″';
}
export function fmtIn(n) { return (Math.round(n * 100) / 100).toString() + '″'; }

// One line describing a part, used in the cart, at checkout, and in the order email.
export function describe(it) {
  const mat = MATERIALS[it.material], th = mat.thicknesses[it.thickness];
  const bits = [`${th.label.split(' ')[0]} ${mat.short}${it.color ? ` (${it.color.toLowerCase()})` : ''}, ${it.process === 'laser' ? 'laser' : 'router'}-cut`];
  if (it.kind === 'file') {
    bits.push(`${it.fileName}${it.parts > 1 ? ` (part ${it.part + 1} of ${it.parts})` : ''}, ${fmtIn(it.width)} × ${fmtIn(it.height)}`);
    const pk = {}, eng = [0], vc = [0], bv = {};
    (it.groups || []).forEach((g, i) => { const o = (it.ops || [])[i]; if (o === 'e') eng[0] += g.n; else if (bevelOf(o)) bv[bevelOf(o)] = (bv[bevelOf(o)] || 0) + g.n; else if (vDepth(o)) vc[0] += g.n; else if (typeof o === 'number') pk[o] = (pk[o] || 0) + g.n; });
    const up = (it.groups || []).findIndex((g, i) => g.raised > 0 && typeof (it.ops || [])[i] === 'number');
    if (up >= 0) { delete pk[it.ops[up]]; bits.push(`raised design, background cut ${fmtFrac(it.ops[up])} deep`); }
    for (const [d, n] of Object.entries(pk)) bits.push(`${n} pocket${n > 1 ? 's' : ''} ${+d >= actualThickness(it.material, it.thickness) - 1e-3 ? 'all the way through' : `${fmtFrac(+d)} deep`}`);
    for (const [a, n] of Object.entries(bv)) bits.push(`${n} edge${n > 1 ? 's' : ''} beveled ${a}°`);
    if (eng[0]) bits.push(`${eng[0]} engraved line${eng[0] > 1 ? 's' : ''}`);
    if (vc[0]) { const dm = Math.max(...(it.ops || []).map((o) => vDepth(o) || 0)); bits.push(`${vc[0]} V-carved feature${vc[0] > 1 ? 's' : ''} up to ${fmtFrac(dm)} deep${(it.groups || []).some((g, i) => { const d = vDepth((it.ops || [])[i]); return d && vFlat(g, d); }) ? ', wide areas flat-bottomed' : ''}`); }
  }
  else {
    bits.push(it.shape === 'circle' ? `${fmtIn(it.width)} circle` : `${fmtIn(it.width)} × ${fmtIn(it.height)}${shapePoints(it) ? ' ' + shapeName(it) : it.shape === 'oval' ? ' oval' : it.shape === 'rounded' ? `, ${fmtIn(it.radius)} corners` : ''}`);
    if (it.holes !== 'none') bits.push(`${HOLE_LAYOUTS[it.holes].desc} (${fmtFrac(parseFloat(it.holeSize))}${it.holeInset ? `, centers ${fmtFrac(it.holeInset)} from the edge` : ''})`);
  }
  if (it.blank) { const [a, c] = blankUsable(it.blank); bits.push(`on a ${blankDims(it.blank).join('″ × ')}″ blank (up to ${fmtIn(a)} × ${fmtIn(c)} inside the border)`); }
  if (it.tight) bits.push('tighter inside corners');
  if (it.edge !== 'cut') bits.push(`${EDGES[it.edge].label.toLowerCase()} edges`);
  if (it.profile) bits.push(`${profileName(it.profile)}${it.profileIn ? ', cutouts too' : ''}`);
  return bits.join(', ');
}

// The box these parts ship in, or null if they can't ship. packedLb (parts plus the box) is what live prices are quoted on.
export function pickBox(lines) {
  const ups = SHIPPING.ups;
  const weight = lines.reduce((s, l) => s + l.weightLb, 0);
  if (!lines.length || weight > ups.maxLb) return null;
  // Deep enough too (Matt, 2026-12-26): seven 3/4″ panels make a stack over 5″, more than a 4″ deep box holds. pieces is made once, only when needed.
  let pieces = null;
  const deep = (b) => {
    if (!pieces) { const g = lines.flatMap(linePieces); pieces = g.reduce((t, p) => t + p.n, 0) > 3000 ? [] : g.flatMap((p) => Array.from({ length: p.n }, () => p)).sort(bySize); }
    return !pieces.length || !!packInto(b, pieces, 1);   // too many to lay out here: by weight and size alone
  };
  const box = ups.boxes.find((b) => weight <= Math.min(b.maxLb || Infinity, ups.maxLb - (b.tareLb || 0)) && lines.every((l) => { const [pw, ph] = l.item.blank ? blankDims(l.item.blank) : [l.item.width, l.item.height]; return Math.max(pw, ph) <= b.l && Math.min(pw, ph) <= b.w; }) && deep(b));
  return box ? { ...box, packedLb: round2(weight + (box.tareLb || 0)), amount: round2(box.price + ups.perLb * Math.ceil(weight)) } : null;
}

// The pieces that go in the box for one order line: { w, h, t, lb, n }, in inches and pounds. A file priced as one layout is
// packed as its separate parts (item.pieces).
function linePieces(l) {
  const it = l.item, t = actualThickness(it.material, it.thickness);
  if (it.pieces) { const lb = MATERIALS[it.material].thicknesses[it.thickness].lbPerSqFt; return it.pieces.map((p) => ({ w: p.w, h: p.h, t, lb: p.w * p.h / 144 * lb, n: p.n * it.qty })); }
  const [w, h] = it.blank ? blankDims(it.blank) : [it.width, it.height];
  return [{ w, h, t, lb: l.weightLb / it.qty, n: it.qty }];
}
// Pack pieces flat, in layers, into as many boxes of one size as it takes: biggest first, each into the first box with room.
// A layer is as deep as its thickest piece, and its pieces sit in rows. Null when a piece doesn't fit or it takes over max boxes.
function packInto(box, pieces, max) {
  const lbMax = box.lbMax || Math.min(box.maxLb || Infinity, SHIPPING.ups.maxLb - (box.tareLb || 0)), e = 1e-6, bins = [];
  const inLayer = (y, p) => {
    for (const [a, b] of [[p.w, p.h], [p.h, p.w]]) {
      const row = y.rows.find((r) => r.x + a <= box.l + e && b <= r.d + e);
      if (row) { row.x += a; return true; }
      if (a <= box.l + e && y.used + b <= box.w + e) { y.rows.push({ x: a, d: b }); y.used += b; return true; }
    }
    return false;
  };
  const place = (bin, p) => {
    if (bin.lb + p.lb > lbMax + e) return false;
    if (!bin.layers.some((y) => p.t <= y.t + e && inLayer(y, p))) {
      const y = { t: p.t, rows: [], used: 0 };
      if (bin.z + p.t > box.h + e || !inLayer(y, p)) return false;
      bin.layers.push(y); bin.z += p.t;
    }
    bin.lb += p.lb; bin.pieces.push(p);
    return true;
  };
  for (const p of pieces) {
    if (bins.some((b) => place(b, p))) continue;
    const bin = { lb: 0, z: 0, layers: [], pieces: [] };
    if (bins.length >= max || !place(bin, p)) return null;
    bins.push(bin);
  }
  return bins;
}
// Every size parts can go in: the boxes, then the wraps that are cut to fit.
const boxSizes = () => { const { boxes, wrap } = SHIPPING.ups; return wrap && wrap.on ? [...boxes, ...wrap.fits.map(([l, w, h]) => ({ ...wrap, l, w, h, cut: true }))] : boxes; };
// What a box measures outside. A wrap is as big as what's in it plus its padding, in whole inches.
function outside(b, bin) {
  if (!b.cut) return b;
  const up = (n) => Math.ceil(n - 1e-6);
  const [l, w] = [Math.max(...bin.layers.flatMap((y) => y.rows.map((r) => r.x))), Math.max(...bin.layers.map((y) => y.used))].map((n) => up(n + 2 * b.pad)).sort((x, y) => y - x);
  return { ...b, l, w, h: Math.max(b.minH, up(bin.z + 2 * b.padH)) };
}
// What's too big to ship, for "... are pickup only".
export const tooBig = () => { const { boxes, wrap, over } = SHIPPING.ups, [l, w] = wrap && wrap.on ? wrap.fits[0] : [boxes[boxes.length - 1].l, boxes[boxes.length - 1].w]; return over.on && SHIPPING.live.enabled ? 'Parts too big for UPS, like a full 4′ × 8′ sheet' : `Parts over ${Math.floor(l)}″ × ${Math.floor(w)}″`; };

const bySize = (a, b) => b.w * b.h - a.w * a.h || b.t - a.t, sumLb = (list) => list.reduce((t, p) => t + p.lb, 0);
// A packed box as the cart, the order, and EasyPost see it.
function packed(box, bin) {
  const has = new Map(), lb = sumLb(bin.pieces);
  for (const p of bin.pieces) { const k = `${fmtIn(p.w)} × ${fmtIn(p.h)} × ${fmtIn(p.t)}`; has.set(k, (has.get(k) || 0) + 1); }
  return { ...box, packedLb: round2(lb + (box.tareLb || 0)), amount: round2((box.price || 0) + SHIPPING.ups.perLb * Math.ceil(lb)), contents: [...has].map(([k, n]) => `${n} of ${k}`) };
}
// The boxes an order ships in, or null when it can't ship. One box when it fits (pickBox), else a wrap or several, else oversize.
export function pickBoxes(lines) {
  const one = pickBox(lines);
  if (one) return [one];
  const groups = lines.flatMap(linePieces);
  if (!groups.length || groups.reduce((t, p) => t + p.n, 0) > 3000) return null;
  const pieces = groups.flatMap((p) => Array.from({ length: p.n }, () => p)).sort(bySize);
  return packSame(pieces, SHIPPING.ups.maxBoxes) || packOver(pieces);
}
// Into boxes and wraps, all of one size where possible.
function packSame(pieces, max) {
  if (sumLb(pieces) > SHIPPING.ups.maxLb * max) return null;
  const sizes = boxSizes();
  let best = null;
  for (const b of sizes) {
    const bins = packInto(b, pieces, max);
    if (bins && (!best || bins.length < best.bins.length)) best = { b, bins };   // boxes are listed smallest first
  }
  return best && best.bins.map((bin) => {
    for (const b of sizes) { const r = packInto(b, bin.pieces, 1); if (r) return packed(outside(b, r[0]), bin); }   // the last box is often lighter: use a smaller one
    return packed(outside(best.b, bin), bin);
  });
}
// Oversize: each big part goes in a box made to its size, or in with another when that costs less. Smaller parts ride along where
// they fit; the rest get their own boxes.
function packOver(pieces) {
  const { over: o, maxBoxes } = SHIPPING.ups;
  if (!o || !o.on || !SHIPPING.live.enabled) return null;
  const long = (p) => Math.max(p.w, p.h), short = (p) => Math.min(p.w, p.h), up = (n) => Math.ceil(n - 1e-6);
  const boxed = (list) => {
    const l = Math.max(...list.map(long)), w = Math.max(...list.map(short)), L = up(l + 2 * o.pad), W = up(w + 2 * o.pad), H = Math.floor((o.limits.girth - L - 2 * W) / 2);
    if (L > o.limits.l || H < o.minH) return null;
    const alone = list.length === 1, r = packInto({ l, w, h: H - 2 * o.padH, lbMax: (alone ? o.limits.lb : o.maxLb) - o.tareLb }, [...list].sort(bySize), 1);
    if (!r) return null;
    const b = { ...outside({ ...o, cut: true, over: true }, r[0]) }; delete b.limits;
    return { list, b, cost: roughUps(b, sumLb(list) + o.tareLb) };
  };
  const sizes = boxSizes(), small = pieces.map((p) => sizes.some((b) => packInto(b, [p], 1))), bins = [], rest = [];
  for (const p of pieces.filter((_, i) => !small[i]).sort((a, b) => long(b) - long(a) || short(b) - short(a))) {
    const own = boxed([p]);
    if (!own) return null;
    const at = bins.findIndex((x) => { const j = boxed([...x.list, p]); return j && j.cost <= x.cost + own.cost; });
    if (at >= 0) bins[at] = boxed([...bins[at].list, p]); else bins.push(own);
    if (bins.length > maxBoxes) return null;
  }
  pieces.filter((_, i) => small[i]).forEach((p, i) => {
    const at = i < 40 ? bins.findIndex((x) => { const j = boxed([...x.list, p]); return j && j.cost <= x.cost + 15; }) : -1;
    if (at >= 0) bins[at] = boxed([...bins[at].list, p]); else rest.push(p);
  });
  const others = rest.length ? packSame(rest, maxBoxes - bins.length) : [];
  return others && [...bins.map((x) => packed(x.b, { pieces: x.list })), ...others];
}
// Roughly what UPS charges for a box, only to tell which way of packing costs less. Its big-package fees step up at these sizes.
function roughUps(b, lb) {
  const girth = b.l + 2 * (b.w + b.h), cu = b.l * b.w * b.h;
  const large = b.l > 96 || girth > 130 || cu > 17280 || lb > 110, handling = b.l > 48 || b.w > 30 || girth > 105 || cu > 10368 || lb > 50;
  return 25 + b.packing + 0.8 * Math.max(lb, cu / 139, large ? 90 : 0) + (large ? 300 : handling ? 40 : 0);
}

// From EasyPost's rates for one box, the cheapest of SHIPPING.live.services, plus the box's packing amount.
// EasyPost names its own UPS account "UPSDAP", so carriers match by how their name starts.
export function pickRate(rates, box) {
  let best = null;
  for (const r of Array.isArray(rates) ? rates : []) {
    const carrier = String((r && r.carrier) || '').toUpperCase();
    const svc = SHIPPING.live.services.find((w) => carrier.startsWith(w.carrier.toUpperCase()) && r.service === w.service);
    const amt = parseFloat(r && r.rate);
    if (!svc || !(amt > 0) || (r.currency && r.currency !== 'USD') || (box && box.over && svc.carrier !== 'UPS')) continue;
    const d = Number(r.delivery_days);
    if (!best || amt < best.rate) best = { carrier: svc.carrier, service: svc.service, label: svc.label, rate: round2(amt), deliveryDays: Number.isFinite(d) && d > 0 ? d : null };
  }
  if (!best) return null;
  const packing = round2((box && box.packing) || 0);
  return { ...best, packing, amount: round2(best.rate + packing) };
}

// The same for an order in several boxes: one service for all of them, whichever is cheapest in total. list has each box's rates.
export function pickRates(list, boxes) {
  if (boxes.length === 1) return pickRate(list[0], boxes[0]);
  let best = null;
  for (const svc of SHIPPING.live.services) {
    if (svc.carrier !== 'UPS' && boxes.some((b) => b.over)) continue;   // oversize boxes only go by UPS
    const each = list.map((rates) => pickRate((Array.isArray(rates) ? rates : []).filter((r) => r && r.service === svc.service && String(r.carrier || '').toUpperCase().startsWith(svc.carrier.toUpperCase())), null));
    if (!each.length || each.some((q) => !q)) continue;
    const rate = round2(each.reduce((t, q) => t + q.rate, 0));
    if (!best || rate < best.rate) best = { carrier: svc.carrier, service: svc.service, label: svc.label, rate, rates: each.map((q) => q.rate), deliveryDays: each.some((q) => !q.deliveryDays) ? null : Math.max(...each.map((q) => q.deliveryDays)) };
  }
  if (!best) return null;
  const packing = round2(boxes.reduce((t, b) => t + (b.packing || 0), 0));
  return { ...best, packing, amount: round2(best.rate + packing) };
}
const boxWords = (boxes) => (boxes.length > 1 ? `${boxes.length} boxes` : boxes[0].name.toLowerCase());

// Swap the flat shipping rate in a priced cart for a live quote from pickRate (plus zip). Returns the cart.
export function withLiveRate(cart, q) {
  const i = cart.shipping.findIndex((s) => s.id === 'ups');
  if (i < 0 || !q || !(q.amount > 0)) return cart;
  const s = cart.shipping[i], d = q.deliveryDays;
  cart.shipping[i] = { ...s, label: `${q.label} (${boxWords(s.boxes)})`, amount: q.amount,
    live: { carrier: q.carrier, service: q.service, label: q.label, rate: q.rate, ...(q.rates ? { rates: q.rates } : {}), packing: q.packing, zip: q.zip || '' },
    days: d ? [cart.lead.days[0] + d, cart.lead.days[1] + d] : s.days };
  return cart;
}

// True when a part pays the file setup (once for each different material and thickness in the order).
export const needsSetup = (it) => !!it && it.kind === 'file' && !isSign(it) && SHOP.fileSetup > 0;
// True when a part pays the one-time drawing fee (see SHOP.drawingFeeFor). Uploaded drawings never do.
export function needsDrawing(it) {
  if (!it || it.kind === 'file' || !(SHOP.drawingFee > 0)) return false;
  if (SHOP.drawingFeeFor === 'all') return true;
  if (SHOP.drawingFeeFor === 'holes') return !!it.holes && it.holes !== 'none';
  return false;
}
// The biggest quantity discount, for copy like "Up to 30% off".
export const maxBreak = () => Math.round(Math.max(0, ...SHOP.breaks.map(([, d]) => d)) * 100);

// Price a whole cart: lines, subtotal, weight, lead time, and the pickup or shipping choices that apply.
// rush: price it as a rush order, when it can be one. The answer's rush says whether it can, and rushFee is what was added.
export function priceCart(rawItems, { rush = false, now = new Date() } = {}) {
  const lines = [], errors = [];
  let subtotal = 0, weight = 0;
  (Array.isArray(rawItems) ? rawItems : []).slice(0, 25).forEach((raw, i) => {
    const n = normalize(raw);
    if (!n.ok) { errors.push(`Part ${i + 1}: ${n.errors.join(' ')}`); return; }
    const p = priceItem(n.item);
    const st = stockState(n.item);
    if (st === 'out' && STOCK.mode === 'block') { errors.push(`Part ${i + 1}: ${MATERIALS[n.item.material].thicknesses[n.item.thickness].label.split(' ')[0]} ${MATERIALS[n.item.material].short} is out of stock for now. Pick another material or thickness, or ask us for a quote.`); return; }
    lines.push({ item: n.item, ...p, text: describe(n.item), lead: st === 'out' ? 'order' : MATERIALS[n.item.material].lead, ...(st === 'out' ? { outOfStock: true } : {}) });
    subtotal += p.total; weight += p.weightLb;
  });
  // Wide parts take a 5′ × 5′ sheet each: ordered in when the cart needs more of a thickness than are free.
  for (const l of lines) if (l.item.wide && !wideInStock(l.item, lines.reduce((t, x) => t + (x.item.wide && x.item.material === l.item.material && x.item.thickness === l.item.thickness ? x.item.qty : 0), 0))) { l.lead = 'order'; l.wideOut = true; }
  subtotal = round2(subtotal);
  // Parts made without a drawing pay a one-time fee per design for drawing and checking the cut file.
  const partsTotal = subtotal;
  const drawings = lines.filter((l) => needsDrawing(l.item)).length;
  const drawingFee = round2(drawings * SHOP.drawingFee);
  // Uploaded drawings: one setup for each different material and thickness, however many files or parts (Matt, 2026-12-26). Sign
  // blanks include theirs.
  const setups = new Set(lines.filter((l) => needsSetup(l.item)).map((l) => `${l.item.material}/${l.item.thickness}`)).size;
  const setupFee = round2(setups * SHOP.fileSetup);
  // Small orders are charged the minimum instead of being turned away.
  // Sign blanks have their own minimum per order (Matt, 2026-12-16): small signs share a bigger blank, so two 12x12 signs
  // together meet it. Whichever minimum leaves the bigger shortfall is charged, once.
  const signTotal = round2(lines.filter((l) => isSign(l.item)).reduce((t, l) => t + l.total, 0));
  const signShort = signTotal > 0 && signTotal < SIGN.minimum ? SIGN.minimum - signTotal : 0;
  const shopShort = lines.length && partsTotal + drawingFee + setupFee < SHOP.orderMinimum ? SHOP.orderMinimum - partsTotal - drawingFee - setupFee : 0;
  const minimumCharge = round2(Math.max(signShort, shopShort));
  const minimumKind = minimumCharge ? (signShort >= shopShort ? 'sign' : 'order') : '';
  subtotal = round2(partsTotal + drawingFee + setupFee + minimumCharge);
  let lead = lines.some((l) => l.lead === 'order') ? LEAD.order : LEAD.stock;
  const offer = rushOffer(lines, lead, subtotal, now), rushFee = rush && offer.ok ? offer.fee : 0;
  if (rushFee) { subtotal = round2(subtotal + rushFee); lead = rushLead(offer); }
  const shipping = [
    { id: 'pickup', label: SHIPPING.pickup.label, amount: 0, days: lead.days },
  ];
  // box is the first box, boxes all of them (each with its contents when there are several). liveOnly: an oversize box, which has
  // no flat price, so it can only be sold at a live one.
  const picked = SHIPPING.ups.enabled ? pickBoxes(lines) : null;
  const boxes = picked && picked.map((b) => ({ name: b.name, l: b.l, w: b.w, h: b.h, packedLb: b.packedLb, packing: b.packing, ...(b.cut ? { cut: true } : {}), ...(b.over ? { over: true } : {}), ...(picked.length > 1 ? { contents: b.contents } : {}) }));
  if (boxes) shipping.push({ id: 'ups', label: `${SHIPPING.ups.label} (${boxWords(boxes)})`, amount: round2(picked.reduce((t, b) => t + b.amount, 0)), box: boxes[0], boxes, ...(boxes.some((b) => b.over) ? { liveOnly: true } : {}), days: [lead.days[0] + SHIPPING.ups.days[0], lead.days[1] + SHIPPING.ups.days[1]] });
  else if (SHIPPING.ups.enabled && lines.length) shipping.push({ id: 'freight', label: SHIPPING.freight.label, amount: 0, quoted: true, days: lead.days });
  return { lines, errors, subtotal, weightLb: round2(weight), lead, shipping, upsEnabled: SHIPPING.ups.enabled, partsTotal, drawings, drawingFee, setups, setupFee, minimumCharge, minimumKind, signTotal, rush: offer, rushFee, belowMinimum: false };
}

// What to tell a customer whose order is topped up to a minimum (Matt, 2026-12-26: say so clearly, and to add more). null when it isn't.
// Everything up to `room` is free to add, because the order is charged the minimum either way.
export function minimumNote(c) {
  if (!c || !c.minimumCharge) return null;
  const usd = (n) => `$${n.toFixed(2)}`.replace(/\.00$/, ''), sign = c.minimumKind === 'sign', min = sign ? SIGN.minimum : SHOP.orderMinimum;
  const has = sign ? c.signTotal : round2(c.partsTotal + c.drawingFee + c.setupFee), what = sign ? 'signs' : 'parts';
  return { min, room: c.minimumCharge, label: `Added to reach the ${usd(min)} ${sign ? 'sign ' : ''}minimum`, head: `You’re at the ${usd(min)} ${sign ? 'sign order minimum' : 'minimum order'}`,
    body: `Your ${what}${!sign && c.drawingFee + c.setupFee > 0 ? ' and setup' : ''} come to ${usd(has)}. Add more to your order: the next ${usd(c.minimumCharge)} in ${what} costs nothing extra.` };
}

// ---------- Prices you can change at /admin/prices ----------
// Every number above that goes into a price can be changed on the shop's admin page without touching this file.
// The admin page saves only the changes (R2 settings/pricing.json); the quote page and the server both load them
// and lay them over the numbers in this file, so the price on the page and the price at checkout always agree.
// The numbers in this file stay the defaults: "Use the default" on the admin page goes back to them.
//
// A setting is named by its path through these objects, joined with "/" (thickness keys like 0.118 have dots).
// src: who the default came from: 'matt' (his number or rule) or 'claude' (an estimate still to check).
const ROOTS = { SHOP, RUSH, SIGN, SHIPPING, MATERIALS, EDGES, EDGEWORK, ENGRAVE, VCARVE, BEVEL, POCKET, ROUTER_BITS };
const getPath = (path) => path.split('/').reduce((o, k) => (o == null ? undefined : o[k]), ROOTS);
function setPath(path, v) {
  const ks = path.split('/'), last = ks.pop();
  const o = ks.reduce((p, k) => (p == null ? undefined : p[k]), ROOTS);
  if (o != null && typeof o === 'object') o[last] = v;
}
// Square feet in one stock sheet: 5 x 5 for poplar and utility birch (their `sheet`), 4 x 8 for everything else. With laser
// set, the sheet laser jobs are priced from (`laserSheet`, the 5x5 birch), where a thickness has one.
export const stockSheet = (th, laser = false) => (laser && th.laserSheet) || th.sheet || [48, 96];
export const sheetSqFt = (th, laser = false) => { const [a, b] = stockSheet(th, laser); return (a * b) / 144; };
// The stock size in words for the admin pages: "4′ × 8′ sheet", "5′ × 5′ sheet", "11″ × 8′ board".
const ftIn = (n) => (n % 12 ? `${n}″` : `${n / 12}′`);
export const stockSize = (th, laser = false) => { const [a, b] = stockSheet(th, laser); return `${ftIn(a)} × ${ftIn(b)} ${th.board && !laser ? 'board' : 'sheet'}`; };
// Cost per sq ft for a job on this machine: laser jobs use laserCost where a thickness has one (Baltic birch 1/8″ and 1/4″).
export const costFor = (th, process) => (process === 'laser' && th.laserCost ? th.laserCost : th.cost);
const fracLabel = (n) => (n >= 1 ? '1″' : fmtFrac(n));

// "2 materials", for the setup line of a cart or a saved order. An order from before 2026-12-26 paid it once.
export const setupWords = (c) => (c.setups > 1 ? `${c.setups} materials` : c.setups ? '1 material' : 'once per order');

// kind: money ($), num, pct (stored as a fraction, shown as a percent), sheet (stored as $ per sq ft, shown as the
// sheet price), mm (stored in inches, shown in mm), thick (a measured thickness: stored in inches, shown in mm, blank = not measured), bool, int.
export function pricingFields() {
  const f = [];
  const add = (group, path, label, kind, src, note = '', extra = {}) => f.push({ group, path, label, kind, src, note, ...extra });
  const g1 = 'Order and markup';
  add(g1, 'SHOP/orderMinimum', 'Order minimum', 'money', 'matt', 'Orders under this, in parts, are charged this much.');
  add(g1, 'SIGN/minimum', 'Sign blank minimum, per order', 'money', 'matt', 'ColorCore and ColorBoard signs in one order: under this, the order is charged this much.');
  add(g1, 'SHOP/markupTaper/0/1', 'Markup on cheap stock', 'num', 'matt', 'Material cost × this, for stock up to the price below.');
  add(g1, 'SHOP/markupTaper/0/0', '…up to ($ per sq ft)', 'money', 'matt');
  add(g1, 'SHOP/markupTaper/1/1', 'Markup on expensive stock', 'num', 'matt', 'Slides down to this, for stock from the price below up.');
  add(g1, 'SHOP/markupTaper/1/0', '…from ($ per sq ft)', 'money', 'matt');
  add(g1, 'SHOP/waste', 'Nesting waste', 'pct', 'matt', 'Extra material charged on every part for offcuts and spacing.');
  add(g1, 'SHOP/minPiece', 'Lowest price for one piece', 'money', 'claude');
  add(g1, 'SHOP/maxQty', 'Most pieces of one part online', 'int', 'claude', 'More than this asks for a quote.');
  add(g1, 'SHOP/drawingFee', 'Drawing fee (parts made without a drawing)', 'money', 'matt', 'Once per design. 0 = no fee.');
  const gr = 'Rush orders';
  add(gr, 'RUSH/on', 'Offer rush in the cart', 'bool', 'matt', `Ready in ${RUSH.days} business days, for parts in stock.`);
  add(gr, 'RUSH/pct', 'Rush charge, on parts and setup', 'pct', 'matt');
  add(gr, 'RUSH/min', 'Lowest rush charge', 'money', 'matt');
  add(gr, 'RUSH/perWeek', 'Most rush orders due in one week', 'int', 'matt', 'Counted by the week they’re due, Monday to Sunday. When a week is full, rush isn’t offered for it.');
  add(gr, 'RUSH/maxSheets', 'Most sheets in one rush order', 'int', 'matt', 'Bigger orders ask for a quote instead. 0 = no limit. The FAQ, rush jobs and speaker pages say 3.');
  const g2 = 'Quantity discounts';
  SHOP.breaks.forEach((_, i) => {
    add(g2, `SHOP/breaks/${i}/0`, `Tier ${SHOP.breaks.length - i}: from this many`, 'int', 'claude');
    add(g2, `SHOP/breaks/${i}/1`, `Tier ${SHOP.breaks.length - i}: discount`, 'pct', 'claude');
  });
  const g3 = 'Shop time and labor';
  add(g3, 'SHOP/machineRate', 'Machine rate ($ per hour of cutting)', 'money', 'claude', 'Charged only for estimated cutting minutes. Setup, file checks, handling, and cleanup are separate lines below.');
  add(g3, 'SHOP/setup', 'Setup per simple-shape part', 'money', 'claude', 'Spread over the quantity.');
  add(g3, 'SHOP/fileSetup', 'File setup, per material', 'money', 'matt', 'For each different material and thickness cut from uploaded drawings, however many files or parts. Its own line in the cart and at checkout. 0 = no fee.');
  add(g3, 'SHOP/handling', 'Handling per piece', 'money', 'claude', 'Sorting and packing.');
  add(g3, 'SHOP/handlingPerLb', 'Handling per pound', 'money', 'claude', 'Moving heavier sheets.');
  add(g3, 'SHOP/cleanup', 'Edge cleanup per sq in of cut edge', 'money', 'claude', 'Cut length × thickness.');
  add(g3, 'SHOP/tabRemoval', 'Tab removal per tabbed piece', 'money', 'claude');
  add(g3, 'SHOP/fullWidthMarkup', 'Big parts: material markup at full width', 'num', 'matt', 'Short side over 36" on a 4x8: charged the full 48" width. 2 = cost × 2.');
  add(g3, 'SHOP/fullSheetMarkup', 'Big parts: material markup at full sheet', 'num', 'matt', 'Over 72" × 36" on a 4x8: charged the whole sheet. 1.4 = cost × 1.4.');
  add(g3, 'SHOP/fullSheetCutMin', 'Big parts: least cutting charge per full sheet', 'money', 'matt');
  add(g3, 'SHOP/fullSheetHandling', 'Big parts: whole-sheet handling per piece', 'money', 'matt', 'Added for parts charged the full width or a full sheet.');
  add(g3, 'SHOP/secondTool', 'Second-bit fee per part', 'money', 'matt', 'Small holes and tight corners. Spread over the quantity.');
  add(g3, 'SHOP/secondToolTime', 'Second bit: extra cutting time', 'pct', 'claude');
  add(g3, 'ENGRAVE/setup', 'Engraving or V-carve programming per part', 'money', 'matt', 'Spread over the quantity.');
  const g4 = 'Machine';
  add(g4, 'SHOP/moveFactor', 'Corners and ramps: extra time', 'pct', 'claude', 'Stored as 1.15 for 15%.', { plus1: true });
  add(g4, 'SHOP/rapidIpm', 'Rapid moves (inches per minute)', 'num', 'matt');
  add(g4, 'SHOP/pierceMin', 'Minutes per plunge and lead-in', 'num', 'claude');
  add(g4, 'ENGRAVE/ipm', 'Engraving feed (ipm)', 'num', 'matt');
  add(g4, 'ENGRAVE/startMin', 'Minutes per engraving start', 'num', 'claude');
  add(g4, 'VCARVE/ipm', 'V-carve feed (ipm)', 'num', 'matt');
  add(g4, 'VCARVE/stepDown', 'V-carve depth per pass (inches)', 'num', 'claude');
  add(g4, 'VCARVE/flatAt', 'V-carve: deepest cut, as a share of the thickness', 'pct', 'matt', 'Wider areas get a flat bottom at this depth and are priced as pockets.');
  add(g4, 'POCKET/stepover', 'Pocket stepover (share of the bit)', 'pct', 'matt');
  add(g4, 'SHOP/gap', 'Gap between parts, on top of the bit (inches)', 'num', 'claude');
  add(g4, 'SHOP/tabsUnder', 'Parts smaller than this get tabs (inches)', 'num', 'matt');
  add(g4, 'SHOP/tabExtra', 'Extra material around tabbed parts (inches)', 'num', 'matt');
  const lo = [0, ...ROUTER_BITS.map(([t]) => t)];
  ROUTER_BITS.forEach(([t], i) => add(g4, `ROUTER_BITS/${i}/1`, `Bit for stock ${i ? 'over ' + Math.round(lo[i] * 25.4) + ' mm' : ''} up to ${Math.round(t * 25.4)} mm`, 'mm', 'matt'));
  const g5 = 'Edges';
  for (const [k, e] of Object.entries(EDGES)) if (e.perIn) add(g5, `EDGES/${k}/perIn`, `${e.label} edges, per inch of edge (1/4″ stock)`, 'money', 'claude', 'Thicker stock costs more in proportion.');
  for (const k of Object.keys(EDGEWORK.perIn).sort((a, b) => a - b)) add(g5, `EDGEWORK/perIn/${k}`, `${fmtFrac(+k)} roundover or chamfer, per inch of edge, each side`, 'money', 'claude', 'What the customer pays, before quantity breaks.');
  add(g5, 'EDGEWORK/setup', 'Roundover or chamfer setup, per part', 'money', 'claude', 'Spread over the quantity.');
  const g6 = 'Shipping';
  add(g6, 'SHIPPING/ups/enabled', 'Offer shipping', 'bool', 'matt', 'Off = pickup only.');
  add(g6, 'SHIPPING/live/enabled', 'Live label prices from EasyPost', 'bool', 'matt', 'Cheaper of UPS Ground and USPS Ground Advantage to the customer’s ZIP, plus packing. Needs the EASYPOST_API_KEY secret. Off = the flat box prices below.');
  add(g6, 'SHIPPING/ups/perLb', 'Flat rates: per pound, on top of the box', 'money', 'claude');
  add(g6, 'SHIPPING/ups/maxLb', 'Heaviest box, packed (lb)', 'num', 'matt', 'A heavier order goes in several boxes.');
  add(g6, 'SHIPPING/ups/maxBoxes', 'Most boxes per order', 'int', 'claude', 'More than this is pickup or freight.');
  SHIPPING.ups.boxes.forEach((b, i) => {
    add(g6, `SHIPPING/ups/boxes/${i}/packing`, `${b.name}: packing on top of the live label price`, 'money', 'matt');
    add(g6, `SHIPPING/ups/boxes/${i}/price`, `${b.name} (${b.l}″ × ${b.w}″): flat rate`, 'money', 'claude', 'Used when live prices are off or EasyPost doesn’t answer.');
    add(g6, `SHIPPING/ups/boxes/${i}/maxLb`, `${b.name}: up to (lb of parts)`, 'num', 'claude');
    add(g6, `SHIPPING/ups/boxes/${i}/h`, `${b.name}: depth (inches)`, 'num', 'matt', 'For live prices.');
    add(g6, `SHIPPING/ups/boxes/${i}/tareLb`, `${b.name}: box and packing weight (lb)`, 'num', 'matt', 'Added to the parts’ weight for live prices.');
  });
  add(g6, 'SHIPPING/ups/wrap/on', 'Bigger parts: wrap cut from a cardboard sheet', 'bool', 'matt', 'For parts up to about 46″ × 24″.');
  add(g6, 'SHIPPING/ups/wrap/packing', 'Large flat box: packing on top of the live label price', 'money', 'matt');
  add(g6, 'SHIPPING/ups/wrap/price', 'Large flat box: flat rate', 'money', 'claude', 'Used when live prices are off or EasyPost doesn’t answer.');
  add(g6, 'SHIPPING/ups/wrap/tareLb', 'Large flat box: weight of the cardboard (lb)', 'num', 'claude', 'Added to the parts for live prices.');
  add(g6, 'SHIPPING/ups/wrap/maxLb', 'Large flat box: up to (lb of parts)', 'num', 'claude', 'With the cardboard, stay at 49 lb or less.');
  add(g6, 'SHIPPING/ups/over/on', 'Oversize: ship parts up to UPS’s size limit', 'bool', 'matt', 'For parts over 46″ × 24″, at UPS’s live price, which includes its big-package fees. Off = pickup or freight.');
  add(g6, 'SHIPPING/ups/over/packing', 'Oversize box: packing on top of the live label price', 'money', 'matt');
  add(g6, 'SHIPPING/ups/over/tareLb', 'Oversize box: weight of the packaging (lb)', 'num', 'matt', 'Added to the parts for live prices.');
  add(g6, 'SHIPPING/ups/over/maxLb', 'Oversize box: heaviest with several parts, packed (lb)', 'num', 'matt', 'One heavier part still ships by itself, up to 150 lb.');
  // Materials: one block each.
  for (const [mk, m] of Object.entries(MATERIALS)) {
    const g = `mat:${mk}`;
    if (m.sign) {
      for (const [tk, th] of Object.entries(m.thicknesses)) {
        add(g, `MATERIALS/${mk}/thicknesses/${tk}/measured`, `${th.label}: measured thickness`, 'thick', 'matt', '', { th: tk });
        add(g, `MATERIALS/${mk}/thicknesses/${tk}/sqftRate`, `${th.label}: price per sq ft of blank`, 'money', 'matt', 'Customers pay this times the blank’s square feet (rounded up). Covers cutting, engraving, V-carve, and pockets.', { th: tk });
        add(g, `MATERIALS/${mk}/thicknesses/${tk}/cost`, `${th.label}: our cost per sq ft with shipping`, 'money', 'claude', 'For reference only, not used in the price: a 24″ × 24″ blank with shipping. Small blanks cost more per sq ft (a 12″ × 12″ about 1.6–1.8× this).', { th: tk });
        add(g, `MATERIALS/${mk}/thicknesses/${tk}/lbPerSqFt`, `${th.label}: pounds per sq ft`, 'num', 'claude', '', { th: tk });
      }
      continue;
    }
    add(g, `MATERIALS/${mk}/priceFactor`, 'Price factor (whole material)', 'num', 'matt', '1 = formula price; 1.25 = 25% more.', { def1: true });
    add(g, `MATERIALS/${mk}/router/ipm`, 'Profile cut feed (ipm)', 'num', 'matt', 'Cutting outlines and holes through the sheet. Pockets use it too.');
    m.router.passes.forEach(([upTo], i) => add(g, `MATERIALS/${mk}/router/passes/${i}/1`, m.router.passes.length === 1 ? 'Profile cut passes' : `Profile cut passes, stock up to ${fracLabel(upTo)}`, 'int', 'matt'));
    for (const [tk, th] of Object.entries(m.thicknesses)) {
      const est = EST[`${mk}/${tk}`], own = th.flat ? 'What the customer pays for the material, by the finished size: no markup is added.' : '';
      add(g, `MATERIALS/${mk}/thicknesses/${tk}/measured`, `${th.label}: measured thickness`, 'thick', 'matt', '', { th: tk });
      add(g, `MATERIALS/${mk}/thicknesses/${tk}/cost`, th.label, 'sheet', est ? 'claude' : 'matt', est || own, { th: tk });
      if (th.laserCost) add(g, `MATERIALS/${mk}/thicknesses/${tk}/laserCost`, `${th.label}: laser sheet`, 'sheet', 'matt', 'Laser jobs only.', { th: tk, laser: true });
      add(g, `MATERIALS/${mk}/thicknesses/${tk}/pf`, `${th.label}: price factor`, 'num', 'matt', '', { th: tk, def1: true });
      add(g, `MATERIALS/${mk}/thicknesses/${tk}/lbPerSqFt`, `${th.label}: pounds per sq ft`, 'num', 'claude', '', { th: tk });
    }
  }
  return f;
}
// Sheet costs that are still Claude's estimates (everything else is from Matt's invoices or his say-so).
const EST = {
  'baltic-birch/0.354': 'Estimate, between 1/4″ and 1/2″.',
  'acx/0.703': '$60 a sheet is an estimate: check the receipt.',
  'poplar-ply/0.472': '80% of 12 mm birch (Matt’s rule).',
  'mdf/0.25': 'Estimate.', 'mdf/0.5': 'Estimate.', 'mdf/0.75': 'Estimate.',
};

// The numbers in this file, captured once before any settings are laid over them.
const DEFAULTS = (() => { const d = {}; for (const fl of pricingFields()) { const v = getPath(fl.path); d[fl.path] = v === undefined && fl.def1 ? 1 : v; } return d; })();
// Which materials and thicknesses are in this file. Ones added on the admin page are laid over these.
const BASE = Object.fromEntries(Object.entries(MATERIALS).map(([mk, m]) => [mk, Object.keys(m.thicknesses)]));
// Each built-in material's name and short name as written in this file, so a rename on the admin page can be undone.
const BASE_NAMES = Object.fromEntries(Object.entries(MATERIALS).map(([mk, m]) => [mk, [m.name, m.short]]));
export const originalName = (mk) => (BASE_NAMES[mk] ? { name: BASE_NAMES[mk][0], short: BASE_NAMES[mk][1] } : null);
export const isBuiltIn = (mk, tk) => (tk === undefined ? mk in BASE : !!(BASE[mk] && BASE[mk].includes(tk)));
// Settings for added materials and thicknesses: their numbers live in their own definitions, so these are their "defaults".
let ADDED = {};
export const defaultValue = (path) => (path in DEFAULTS ? DEFAULTS[path] : ADDED[path]);
export const currentValue = (path) => { const v = getPath(path); return v === undefined ? defaultValue(path) : v; };

// ---------- Materials and thicknesses added on the admin page ----------
// settings.custom = { materials: { key: material }, thicknesses: { materialKey: { thicknessKey: thickness } } }
// in the same shape as MATERIALS above; settings.hidden = ['pvc', 'mdf/0.75', ...]: off the quote page, still known to old
// orders, offcuts, and the batch.
export const MATERIAL_GROUPS = ['Wood', 'Acrylic', 'Plastic'];
const clone = (o) => JSON.parse(JSON.stringify(o));
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
// A thickness as stored: the fields the shop uses, checked and rounded.
export function cleanThickness(t) {
  if (!t || typeof t !== 'object') return null;
  const n = (v, lo, hi) => (isNum(+v) && +v >= lo && +v <= hi ? +v : null);
  // A no-break space between a number and mm, the way the built-in labels are written ("18 mm"), so the label's first word
  // ("18 mm") stays whole where the cart and cut sheets shorten it.
  const out = { label: String(t.label || '').trim().replace(/(\d)\s+(mm|in)\b/g, '$1\u00a0$2').slice(0, 40), cost: n(t.cost, 0.01, 1000), maxW: n(t.maxW, 1, 60), maxL: n(t.maxL, 1, 96), lbPerSqFt: n(t.lbPerSqFt, 0.01, 50) };
  if (!out.label || [out.cost, out.maxW, out.maxL, out.lbPerSqFt].some((v) => v === null)) return null;
  if (out.maxW > out.maxL) [out.maxW, out.maxL] = [out.maxL, out.maxW];
  const pf = n(t.pf, 0.1, 10); if (pf !== null && pf !== 1) out.pf = pf;
  const got = n(t.measured, 0.02, 1.5); if (got) out.measured = got;
  if (t.laser) out.laser = true;
  if (Array.isArray(t.sheet) && t.sheet.length === 2 && t.sheet.every((v) => n(v, 12, 120) !== null) && !(t.sheet[0] === 48 && t.sheet[1] === 96)) out.sheet = t.sheet.map(Number);
  if (t.added) out.added = String(t.added).slice(0, 30);
  return out;
}
export function cleanMaterial(m) {
  if (!m || typeof m !== 'object') return null;
  const str = (v, n) => String(v || '').trim().slice(0, n);
  const out = {
    name: str(m.name, 60), short: str(m.short || m.name, 40), group: MATERIAL_GROUPS.includes(m.group) ? m.group : 'Wood', lead: m.lead === 'order' ? 'order' : 'stock',
    router: { ipm: isNum(+(m.router && m.router.ipm)) && +m.router.ipm > 0 ? +m.router.ipm : 300, passes: [] },
    blurb: str(m.blurb, 300), edges: [], tones: [], thicknesses: {}, custom: true,
  };
  if (!out.name) return null;
  const ps = m.router && Array.isArray(m.router.passes) ? m.router.passes : [[0.5, 2], [1, 3]];
  out.router.passes = ps.filter((p) => Array.isArray(p) && isNum(+p[0]) && isNum(+p[1])).map(([a, b]) => [+a, Math.max(1, Math.round(+b))]).slice(0, 4);
  if (!out.router.passes.length) out.router.passes = [[1, 2]];
  out.edges = ['cut', ...(Array.isArray(m.edges) ? m.edges : []).filter((e) => e !== 'cut' && EDGES[e])].filter((e, i, a) => a.indexOf(e) === i);
  const hex = (v, d) => (/^#[0-9a-f]{6}$/i.test(v || '') ? v : d);
  out.tones = [hex(m.tones && m.tones[0], '#e6e2da'), hex(m.tones && m.tones[1], '#cfc8bb')];
  const pf = +m.priceFactor; if (isNum(pf) && pf > 0 && pf !== 1) out.priceFactor = pf;
  for (const [tk, t] of Object.entries(m.thicknesses || {})) { const c = cleanThickness(t); if (c && /^\d*\.?\d+$/.test(tk)) out.thicknesses[tk] = c; }
  if (m.added) out.added = String(m.added).slice(0, 30);
  return out;
}
// Back to the materials in this file, then lay the added ones over them.
function applyCatalog(s) {
  for (const mk of Object.keys(MATERIALS)) {
    if (!(mk in BASE)) { delete MATERIALS[mk]; continue; }
    const m = MATERIALS[mk];
    delete m.hidden; delete m.deleted; delete m.renamed;
    [m.name, m.short] = BASE_NAMES[mk];
    for (const tk of Object.keys(m.thicknesses)) { if (!BASE[mk].includes(tk)) delete m.thicknesses[tk]; else delete m.thicknesses[tk].hidden; }
  }
  const c = (s && s.custom) || {};
  for (const [mk, def] of Object.entries(c.materials || {})) {
    if (mk in BASE || !/^[a-z0-9-]{2,40}$/.test(mk)) continue;
    const m = cleanMaterial(def);
    if (m && Object.keys(m.thicknesses).length) MATERIALS[mk] = m;
  }
  for (const [mk, ths] of Object.entries(c.thicknesses || {})) {
    const m = MATERIALS[mk];
    if (!m) continue;
    for (const [tk, def] of Object.entries(ths || {})) {
      if (tk in m.thicknesses || !/^\d*\.?\d+$/.test(tk)) continue;
      const t = cleanThickness(def);
      if (t) m.thicknesses[tk] = { ...t, custom: true };
    }
  }
  // Keep each material's thicknesses thinnest first, the order the quote page shows them in.
  for (const m of Object.values(MATERIALS)) m.thicknesses = Object.fromEntries(Object.entries(m.thicknesses).sort((a, b) => parseFloat(a[0]) - parseFloat(b[0])));
  for (const h of Array.isArray(s && s.hidden) ? s.hidden : []) {
    const [mk, tk] = String(h).split('/');
    const m = MATERIALS[mk];
    if (!m) continue;
    if (tk === undefined) m.hidden = true; else if (m.thicknesses[tk]) m.thicknesses[tk].hidden = true;
  }
  // Renamed on the admin page: settings.names = { mk: { name, short } }. The key stays, so prices, stock and orders keep working.
  for (const [mk, n] of Object.entries((s && s.names) || {})) {
    const m = MATERIALS[mk];
    if (!m || !n) continue;
    const name = String(n.name || '').trim().slice(0, 60), short = String(n.short || '').trim().slice(0, 40);
    if (name && name !== m.name) { m.name = name; m.renamed = true; }
    if (short && short !== m.short) { m.short = short; m.renamed = true; }
  }
  // Deleted on the admin page: settings.deleted = ['mdf']. Off the quote page and the Prices page, but still known to old
  // orders, invoices and offcuts that name it, and it can be restored.
  for (const mk of Array.isArray(s && s.deleted) ? s.deleted : []) { const m = MATERIALS[mk]; if (m) { m.deleted = true; m.hidden = true; } }
  ADDED = {};
  for (const fl of pricingFields()) if (!(fl.path in DEFAULTS)) { const v = getPath(fl.path); ADDED[fl.path] = v === undefined && fl.def1 ? 1 : v; }
}
// What the quote page offers: materials and thicknesses not hidden (a material with every thickness hidden is hidden), and not kept for the sign
// designer. shownFor('signs') is what the designer offers.
export const shownFor = (what) => (m) => !!m && !m.hidden && (!m.only || m.only === what) && Object.values(m.thicknesses).some((t) => !t.hidden);
export const shown = shownFor('quote');
export const shownThicknesses = (m) => Object.entries(m.thicknesses).filter(([, t]) => !t.hidden);
// A key for a new material ("Hard maple plywood" -> hard-maple-plywood) that isn't taken.
export function materialKey(name, taken = MATERIALS) {
  const base = String(name || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32) || 'material';
  let k = base, i = 2;
  while (k in taken || k in BASE) k = `${base}-${i++}`;
  return k;
}
// A thickness key is the actual thickness in inches, to 3 places (0.118, 0.709).
export const thicknessKey = (inches) => String(Math.round(inches * 1000) / 1000);

// Today's date in New York, YYYY-MM-DD, so a sale ending "2027-01-31" runs through that whole day in the shop's time.
export function shopToday(now = new Date()) {
  try { return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now); }
  catch { return now.toISOString().slice(0, 10); }
}
// A thickness's sale, if one is running: { off: 0.3, until: '2027-01-31' | '', note }.
export function activeSale(th, today = shopToday()) {
  const s = th && th.sale;
  if (!s || !(s.off > 0)) return null;
  if (s.from && today < s.from) return null;
  if (s.until && today > s.until) return null;
  return s;
}
export const saleKey = (mk, tk) => `${mk}/${tk}`;

// Lay saved settings over the defaults: { values: { path: number }, sales: { 'material/thickness': { off, until, from, note } } }.
// Calling it again with other settings (or none) starts from the defaults each time.
// ---------- Sheet stock (/admin/stock) ----------
// The server works out, for each tracked material and thickness, how many full sheets are free once open orders take
// what they need (offcuts first, then full sheets, the way the weekly batch lays them out), and the pieces of the
// offcuts no open order uses. stock: { mode: 'order' | 'block', avail: { 'material/thickness': { free, offcuts: [[w, h], ...] } } }.
// A material and thickness with no entry isn't tracked and is always in stock.
// mode 'order': out of stock shows "Out of stock: 2–3 weeks" and orders take the ordered-in lead time; 'block': it can't be ordered.
export const STOCK = { mode: 'order' };
function applyStock(st) {
  STOCK.mode = st && st.mode === 'block' ? 'block' : 'order';
  const avail = (st && st.avail) || {};
  for (const [mk, m] of Object.entries(MATERIALS)) for (const [tk, th] of Object.entries(m.thicknesses)) {
    const a = avail[`${mk}/${tk}`];
    if (a && isNum(+a.free)) th.stock = { free: +a.free, offcuts: Array.isArray(a.offcuts) ? a.offcuts.filter((r) => Array.isArray(r) && r.length === 2).slice(0, 200) : [] };
    else delete th.stock;
    const w = th.wide && avail[`${mk}/${tk}/5x5`];
    if (w && isNum(+w.free)) th.wideFree = +w.free; else delete th.wideFree;
  }
}
// Whether a part can be cut from stock: 'in' (or not tracked), or 'out' when no full sheet is free and it doesn't fit in
// any free offcut (with the bit and a little room around it).
export function stockState(it) {
  const th = MATERIALS[it.material] && MATERIALS[it.material].thicknesses[it.thickness];
  const s = th && th.stock;
  if (!s || s.free > 0.001 || it.wide) return 'in';   // wide: from 5′ × 5′ sheets, which have their own count (wideInStock)
  if (!(it.width > 0 && it.height > 0)) return thicknessOut(th) ? 'out' : 'in';
  const room = 1.5, a = Math.min(it.width, it.height) + room, b = Math.max(it.width, it.height) + room;
  // Every piece has to fit in an offcut, and all of them together in the offcuts they fit in (by area).
  const fit = s.offcuts.filter(([w, h]) => Math.min(w, h) >= a && Math.max(w, h) >= b);
  return fit.length && fit.reduce((t, [w, h]) => t + w * h, 0) >= a * b * (it.qty || 1) ? 'in' : 'out';
}
// Whether there are enough free 5′ × 5′ sheets for this many wide parts (item.wide), one sheet each.
export const wideInStock = (it, n = it.qty) => { const th = MATERIALS[it.material] && MATERIALS[it.material].thicknesses[it.thickness]; return !!th && (th.wideFree || 0) >= n; };
// The whole thickness is out: no free sheet and no free offcut big enough to be worth offering (6" x 6").
export const thicknessOut = (th) => !!(th && th.stock && th.stock.free <= 0.001 && !th.stock.offcuts.some(([w, h]) => Math.min(w, h) >= 6));

// Also: custom (materials and thicknesses added on the admin page), hidden (off the quote page), and stock (above).
export function applySettings(s) {
  const values = (s && s.values) || {}, sales = (s && s.sales) || {};
  applyCatalog(s);
  applyStock(s && s.stock);
  applyRush(s && s.rush);
  for (const [path, d] of [...Object.entries(DEFAULTS), ...Object.entries(ADDED)]) {
    const v = Object.prototype.hasOwnProperty.call(values, path) ? values[path] : d;
    if (typeof d === 'boolean' ? typeof v === 'boolean' : Number.isFinite(v)) setPath(path, v);
    else if (path.endsWith('/measured')) setPath(path, undefined);   // not measured: no leftover from the settings before
  }
  for (const m of Object.values(MATERIALS)) for (const [tk, th] of Object.entries(m.thicknesses)) {
    if (th.raw === undefined) th.raw = th.label;   // as written in this file, or typed on the admin page
    const l = thicknessLabel(th.raw, tk, th.measured);
    th.label = l.text; th.sure = l.sure;
  }
  // Keep the quantity tiers biggest first, the way priceItem looks them up.
  SHOP.breaks.sort((a, b) => b[0] - a[0]);
  for (const [mk, m] of Object.entries(MATERIALS)) for (const [tk, th] of Object.entries(m.thicknesses)) {
    const sl = sales[saleKey(mk, tk)];
    const off = sl ? Number(sl.off) : 0;
    if (off > 0 && off < 1) th.sale = { off, until: /^\d{4}-\d{2}-\d{2}$/.test(sl.until || '') ? sl.until : '', from: /^\d{4}-\d{2}-\d{2}$/.test(sl.from || '') ? sl.from : '', note: String(sl.note || '').slice(0, 120) };
    else delete th.sale;
  }
}
// The quote page calls this once before it prices anything. Falls back to the defaults if the server can't be reached.
export async function fetchSettings(url = '/api/pricing', ms = 2500) {
  try {
    const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctl && setTimeout(() => ctl.abort(), ms);
    const r = await fetch(url, { signal: ctl && ctl.signal, cache: 'no-store' });
    if (timer) clearTimeout(timer);
    if (r.ok) { const s = await r.json(); applySettings(s); return s; }
  } catch { /* defaults */ }
  return null;
}
// Name every thickness the same way before any settings are loaded, or if they can't be.
applySettings(null);
