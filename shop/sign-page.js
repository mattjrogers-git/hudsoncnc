// The custom sign designer (src/pages/sign-designer.html): reads the form, draws the sign, prices it with the price tool's own code, and puts
// it in the same order as custom-cut.html. The geometry is in sign.js, the lettering in letters.js, the font menu in sign-fonts.js.
// A font someone uploads is read in their browser and never sent anywhere: only the finished outlines go in the order.
import { MATERIALS, SHOP, priceCart, normalize, fetchSettings, shownFor, STOCK, stockState, fmtFrac, minimumNote } from './pricing.js';
import { LIMITS, DEPTHS, SHAPES, BORDERS, HOLES, SPACING, signMaterials, thicknesses, maxFor, design, orderLines, wordPath, inch } from './sign.js';
import { FONT_LIMIT, readFont, missing, lineOf } from './letters.js';
import { FONTS, fontUrl } from './sign-fonts.js';
import * as seen from './priced.js';

const $ = (id) => document.getElementById(id), form = $('sg-form');
const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const money = (n) => '$' + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const CART = 'hvcnc-cart-v2', KEEP = 'hvcnc-sign';
const counted = new Set();
const step = (name) => { if (counted.has(name)) return; counted.add(name); try { window.goatcounter.count({ path: `sign designer: ${name}`, title: name, event: true }); } catch { /* not loaded, or blocked */ } };

const STYLES = { carved: 'V-carved', raised: 'Raised' };
const TEXT = { s: 'Small', m: 'Medium', l: 'Large' }, SPACES = { tight: 'Tight', normal: 'Normal', wide: 'Wide', extra: 'Extra wide' };
const SCREWS = [[0.1875, '3/16″, for #8 screws'], [0.25, '1/4″, for 1/4″ bolts'], [0.3125, '5/16″']];
const line = (text = '', size = 'm') => ({ text, size, font: '' });
const START = { style: 'carved', lines: [line('The Millers', 'l'), line('Est. 2027', 's')], font: 'cinzel', align: 'center', space: 'normal', fill: 90, shape: 'rounded', w: 24, h: 12, r: 1, unit: 'in', border: 'line', holes: 'none', hole: 0.1875, depth: 0.125, sheet: 'baltic-birch/0.709', color: 'Black/White/Black', qty: 1 };
let s = structuredClone(START), touched = false, last = null, own = null, group = seen.newGroup();
const has = (list, id) => list.some((x) => x.id === id);
try {
  const was = JSON.parse(sessionStorage.getItem(KEEP) || 'null');
  if (was && STYLES[was.style] && has(SHAPES, was.shape) && has(BORDERS, was.border) && has(HOLES, was.holes) && Array.isArray(was.lines) && was.lines.length) {
    s = { ...s, ...was, lines: was.lines.slice(0, LIMITS.lines).map((l) => ({ text: String(l.text || '').slice(0, LIMITS.chars), size: TEXT[l.size] ? l.size : 'm', font: has(FONTS, l.font) ? l.font : '' })) };
    if (!has(FONTS, s.font)) s.font = START.font;   // a font of their own isn't kept, so it has to be picked again
    if (!MATERIALS[String(s.sheet).split('/')[0]]) s.sheet = START.sheet;
    touched = true;
  }
} catch { /* start fresh */ }
{ const q = new URLSearchParams(location.search); if (STYLES[q.get('style')]) s.style = q.get('style'); if (has(SHAPES, q.get('shape'))) s.shape = q.get('shape'); }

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
const times = (a, b) => `${s.unit === 'mm' ? Math.round(a * 254) / 10 : Math.round(a * 100) / 100} × ${size(b)}`;
const deep = (n) => (s.unit === 'mm' ? size(n) : fmtFrac(n));

// ---------- fonts ----------
const loaded = new Map();
const fontOf = (id) => id || s.font;
const nameOfFont = (id) => (id === 'own' ? (own ? own.name : 'Your font') : FONTS.find((f) => f.id === id).name);
function getFont(id) {
  if (id === 'own' && own) return Promise.resolve(own.font);
  if (!loaded.has(id)) loaded.set(id, fetch(fontUrl(id)).then((r) => { if (!r.ok) throw new Error('no font'); return r.arrayBuffer(); }).then((b) => readFont(b).font).catch((e) => { loaded.delete(id); throw e; }));
  return loaded.get(id);
}
// The typed lines as outlines, or what's wrong with them.
async function words() {
  const out = [];
  for (const l of s.lines) {
    const text = l.text.trim(); if (!text) continue;
    const id = fontOf(l.font); let font;
    try { font = await getFont(id); } catch { return { error: `The ${nameOfFont(id)} font didn’t load. Check your connection, or pick another font.` }; }
    const gone = missing(font, text);
    if (gone.length) return { error: `${nameOfFont(id)} has no ${gone.slice(0, 4).map((c) => `“${c}”`).join(', ')}. Pick another font, or take ${gone.length > 1 ? 'those characters' : 'that character'} out.` };
    try { const made = lineOf(font, text, SPACING[s.space]); if (made && made.loops) out.push({ line: made, text, size: l.size }); }
    catch (e) { return { error: e.plain ? e.message : `We couldn’t draw “${text}” in this font. Try another one.` }; }
  }
  return { lines: out };
}

