// Custom-cut shop: materials, price formula, lead times, and shipping, in one file.
// The Custom Cut page (custom-cut.html) uses this to show prices as you type, and the server
// (worker/index.js) runs the SAME code again at checkout, so the price a customer pays is always
// recalculated here and never taken from the browser.
//
// To change a price, edit the numbers below and push. To add a material, copy one entry in
// MATERIALS and change it. Money is in US dollars, sizes in inches.
// Material costs are estimates from December 2026; check them against your supplier invoices.

export const SHOP = {
  currency: 'usd',
  orderMinimum: 20,          // smallest order (parts only), in dollars
  materialMarkup: 2.2,       // material cost is multiplied by this
  waste: 0.15,               // extra material for kerf, offcuts, and nesting (15%)
  margin: 0.25,              // inches added around each part's bounding box
  setup: 8.0,                // per simple part: nesting and machine setup, spread over the quantity
  fileSetup: 15.0,           // per uploaded drawing: file check and cleanup, spread over the quantity
  handling: 1.0,             // per piece: unmasking, deburring, sorting, packing
  pierce: 0.15,              // per separate cut path in an uploaded drawing
  minPiece: 1.5,             // no single piece costs less than this
  holePrice: 0.5,            // per hole on a simple part, plus its cut length
  breaks: [[100, 0.20], [50, 0.15], [25, 0.10], [10, 0.05]],  // [quantity of one part, discount]
  maxQty: 500,
  batch: 'We cut online orders once a week, grouped by material.',
};

// Lead times, shown on the page and at checkout.
export const LEAD = {
  stock: { label: 'In stock', text: 'Cut in the next weekly batch. Usually ready 7–10 days after you order.', days: [7, 10] },
  order: { label: 'Ordered in', text: 'We order this material in for your job. Usually ready in about 2–3 weeks.', days: [14, 21] },
};

