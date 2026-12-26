// The builder on the speaker cabinet page (src/pages/speaker-boxes.html): reads the form, draws the box and its panels, prices them with
// the price tool's own code, and puts them in the same order as custom-cut.html. The geometry is in speaker-box.js.
import { MATERIALS, SHOP, priceCart, normalize, fetchSettings, actualThickness, shown as offered, STOCK, stockState } from './pricing.js';
import { design, orderLines, inch, boltSpots, growToFit, SCREWS, LIMITS } from './speaker-box.js';
import { SPEAKERS, COMMON } from './speakers.js';
import * as seen from './priced.js';

const $ = (id) => document.getElementById(id), form = $('sb-form');
const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const money = (n) => '$' + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const CART = 'hvcnc-cart-v2', KEEP = 'hvcnc-speaker';
const counted = new Set();
const step = (name) => { if (counted.has(name)) return; counted.add(name); try { window.goatcounter.count({ path: `speaker builder: ${name}`, title: name, event: true }); } catch { /* not loaded, or blocked */ } };

// Starting points. The sizes are examples only: the customer has to tick that they checked their own.
const own = (label, cut, recess, deep) => ({ label, cut, recess, deep });
const START = {
  sub: { name: 'Subwoofer', w: 15.5, h: 15.5, d: 15.5, drivers: [own('Woofer', 11.125, 12.375, 0.25)], terminal: 3, brace: true },
  shelf: { name: 'Bookshelf', w: 8.5, h: 14, d: 11, drivers: [own('Tweeter', 3, 4.125, 0.1875), own('Woofer', 5.75, 7, 0.25)], terminal: 3 },
  tower: { name: 'Tower', w: 8.5, h: 38, d: 12, drivers: [own('Tweeter', 3, 4.125, 0.1875), own('Woofer', 5.75, 7, 0.25), own('Woofer', 5.75, 7, 0.25)], terminal: 3, brace: true },
  g1: { name: 'Guitar 1 × 12', w: 20, h: 20, d: 12, drivers: [{ ref: 'celestion-vintage-30' }] },
  g2: { name: 'Guitar 2 × 12', w: 30, h: 20, d: 12, per: 2, drivers: Array(2).fill({ ref: 'celestion-vintage-30' }) },
  g4: { name: 'Guitar 4 × 12', w: 30, h: 30, d: 14, per: 2, drivers: Array(4).fill({ ref: 'celestion-vintage-30' }) },
  blank: { name: 'Plain box', w: 12, h: 18, d: 12, drivers: [] },
};
// A speaker from the list, with 1/32″ of room added to its hole and its recess. Frames thicker than the deepest recess, or not round, mount on the surface.
const ROOM = 1 / 32, byId = new Map(SPEAKERS.map((s) => [s.id, s]));
function pick(o, id) {
  const s = byId.get(id), c = /^size-/.test(id || '') && COMMON.find((q) => `size-${q.size}` === id);
  if (s) return { ref: id, label: o.label, cut: s.cut + ROOM, recess: s.frame + ROOM, deep: s.thick >= LIMITS.recess[0] && s.thick <= LIMITS.recess[1] ? s.thick : 0, circle: s.circle || 0, bolts: s.bolts || 0, depth: s.depth || 0, up: o.up || 0 };
  if (c) return { ref: id, label: o.label, cut: c.cut + ROOM, recess: c.frame + ROOM, deep: 0, circle: 0, bolts: 0, depth: 0, up: o.up || 0 };
  return { ...o, ref: '', open: true };
}
const STOCKS = { 'baltic-birch': '0.709', mdf: '0.75' };
const fresh = (k) => { const b = { start: k, unit: 'in', slope: 0, material: 'baltic-birch', qty: 1, per: 1, screws: 'none', boltDia: SCREWS.bolt, port: null, terminal: 0, brace: false, ...structuredClone(START[k]) }; b.drivers = b.drivers.map((o) => (o.ref ? pick(o, o.ref) : o)); return b; };
let box = fresh('sub'), touched = false, view = 'box', last = null, group = seen.newGroup();
try { const was = JSON.parse(sessionStorage.getItem(KEEP) || 'null'); if (was && START[was.start] && Array.isArray(was.drivers)) { box = { ...fresh(was.start), ...was }; touched = true; } } catch { /* start fresh */ }
{ const q = new URLSearchParams(location.search).get('box'); if (START[q]) box = fresh(q); }