// ---------- the form ----------
const radios = (name, list, now) => list.map(([v, l]) => `<label><input type="radio" name="${name}" value="${v}"${String(v) === String(now) ? ' checked' : ''}><span>${l}</span></label>`).join('');
// data-is keeps the exact size behind what's shown, so switching units never changes a size.
const field = (id, label, n, hint = '') => `<label class="fld"><span>${label}</span><div class="in"><input id="${id}" data-num data-is="${n > 0 ? n : ''}" data-as="${show(n)}" inputmode="decimal" autocomplete="off" value="${show(n)}"${hint ? ` placeholder="${esc(hint)}"` : ''}><em>${s.unit === 'mm' ? 'mm' : 'in'}</em></div></label>`;
const options = (list, now) => list.map(([v, l]) => `<option value="${esc(v)}"${String(v) === String(now) ? ' selected' : ''}>${esc(l)}</option>`).join('');
const fontList = () => [...(own ? [['own', own.name]] : []), ...FONTS.map((f) => [f.id, f.name])];
const mats = () => signMaterials(MATERIALS, shownFor('signs'));
const split = (k = s.sheet) => k.split('/');
const matName = (k) => MATERIALS[k].short || MATERIALS[k].name;
const thickName = (k, t) => MATERIALS[k].thicknesses[t].label.replace(/ \(.*$/, '');
const sheetName = (sheet) => { const [m, t] = split(sheet); return `${thickName(m, t)} ${matName(m)}`; };
const depths = (style = s.style, sheet = s.sheet) => { const [m, t] = split(sheet), max = maxFor(MATERIALS[m], t, style).depth; return DEPTHS.filter((d) => d <= max + 1e-6); };
const depthFor = (style, sheet) => { const list = depths(style, sheet); return list.filter((d) => d <= s.depth + 1e-6).pop() || list[0]; };
const PICS = {
  carved: '<svg viewBox="0 0 120 34" aria-hidden="true"><path d="M0 6H26L38 24L50 6H70L82 24L94 6H120V34H0Z" fill="currentColor"/></svg>',
  raised: '<svg viewBox="0 0 120 34" aria-hidden="true"><path d="M0 6H10V20H30V6H50V20H70V6H90V20H110V6H120V34H0Z" fill="currentColor"/></svg>',
};
const SHAPE_PICS = {
  rect: '<rect x="3" y="8" width="42" height="20"/>', square: '<rect x="12" y="6" width="24" height="24"/>', rounded: '<rect x="3" y="8" width="42" height="20" rx="5"/>', circle: '<circle cx="24" cy="18" r="13"/>', oval: '<ellipse cx="24" cy="18" rx="21" ry="12"/>',
  arch: '<path d="M4 30V16C10 3 38 3 44 16V30Z"/>', plaque: '<path d="M8 7H40A5 5 0 0 0 45 12V24A5 5 0 0 0 40 29H8A5 5 0 0 0 3 24V12A5 5 0 0 0 8 7Z"/>',
};
const picSvg = (id) => `<svg viewBox="0 0 48 36" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2">${SHAPE_PICS[id]}</svg>`;

function renderLines() {
  $('sg-lines').innerHTML = s.lines.map((l, i) => `<div class="sg-line"><label class="fld"><span>${s.lines.length > 1 ? `Line ${i + 1}` : 'Your words'}</span><input id="lt${i}" data-line="${i}" maxlength="${LIMITS.chars}" autocomplete="off" spellcheck="true" value="${esc(l.text)}"></label>
    <div class="sg-line2"><label class="fld sb-pick"><span>Size</span><select data-size="${i}" id="ls${i}">${options(Object.entries(TEXT), l.size)}</select></label><label class="fld sb-pick"><span>Font</span><select data-font="${i}" id="lf${i}">${options([['', `Main font`], ...fontList()], l.font)}</select></label>${s.lines.length > 1 ? `<button type="button" class="sg-x" data-drop="${i}" aria-label="Remove line ${i + 1}">×</button>` : ''}</div></div>`).join('');
  $('sg-more').hidden = s.lines.length >= LIMITS.lines;
}
function renderFonts() {
  const tile = (f) => `<label class="sg-font"><input type="radio" name="font" value="${f.id}"${f.id === s.font ? ' checked' : ''}><span><svg viewBox="${f.box}" role="img" aria-label="${esc(f.name)}" preserveAspectRatio="xMidYMid meet"><path d="${f.art}" fill="currentColor"/></svg></span></label>`;
  $('sg-fonts').innerHTML = (own ? `<div class="sg-kind"><span>Your font</span><div class="sg-tiles">${tile({ id: 'own', name: own.name, box: own.box, art: own.art })}</div></div>` : '')
    + [...new Set(FONTS.map((f) => f.kind))].map((k) => `<div class="sg-kind"><span>${k}</span><div class="sg-tiles">${FONTS.filter((f) => f.kind === k).map(tile).join('')}</div></div>`).join('');
}
function render() {
  const [mk, t] = split(), mat = MATERIALS[mk], one = SHAPES.find((x) => x.id === s.shape).one, sel = MATERIALS[mk] ? mk : mats()[0];
  $('sg-style').innerHTML = Object.keys(STYLES).map((k) => `<label class="sb-m"><input type="radio" name="style" value="${k}"${k === s.style ? ' checked' : ''}><i class="sg-cut">${PICS[k]}</i><b>${STYLES[k]}</b><small>${k === 'carved' ? 'Letters cut down into the face.' : 'Background cut away, so the letters stand up.'}</small><small class="sg-diff" data-diff="${k}"></small></label>`).join('');
  $('sg-align').innerHTML = radios('align', [['left', 'Left'], ['center', 'Center'], ['right', 'Right']], s.align);
  $('sg-space').innerHTML = radios('space', Object.entries(SPACES), s.space);
  $('sg-fill').value = s.fill;
  $('sg-shape').innerHTML = SHAPES.map((x) => `<label class="sg-shape"><input type="radio" name="shape" value="${x.id}"${x.id === s.shape ? ' checked' : ''}><span>${picSvg(x.id)}<b>${x.name}</b></span></label>`).join('');
  $('sg-size').innerHTML = (one ? field('w', s.shape === 'circle' ? 'Across' : 'Each side', s.w) : field('w', 'Width', s.w) + field('h', 'Height', s.h)) + (s.shape === 'rounded' ? field('r', 'Corner radius', s.r) : '');
  $('sg-unit').innerHTML = radios('unit', [['in', 'Inches'], ['mm', 'Millimeters']], s.unit);
  $('sg-border').innerHTML = radios('border', BORDERS.map((x) => [x.id, x.name]), s.border);
  $('sg-holes').innerHTML = radios('holes', HOLES.map((x) => [x.id, x.name]), s.holes);
  $('sg-hole').innerHTML = s.holes === 'none' ? '' : `<label class="fld sb-pick"><span>Hole size</span><select id="sg-dia">${options(SCREWS, s.hole)}</select></label>`;
  $('sg-mat').innerHTML = mats().map((k) => { const m = MATERIALS[k], c = k === 'colorcore' ? hues(s.color) : m.tones; return `<label class="sb-m"><input type="radio" name="mat" value="${k}"${k === sel ? ' checked' : ''}><i style="background:linear-gradient(135deg, ${k === 'colorcore' ? `${c[0]} 50%, ${c[1]} 50%` : `${c[0]}, ${c[1]}`})"></i><b>${k === 'colorcore' ? 'Two-color plastic' : matName(k)}</b><small>${ABOUT[k]}</small></label>`; }).join('');
  $('sg-thick').innerHTML = mat ? radios('thick', thicknesses(mat).map((x) => [x, thickName(mk, x)]), t) : '';
  $('sg-color-row').hidden = mk !== 'colorcore';
  if (mk === 'colorcore') $('sg-color').innerHTML = mat.colors.map((c) => { const [a, b] = hues(c), [x, y] = c.split('/'); return `<label class="sg-hue"><input type="radio" name="color" value="${c}"${c === s.color ? ' checked' : ''}><span><i style="background:linear-gradient(135deg, ${a} 50%, ${b} 50%)"></i>${s.style === 'raised' ? `${x} letters on ${y.toLowerCase()}` : `${y} letters on ${x.toLowerCase()}`}</span></label>`; }).join('');
  $('sg-depth').innerHTML = radios('depth', depths().map((d) => [d, deep(d)]), s.depth);
  $('sg-q').value = s.qty;
}
const ABOUT = { 'baltic-birch': 'Pale plywood with a smooth face. For indoors.', 'solid-maple': 'Hard, light wood with a fine grain. For indoors.', mdf: 'Smooth and good for painting. For indoors.', pvc: 'White, won’t rot, and takes paint. Works outdoors.', colorcore: 'Letters and background in different colors. Works outdoors and never needs paint.' };
const HUE = { Black: '#1d1f21', White: '#f5f5f2', Blue: '#1d4f9e', Red: '#bf2529', Green: '#1f6b45', Brown: '#573823', Tan: '#cbb088', Yellow: '#f3c62b' };
const hues = (c) => c.split('/').slice(0, 2).map((x) => HUE[x] || '#888');
const whole = (id, lo, hi, was) => { const n = Math.floor(+$(id).value); return n >= lo ? Math.min(hi, n) : $(id).value.trim() === '' ? lo : was; };
function readForm() {
  const val = (id, was) => { const x = $(id); return !x ? was : x.dataset.is && x.value === x.dataset.as ? +x.dataset.is : read(x.value); };
  Object.assign(s, { w: val('w', s.w), h: val('h', s.h), r: val('r', s.r), qty: whole('sg-q', 1, 100, s.qty), fill: +$('sg-fill').value || 90 });
  form.querySelectorAll('[data-line]').forEach((x) => { s.lines[x.dataset.line].text = x.value; });
}
// Plastic is sold in blanks a foot apart, less half an inch: a size just over one, or right on the foot, comes down to fit.
const trim = (n) => { const x = Math.ceil(n / 12 - 1e-9) * 12; const y = x - 12; return n > y - 0.5 + 1e-6 && n <= y + 1e-6 ? y - 0.5 : Math.abs(n / 12 - Math.round(n / 12)) < 1e-6 ? n - 0.5 : n; };
let cutDown = null;   // the size before it was brought down to fit a blank, so another material can have it back
function fitBlank() {
  const was = [s.w, s.h], now = [trim(s.w), SHAPES.find((x) => x.id === s.shape).one ? trim(s.w) : trim(s.h)];
  if (now[0] === was[0] && now[1] === was[1]) return; cutDown = { was, now }; [s.w, s.h] = now;
}
function useSheet(sheet) { const [m, t] = split(sheet), list = thicknesses(MATERIALS[m]); s.sheet = `${m}/${list.includes(t) ? t : list.find((x) => +x >= 0.5) || list[0]}`; s.depth = depthFor(s.style, s.sheet); if (m === 'colorcore' && !MATERIALS[m].colors.includes(s.color)) s.color = MATERIALS[m].colors[0]; }
function takeShape(id) {
  const one = (x) => SHAPES.find((q) => q.id === x).one;
  if (one(id) && !one(s.shape)) { s.was = [s.w, s.h]; s.w = Math.max(s.h, 12); } else if (!one(id) && one(s.shape)) [s.w, s.h] = s.was || [s.w * 1.6, s.w];   // a square or a circle has one size
  s.shape = id;
}

// ---------- the sign and its price ----------
function work(lines, over = {}) {
  const q = { ...s, ...over }, [material, thickness] = split(q.sheet), max = maxFor(MATERIALS[material], thickness, q.style), depth = over.sheet || over.style ? depthFor(q.style, q.sheet) : q.depth;
  const D = design({ shape: q.shape, w: q.w, h: q.h, r: q.r, style: q.style, depth, border: q.border, holes: q.holes, holeSize: q.hole, align: q.align, fill: q.fill / 100, lines, max, say: size });
  if (!D.ok) return { D, errors: D.errors };
  const order = orderLines(D, { material, thickness, qty: q.qty, ...(material === 'colorcore' ? { color: q.color } : {}) }), cart = priceCart(order.lines.map((l) => l.item));
  const errors = cart.errors.length ? cart.errors.map((x) => x.replace(/^Part \d+: /, '')) : order.lines.some((l) => STOCK.mode === 'block' && stockState(normalize(l.item).item) === 'out') ? ['This material is out of stock right now. Pick another one, or ask us.'] : [];
  return { D, order, cart, errors };
}
const own$ = (cart) => cart.subtotal - cart.minimumCharge;   // the sign itself, without the order minimum

// ---------- the picture ----------
const LOOK = { 'baltic-birch': ['#f0debd', '#8f6537', '#cda872', '#cdb084'], 'solid-maple': ['#f2e2c6', '#9b7347', '#d6b889', '#dcc198'], mdf: ['#cba97e', '#7d5733', '#a88055', ''], pvc: ['#fbfbfa', '#bcc3c8', '#dfe3e6', ''] };   // face, V floor, background floor, grain
function drawSign(D) {
  const [mk] = split(), c = LOOK[mk] || [hues(s.color)[0], hues(s.color)[1], hues(s.color)[1], ''], room = $('sg-stage').getBoundingClientRect(), { w, h } = D, L = 36, B = 28, P = 12;
  const k = Math.max(0.5, Math.min(((room.width || 340) - L - P) / w, ((room.height || 300) - B - P) / h)), W = w * k, H = h * k, floor = D.raised ? c[2] : c[1], n = (x) => x.toFixed(2);
  const cut = [...(D.back ? [D.back.d()] : []), ...D.rings.flatMap(([a, b]) => [a.d(), b.d()]), ...D.words.flatMap((o) => wordPath(o))].join('');
  const out = `M-9-9H${w + 9}V${h + 9}H-9Z`, lift = Math.max(0.035, Math.min(0.12, D.depth * 0.6)), dark = mk === 'colorcore' && /^#(1|5)/.test(floor);
  let grain = '';
  if (c[3]) for (let y = 0.15, i = 0; y < h; i++) { const a = Math.sin(i * 2.3) * 0.14, b = Math.cos(i * 1.7) * 0.18; grain += `M0 ${n(y)}C${n(w * 0.3)} ${n(y + a)} ${n(w * 0.6)} ${n(y - b)} ${n(w)} ${n(y + a / 2)}`; y += 0.16 + 0.17 * Math.abs(Math.sin(i * 12.9)); }
  const holes = D.holes.map(([x, y]) => `<circle cx="${n(x)}" cy="${n(y)}" r="${n(D.dia / 2)}" fill="#f7f8f6" stroke="#2b2f33" stroke-width="${n(1 / k)}"/>`).join('');
  return `<svg viewBox="${-L} ${-P} ${n(W + L + P)} ${n(H + B + P)}" role="img" aria-label="Your sign from the front, ${size(w)} wide and ${size(h)} high: ${esc(s.lines.map((l) => l.text.trim()).filter(Boolean).join(', '))}">
<defs><clipPath id="sgc-edge"><path d="${D.edge.d()}"/></clipPath><clipPath id="sgc-cut"><path clip-rule="evenodd" d="${cut}"/></clipPath><filter id="sg-drop" x="-10%" y="-10%" width="120%" height="130%"><feDropShadow dx="0" dy="${n(4 / k)}" stdDeviation="${n(5 / k)}" flood-color="#0f1316" flood-opacity=".22"/></filter></defs>
<g transform="scale(${k.toFixed(4)})"><path d="${D.edge.d()}" fill="${c[0]}" filter="url(#sg-drop)"/>
<g clip-path="url(#sgc-edge)">${grain ? `<path d="${grain}" fill="none" stroke="${c[3]}" stroke-width=".03" opacity=".55"/>` : ''}
<path d="${cut}" fill="${floor}" fill-rule="evenodd"/><g clip-path="url(#sgc-cut)"><path d="${out}${cut}" fill-rule="evenodd" transform="translate(${n(lift)} ${n(lift)})" fill="#000" opacity="${dark ? 0.5 : D.raised ? 0.34 : 0.4}"/><path d="${out}${cut}" fill-rule="evenodd" transform="translate(${n(-lift * 0.6)} ${n(-lift * 0.6)})" fill="#fff" opacity="${D.raised ? 0.3 : 0.24}"/></g></g>
<path d="${D.edge.d()}" fill="none" stroke="#3c342a" stroke-opacity=".55" stroke-width="${n(1 / k)}"/>${holes}</g>
<g font-size="15" fill="#0f1316"><text x="${n(W / 2)}" y="${n(H + 21)}" text-anchor="middle">${size(w)}</text><text transform="translate(-13 ${n(H / 2)}) rotate(-90)" text-anchor="middle">${size(h)}</text></g></svg>`;
}

const inOrder = () => { try { const c = JSON.parse(localStorage.getItem(CART) || '[]'); return Array.isArray(c) ? c : []; } catch { return []; } };
// ---------- everything that follows from the form ----------
let prices = 'wait';   // no price shows until the shop's current ones are in: 'wait', then 'ok', or 'none' if they can't be loaded
let turn = 0, timer = 0, busy = false, rival = 0;
function soon(ms = 220) { clearTimeout(timer); last = null; $('sg-add').disabled = true; timer = setTimeout(update, ms); }   // nothing old can go in the order while the drawing catches up
async function update() {
  clearTimeout(timer); readForm();
  const mine = ++turn; busy = true; last = null; $('sg-add').disabled = true;
  const typed = await words();
  if (mine !== turn) return;   // something changed while a font was loading
  busy = false;
  const now = typed.error ? { D: { ok: false, warnings: [] }, errors: [typed.error] } : work(typed.lines), { D, order, cart } = now, errors = now.errors, ok = D.ok && !errors.length;
  last = ok && prices === 'ok' ? { D, order, cart } : null;
  const held = ok && !last, wait = held && prices === 'wait';   // the sign is fine, but its price isn't here yet
  const pic = D.edge && (D.words.length || D.ok) && D.words.every((o) => o.k > 0);
  if (pic) $('sg-stage').innerHTML = drawSign(D);
  $('sg-stage').classList.toggle('stale', !ok);
  $('sg-err').textContent = errors[0] || '';
  // What would make it work: V-carving when the strokes are too thin to stand up, or another sheet.
  let swap = null;
  if (!ok && !typed.error && typed.lines.length) {
    const good = (over) => !work(typed.lines, over).errors.length;
    if (s.style === 'raised' && good({ style: 'carved' })) swap = [{ style: 'carved' }, 'Switch to V-carved'];
    else { const to = mats().sort((a, b) => (b === split()[0]) - (a === split()[0])).flatMap((m) => thicknesses(MATERIALS[m]).sort((a, b) => Math.abs(a - 0.709) - Math.abs(b - 0.709)).map((t) => `${m}/${t}`)).filter((k) => k !== s.sheet).find((k) => good({ sheet: k })); if (to) swap = [{ sheet: to }, `Switch to ${sheetName(to)}`]; }
  }
  $('sg-fit').hidden = !swap; if (swap) { $('sg-fit').textContent = swap[1]; $('sg-fit').onclick = () => { readForm(); if (swap[0].style) { s.style = swap[0].style; s.depth = depthFor(s.style, s.sheet); } else useSheet(swap[0].sheet); touched = true; render(); update(); }; }
  $('sg-ask').hidden = ok || !!swap;
  $('sg-mini-go').textContent = last || held ? 'See price and order' : 'See what to fix'; $('sg-mini').classList.toggle('bad', !last);
  $('sg-price').classList.toggle('empty', !last);
  // The minimum counts this sign together with what's already in the order; when that's over it, the sign shows its own price.
  const had = inOrder(), low = last ? minimumNote(priceCart([...had, ...order.lines.map((l) => l.item)])) : null, total = last ? (low && !had.length ? cart.subtotal : cart.subtotal - (had.length ? cart.minimumCharge : 0)) : 0;
  $('sg-min').hidden = !low; if (low) { $('sg-min').querySelector('b').textContent = low.head; $('sg-min').querySelector('span').textContent = low.body; }
  $('sg-total').textContent = last ? money(total) : '–'; $('sg-mini-total').textContent = last ? money(total) : wait ? 'Loading price…' : held ? 'No price yet' : 'Needs a fix';
  $('sg-sub').textContent = last ? `${s.qty > 1 ? `${s.qty} signs, ${money(total / s.qty)} each` : 'One sign'}. Before tax and shipping.` : wait ? 'Loading the current price…' : held ? 'We can’t load our prices right now. Refresh the page to try again, or call 845‑384‑2994.' : 'Fix the note below to see a price.';
  $('sg-add').disabled = !last;
  // What the other style costs for this same sign.
  // Worked out a moment later, so typing stays quick on a phone.
  clearTimeout(rival); form.querySelectorAll('[data-diff]').forEach((el) => { if (!last || el.dataset.diff === s.style) el.textContent = ''; });
  if (last) rival = setTimeout(() => {
    const other = s.style === 'carved' ? 'raised' : 'carved', there = work(typed.lines, { style: other }), el = form.querySelector(`[data-diff="${other}"]`); if (!el) return;
    if (there.errors.length) el.textContent = /too thin/.test(there.errors[0]) ? 'These letters are too thin for it' : '';
    else { const d = own$(there.cart) - own$(cart); el.textContent = `${d < 0 ? '−' : '+'}${money(Math.abs(d))}${s.qty > 1 ? ' for all of them' : ''}`; }
  }, 250);
  if (D.ok) {
    const tall = D.words.map((o) => o.tall), a = Math.min(...tall), b = Math.max(...tall);
    $('sg-facts').innerHTML = [['Letters', b - a < 0.02 ? `${size(b)} tall` : `${size(b)} tall, smallest ${size(a)}`], ['Material', esc(sheetName(s.sheet))], [D.raised ? 'Background cut' : 'Deepest carving', deep(D.depth)], ['Weight', cart ? `${Math.max(1, Math.round(cart.weightLb))} lb` : '–']].map(([x, y]) => `<div><dt>${x}</dt><dd>${y}</dd></div>`).join('');
  }
  else $('sg-facts').querySelectorAll('dd').forEach((el) => { el.textContent = '–'; });
  const [mk] = split(), notes = [];
  if (D.ok) {
    notes.push(...D.warnings.map(esc));
    if (D.raised && mk === 'baltic-birch') notes.push('The background shows the next layers of the plywood, so its color and grain change a little across the sign.');
    if (mk === 'mdf' || mk === 'pvc') notes.push(`${mk === 'mdf' ? 'MDF' : 'PVC'} is one color all the way through, so the letters show by their shadows until you paint them. It comes unpainted.`);
    else if (mk !== 'colorcore') notes.push('It comes as bare wood, ready for your stain, paint, or clear coat.');
    if (mk === 'colorcore' && cutDown && cutDown.now[0] === s.w && cutDown.now[1] === s.h) notes.unshift(`We took a little off your ${times(cutDown.was[0], cutDown.was[1])} so it fits a smaller, cheaper sheet of plastic. Type the size again if you need it exact.`);
    if (last && mk === 'colorcore') {   // plastic is sold in blanks: half an inch less often fits the next one down
      const one = SHAPES.find((x) => x.id === s.shape).one, w = trim(s.w), h = one ? w : trim(s.h);
      if (w !== s.w || h !== D.h) { const less = work(typed.lines, { w, h }); if (!less.errors.length) { const d = own$(cart) - own$(less.cart); if (d > 1) notes.unshift(`At ${times(w, h)} it fits a smaller sheet and costs ${money(d)} less. <button type="button" class="sg-trim" data-w="${w}" data-h="${h}">Make it that size</button>`); } }
    }
    if (last && !cart.shipping.some((x) => x.id === 'ups')) notes.push('This is over UPS’s size limit, so it’s free pickup, or freight at a price we email you after you order.');
  }
  $('sg-notes').innerHTML = notes.map((x) => `<li>${x}</li>`).join('');
  if (cart) $('sg-lead').textContent = cart.lead.text;
  if (touched) { try { sessionStorage.setItem(KEEP, JSON.stringify(s)); } catch { /* no storage */ } if (last) { step('sign changed'); seen.priced(group, last.cart.lines.map((l) => l.item), false); } }
}

const untick = () => { $('sg-ok').checked = false; };
form.addEventListener('input', (e) => {
  const t = e.target; if (!t.matches('[data-num], [data-line], #sg-q, #sg-fill')) return;
  touched = true; if (t.id !== 'sg-q') untick();
  readForm(); soon(t.id === 'sg-fill' ? 60 : 220);
});
form.addEventListener('change', (e) => {
  const t = e.target; if (t.id === 'sg-ok') { $('sg-ok-err').textContent = ''; return; }
  if (t.id === 'sg-own') return takeFont(t);
  if (t.matches('[data-num], [data-line], #sg-q, #sg-fill')) return;   // input already took it
  touched = true; readForm(); untick();
  if (t.dataset.size) s.lines[t.dataset.size].size = t.value;
  else if (t.dataset.font) { s.lines[t.dataset.font].font = t.value; step('second font'); }
  else if (t.name === 'font') { s.font = t.value; step('font picked'); }
  else if (t.name === 'style') { s.style = t.value; s.depth = depthFor(s.style, s.sheet); step(`${t.value} picked`); }
  else if (t.name === 'shape') takeShape(t.value);
  else if (t.name === 'mat') { useSheet(`${t.value}/${split()[1]}`); if (t.value === 'colorcore') fitBlank(); else { if (cutDown && cutDown.now[0] === s.w && cutDown.now[1] === s.h) [s.w, s.h] = cutDown.was; cutDown = null; } step(`${t.value} picked`); }
  else if (t.name === 'thick') useSheet(`${split()[0]}/${t.value}`);
  else if (t.name === 'depth') s.depth = +t.value;
  else if (t.id === 'sg-dia') s.hole = +t.value;
  else if (/^(align|space|unit|border|holes|color)$/.test(t.name)) s[t.name] = t.value;
  else return;
  const at = t.name ? `input[name="${t.name}"][value="${t.value}"]` : `#${t.id}`;
  if (t.name !== 'font' && !t.dataset.size && !t.dataset.font) render();
  update();
  const el = form.querySelector(at); if (el && document.activeElement !== el) el.focus({ preventScroll: true });
});
form.addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.for) { const x = $(b.dataset.for); x.value = Math.min(+b.dataset.hi, Math.max(+b.dataset.lo, (Math.floor(+x.value) || 0) + +b.dataset.q)); touched = true; update(); }
  else if (b.dataset.drop) { readForm(); s.lines.splice(+b.dataset.drop, 1); touched = true; untick(); renderLines(); $('lt0').focus({ preventScroll: true }); update(); }
  else if (b.id === 'sg-more') { readForm(); s.lines.push(line()); touched = true; renderLines(); $(`lt${s.lines.length - 1}`).focus(); }
});
$('sg-notes').addEventListener('click', (e) => { const b = e.target.closest('[data-w]'); if (!b) return; readForm(); s.w = +b.dataset.w; s.h = +b.dataset.h; touched = true; untick(); render(); update(); });