// Each thickness: label, cost ($ per sq ft we pay), cut ($ per inch of cut path, standing for machine
// time), maxW x maxL (largest part, inches), and lbPerSqFt (for shipping).
// laser: false marks materials that must never go on the laser (PVC gives off chlorine gas).
export const MATERIALS = {
  'acrylic-clear': {
    name: 'Clear cast acrylic', short: 'Clear acrylic', group: 'Acrylic', lead: 'stock',
    blurb: 'Cast, not extruded: clearer, flatter, and it laser-cuts with a glossy edge.',
    edges: ['cut', 'polished'], tones: ['#dff1f6', '#b9dbe6'],
    thicknesses: {
      '0.118': { label: '1/8″ (3 mm)', cost: 4.0, cut: 0.08, maxW: 30, maxL: 48, lbPerSqFt: 0.75 },
      '0.236': { label: '1/4″ (6 mm)', cost: 7.0, cut: 0.15, maxW: 30, maxL: 48, lbPerSqFt: 1.5 },
      '0.354': { label: '3/8″ (9 mm)', cost: 10.5, cut: 0.20, maxW: 48, maxL: 96, lbPerSqFt: 2.25 },
      '0.472': { label: '1/2″ (12 mm)', cost: 14.0, cut: 0.25, maxW: 48, maxL: 96, lbPerSqFt: 3.0 },
    },
  },
  'acrylic-black': {
    name: 'Black acrylic', short: 'Black acrylic', group: 'Acrylic', lead: 'stock',
    blurb: 'Gloss black cast acrylic, opaque. Engraves to a clean frosted line.',
    edges: ['cut', 'polished'], tones: ['#2a2e33', '#111417'],
    thicknesses: {
      '0.118': { label: '1/8″ (3 mm)', cost: 4.8, cut: 0.08, maxW: 30, maxL: 48, lbPerSqFt: 0.75 },
      '0.236': { label: '1/4″ (6 mm)', cost: 8.4, cut: 0.15, maxW: 30, maxL: 48, lbPerSqFt: 1.5 },
    },
  },
  'acrylic-white': {
    name: 'White acrylic', short: 'White acrylic', group: 'Acrylic', lead: 'stock',
    blurb: 'Opaque white cast acrylic, for signs, letters, and light panels.',
    edges: ['cut', 'polished'], tones: ['#fbfbfa', '#e3e6e4'],
    thicknesses: {
      '0.118': { label: '1/8″ (3 mm)', cost: 4.8, cut: 0.08, maxW: 30, maxL: 48, lbPerSqFt: 0.75 },
      '0.236': { label: '1/4″ (6 mm)', cost: 8.4, cut: 0.15, maxW: 30, maxL: 48, lbPerSqFt: 1.5 },
    },
  },
  'baltic-birch': {
    name: 'Baltic birch plywood', short: 'Baltic birch', group: 'Wood', lead: 'stock',
    blurb: 'Void-free, many-ply birch. Strong and flat, and it takes engraving and paint well.',
    edges: ['cut', 'sanded'], tones: ['#ecd7b4', '#d9bd8f'],
    thicknesses: {
      '0.125': { label: '1/8″ (3 mm)', cost: 2.2, cut: 0.04, maxW: 30, maxL: 48, lbPerSqFt: 0.4 },
      '0.25':  { label: '1/4″ (6 mm)', cost: 2.0, cut: 0.08, maxW: 30, maxL: 60, lbPerSqFt: 0.8 },
      '0.5':   { label: '1/2″ (12 mm)', cost: 1.85, cut: 0.06, maxW: 48, maxL: 96, lbPerSqFt: 1.6 },
      '0.75':  { label: '3/4″ (18 mm)', cost: 2.9, cut: 0.07, maxW: 48, maxL: 96, lbPerSqFt: 2.4 },
    },
  },
  'mdf': {
    name: 'MDF', short: 'MDF', group: 'Wood', lead: 'stock',
    blurb: 'Smooth, stable, and inexpensive. The best base for painted parts and templates.',
    edges: ['cut', 'sanded'], tones: ['#c9a77c', '#b38f64'],
    thicknesses: {
      '0.25': { label: '1/4″ (6 mm)', cost: 1.0, cut: 0.06, maxW: 48, maxL: 96, lbPerSqFt: 1.0 },
      '0.5':  { label: '1/2″ (12 mm)', cost: 1.4, cut: 0.06, maxW: 48, maxL: 96, lbPerSqFt: 2.0 },
      '0.75': { label: '3/4″ (18 mm)', cost: 1.75, cut: 0.07, maxW: 48, maxL: 96, lbPerSqFt: 3.0 },
    },
  },
  'pvc': {
    name: 'White PVC board', short: 'PVC board', group: 'Plastic', lead: 'stock', laser: false,
    blurb: 'Lightweight expanded PVC that won’t rot. Indoor and outdoor signs, letters, and trim. Router-cut only.',
    edges: ['cut'], tones: ['#ffffff', '#eceeed'],
    colors: ['Smooth', 'Textured'], colorLabel: 'Face',
    thicknesses: {
      '0.25': { label: '1/4″ (6 mm)', cost: 2.25, cut: 0.05, maxW: 48, maxL: 96, lbPerSqFt: 0.7 },
      '0.75': { label: '3/4″ (18 mm)', cost: 5.25, cut: 0.07, maxW: 48, maxL: 96, lbPerSqFt: 1.9 },
    },
  },
  'colorcore': {
    name: 'King ColorCore HDPE', short: 'ColorCore', group: 'Plastic', lead: 'order', laser: false,
    blurb: 'Two-color sign plastic, carved through to the core color. UV-stable for outdoor signs. Ordered in for each job.',
    edges: ['cut'], tones: ['#1d3f8f', '#2f5bc4'],
    colors: ['Black / white / black', 'White / black / white', 'Blue / white / blue', 'Green / white / green', 'Red / white / red', 'Brown / tan / brown'], colorLabel: 'Colors (face / core / back)',
    thicknesses: {
      '0.25': { label: '1/4″ (6 mm)', cost: 14.0, cut: 0.06, maxW: 24, maxL: 48, lbPerSqFt: 1.2 },
      '0.5':  { label: '1/2″ (12 mm)', cost: 26.0, cut: 0.08, maxW: 24, maxL: 48, lbPerSqFt: 2.4 },
    },
  },
};

export const EDGES = {
  cut:      { label: 'As cut', note: 'Laser or router edge, cleaned up', perIn: 0 },
  polished: { label: 'Polished', note: 'Flame-polished to a glass-clear edge', perIn: 0.08 },
  sanded:   { label: 'Sanded', note: 'Edges sanded smooth and eased', perIn: 0.05 },
};
export const SHAPES = { rect: { label: 'Rectangle' }, rounded: { label: 'Rounded corners' }, circle: { label: 'Circle' } };
export const HOLE_LAYOUTS = {
  none:    { label: 'No holes', count: 0, desc: '' },
  center:  { label: '1 in the center', count: 1, desc: '1 hole in the center' },
  top2:    { label: '2 at the top', count: 2, desc: '2 holes at the top' },
  corners: { label: '4 in the corners', count: 4, desc: '4 holes in the corners' },
};
export const HOLE_SIZES = { '0.125': '1/8″', '0.1875': '3/16″', '0.25': '1/4″', '0.375': '3/8″' };