// ---------- numbers, in inches or millimeters ----------
function read(v, unit = box.unit) {   // "15 1/2", "15.5", "394 mm" -> inches
  let t = String(v || '').trim().toLowerCase().replace(/″|"|inches|inch/g, 'in');
  if (!t) return 0;
  let u = unit;
  if (/mm$/.test(t)) u = 'mm'; else if (/cm$/.test(t)) u = 'cm'; else if (/in$/.test(t)) u = 'in';
  t = t.replace(/\s*(mm|cm|in)$/, '').trim();
  const m = /^(?:(\d+)[\s-]+)?(\d+)\/(\d+)$/.exec(t), n = m ? (+m[1] || 0) + m[2] / m[3] : /^(\d+\.?\d*|\.\d+)$/.test(t) ? +t : NaN;
  return u === 'mm' ? n / 25.4 : u === 'cm' ? n / 2.54 : n;
}
const show = (n) => (!(n > 0) ? '' : box.unit === 'mm' ? String(Math.round(n * 254) / 10) : String(Math.round(n * 1000) / 1000));
const size = (n) => (box.unit === 'mm' ? `${Math.round(n * 25.4)}\u00a0mm` : inch(n));
const namesOf = (list) => list.map((o, i) => (byId.has(o.ref) ? byId.get(o.ref).model : o.label && list.filter((q) => q.label === o.label && !byId.has(q.ref)).length === 1 ? o.label : list.length === 1 ? 'Driver' : `Driver ${i + 1}`));

// ---------- the form ----------
const radios = (name, list, now) => list.map(([v, l]) => `<label><input type="radio" name="${name}" value="${v}"${String(v) === String(now) ? ' checked' : ''}><span>${l}</span></label>`).join('');
// data-is keeps the exact size behind what's shown, so 1/4″ doesn't become 6.4 mm (and a deeper pocket) just by switching units.
const field = (id, label, n, hint = '') => `<label class="fld"><span>${label}</span><div class="in"><input id="${id}" data-num data-is="${n > 0 ? n : ''}" data-as="${show(n)}" inputmode="decimal" autocomplete="off" value="${show(n)}"${hint ? ` placeholder="${esc(hint)}"` : ''}><em>${box.unit === 'mm' ? 'mm' : 'in'}</em></div></label>`;
const count = (id, label, n) => `<label class="fld"><span>${label}</span><div class="in"><input id="${id}" data-num data-is="${n || ''}" data-as="${n || ''}" inputmode="numeric" autocomplete="off" value="${n || ''}" placeholder="none"></div></label>`;
// The speaker menu: grouped by what they're for. "Common sizes" is for someone who hasn't bought one yet.
const menu = (now) => { const uses = [...new Set(SPEAKERS.map((s) => s.use))], opt = (v, l) => `<option value="${esc(v)}"${v === (now || '') ? ' selected' : ''}>${esc(l)}</option>`;
  return opt('', 'Enter my own sizes') + (COMMON.length ? `<optgroup label="Common sizes">${COMMON.map((c) => opt(`size-${c.size}`, `Typical ${c.size}″ speaker`)).join('')}</optgroup>` : '')
    + uses.map((u) => `<optgroup label="${esc(u)}">${SPEAKERS.filter((s) => s.use === u).map((s) => opt(s.id, `${s.maker} ${s.model}${s.size ? ` (${s.size}″)` : ''}`)).join('')}</optgroup>`).join(''); };
const summary = (o) => [o.cut > 0 ? `${size(o.cut)} hole` : 'No hole size yet', o.recess > 0 ? `${size(o.recess)} frame` : '', o.deep > 0 ? `set in ${size(o.deep)}` : 'on the surface', o.circle > 0 && o.bolts > 0 ? `${o.bolts} screws` : ''].filter(Boolean).join(' · ');
function render() {
  $('sb-start').innerHTML = radios('start', Object.entries(START).map(([k, v]) => [k, v.name]), box.start);
  $('sb-unit').innerHTML = radios('unit', [['in', 'Inches'], ['mm', 'Millimeters']], box.unit);
  $('sb-size').innerHTML = field('w', 'Width', box.w) + field('h', 'Height', box.h) + field('d', 'Depth', box.d);
  $('sb-slope').innerHTML = radios('slope', [[0, 'Straight'], [15, 'Leans back 15°'], [30, 'Leans back 30°'], [45, 'Leans back 45°']], box.slope);
  const names = namesOf(box.drivers);
  $('sb-drivers').innerHTML = box.drivers.map((o, i) => `<fieldset class="sb-hole"><legend>${names[i]}</legend><button type="button" class="x" data-drop="${i}" aria-label="Remove the ${names[i].toLowerCase()}">Remove</button>
      <label class="fld sb-pick"><span>Speaker</span><select id="k${i}" data-pick="${i}">${menu(o.ref)}</select></label>
      <details data-more="${i}"${o.ref && !o.open ? '' : ' open'}><summary id="m${i}">${summary(o)}</summary>
      <div class="sb-four">${field(`c${i}`, 'Cutout', o.cut)}${field(`r${i}`, 'Frame', o.recess, 'none')}${field(`p${i}`, 'Recess depth', o.deep, 'none')}${field(`z${i}`, 'Driver depth', o.depth, 'not set')}${field(`s${i}`, 'Screw circle', o.circle, 'none')}${count(`n${i}`, 'Screws', o.bolts)}${field(`u${i}`, 'Center height', o.up, 'auto')}</div></details></fieldset>`).join('')
    + (box.port ? `<fieldset class="sb-hole"><legend>Port</legend><button type="button" class="x" data-drop="port" aria-label="Remove the port">Remove</button>
      <div class="sb-four">${field('pd', 'Diameter', box.port.dia)}${field('pu', 'Center height', box.port.up, 'auto')}</div><div class="seg" style="margin-top:12px">${radios('side', [['front', 'On the front'], ['back', 'On the back']], box.port.side)}</div></fieldset>` : '');
  $('sb-add-driver').hidden = box.drivers.length >= LIMITS.drivers; $('sb-add-port').hidden = !!box.port;
  $('sb-add-driver').textContent = box.drivers.length ? '+ Add another driver' : '+ Add a driver';
  $('sb-per-row').hidden = box.drivers.length < 2; $('sb-per').innerHTML = radios('per', [[1, 'One above another'], [2, 'Side by side']], box.per);
  $('sb-screw-row').hidden = !box.drivers.length; $('sb-screws').innerHTML = radios('screws', [['none', 'None'], ['pilot', 'Pilot holes'], ['bolt', 'Through holes']], box.screws);
  $('sb-bolt').innerHTML = box.screws === 'bolt' ? field('bd', 'Hole diameter, for your bolts or T-nuts', box.boltDia) : '';
  $('sb-terminal').innerHTML = field('term', 'Terminal hole in the back', box.terminal, 'none');
  $('sb-brace').checked = box.brace;
  $('sb-mat').innerHTML = Object.entries(STOCKS).filter(([m, t]) => MATERIALS[m] && offered(MATERIALS[m]) && MATERIALS[m].thicknesses[t] && !MATERIALS[m].thicknesses[t].hidden).map(([m, t]) => `<label class="sb-m"><input type="radio" name="mat" value="${m}"${m === box.material ? ' checked' : ''}><i style="background:linear-gradient(135deg, ${MATERIALS[m].tones[0]}, ${MATERIALS[m].tones[1]})"></i><b>${MATERIALS[m].name}</b><small>${MATERIALS[m].thicknesses[t].label}</small></label>`).join('');
  $('sb-q').value = box.qty;
}
function readForm() {
  const v = (id) => { const x = $(id); return !x ? 0 : x.dataset.is && x.value === x.dataset.as ? +x.dataset.is : read(x.value); };
  Object.assign(box, { w: v('w'), h: v('h'), d: v('d'), terminal: v('term'), brace: $('sb-brace').checked, qty: Math.min(50, Math.max(1, Math.floor(+$('sb-q').value) || 1)) });
  box.drivers.forEach((o, i) => Object.assign(o, { cut: v(`c${i}`), recess: v(`r${i}`), deep: v(`p${i}`), up: v(`u${i}`), circle: v(`s${i}`), depth: v(`z${i}`), bolts: Math.floor(+$(`n${i}`).value) || 0 }));
  if ($('bd')) box.boltDia = v('bd');
  if (box.port) Object.assign(box.port, { dia: v('pd'), up: v('pu') });
}

// ---------- pictures ----------
const PLY = { 'baltic-birch': { face: '#edd9b6', side: '#dcc194', top: '#f5e7cc', edge: '#c39c62', deep: '#b98f55' }, mdf: { face: '#c9a87d', side: '#b08d62', top: '#d6b991', edge: '#a17e54', deep: '#8d6b43' } };
const P = (pts) => 'M' + pts.map(([x, y]) => `${x.toFixed(3)},${y.toFixed(3)}`).join('L') + 'Z';
function drawBox(des) {
  const { f, front } = des, c = PLY[box.material], yaw = 0.5, tilt = 0.3, { w, h, d, t } = f, r = t - 0.25;
  const at = (x, dep, z) => { const v = dep * Math.cos(yaw) - x * Math.sin(yaw); return [x * Math.cos(yaw) + dep * Math.sin(yaw), -(z * Math.cos(tilt) + v * Math.sin(tilt))]; };
  const on = (x, up, k = 0) => at(x, f.toe[0] + f.s * up + f.c * k, f.toe[1] + f.c * up - f.s * k);   // a spot on the front: across, up its slope, and k into it
  const ring = (o, dia, k) => P(Array.from({ length: 72 }, (_, i) => { const a = (i / 72) * Math.PI * 2; return on(w / 2 + (o.x || 0) + (dia / 2) * Math.cos(a), o.up + (dia / 2) * Math.sin(a), k); }));
  const g = [], poly = (pts, fill) => g.push(`<path d="${P(pts)}" fill="${fill}"/>`);
  // The right side, then the top, then the front.
  poly((f.slope ? [f.floor, f.toe, [f.topX, h], [d, h], [d, 0]] : [[0, 0], [0, h], [d, h], [d, 0]]).map(([x, z]) => at(w, x, z)), c.side);
  poly([[0, f.topX], [w, f.topX], [w, d], [0, d]].map(([x, y]) => at(x, y, h)), c.edge);
  const tf = f.back(h); poly([[r, tf], [w - r, tf], [w - r, d - t], [r, d - t]].map(([x, y]) => at(x, y, h)), c.top);
  poly([[0, 0], [w, 0], [w, f.face], [0, f.face]].map(([x, u]) => on(x, u)), c.edge);
  poly([[r, 0], [w - r, 0], [w - r, f.face], [r, f.face]].map(([x, u]) => on(x, u)), c.face);
  front.forEach((o, i) => {
    let k = 0;
    if (o.recess > 0 && o.deep > 0) { k = o.deep; g.push(`<clipPath id="sbr${i}"><path d="${ring(o, o.recess, 0)}"/></clipPath><path d="${ring(o, o.recess, 0)}" fill="${c.deep}"/><path d="${ring(o, o.recess, k)}" fill="${c.side}" stroke="none" clip-path="url(#sbr${i})"/>`); }
    if (des.screws !== 'none' && !o.port) for (const [bx, by] of boltSpots(o)) g.push(`<path d="${ring({ x: (o.x || 0) + bx, up: o.up + by }, des.dia, k)}" fill="#1c1916" stroke="none"/>`);
    g.push(`<clipPath id="sbh${i}"><path d="${ring(o, o.cut, k)}"/></clipPath><path d="${ring(o, o.cut, k)}" fill="${c.edge}"/><path d="${ring(o, o.cut, t)}" fill="#1c1916" stroke="none" clip-path="url(#sbh${i})"/>`);
  });
  const all = [[0, 0, 0], [w, 0, 0], [w, d, 0], [0, 0, h], [w, d, h], [0, d, h], [w, 0, h], [0, d, 0]].map((q) => at(...q)), xs = all.map((q) => q[0]), ys = all.map((q) => q[1]);
  const W = Math.max(...xs) - Math.min(...xs), H = Math.max(...ys) - Math.min(...ys), room = $('sb-stage').getBoundingClientRect(), fs = 15 / Math.min((room.width || 500) / (W * 1.3), (room.height || 300) / (H * 1.24)), m = fs * 3.4, x0 = Math.min(...xs) - m, y0 = Math.min(...ys) - fs * 0.6;
  const say = (p, dx, dy, s, a) => `<text x="${(p[0] + dx).toFixed(2)}" y="${(p[1] + dy).toFixed(2)}" text-anchor="${a}">${s}</text>`;
  const b1 = at(w / 2, 0, 0), b2 = at(w, d / 2, 0), b3 = on(0, f.face / 2);
  return `<svg viewBox="${x0} ${y0} ${W + 2 * m} ${H + fs * 2.8}" role="img" aria-label="Your box, ${size(w)} wide, ${size(h)} high, and ${size(d)} deep"><g stroke="#6b4f2a" stroke-width="${W * 0.0022}" stroke-linejoin="round">${g.join('')}</g><g font-size="${fs}" fill="#0f1316">${say(b1, -fs * 0.4, fs * 1.7, size(w), 'end')}${say(b2, fs * 0.6, fs * 1.4, size(d), 'start')}${say(b3, -fs * 0.6, 0, size(h), 'end')}</g></svg>`;
}
// The panels in rows. Of the row widths that make sense, it uses the one that shows them biggest, with the words at 14 pixels.
function drawPanels(des) {
  const list = des.panels.flatMap((p) => Array.from({ length: p.n }, () => p)), big = Math.max(...list.map((p) => p.w)), room = $('sb-stage').getBoundingClientRect(), free = matchMedia('(max-width: 980px)').matches;
  let best = null;
  for (let k = 1; k <= Math.min(7, list.length); k++) for (let scale = (room.width - 8) / (k * big), n = 0; n < 5; n++) {
    const pic = panelRows(list, k * big * 1.02 + (k - 1) * 18 / scale, 14 / scale), s = Math.min(room.width / pic.w, free ? Infinity : room.height / pic.h);
    // On a phone the picture can be tall, so more to a row wins while the names still fit and the whole set is over about a screen high.
    if (n === 4 && (!best || (free ? best.high > 560 && s * big >= 84 : s > best.s * 1.02 && s * big >= 60))) best = { s, svg: pic.svg, high: pic.h * s };
    scale = s;
  }
  return best.svg;
}
function panelRows(list, wide, fs) {
  const c = PLY[box.material], gap = fs * 1.3;
  let x = 0, y = 0, row = 0, W = 0; const out = [];
  for (const p of list) {
    if (x && x + p.w > wide + 1e-6) { x = 0; y += row + gap + fs * 2.6; row = 0; }
    const id = `sbp${out.length}`, o = p.outline, cx = (k) => `<circle cx="${k[0]}" cy="${k[1]}" r="${k[2] / 2}"`;
    out.push(`<g transform="translate(${x} ${y})"><clipPath id="${id}"><path d="${P(o)}"/></clipPath><path d="${P(o)}" fill="${c.face}"/><g clip-path="url(#${id})" fill="${c.edge}" stroke="none">${p.pockets.map((k) => (k.circle ? `${cx(k.circle)}${k.pilot ? ' fill="#1c1916"' : ''}/>` : `<path d="${P(k.pts)}"/>`)).join('')}</g>${p.holes.map((k) => `${cx(k)} fill="#fff"/>`).join('')}${p.window ? `<rect x="${p.window[0]}" y="${p.window[1]}" width="${p.window[2]}" height="${p.window[3]}" rx="1" fill="#fff"/>` : ''}<path d="${P(o)}" fill="none"/>${p.bevel ? `<path d="M${p.bevel.map((q) => q.join()).join('L')}" stroke="#d3541a" stroke-width="${fs * 0.24}"/>` : ''}<text x="0" y="${p.h + fs * 1.25}">${p.name === 'Top and bottom' ? 'Top / bottom' : p.name}</text><text x="0" y="${p.h + fs * 2.35}" fill="#5f676e">${size(p.w)} × ${size(p.h)}</text></g>`);
    x += p.w + gap; W = Math.max(W, x - gap); row = Math.max(row, p.h);
  }
  const m = fs * 0.4, w = W + 2 * m, h = y + row + fs * 2.6 + 2 * m;
  return { w, h, svg: `<svg viewBox="${-m} ${-m} ${w} ${h}" role="img" aria-label="The ${list.length} panels, laid flat"><g stroke="#6b4f2a" stroke-width="${fs * 0.07}" font-size="${fs}">${out.join('').replace(/<text /g, '<text stroke="none" ')}</g></svg>` };
}

// What the list says about box size, next to what this box holds.
function hints(des) {
  const list = [...new Set(box.drivers.map((o) => o.ref))].map((id) => byId.get(id)).filter((s) => s && (s.sealed || s.ported));
  return list.map((s) => `${s.maker} ${s.model}: ${s.by === 'shop' ? 'one shop suggests' : 'its maker suggests'} ${[s.sealed ? `${s.sealed} cu ft sealed` : '', s.ported ? `${s.ported} cu ft with a port` : ''].filter(Boolean).join(', or ')}${box.drivers.filter((o) => o.ref === s.id).length > 1 ? ', for each one' : ''}. This box holds ${(des.volume / 1728).toFixed(2)} cu ft empty.`);
}
// ---------- everything that follows from the form ----------
function update() {
  readForm();
  const thickness = STOCKS[box.material], t = actualThickness(box.material, thickness), names = namesOf(box.drivers);
  const des = design({ ...box, t, say: size, drivers: box.drivers.map((o, i) => ({ ...o, name: names[i] })) });
  box.drivers.forEach((o, i) => { if ($(`m${i}`)) $(`m${i}`).textContent = summary(o); });
  const holes = box.drivers.length || box.port || box.terminal > 0;
  $('sb-check').hidden = !holes;
  last = null;
  let errors = des.errors, cart = null;
  $('sb-stage').classList.toggle('flat', view === 'panels');
  if (des.ok) {
    const order = orderLines(des, { material: box.material, thickness, qty: box.qty });
    cart = priceCart(order.lines.map((l) => l.item));
    errors = cart.errors.length ? cart.errors : order.lines.some((l) => STOCK.mode === 'block' && stockState(normalize(l.item).item) === 'out') ? ['This material is out of stock right now. Pick the other one, or ask us.'] : [];
    if (!errors.length) last = { des, order, cart };
    $('sb-stage').innerHTML = view === 'box' ? drawBox(des) : drawPanels(des);
  }
  $('sb-stage').classList.toggle('stale', !des.ok);
  $('sb-err').textContent = errors[0] || '';
  const fit = des.ok ? null : growToFit({ ...box, t, drivers: box.drivers.map((o, i) => ({ ...o, name: names[i] })) });
  $('sb-fit').hidden = !fit; if (fit) { $('sb-fit').textContent = `Make the box fit: ${size(fit.w)} × ${size(fit.h)} × ${size(fit.d)}`; $('sb-fit').dataset.to = JSON.stringify(fit); }
  $('sb-mini-go').textContent = last ? 'See price and order' : 'See what to fix'; $('sb-mini').classList.toggle('bad', !last);
  $('sb-price').classList.toggle('empty', !last);
  $('sb-total').textContent = last ? money(cart.subtotal) : '–'; $('sb-mini-total').textContent = last ? money(cart.subtotal) : 'Doesn’t fit yet';
  $('sb-sub').textContent = last ? `${box.qty > 1 ? `${box.qty} cabinets, ${money(cart.subtotal / box.qty)} each` : 'One cabinet, cut and ready to glue'}. Before tax and shipping.` : 'Fix the note below to see a price.';
  $('sb-add').disabled = !last;
  if (des.ok) {
    const cu = des.volume / 1728, n = des.panels.reduce((a, p) => a + p.n, 0);
    $('f-vol').textContent = `${cu.toFixed(2)} cu ft (${(cu * 28.3168).toFixed(1)} L)`;
    $('f-pan').textContent = `${n}${box.qty > 1 ? ` × ${box.qty}` : ''}`;
    $('f-lb').textContent = cart ? `${Math.round(cart.weightLb)} lb` : '–';
    $('f-in').textContent = `${size(des.f.inW)} × ${size(des.f.inH)}`;
    const mid = des.f.back(des.f.h / 2), room = des.f.d - des.f.t - mid;
    $('sb-notes').innerHTML = [view === 'panels' ? `Dark areas are cut partway: ${des.f.slope ? '1/4″ deep rabbets and driver recesses. Orange edges are beveled.' : '1/4″ deep rabbets and driver recesses.'}` : '', ...des.warnings, box.screws !== 'none' && box.drivers.some((o) => !(o.circle > 0 && o.bolts > 0)) ? 'Some drivers have no screw holes yet. Enter the screw circle and the number of screws, or pick a speaker from the list.' : '', ...hints(des), box.drivers.some((o) => !(o.depth > 0)) ? `Room behind the front at mid height: ${des.brace ? `${size(des.brace.clear)} to the brace, ` : ''}${size(room)} to the back. Check it against your driver’s mounting depth.` : '', des.f.slope ? `The depth is at the floor. The top is ${size(des.f.topDepth)} deep.` : ''].filter(Boolean).map((s) => `<li>${s}</li>`).join('');
  }
  if (cart) $('sb-lead').textContent = cart.lead.text;
  if (touched) { try { sessionStorage.setItem(KEEP, JSON.stringify(box)); } catch { /* no storage */ } if (last) { step('sizes changed'); seen.priced(group, last.cart.lines.map((l) => l.item), false); } }
}

form.addEventListener('input', (e) => {
  const t = e.target; if (!t.matches('[data-num], #sb-q')) return;
  const own = /^([crpzsn])(\d)$/.exec(t.id); if (own && box.drivers[own[2]].ref) { box.drivers[own[2]].ref = ''; box.drivers[own[2]].open = true; $(`k${own[2]}`).value = ''; }   // changed by hand, so it's no longer that speaker
  touched = true; update();
});
form.addEventListener('change', (e) => {
  const t = e.target; if (t.id === 'sb-ok') { $('sb-ok-err').textContent = ''; return; }
  touched = true;
  if (t.name === 'start') { readForm(); box = { ...fresh(t.value), unit: box.unit, material: box.material, qty: box.qty, slope: box.slope }; if (box.slope && box.d < 14) box.d += 5; $('sb-ok').checked = false; group = seen.newGroup(); render(); }
  else if (t.name === 'unit') { readForm(); box.unit = t.value; render(); }
  else if (t.name === 'slope') { readForm(); box.slope = +t.value; }
  else if (t.name === 'side') box.port.side = t.value;
  else if (t.name === 'per') box.per = +t.value;
  else if (t.name === 'screws') { readForm(); box.screws = t.value; render(); }
  else if (t.dataset.pick) { readForm(); const i = +t.dataset.pick; box.drivers[i] = pick(box.drivers[i], t.value); $('sb-ok').checked = false; if (t.value) step('speaker picked'); render(); $(`k${i}`).focus({ preventScroll: true }); }
  else if (t.name === 'mat') box.material = t.value;
  update();
});
form.addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.id === 'sb-add-driver') { readForm(); const was = box.drivers.at(-1); box.drivers.push(was ? { ...was, up: 0 } : own('', 4, 0, 0)); if (box.drivers.length === 2 && box.w > box.h * 1.2) box.per = 2; }
  else if (b.id === 'sb-add-port') { readForm(); box.port = { dia: 2, side: 'back' }; }
  else if (b.dataset.drop) { readForm(); if (b.dataset.drop === 'port') box.port = null; else box.drivers.splice(+b.dataset.drop, 1); }
  else if (b.dataset.q) { $('sb-q').value = Math.min(50, Math.max(1, (+$('sb-q').value || 1) + +b.dataset.q)); touched = true; update(); return; }
  else return;
  $('sb-ok').checked = false; touched = true; render(); update();
});
$('sb-fit').addEventListener('click', () => { readForm(); Object.assign(box, JSON.parse($('sb-fit').dataset.to)); touched = true; render(); update(); });
form.addEventListener('submit', (e) => e.preventDefault());
document.querySelectorAll('input[name=view]').forEach((r) => r.addEventListener('change', () => { view = r.value; update(); }));