// ---------- a font of their own ----------
async function takeFont(input) {
  const file = input.files[0]; input.value = ''; if (!file) return;
  const err = $('sg-font-err'); err.textContent = '';
  try {
    if (file.size > FONT_LIMIT) throw Object.assign(new Error('That file is over 6 MB, which is bigger than a normal font. Pick one style of the font, saved as TTF or OTF.'), { plain: true });
    const got = readFont(await file.arrayBuffer());
    // Its own name, drawn in it. A font of symbols can't write its name, so it shows a few of what it has.
    const name = (got.name || file.name.replace(/\.[^.]+$/, '')).slice(0, 40), path = got.font.getPath(missing(got.font, name).length ? 'Aa' : name, 0, 0, 100, { kerning: true }), q = path.getBoundingBox();
    own = { font: got.font, name, art: path.toPathData(0), box: [q.x1 - 2, q.y1 - 2, q.x2 - q.x1 + 4, q.y2 - q.y1 + 4].map((n) => (Number.isFinite(n) ? Math.round(n) : 0)).join(' ') };
    readForm(); s.font = 'own'; touched = true; untick(); step('own font'); renderFonts(); renderLines(); update();
    form.querySelector('input[name=font][value=own]').focus({ preventScroll: true });
  } catch (e) { err.textContent = e.plain ? e.message : 'We couldn’t read that font. Try a TTF or OTF file of it.'; }
}