// Pickup and local delivery are always offered. UPS is offered only when enabled and when every
// part fits flat in one of the boxes below (the smallest box that fits is used), up to maxLb.
export const SHIPPING = {
  pickup:   { label: 'Pickup at the shop, 30 Crispell Lane, New Paltz', amount: 0 },
  delivery: { label: 'Delivery in the Hudson Valley', amount: 65 },
  ups: {
    enabled: true,           // set to false to offer only pickup and delivery
    label: 'Shipping',
    perLb: 0.6,
    maxLb: 50,
    // Four box sizes. Each holds parts up to l x w lying flat; price is a flat rate for that box
    // (estimates: compare against real labels in Pirate Ship and adjust). The smallest box that fits is used.
    boxes: [
      { name: 'Mailer', l: 12, w: 9, price: 9, maxLb: 5 },         // padded flat mailer, USPS Ground Advantage
      { name: 'Small box', l: 18, w: 12, price: 15, maxLb: 20 },
      { name: 'Medium box', l: 24, w: 24, price: 26, maxLb: 40 },
      { name: 'Large box', l: 36, w: 24, price: 42, maxLb: 50 },
    ],
    days: [3, 5],            // transit days, added to the lead time
  },
};

const round2 = (n) => Math.round(n * 100) / 100;
const num = (v) => (typeof v === 'number' ? v : parseFloat(v));

// Check one part and fill in defaults. Returns { ok, item, errors }.
export function normalize(raw) {
  const errors = [];
  const r = raw || {};
  const mat = MATERIALS[r.material];
  if (!mat) return { ok: false, errors: ['Pick a material.'] };
  const th = mat.thicknesses[r.thickness];
  if (!th) return { ok: false, errors: ['Pick a thickness.'] };
  const kind = r.kind === 'file' ? 'file' : 'shape';
  const color = mat.colors ? (mat.colors.includes(r.color) ? r.color : mat.colors[0]) : '';
  const edge = mat.edges.includes(r.edge) ? r.edge : mat.edges[0];
  let qty = Math.floor(num(r.qty));
  if (!(qty >= 1)) qty = 1;
  if (qty > SHOP.maxQty) errors.push(`For more than ${SHOP.maxQty} pieces, ask for a quote.`);
  const note = typeof r.note === 'string' ? r.note.slice(0, 200) : '';
  const base = { kind, material: r.material, thickness: r.thickness, color, edge, qty, note };
  const fits = (w, h) => {
    const lo = Math.min(w, h), hi = Math.max(w, h);
    if (lo > th.maxW || hi > th.maxL) errors.push(`${th.label.split(' ')[0]} ${mat.short} goes up to ${th.maxW}″ × ${th.maxL}″ online. For larger parts, ask for a quote.`);
    if (lo < 0.25) errors.push('Parts must be at least 1/4″ across.');
  };

  if (kind === 'file') {
    const width = round2(num(r.width)), height = round2(num(r.height)), cutLength = round2(num(r.cutLength));
    const pierces = Math.max(1, Math.floor(num(r.pierces)) || 1);
    if (!(width > 0 && height > 0 && cutLength > 0)) errors.push('We could not measure this drawing.');
    else fits(width, height);
    const fileName = String(r.fileName || 'drawing').replace(/[^\w.() -]+/g, '_').slice(0, 80);
    const fileId = typeof r.fileId === 'string' && /^[a-z0-9-]{8,64}$/.test(r.fileId) ? r.fileId : '';
    const units = typeof r.units === 'string' ? r.units.slice(0, 8) : 'auto';
    return { ok: errors.length === 0, errors, item: { ...base, fileId, fileName, units, width, height, cutLength, pierces } };
  }

  const shape = SHAPES[r.shape] ? r.shape : 'rect';
  let w = num(r.width), h = num(shape === 'circle' ? r.width : r.height);
  if (!(w > 0) || !(h > 0)) { errors.push('Enter a width and height.'); w = w > 0 ? w : 0; h = h > 0 ? h : 0; }
  w = round2(w); h = round2(h);
  if (w > 0 && h > 0) fits(w, h);
  const lo = Math.min(w, h);
  let radius = 0;
  if (shape === 'rounded') { radius = num(r.radius); if (!(radius > 0)) radius = 0.5; radius = Math.min(round2(radius), lo / 2); }
  const holes = HOLE_LAYOUTS[r.holes] ? r.holes : 'none';
  const holeSize = HOLE_SIZES[r.holeSize] ? r.holeSize : '0.1875';
  if (holes !== 'none' && lo < 2) errors.push('Holes need a part at least 2″ across.');
  return { ok: errors.length === 0, errors, item: { ...base, shape, width: w, height: shape === 'circle' ? w : h, radius, holes, holeSize } };
}

// Outside edge length of a part, in inches (for a drawing, every cut path).
export function perimeter(it) {
  if (it.kind === 'file') return it.cutLength;
  if (it.shape === 'circle') return Math.PI * it.width;
  const p = 2 * (it.width + it.height);
  return it.shape === 'rounded' ? p - it.radius * (8 - 2 * Math.PI) : p;
}

