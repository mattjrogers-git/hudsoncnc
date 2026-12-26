// The builder on the spoilboard page (src/pages/cnc-spoilboard.html): reads the form, draws the board, prices it with the price tool's own
// code, and puts it in the same order as custom-cut.html. The geometry is in board.js, and the machine menu in boards.js.
import { MATERIALS, SHOP, priceCart, normalize, fetchSettings, actualThickness, shown as offered, STOCK, stockState, fmtFrac, minimumNote } from './pricing.js';
import { design, orderLines, boltRows, readSpots, inch, INSERTS, TRACKS, PIPES, SHALLOW } from './board.js';
import { BOARDS } from './boards.js';
import * as seen from './priced.js';

const $ = (id) => document.getElementById(id), form = $('sb-form');
const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const money = (n) => '$' + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const CART = 'hvcnc-cart-v2', KEEP = 'hvcnc-board', MM = 1 / 25.4;
const counted = new Set();
const step = (name) => { if (counted.has(name)) return; counted.add(name); try { window.goatcounter.count({ path: `spoilboard builder: ${name}`, title: name, event: true }); } catch { /* not loaded, or blocked */ } };

const byId = new Map(BOARDS.map((b) => [b.id, b]));
const SHEETS = [['mdf', '0.75'], ['mdf', '0.5'], ['baltic-birch', '0.472'], ['baltic-birch', '0.709'], ['baltic-birch', '0.945']];
const MODES = { spoil: 'Spoilboard', mft: 'MFT-style top', vac: 'Vacuum board' };
const WHAT = { spoil: ['spoilboard', 'Spoilboard'], mft: ['mft-style-top', 'MFT-style top'], vac: ['vacuum-board', 'Vacuum board'] };
const SIZES = {
  mft: { mft3: ['MFT/3 size', 1102 * MM, 718 * MM], b: ['24 × 48″', 48, 24], c: ['30 × 60″', 60, 30], d: ['Full sheet', 95.5, 47.5] },
  vac: { a: ['12 × 12″', 12, 12], b: ['24 × 24″', 24, 24], c: ['24 × 48″', 48, 24], d: ['Half sheet', 47.5, 47.5] },
};
// Holes for holding work: [name, hole, spacing, how far in from the edges]
const GRIDS = { none: ['None'], insert: ['Threaded inserts', INSERTS[0].dia, 2, 1], dog20: ['20 mm dog holes', 20 * MM, 96 * MM, 1.25], dog34: ['3/4″ dog holes', 0.75, 4, 1.25], pin: ['1/4″ dowel pins', 0.25, 4, 1] };
const gridOf = (kind) => (kind === 'none' ? { kind } : { kind, dia: GRIDS[kind][1], step: GRIDS[kind][2], edge: GRIDS[kind][3], x: 0, y: 0, ...(kind === 'insert' ? { insert: INSERTS[0].id } : {}) });
const noTracks = { n: 0, along: 'y', kind: '14', w: TRACKS[0].w, deep: TRACKS[0].deep };
const boltsOf = (how, more = {}) => ({ how, nx: 2, ny: 2, ix: 0.75, iy: 0.75, ring: true, text: '', through: 0.266, bore: 0.5, deep: 0.3125, ...more });
const VAC = { step: 1, zones: 1, gw: 0.375, gd: 0.3125, pipe: '1.5', port: 1.9, gasket: false, gaw: 0.25, gad: 0.1875, tops: 1, topT: '0.5' };
function fresh(mode) {
  const all = { mode, machine: '', size: '', unit: 'in', w: 24, h: 24, r: 0, bolt: boltsOf('rows'), grid: gridOf('none'), track: { ...noTracks }, vac: { ...VAC }, lines: 0, sheet: 'mdf/0.75', qty: 1 };
  if (mode === 'spoil') return { ...all, grid: gridOf('insert') };
  if (mode === 'mft') return { ...all, size: 'mft3', w: SIZES.mft.mft3[1], h: SIZES.mft.mft3[2], bolt: boltsOf('none'), grid: gridOf('dog20') };
  return { ...all, size: 'b' };
}
// Counterbores and grooves still at our own depth follow the sheet: 5/16″ deep, or 1/4″ in a 1/2″ sheet. A depth the customer typed stays.
const OURS = [0.3125, 0.25], ourDepth = (sheet) => (+sheet.split('/')[1] < 0.6 ? 0.25 : 0.3125);
function useSheet(sheet) { s.sheet = sheet; const d = ourDepth(sheet); if (s.bolt.how !== 'maker' && OURS.includes(s.bolt.deep)) s.bolt.deep = d; if (OURS.includes(s.vac.gd)) s.vac.gd = d;
  const m = byId.get(s.machine);   // a maker's bolts with no board thickness given: their depth, or 1/4″ in a 1/2″ sheet
  if (s.bolt.how === 'maker' && m && !m.t && [m.mount.deep, SHALLOW].includes(s.bolt.deep)) s.bolt.deep = d === SHALLOW ? Math.min(m.mount.deep, SHALLOW) : m.mount.deep; }