// ---------- into the order ----------
async function upload(name, text) {
  try {
    const res = await fetch('api/upload', { method: 'POST', headers: { 'x-file-name': encodeURIComponent(name), 'content-type': 'application/octet-stream' }, body: text });
    const out = await res.json().catch(() => ({}));
    if (res.ok && out.id) return { id: out.id };
    if (out.error && res.status !== 503) return { error: out.error };
  } catch { /* no answer */ }
  return { error: 'The order page isn’t answering. Please try again in a minute, or send us the sizes for a quote.' };
}
$('sb-add').addEventListener('click', async () => {
  if (!last) return;
  if (!$('sb-check').hidden && !$('sb-ok').checked) { $('sb-ok-err').textContent = 'Please check your hole sizes and tick this box first.'; $('sb-check').scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'center' }); $('sb-ok').focus({ preventScroll: true }); return; }
  let cart = [];
  try { cart = JSON.parse(localStorage.getItem(CART) || '[]'); if (!Array.isArray(cart)) cart = []; } catch { cart = []; }
  const { order } = last, btn = $('sb-add');
  if (cart.length + order.lines.length > 25) { $('sb-err').textContent = 'An online order holds up to 25 different parts. Check out what’s in your order first, or ask us for a quote.'; return; }
  btn.disabled = true; btn.firstChild.textContent = 'Adding… ';
  const up = await upload(order.name, order.text);
  btn.firstChild.textContent = 'Add to order ';
  if (up.error) { btn.disabled = false; $('sb-err').textContent = up.error; return; }
  const items = order.lines.map((l) => ({ ...normalize(l.item).item, fileId: up.id, preview: l.preview() }));
  try { localStorage.setItem(CART, JSON.stringify([...cart, ...items])); } catch { btn.disabled = false; $('sb-err').textContent = 'Your browser wouldn’t save the order. Turn off private browsing and try again.'; return; }
  step('added to order'); seen.added(group, items);
  location.href = 'custom-cut.html#cart';
});