export function priceItem(it) {
  const mat = MATERIALS[it.material], th = mat.thicknesses[it.thickness];
  const m = SHOP.margin;
  const sqft = ((it.width + m) * (it.height + m)) / 144;
  const material = sqft * th.cost * (1 + SHOP.waste) * SHOP.materialMarkup;
  let cutting, setupFee;
  const edgeLen = perimeter(it);
  if (it.kind === 'file') {
    cutting = it.cutLength * th.cut + it.pierces * SHOP.pierce;
    setupFee = SHOP.fileSetup;
  } else {
    const holeCount = HOLE_LAYOUTS[it.holes].count;
    cutting = (edgeLen + holeCount * Math.PI * parseFloat(it.holeSize)) * th.cut + holeCount * SHOP.holePrice;
    setupFee = SHOP.setup;
  }
  const edge = edgeLen * EDGES[it.edge].perIn;
  const setup = setupFee / it.qty;
  const base = Math.max(SHOP.minPiece, material + cutting + edge + SHOP.handling + setup);
  const brk = SHOP.breaks.find(([q]) => it.qty >= q);
  const discount = brk ? brk[1] : 0;
  const unit = round2(base * (1 - discount));
  return {
    unit, total: round2(unit * it.qty), discount, listUnit: round2(base),
    weightLb: round2(sqft * th.lbPerSqFt * it.qty),
    parts: { material: round2(material), cutting: round2(cutting), edge: round2(edge), handling: SHOP.handling, setup: round2(setup) },
  };
}

export function fmtIn(n) { return (Math.round(n * 100) / 100).toString() + '″'; }

// One line describing a part, used in the cart, at checkout, and in the order email.
export function describe(it) {
  const mat = MATERIALS[it.material], th = mat.thicknesses[it.thickness];
  const bits = [`${th.label.split(' ')[0]} ${mat.short}${it.color ? ` (${it.color.toLowerCase()})` : ''}`];
  if (it.kind === 'file') bits.push(`${it.fileName}, ${fmtIn(it.width)} × ${fmtIn(it.height)}`);
  else {
    bits.push(it.shape === 'circle' ? `${fmtIn(it.width)} circle` : `${fmtIn(it.width)} × ${fmtIn(it.height)}${it.shape === 'rounded' ? `, ${fmtIn(it.radius)} corners` : ''}`);
    if (it.holes !== 'none') bits.push(`${HOLE_LAYOUTS[it.holes].desc} (${HOLE_SIZES[it.holeSize]})`);
  }
  if (it.edge !== 'cut') bits.push(`${EDGES[it.edge].label.toLowerCase()} edges`);
  return bits.join(', ');
}

// The box UPS would use for these parts, or null if they can't ship.
export function pickBox(lines) {
  const ups = SHIPPING.ups;
  const weight = lines.reduce((s, l) => s + l.weightLb, 0);
  if (!lines.length || weight > ups.maxLb) return null;
  const box = ups.boxes.find((b) => weight <= (b.maxLb || ups.maxLb) && lines.every((l) => Math.max(l.item.width, l.item.height) <= b.l && Math.min(l.item.width, l.item.height) <= b.w));
  return box ? { ...box, amount: round2(box.price + ups.perLb * Math.ceil(weight)) } : null;
}

// Price a whole cart: lines, subtotal, weight, lead time, and the delivery choices that apply.
export function priceCart(rawItems) {
  const lines = [], errors = [];
  let subtotal = 0, weight = 0;
  (Array.isArray(rawItems) ? rawItems : []).slice(0, 25).forEach((raw, i) => {
    const n = normalize(raw);
    if (!n.ok) { errors.push(`Part ${i + 1}: ${n.errors.join(' ')}`); return; }
    const p = priceItem(n.item);
    lines.push({ item: n.item, ...p, text: describe(n.item), lead: MATERIALS[n.item.material].lead });
    subtotal += p.total; weight += p.weightLb;
  });
  subtotal = round2(subtotal);
  const lead = lines.some((l) => l.lead === 'order') ? LEAD.order : LEAD.stock;
  const shipping = [
    { id: 'pickup', label: SHIPPING.pickup.label, amount: 0, days: lead.days },
    { id: 'delivery', label: SHIPPING.delivery.label, amount: SHIPPING.delivery.amount, days: [lead.days[0] + 1, lead.days[1] + 3] },
  ];
  const box = SHIPPING.ups.enabled ? pickBox(lines) : null;
  if (box) shipping.push({ id: 'ups', label: `${SHIPPING.ups.label} (${box.name.toLowerCase()})`, amount: box.amount, days: [lead.days[0] + SHIPPING.ups.days[0], lead.days[1] + SHIPPING.ups.days[1]] });
  return { lines, errors, subtotal, weightLb: round2(weight), lead, shipping, upsEnabled: SHIPPING.ups.enabled, belowMinimum: subtotal < SHOP.orderMinimum };
}