form.addEventListener('submit', (e) => e.preventDefault());
let wide = innerWidth; addEventListener('resize', () => { if (innerWidth !== wide) { wide = innerWidth; if (!busy) update(); } });

// ---------- into the order ----------
async function upload(name, text) {
  try {
    const res = await fetch('api/upload', { method: 'POST', headers: { 'x-file-name': encodeURIComponent(name), 'content-type': 'application/octet-stream' }, body: text });
    const out = await res.json().catch(() => ({}));
    if (res.ok && out.id) return { id: out.id };
    if (out.error && res.status !== 503) return { error: out.error };
  } catch { /* no answer */ }
  return { error: 'The order page isn’t answering. Please try again in a minute, or send us your words and size for a quote.' };
}
$('sg-add').addEventListener('click', async () => {
  if (!last) return;
  if (!$('sg-ok').checked) { $('sg-ok-err').textContent = 'Please check the words, size, and material, and tick this box first.'; $('sg-check').scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'center' }); $('sg-ok').focus({ preventScroll: true }); return; }
  let cart = inOrder();
  const { order } = last, btn = $('sg-add');
  if (cart.length + order.lines.length > 25) { $('sg-err').textContent = 'An online order holds up to 25 different parts. Check out what’s in your order first, or ask us for a quote.'; return; }
  btn.disabled = true; btn.firstChild.textContent = 'Adding… ';
  const up = await upload(order.name, order.text);
  btn.firstChild.textContent = 'Add to order ';
  if (up.error) { btn.disabled = false; $('sg-err').textContent = up.error; return; }
  const items = order.lines.map((l) => ({ ...normalize(l.item).item, fileId: up.id, preview: l.preview() }));
  cart = inOrder();
  try { localStorage.setItem(CART, JSON.stringify([...cart, ...items])); } catch { btn.disabled = false; $('sg-err').textContent = 'Your browser wouldn’t save the order. Turn off private browsing and try again.'; return; }
  step('added to order'); seen.added(group, items);
  location.href = 'custom-cut.html#cart';
});

// The small price bar on phones, while the big price is off the screen.
if ('IntersectionObserver' in window) {
  let price = false, builder = false; const set = () => { $('sg-mini').hidden = price || !builder; };
  new IntersectionObserver(([x]) => { price = x.isIntersecting; set(); }).observe($('sg-price'));
  new IntersectionObserver(([x]) => { builder = x.isIntersecting; set(); }).observe($('build'));
}

renderFonts(); renderLines(); render(); update();
// The price waits for the shop's current prices, stock, and measured sheet thicknesses. A slow or dropped connection gets three tries.
(async () => {
  let got = null;
  for (const ms of [5000, 10000, 15000]) { got = await fetchSettings(undefined, ms); if (got) break; await new Promise((r) => { setTimeout(r, 1000); }); }
  prices = got ? 'ok' : 'none';
  readForm();
  const [m, t] = split(); if (!mats().includes(m)) useSheet(`${mats()[0]}/`); else if (!thicknesses(MATERIALS[m]).includes(t)) useSheet(s.sheet);
  if (!form.contains(document.activeElement)) render();
  update();
  if (got) document.querySelectorAll('[data-min]').forEach((el) => { el.textContent = '$' + SHOP.orderMinimum; });
})();