// A finished drawing goes to the price tool, the way the homepage hands one over.
$('sb-file').addEventListener('change', async (e) => {
  const file = e.target.files[0]; e.target.value = ''; if (!file) return;
  const fail = (m) => { $('sb-file-err').textContent = m; };
  if (!/\.(svg|dxf)$/i.test(file.name)) return fail('The price tool reads SVG and DXF files. For a PDF, STEP file, or sketch, send it for a quote.');
  if (file.size > 4 * 1024 * 1024) return fail('That file is over 4 MB. Send it for a quote instead.');
  try { sessionStorage.setItem('hvcnc-quote', JSON.stringify({ kind: 'file', name: file.name, text: await file.text() })); } catch { return fail('Your browser wouldn’t pass the file along. Open the price tool and upload it there.'); }
  location.href = 'custom-cut.html#build';
});

// The small price bar on phones, while the big price is off the screen.
if ('IntersectionObserver' in window) {
  let price = false, builder = false; const set = () => { $('sb-mini').hidden = price || !builder; };
  new IntersectionObserver(([x]) => { price = x.isIntersecting; set(); }).observe($('sb-price'));
  new IntersectionObserver(([x]) => { builder = x.isIntersecting; set(); }).observe($('build'));
}

render(); update();
// Then with the shop's current prices, stock, and measured sheet thicknesses.
fetchSettings().then(() => { if (!STOCKS[box.material] || !offered(MATERIALS[box.material])) box.material = Object.keys(STOCKS).find((m) => offered(MATERIALS[m])) || box.material; const had = document.activeElement && document.activeElement.id; if (!had || !form.contains(document.activeElement)) render(); update(); document.querySelectorAll('[data-min]').forEach((el) => { el.textContent = '$' + SHOP.orderMinimum; }); });