function takeMachine(id) {   // the maker's size and bolt holes; the customer's own clamp holes and tracks stay
  const m = byId.get(id); s.machine = id;
  if (!m) { s.bolt = boltsOf('rows'); if (!s.mine) s.grid = gridOf('insert'); return; }
  Object.assign(s, { w: m.w, h: m.h, r: m.r || 0, qty: m.n });
  s.bolt = m.mount ? { ...boltsOf('maker'), through: m.mount.slot ? m.mount.slot[0] : m.mount.through, bore: m.mount.bore, deep: m.mount.deep } : boltsOf('none');
  // A maker's board starts the way the maker sells it: pin holes on an Avid, no clamp holes on the rest. Holes the customer picked stay.
  if (m.dowel) { s.grid = { ...gridOf('pin'), dia: m.dowel.dia, step: m.dowel.step, x: m.dowel.x, y: m.dowel.y }; s.mine = false; }
  else if (!s.mine || Math.min(m.w, m.h) < 6) { s.grid = gridOf('none'); s.mine = false; }
  else s.grid = { ...s.grid, x: 0, y: 0 };
  s.track = { ...noTracks };
}
let s = fresh('spoil'), touched = false, view = 'board', last = null, group = seen.newGroup();
try { const was = JSON.parse(sessionStorage.getItem(KEEP) || 'null'); if (was && MODES[was.mode] && was.bolt && was.grid && was.vac && was.track && GRIDS[was.grid.kind] && (!was.machine || byId.has(was.machine))) { s = { ...fresh(was.mode), ...was }; touched = true; } } catch { /* start fresh */ }
{ const q = new URLSearchParams(location.search), m = q.get('machine'), b = q.get('board'); if (byId.has(m)) { s = fresh('spoil'); takeMachine(m); } else if (MODES[b]) s = fresh(b); }

// ---------- numbers, in inches or millimeters ----------
function read(v, unit = s.unit) {   // "15 1/2", "15.5", "394 mm" -> inches
  let t = String(v || '').trim().toLowerCase().replace(/″|"|inches|inch/g, 'in');
  if (!t) return 0;
  let u = unit;
  if (/mm$/.test(t)) u = 'mm'; else if (/cm$/.test(t)) u = 'cm'; else if (/in$/.test(t)) u = 'in';
  t = t.replace(/\s*(mm|cm|in)$/, '').trim();
  const m = /^(?:(\d+)[\s-]+)?(\d+)\/(\d+)$/.exec(t), n = m ? (+m[1] || 0) + m[2] / m[3] : /^(\d+\.?\d*|\.\d+)$/.test(t) ? +t : NaN;
  return u === 'mm' ? n / 25.4 : u === 'cm' ? n / 2.54 : n;
}
const show = (n) => (!(n > 0) ? '' : s.unit === 'mm' ? String(Math.round(n * 2540) / 100) : String(Math.round(n * 1000) / 1000));
const size = (n) => (s.unit === 'mm' ? `${Math.round(n * 254) / 10}\u00a0mm` : inch(n));
const times = (a, b) => `${show(a)} × ${size(b)}`;

// ---------- the form ----------
const radios = (name, list, now) => list.map(([v, l]) => `<label><input type="radio" name="${name}" value="${v}"${String(v) === String(now) ? ' checked' : ''}><span>${l}</span></label>`).join('');
// data-is keeps the exact size behind what's shown, so switching units never changes a size.
const field = (id, label, n, hint = '') => `<label class="fld"><span>${label}</span><div class="in"><input id="${id}" data-num data-is="${n > 0 ? n : ''}" data-as="${show(n)}" inputmode="decimal" autocomplete="off" value="${show(n)}"${hint ? ` placeholder="${esc(hint)}"` : ''}><em>${s.unit === 'mm' ? 'mm' : 'in'}</em></div></label>`;
const count = (id, label, n) => `<label class="fld"><span>${label}</span><div class="in"><input id="${id}" data-count inputmode="numeric" autocomplete="off" value="${n || ''}"></div></label>`;
const pickOne = (id, label, list, now) => `<label class="fld sb-pick"><span>${label}</span><select id="${id}">${list.map(([v, l]) => `<option value="${esc(v)}"${v === now ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select></label>`;
const more = (id, label, inside) => `<details class="sb-det" id="${id}"${open.has(id) ? ' open' : ''}><summary>${label}</summary><div class="sb-four">${inside}</div></details>`;
const open = new Set();
form.addEventListener('toggle', (e) => { if (e.target.id) open[e.target.open ? 'add' : 'delete'](e.target.id); }, true);
const nameOf = (k) => { const [m, t] = k.split('/'); return `${MATERIALS[m].thicknesses[t].label.split(' ')[0]} ${MATERIALS[m].short || MATERIALS[m].name}`; };
const sheets = () => SHEETS.filter(([m, t]) => MATERIALS[m] && offered(MATERIALS[m]) && MATERIALS[m].thicknesses[t] && !MATERIALS[m].thicknesses[t].hidden).map((x) => x.join('/'));

function render() {
  const { bolt: b, grid: g, track: k, vac: v } = s, vac = s.mode === 'vac', m = byId.get(s.machine);
  $('sb-mode').innerHTML = radios('mode', Object.entries(MODES), s.mode);
  $('sb-machine-row').hidden = s.mode !== 'spoil';
  if (s.mode === 'spoil') $('sb-machine').innerHTML = `<option value="">My machine isn’t listed, or I’ll enter my own</option>${[...new Set(BOARDS.map((x) => x.maker))].map((mk) => `<optgroup label="${esc(mk)}">${BOARDS.filter((x) => x.maker === mk).map((x) => `<option value="${x.id}"${x.id === s.machine ? ' selected' : ''}>${esc(x.name)}</option>`).join('')}</optgroup>`).join('')}`;
  $('sb-sizes').hidden = s.mode === 'spoil'; if (s.mode !== 'spoil') $('sb-sizes').innerHTML = radios('size', Object.entries(SIZES[s.mode]).map(([key, x]) => [key, x[0]]), s.size);
  $('sb-size').innerHTML = field('w', 'Width, left to right', s.w) + field('h', 'Depth, front to back', s.h) + field('r', 'Corner radius', s.r, 'square');
  $('sb-unit').innerHTML = radios('unit', [['in', 'Inches'], ['mm', 'Millimeters']], s.unit);

  $('sb-bolt').innerHTML = radios('bolt', [...(m && m.mount ? [['maker', 'The maker’s pattern']] : []), ['none', 'None'], ['rows', 'Even rows'], ['list', 'I’ll enter each one']], b.how);
  $('sb-bolt-more').innerHTML = b.how === 'none' ? '' : (b.how === 'rows' ? `<div class="sb-four">${count('bnx', 'Left to right', b.nx)}${count('bny', 'Front to back', b.ny)}${field('bix', 'In from the sides', b.ix)}${field('biy', 'In from front and back', b.iy)}</div>${b.nx > 2 && b.ny > 2 ? `<label class="sb-tick"><input type="checkbox" id="bring"${b.ring ? ' checked' : ''}><span>Only around the outside</span></label>` : ''}`
    : b.how === 'list' ? `<label class="fld"><span>One hole to a line: from the left, then from the front, in ${s.unit === 'mm' ? 'millimeters' : 'inches'}</span><textarea id="btext" rows="4" spellcheck="false" placeholder="${s.unit === 'mm' ? '20, 20&#10;280, 20' : '1, 1&#10;11, 1'}">${esc(b.text)}</textarea></label>` : '')
    + (m && m.mount && m.mount.slot && b.how === 'maker' ? `<p>${m.mount.at.length} slots, ${times(m.mount.slot[0], m.mount.slot[1])}, each in a ${size(m.mount.bore)} counterbore.</p><div class="sb-four">${field('bd', 'Counterbore depth', b.deep)}</div>`
      : `<div class="sb-three">${field('bt', 'Bolt hole', b.through)}${field('bb', 'Counterbore', b.bore, 'none')}${field('bd', 'Its depth', b.deep)}</div>`);

  $('sb-hold').hidden = vac; $('sb-track-step').hidden = vac; $('sb-vac').hidden = !vac;
  $('sb-grid').innerHTML = radios('grid', Object.entries(GRIDS).map(([key, x]) => [key, x[0]]), g.kind);
  $('sb-grid-more').innerHTML = g.kind === 'none' ? '' : `${g.kind === 'insert' ? pickOne('gi', 'Your inserts', [...INSERTS.map((x) => [x.id, x.name]), ['', 'Another kind, I’ll enter the hole size']], g.insert) : ''}<div class="sb-four">${field('gd', 'Hole', g.dia)}${field('gs', 'Spacing, center to center', g.step)}</div>${more('gmore', 'Where the holes start', field('gx', 'First hole from the left', g.x, 'centered') + field('gy', 'First hole from the front', g.y, 'centered') + field('ge', 'Keep in from the edges', g.edge))}`;
  $('sb-tn').value = k.n;
  $('sb-track-more').innerHTML = k.n > 0 ? `<div class="seg">${radios('along', [['y', 'Front to back'], ['x', 'Left to right']], k.along)}</div>${pickOne('tk', 'Your track', [...TRACKS.map((x) => [x.id, `${x.name}, ${fmtFrac(x.w)} × ${fmtFrac(x.deep)}`]), ['', 'Another kind, I’ll enter its size']], k.kind)}${k.kind ? '' : `<div class="sb-four">${field('tw', 'Track width', k.w)}${field('td', 'Track depth', k.deep)}</div>`}` : '';
  if (vac) {
    $('sb-vstep').innerHTML = radios('vstep', [[1, '1″ apart'], [1.5, '1 1/2″ apart'], [2, '2″ apart']], v.step);
    $('sb-zones').innerHTML = radios('zones', [[1, 'One zone'], [2, 'Two'], [4, 'Four']], v.zones);
    $('sb-port').innerHTML = pickOne('vp', 'Port in each zone, a hole for', [...PIPES.map((x) => [x.id, x.name]), ['', 'Something else, I’ll enter its size']], v.pipe) + (v.pipe ? '' : field('vpd', 'Outside diameter of your fitting', v.port));
    $('sb-gasket').checked = v.gasket; $('sb-gasket-more').innerHTML = v.gasket ? `<div class="sb-four">${field('vgw', 'Gasket groove width', v.gaw)}${field('vgd', 'Its depth', v.gad)}</div>` : '';
    $('sb-vmore').innerHTML = more('vmore', 'Groove size', field('vw', 'Groove width', v.gw) + field('vd', 'Groove depth', v.gd));
    $('sb-tops').value = v.tops; $('sb-topt').innerHTML = v.tops > 0 ? radios('topt', [['0.5', '1/2″ MDF'], ['0.75', '3/4″ MDF']], v.topT) : '';
  }
  $('sb-lines').innerHTML = radios('lines', s.unit === 'mm' ? [[0, 'None'], [50 * MM, 'Every 50 mm'], [100 * MM, 'Every 100 mm']] : [[0, 'None'], [2, 'Every 2″'], [4, 'Every 4″']], s.lines);
  $('sb-mat').innerHTML = sheets().map((key) => { const [mk, t] = key.split('/'), mat = MATERIALS[mk]; return `<label class="sb-m"><input type="radio" name="mat" value="${key}"${key === s.sheet ? ' checked' : ''}><i style="background:linear-gradient(135deg, ${mat.tones[0]}, ${mat.tones[1]})"></i><b>${mat.short || mat.name}</b><small>${mat.thicknesses[t].label}</small></label>`; }).join('');
  $('sb-q').value = s.qty;
}
const whole = (id, lo, hi, was) => { const n = Math.floor(+$(id).value); return n >= lo ? Math.min(hi, n) : $(id).value.trim() === '' ? lo : was; };
function readForm() {
  const { bolt: b, grid: g, track: k, vac: v } = s;
  const val = (id, was) => { const x = $(id); return !x ? was : x.dataset.is && x.value === x.dataset.as ? +x.dataset.is : read(x.value); };
  Object.assign(s, { w: val('w', s.w), h: val('h', s.h), r: val('r', s.r), qty: whole('sb-q', 1, 100, s.qty) });
  Object.assign(b, { ix: val('bix', b.ix), iy: val('biy', b.iy), through: val('bt', b.through), bore: val('bb', b.bore), deep: val('bd', b.deep), ...($('bnx') ? { nx: whole('bnx', 1, 20, b.nx), ny: whole('bny', 1, 20, b.ny) } : {}), ...($('bring') ? { ring: $('bring').checked } : {}), ...($('btext') ? { text: $('btext').value } : {}) });
  if (g.kind !== 'none') Object.assign(g, { dia: val('gd', g.dia), step: val('gs', g.step), x: val('gx', g.x), y: val('gy', g.y), edge: val('ge', g.edge) });
  Object.assign(k, { n: whole('sb-tn', 0, 12, k.n), w: val('tw', k.w), deep: val('td', k.deep) });
  if (s.mode === 'vac') Object.assign(v, { port: val('vpd', v.port), gaw: val('vgw', v.gaw), gad: val('vgd', v.gad), gw: val('vw', v.gw), gd: val('vd', v.gd), tops: whole('sb-tops', 0, 10, v.tops) });
}

// ---------- the form, as a board for design() ----------
function spec(sheet = s.sheet) {
  const [material, thickness] = sheet.split('/'), t = actualThickness(material, thickness), m = byId.get(s.machine), { bolt: b, grid: g, track: k, vac: v } = s;
  let bad = [], at = [];
  if (b.how === 'rows') at = boltRows(s, { ...b, ring: b.ring && b.nx > 2 && b.ny > 2 });
  else if (b.how === 'list') ({ spots: at, bad } = readSpots(b.text, read));
  else if (b.how === 'maker' && m) at = m.mount.at;
  const same = b.how === 'maker' && m && m.t && b.deep === m.mount.deep;   // still the maker's counterbore: keep the same wood under it
  return { bad, b: { w: s.w, h: s.h, r: s.r, t, wood: material !== 'mdf', say: size,
    mount: at.length ? { at, ...(b.how === 'maker' && m.mount.slot ? { slot: m.mount.slot } : { through: b.through }), bore: b.bore, deep: b.deep, ...(same ? { makerT: m.t } : {}) } : null,
    grid: s.mode !== 'vac' && g.kind !== 'none' ? { ...g, what: g.kind === 'insert' ? 'insert holes' : g.kind === 'pin' ? 'pin holes' : 'dog holes' } : null,
    tracks: s.mode !== 'vac' && k.n > 0 ? k : null, lines: +s.lines,
    vac: s.mode === 'vac' ? { step: +v.step, zones: +v.zones, gw: v.gw, gd: v.gd, port: v.port, gasket: v.gasket ? { w: v.gaw, deep: v.gad } : null, border: 1 } : null } };
}
function work(sheet = s.sheet) {
  const { b, bad } = spec(sheet), D = design(b);
  if (bad.length) return { D: { ...D, ok: false }, errors: [`Bolt hole line ${bad[0]} needs two numbers, like 1.5, 2.`] };
  if (s.bolt.how === 'list' && !b.mount) return { D, errors: ['Enter your bolt holes, one to a line, or pick None.'] };
  if (!D.ok) return { D, errors: D.errors };
  const [material, thickness] = sheet.split('/'), m = byId.get(s.machine), label = s.mode === 'spoil' && m ? `${m.maker} ${m.name}` : WHAT[s.mode][1];
  const order = orderLines(D, { material, thickness, qty: s.qty, what: s.mode === 'spoil' && m ? s.machine : WHAT[s.mode][0], label, tops: s.mode === 'vac' ? s.vac.tops : 0, topThickness: s.vac.topT }), cart = priceCart(order.lines.map((l) => l.item));
  const errors = cart.errors.length ? cart.errors.map((x) => x.replace(/^Part \d+: /, '')) : order.lines.some((l) => STOCK.mode === 'block' && stockState(normalize(l.item).item) === 'out') ? ['This material is out of stock right now. Pick another one, or ask us.'] : [];
  return { D, order, cart, errors };
}

// ---------- pictures ----------
const LOOK = { mdf: { face: '#d6b991', edge: '#a17e54', deep: '#b3905f', dark: '#8d6b43' }, 'baltic-birch': { face: '#f1e0c0', edge: '#c39c62', deep: '#d3b27c', dark: '#b98f55' } };
function drawBoard(D) {
  const c = LOOK[s.sheet.split('/')[0]], { w, h } = D, room = $('sb-stage').getBoundingClientRect(), pad = 34, k = Math.max(0.001, Math.min(((room.width || 340) - 2 * pad - 20) / w, ((room.height || 300) - pad - 12) / h)), f = (n) => (n * k).toFixed(2);
  const W = w * k, H = h * k, X = (x) => f(x), Y = (y) => f(h - y), box = ([a, b, x, y], fill, rx = 0) => `<rect x="${X(a)}" y="${Y(y)}" width="${f(x - a)}" height="${f(y - b)}" rx="${f(rx)}" fill="${fill}"/>`, dot = (x, y, dia, fill, least = 0.8) => `<circle cx="${X(x)}" cy="${Y(y)}" r="${Math.max(least, (dia * k) / 2).toFixed(2)}" fill="${fill}"/>`, out = [];
  out.push(box([0, 0, w, h], c.face, D.r));
  for (const q of D.tracks) { out.push(box(q.box, c.dark)); const [a, b, x, y] = q.box, up = y - b > x - a, mid = up ? (a + x) / 2 : (b + y) / 2; out.push(up ? box([mid - (x - a) * 0.17, b, mid + (x - a) * 0.17, y], '#4b3a26') : box([a, mid - (y - b) * 0.17, x, mid + (y - b) * 0.17], '#4b3a26')); }
  for (const z of D.zones) { if (z.ring) { out.push(box(z.ring.outer, '#5b6a73', 0.5), box(z.ring.inner, c.face, 0.25)); } out.push(`<path d="M${z.groove.map(([x, y]) => `${X(x)},${Y(y)}`).join('L')}Z" fill="${c.dark}"/>`, dot(...z.port, '#1c1916')); }
  if (D.lines.length) out.push(`<path d="${D.lines.map(([a, b, x, y]) => `M${X(a)},${Y(b)}L${X(x)},${Y(y)}`).join('')}" fill="none" stroke="${c.dark}" stroke-width=".8"/>`);
  for (const m of D.mounts) { if (m.bore) out.push(dot(m.x, m.y, m.bore, '#7a5a33', 3.4)); out.push(m.slot ? box([m.x - m.slot[0] / 2, m.y - m.slot[1] / 2, m.x + m.slot[0] / 2, m.y + m.slot[1] / 2], '#1c1916', m.slot[1] / 2) : dot(m.x, m.y, m.through, '#1c1916', 1.4)); }
  for (const [x, y] of D.holes) out.push(dot(x, y, D.grid.dia, '#3a3128'));
  const L = pad, T = 6, vw = W + pad + 14, vh = H + pad + 6;
  return `<svg viewBox="${-L} ${-T} ${vw.toFixed(1)} ${vh.toFixed(1)}" role="img" aria-label="Your board from above, ${size(w)} wide and ${size(h)} deep">${out.join('')}<rect x="0" y="0" width="${W.toFixed(2)}" height="${H.toFixed(2)}" rx="${f(D.r)}" fill="none" stroke="#6b4f2a"/><g font-size="15" fill="#0f1316"><text x="${(W / 2).toFixed(1)}" y="${(H + 21).toFixed(1)}" text-anchor="middle">${size(w)}</text><text transform="translate(-11 ${(H / 2).toFixed(1)}) rotate(-90)" text-anchor="middle">${size(h)}</text></g></svg>`;
}
// Cut through the board at each kind of hole and slot, all at the same scale.
function drawCuts(D) {
  const c = LOOK[s.sheet.split('/')[0]], cards = [], { t } = D;
  const card = (title, words, across, cuts, extra = '') => { const wide = Math.max(3, across * 1.7), hi = t + 0.12 + (extra ? 0.62 : 0), y0 = -0.06 - (extra ? 0.62 : 0); cards.push(`<figure><svg viewBox="0 ${y0} ${wide} ${hi}" role="img" aria-label="${esc(title)}, cut through"><rect x="-1" y="0" width="${wide + 2}" height="${t}" fill="${c.edge}"/>${cuts.map(([d, deep]) => `<rect x="${wide / 2 - d / 2}" y="-.02" width="${d}" height="${deep + (deep >= t ? 0.04 : 0.02)}" fill="#f7f8f6"/>`).join('')}${extra && extra(wide)}</svg><figcaption><b>${title}</b><span>${words}</span></figcaption></figure>`); };
  const m = D.mounts[0], g = D.grid, k = D.tracks[0], z = D.zones[0];
  if (m) { const d = m.slot ? m.slot[0] : m.through; card('Bolt hole', `${m.slot ? `${times(m.slot[0], m.slot[1])} slot` : `${size(d)} hole`}${m.bore ? `, in a ${size(m.bore)} counterbore ${size(m.deep)} deep` : ''}`, m.bore || d, [[d, t], ...(m.bore ? [[m.bore, m.deep]] : [])]); }
  if (g) card(s.grid.kind === 'insert' ? 'Insert hole' : s.grid.kind === 'pin' ? 'Pin hole' : 'Dog hole', `${size(g.dia)}, all the way through`, g.dia, [[g.dia, t]]);
  if (k) { const a = Math.min(k.box[2] - k.box[0], k.box[3] - k.box[1]); card('T-track slot', `${size(a)} wide, ${size(k.deep)} deep`, a, [[a, k.deep]]); }
  if (z) {
    const top = s.vac.tops > 0 ? (wide) => `<rect x="-1" y="${-0.55}" width="${wide + 2}" height=".5" fill="#d6b991"/>` : '';
    card('Groove', `${size(s.vac.gw)} wide, ${size(z.deep)} deep${top ? ', with the top sheet over it' : ''}`, s.vac.gw, [[s.vac.gw, z.deep]], top);
    if (z.ring) card('Gasket groove', `${size(s.vac.gaw)} wide, ${size(z.ring.deep)} deep`, s.vac.gaw, [[s.vac.gaw, z.ring.deep]]);
    card('Port', `${size(z.port[2])} hole for a ${size(s.vac.port)} fitting`, z.port[2], [[z.port[2], t]]);
  }
  return `<div class="bb-cuts">${cards.join('') || '<p>This board has no holes or slots.</p>'}</div>`;
}

const inOrder = () => { try { const c = JSON.parse(localStorage.getItem(CART) || '[]'); return Array.isArray(c) ? c : []; } catch { return []; } };
// ---------- everything that follows from the form ----------
let prices = 'wait';   // no price shows until the shop's current ones are in (Matt 2026-12-26): 'wait', then 'ok', or 'none' if they can't be loaded
function update() {
  readForm();
  const now = work(), { D, order, cart } = now, errors = now.errors, ok = D.ok && !errors.length;
  last = ok && prices === 'ok' ? { D, order, cart } : null;
  const held = ok && !last, wait = held && prices === 'wait';   // the board is fine, but its price isn't here yet
  $('sb-stage').classList.toggle('flat', view === 'cuts');
  if (D.ok) { if (view === 'board') $('sb-stage').classList.remove('flat'); $('sb-stage').innerHTML = view === 'board' ? drawBoard(D) : drawCuts(D); }
  $('sb-stage').classList.toggle('stale', !D.ok);
  $('sb-err').textContent = errors[0] || '';
  // The size or a slot doesn't work in this sheet, but does in another one we have.
  const thick = (k) => +k.split('/')[1], swap = !ok ? sheets().sort((a, b) => Math.abs(thick(a) - thick(s.sheet)) - Math.abs(thick(b) - thick(s.sheet))).find((k) => k !== s.sheet && !work(k).errors.length) : null;   // the nearest thickness first
  $('sb-fit').hidden = !swap; if (swap) { $('sb-fit').textContent = `Switch to ${nameOf(swap)}`; $('sb-fit').dataset.to = swap; }
  $('sb-ask').hidden = ok || !!swap;
  $('sb-mini-go').textContent = last || held ? 'See price and order' : 'See what to fix'; $('sb-mini').classList.toggle('bad', !last);
  $('sb-price').classList.toggle('empty', !last);
  const noun = s.mode === 'spoil' && byId.get(s.machine) && /slat/i.test(byId.get(s.machine).name) ? 'slat' : s.mode === 'mft' ? 'top' : 'board';
  // The minimum counts this board together with what's already in the order; when that's over it, the board shows its own price.
  const had = inOrder(), low = last ? minimumNote(priceCart([...had, ...order.lines.map((l) => l.item)])) : null, total = last ? (low && !had.length ? cart.subtotal : cart.subtotal - (had.length ? cart.minimumCharge : 0)) : 0;
  $('sb-min').hidden = !low; if (low) { $('sb-min').querySelector('b').textContent = low.head; $('sb-min').querySelector('span').textContent = low.body; }
  $('sb-total').textContent = last ? money(total) : '–'; $('sb-mini-total').textContent = last ? money(total) : wait ? 'Loading price…' : held ? 'No price yet' : 'Needs a fix';
  $('sb-sub').textContent = last ? `${s.qty > 1 ? `${s.qty} ${noun}s, ${money(total / s.qty)} each` : `One ${noun}`}${s.mode === 'vac' && s.vac.tops > 0 ? `${s.qty > 1 ? ', each' : ''} with ${s.vac.tops} top sheet${s.vac.tops > 1 ? 's' : ''}` : ''}. Before tax and shipping.` : wait ? 'Loading the current price…' : held ? 'We can’t load our prices right now. Refresh the page to try again, or call 845‑384‑2994.' : 'Fix the note below to see a price.';
  $('sb-add').disabled = !last;
  if (D.ok) {
    const g = D.grid, z = D.zones;
    const facts = z.length ? [['Zones', `${z.length}, each ${times(z[0].groove.reduce((a, p) => Math.max(a, p[0]), 0) - Math.min(...z[0].groove.map((p) => p[0])), Math.max(...z[0].groove.map((p) => p[1])) - Math.min(...z[0].groove.map((p) => p[1])))}`], ['Groove spacing', size(z[0].apart)]]
      : [['Clamp holes', g ? `${D.holes.length} (${g.cols} × ${g.rows}${g.out ? `, ${g.out} left out` : ''})` : D.tracks.length ? `${D.tracks.length} T-track slot${D.tracks.length > 1 ? 's' : ''}` : 'None'], ['First hole, left and front', g ? `${show(g.first[0])}, ${size(g.first[1])}` : '–']];
    facts.push(['Left under the deepest cut', D.left < D.t - 0.002 ? size(D.left) : '–'], ['Weight', cart ? `${Math.round(cart.weightLb)} lb` : '–']);
    $('sb-facts').innerHTML = facts.map(([a, b]) => `<div><dt>${a}</dt><dd>${b}</dd></div>`).join('');
  }
  const m = byId.get(s.machine), notes = [];
  if (s.mode === 'spoil' && m) {
    const own = Math.abs(s.w - m.w) > 1e-3 || Math.abs(s.h - m.h) > 1e-3;
    notes.push(own ? `You changed the size from the maker’s ${times(m.w, m.h)}.` : `Size${m.mount && s.bolt.how === 'maker' ? ' and bolt holes' : ''} from <a href="${esc(m.src)}" target="_blank" rel="noopener">${m.by ? esc(m.by) : `published ${esc(m.maker)} information`}</a>.${m.note ? ` ${esc(m.note)}` : ''}`);
    if (D.ok && s.bolt.how === 'maker' && m.t && D.mounts[0] && Math.abs(D.t - m.t) > 0.01 && s.bolt.deep === m.mount.deep) notes.push(`The maker’s board is ${size(m.t)} thick and this sheet is ${size(D.t)}, so the counterbores are ${size(D.mounts[0].deep)} deep. Your screws reach the same.`);
    if (D.ok && s.bolt.how === 'maker' && m.mount.slot) notes.push(`Avid doesn’t publish the counterbore depth. ${size(D.mounts[0].deep)} puts an M8 button head and washer below the surface.`);
  }
  if (s.mode === 'mft' && s.size === 'mft3') notes.push('The size and hole grid of a Festool MFT/3 top. The holes for Festool’s own rails and fences aren’t included.');
  if (D.ok) notes.push(...D.warnings.map(esc));
  if (D.ok && D.tracks.length) notes.push('The slots are 0.010″ wider and deeper than the track. Tracks vary, so measure yours. The track and its screws aren’t included.');
  if (D.ok && s.mode !== 'vac' && s.grid.kind === 'insert') notes.push('The inserts aren’t included. Check the hole size on their package.');
  if (D.ok && s.mode === 'vac') notes.push('Surface it with your machine after you install it. That makes it flat and opens the MDF so air can pass through.');
  if (last && !cart.shipping.some((x) => x.id === 'ups')) notes.push('This is over UPS’s size limit, so it’s free pickup, or freight at a price we email you after you order.');
  $('sb-notes').innerHTML = notes.map((x) => `<li>${x}</li>`).join('');
  if (cart) $('sb-lead').textContent = cart.lead.text;
  if (touched) { try { sessionStorage.setItem(KEEP, JSON.stringify(s)); } catch { /* no storage */ } if (last) { step('sizes changed'); seen.priced(group, last.cart.lines.map((l) => l.item), false); } }
}

const untick = () => { $('sb-ok').checked = false; };
form.addEventListener('input', (e) => {
  const t = e.target; if (!t.matches('[data-num], [data-count], textarea, #sb-q, #sb-tn, #sb-tops')) return;
  touched = true;
  if (/^g[dsxye]$/.test(t.id)) s.mine = true;
  if (/^[wh]$/.test(t.id) && s.size) { s.size = ''; form.querySelectorAll('input[name=size]').forEach((x) => { x.checked = false; }); }
  if (t.id === 'gd' && s.grid.kind === 'insert' && s.grid.insert) { s.grid.insert = ''; $('gi').value = ''; }
  if (t.id !== 'sb-q') untick();
  update();
});
form.addEventListener('change', (e) => {
  const t = e.target; if (t.id === 'sb-ok') { $('sb-ok-err').textContent = ''; return; }
  touched = true; readForm();
  const keep = { unit: s.unit, sheet: s.sheet };
  if (t.name === 'mode') { s = { ...fresh(t.value), ...keep }; useSheet(s.sheet); group = seen.newGroup(); step(`${t.value} picked`); }
  else if (t.id === 'sb-machine') { takeMachine(t.value); useSheet(s.sheet); group = seen.newGroup(); if (t.value) step('machine picked'); }
  else if (t.name === 'size') { const x = SIZES[s.mode][t.value]; Object.assign(s, { size: t.value, w: x[1], h: x[2] }); if (s.mode === 'vac') s.vac.zones = x[1] * x[2] > 2000 ? 4 : x[1] * x[2] > 1000 ? 2 : 1; }
  else if (t.name === 'unit') { const { spots } = readSpots(s.bolt.text, read); s.unit = t.value; s.bolt.text = spots.map((p) => p.map((n) => show(n) || '0').join(', ')).join('\n'); if (s.lines > 0) s.lines = s.unit === 'mm' ? (s.lines > 3 ? 100 : 50) * MM : s.lines > 3 ? 4 : 2; }
  else if (t.name === 'bolt') { const was = s.bolt.how, m = byId.get(s.machine); s.bolt.how = t.value; if (t.value === 'maker') s.bolt = { ...s.bolt, through: m.mount.slot ? m.mount.slot[0] : m.mount.through, bore: m.mount.bore, deep: m.mount.deep }; else if (was === 'maker' && m && m.mount.slot) s.bolt = boltsOf(t.value); if (t.value === 'list' && !s.bolt.text && was !== 'none') { const at = was === 'maker' && m ? m.mount.at : boltRows(s, { ...s.bolt, ring: s.bolt.ring && s.bolt.nx > 2 && s.bolt.ny > 2 }); s.bolt.text = at.map((p) => p.map(show).join(', ')).join('\n'); } useSheet(s.sheet); }
  else if (t.name === 'grid') { s.grid = gridOf(t.value); s.mine = t.value !== 'none'; if (t.value === 'insert') s.grid.step = s.w * s.h > 700 ? 4 : s.w * s.h > 100 ? 2 : 1; }   // big boards start with fewer holes
  else if (t.id === 'gi') { s.grid.insert = t.value; const x = INSERTS.find((q) => q.id === t.value); if (x) s.grid.dia = x.dia; }
  else if (t.name === 'along') s.track.along = t.value;
  else if (t.id === 'tk') { s.track.kind = t.value; const x = TRACKS.find((q) => q.id === t.value); if (x) Object.assign(s.track, { w: x.w, deep: x.deep }); }
  else if (t.name === 'vstep') s.vac.step = +t.value;
  else if (t.name === 'zones') s.vac.zones = +t.value;
  else if (t.id === 'vp') { s.vac.pipe = t.value; const x = PIPES.find((q) => q.id === t.value); if (x) s.vac.port = x.dia; }
  else if (t.id === 'sb-gasket') s.vac.gasket = t.checked;
  else if (t.name === 'topt') s.vac.topT = t.value;
  else if (t.name === 'lines') s.lines = +t.value;
  else if (t.name === 'mat') useSheet(t.value);
  else if (!t.matches('#bnx, #bny, #bring')) return;   // a typed size: input already took it
  if (!/^(unit|mat|topt)$/.test(t.name)) untick();
  const at = t.name ? `input[name="${t.name}"]:checked` : `#${t.id}`;
  render(); update();
  const el = form.querySelector(at); if (el) el.focus({ preventScroll: true });
});
form.addEventListener('click', (e) => {
  const b = e.target.closest('button[data-for]'); if (!b) return;
  const x = $(b.dataset.for), lo = +b.dataset.lo, hi = +b.dataset.hi; x.value = Math.min(hi, Math.max(lo, (Math.floor(+x.value) || 0) + +b.dataset.q));
  touched = true; readForm(); if (b.dataset.for !== 'sb-q') { untick(); render(); } update();
});
$('sb-fit').addEventListener('click', () => { readForm(); useSheet($('sb-fit').dataset.to); touched = true; render(); update(); });
form.addEventListener('submit', (e) => e.preventDefault());
document.querySelectorAll('input[name=view]').forEach((r) => r.addEventListener('change', () => { view = r.value; update(); }));
let wide = innerWidth; addEventListener('resize', () => { if (innerWidth !== wide) { wide = innerWidth; if (view === 'board') update(); } });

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
  if (!$('sb-ok').checked) { $('sb-ok-err').textContent = 'Please check the size and holes, and tick this box first.'; $('sb-check').scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'center' }); $('sb-ok').focus({ preventScroll: true }); return; }
  let cart = [];
  try { cart = JSON.parse(localStorage.getItem(CART) || '[]'); if (!Array.isArray(cart)) cart = []; } catch { cart = []; }
  const { order } = last, btn = $('sb-add');
  if (cart.length + order.lines.length > 25) { $('sb-err').textContent = 'An online order holds up to 25 different parts. Check out what’s in your order first, or ask us for a quote.'; return; }
  btn.disabled = true; btn.firstChild.textContent = 'Adding… ';
  const up = order.text ? await upload(order.name, order.text) : {};
  btn.firstChild.textContent = 'Add to order ';
  if (up.error) { btn.disabled = false; $('sb-err').textContent = up.error; return; }
  const items = order.lines.map((l) => { const it = normalize(l.item).item; return it.kind === 'file' ? { ...it, fileId: up.id, preview: l.preview() } : it; });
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
$('sb-copy').addEventListener('click', async () => {
  const btn = $('sb-copy'), text = $('sb-text');
  try { await navigator.clipboard.writeText(text.textContent); btn.textContent = 'Copied'; }
  catch { const r = document.createRange(); r.selectNodeContents(text); const g = getSelection(); g.removeAllRanges(); g.addRange(r); btn.textContent = 'Selected: press copy'; }
  setTimeout(() => { btn.textContent = 'Copy the prompt'; }, 2400);
});

// The small price bar on phones, while the big price is off the screen.
if ('IntersectionObserver' in window) {
  let price = false, builder = false; const set = () => { $('sb-mini').hidden = price || !builder; };
  new IntersectionObserver(([x]) => { price = x.isIntersecting; set(); }).observe($('sb-price'));
  new IntersectionObserver(([x]) => { builder = x.isIntersecting; set(); }).observe($('build'));
}

render(); update();
// The price waits for the shop's current prices, stock, and measured sheet thicknesses. A slow or dropped connection gets three tries.
(async () => {
  let got = null;
  for (const ms of [5000, 10000, 15000]) { got = await fetchSettings(undefined, ms); if (got) break; await new Promise((r) => { setTimeout(r, 1000); }); }
  prices = got ? 'ok' : 'none';
  if (!sheets().includes(s.sheet)) s.sheet = sheets()[0] || s.sheet;
  if (!form.contains(document.activeElement)) render();
  update();
  if (got) document.querySelectorAll('[data-min]').forEach((el) => { el.textContent = '$' + SHOP.orderMinimum; });
})();
