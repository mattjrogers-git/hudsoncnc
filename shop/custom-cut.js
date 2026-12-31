// Custom Cut page: reads an uploaded drawing (or builds a simple shape), draws it to scale,
// prices it live from pricing.js, and keeps the order in this browser until checkout.
import { SHOP, RUSH, RUSH_PROMISE, rushDay, SHIPPING, MATERIALS, EDGES, profilesFor, profileOf, profileName, profileCutout, profileLength, SHAPES, HOLE_LAYOUTS, HOLE_SIZES, LASER, LASER_BACK, laserPaused, startMachine, minCorner, ROUTER, POCKET, SIDES, INSET_SHAPES, autoInset, VCARVE, maxVcarve, actualThickness, vDepth, bevelOf, holeSpots, shapePoints, normalize, priceItem, priceCart, perimeter, fmtIn, fmtFrac, fmtBit, fmtRadius, maxSize, sizeText, setupWords, minimumNote, maxPocket, fetchSettings, needsDrawing, needsSetup, routerPlan, pocketBit, maxBreak, activeSale, SIGN, blankDims, blankUsable, blankSqFt, blankFor, shown as offered, shownThicknesses, stockState, wideInStock, thicknessOut, STOCK } from './pricing.js';
// Reads "3/16", "1 1/2", "2", or "0.25" as inches.
function inches(v) {
  const t = String(v || '').trim().replace(/["″]|in(ch(es)?)?$/i, '').trim();
  let m = t.match(/^(\d+)\s+(\d+)\/(\d+)$/); if (m) return +m[1] + m[2] / m[3];
  m = t.match(/^(\d+)\/(\d+)$/); if (m) return m[1] / m[2];
  return parseFloat(t);
}
import { parseDrawing, measure, splitParts, piecesOf, partOps, withCarve, previewPath, previewParts, UNIT_CHOICES, autoUnitsLabel } from './drawing.js';
import { parseRequest } from './describe.js';
import { READY } from './ready.js';
import { TERMS } from './terms.js';
import { CODE, isCode, codeOff } from './codes.js';
import { REASONS, ON_FILE, SELLER, CERT } from './exempt.js';
import * as seen from './priced.js';
import { fitCheck, fitWords } from './fit-check.js';
import { partView } from './part-view.js';

// Prices changed on the shop's admin page (sheet costs, sales, and the rest). The server checks out with the same
// numbers. If they can't be loaded, the page prices from the defaults in pricing.js and checkout still re-prices.
const SETTINGS = await fetchSettings();
// Live shipping prices (worker/shiprate.js): on when the server says EasyPost is set up. Otherwise the flat box prices.
const LIVE = !!(SETTINGS && SETTINGS.liveShipping);

const $ = (id) => document.getElementById(id);
const saleDate = (d) => new Date(d + 'T12:00:00').toLocaleDateString('en-US', { month: 'long', day: 'numeric' });
const money = (n) => '$' + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
const KEY = 'hvcnc-cart-v2';

const state = { mode: 'file', material: 'baltic-birch', thickness: '0.25', process: 'router', shape: 'rect', file: null };
// Start on a material that's offered (one can be hidden on the admin page).
if (!offered(MATERIALS[state.material])) state.material = Object.keys(MATERIALS).find((k) => offered(MATERIALS[k]));
const FRAC = { 0.0625: '1/16″', 0.125: '1/8″', 0.1875: '3/16″', 0.25: '1/4″', 0.375: '3/8″', 0.5: '1/2″' };
const frac = (n) => FRAC[n] || fmtIn(n);
let cart = [], laserDropped = 0;
try { const kept = JSON.parse(localStorage.getItem(KEY) || '[]'); laserDropped = laserPaused() ? kept.filter((x) => x && x.process === 'laser').length : 0; cart = kept.filter((x) => { const n = normalize(x); return n.ok && !(STOCK.mode === 'block' && stockState(n.item) === 'out'); }); } catch { cart = []; }
// Pickup or shipping is remembered with the cart, so coming back doesn't reset it.
const WAY_KEY = 'hvcnc-way';
let way = 'pickup', wayUsed = 'pickup';
try { way = localStorage.getItem(WAY_KEY) || 'pickup'; } catch {}
// Standard or rush. Kept only for this tab, so nobody comes back days later to a rush charge they forgot about.
const RUSH_KEY = 'hvcnc-rush';
let rush = false;
try { rush = !!$('speed') && sessionStorage.getItem(RUSH_KEY) === '1'; } catch {}
// The customer's ZIP for live shipping prices, kept with the cart too. shipQ is the last price asked for:
// key = what it was priced on (box, packed weight, ZIP), so a changed cart or ZIP asks again.
const ZIP_KEY = 'hvcnc-zip';
let zip = '';
try { zip = (localStorage.getItem(ZIP_KEY) || '').replace(/\D/g, '').slice(0, 5); } catch {}
// The second-order code (codes.js), once the server has said this email can use it: { code, email }, kept for this tab.
const CODE_KEY = 'hvcnc-code';
let deal = null;
try { deal = $('code-form') && JSON.parse(sessionStorage.getItem(CODE_KEY) || 'null'); } catch {}
const setDeal = (d) => { deal = d; try { if (d) sessionStorage.setItem(CODE_KEY, JSON.stringify(d)); else sessionStorage.removeItem(CODE_KEY); } catch {} };
// A tax-exempt order (exempt.js, worker/exempt.js), kept for this tab: { on, reason, email, name, file (its id), fileName }.
const EX_KEY = 'hvcnc-exempt';
let ex = {};
try { ex = ($('ex-on') && JSON.parse(sessionStorage.getItem(EX_KEY) || 'null')) || {}; } catch {}
const setEx = (d) => { ex = { ...ex, ...d }; try { sessionStorage.setItem(EX_KEY, JSON.stringify(ex)); } catch {} };
const dealOff = (c) => (deal && c.lines.length ? codeOff(c) : 0);
let shipQ = { key: '', status: 'idle', way: null, error: '' };
// Where this visitor came from (site.js), sent with an order or an emailed quote.
const cameFrom = () => { try { return JSON.parse(localStorage.getItem('hvcnc-source') || 'null'); } catch { return null; } };
// Steps taken in the tool, counted in GoatCounter with no details, to see where people stop.
const counted = new Set();
function step(name) { if (counted.has(name)) return; counted.add(name); try { window.goatcounter.count({ path: `price-tool: ${name}`, title: name, event: true }); } catch { /* not loaded, or blocked */ } }

// Which drawing or shape a price belongs to, for the shop's report of prices seen (priced.js). picked: they chose the material.
let shapeGroup = seen.newGroup(), picked = false;
const groupOf = new WeakMap();   // a part in the order -> its group, so editing it goes on with the same one
const board = () => (state.mode === 'file' ? state.file && (state.file.group ||= seen.newGroup()) : shapeGroup);

// ---------- controls ----------
const radio = (name, value, checked, inner, cls = '') => `<label class="${cls}"><input type="radio" name="${name}" value="${value}"${checked ? ' checked' : ''}>${inner}</label>`;
function renderMaterials() {
  $('mats').innerHTML = Object.entries(MATERIALS).filter(([, m]) => offered(m)).map(([k, m]) => radio('mat', k, k === state.material,
    `<i class="sw" style="background:linear-gradient(135deg,${m.tones[0]},${m.tones[1]})"></i><small>${m.group}</small><b>${m.name}</b><span class="lead lead-${m.lead}">${m.lead === 'order' ? '2–3 weeks' : 'In stock'}</span>`, 'cc-mat')).join('');
  // The same list as a pull-down menu, which phones show instead of the cards.
  const sel = $('mat-sel');
  if (!sel) return;   // a page saved from before the menus: carry on without them
  const list = Object.entries(MATERIALS).filter(([, m]) => offered(m));
  sel.innerHTML = [...new Set(list.map(([, m]) => m.group))].map((g) => `<optgroup label="${g}">${list.filter(([, m]) => m.group === g).map(([k, m]) => `<option value="${k}">${m.name}${m.lead === 'order' ? ' · 2–3 weeks' : ''}</option>`).join('')}</optgroup>`).join('');
  sel.value = state.material;
}
// Keeps the cards or buttons and the phone's pull-down menus on the same material and thickness.
function syncPicks() {
  for (const [name, id, v] of [['mat', 'mat-sel', state.material], ['th', 'th-sel', state.thickness]]) {
    if ($(id)) $(id).value = v;
    document.querySelectorAll(`input[name=${name}]`).forEach((r) => { r.checked = r.value === v; });
  }
}
function renderThicknesses() {
  const m = MATERIALS[state.material];
  const keys = shownThicknesses(m).map(([k]) => k);
  if (!keys.includes(state.thickness)) state.thickness = keys[Math.min(1, keys.length - 1)];
  // Out of stock (worker/stock.js): a tag, and when the shop doesn't take orders for it, the button is off.
  // Laser-only sizes are off while the laser is (LASER_BACK in pricing.js).
  const noLaser = (t) => !!t.laserOnly && laserPaused();
  const blocked = (t) => noLaser(t) || (STOCK.mode === 'block' && thicknessOut(t));
  if (blocked(m.thicknesses[state.thickness])) { const ok = keys.find((k) => !blocked(m.thicknesses[k])); if (ok) state.thickness = ok; }
  $('ths').innerHTML = shownThicknesses(m).map(([k, t]) => { const sl = activeSale(t), out = thicknessOut(t); return radio('th', k, k === state.thickness, `<span>${t.label}</span>${noLaser(t) ? `<em class="sale out">Laser · back ${LASER_BACK.day}</em>` : out ? `<em class="sale out">${STOCK.mode === 'block' ? 'Out of stock' : 'Out · 2–3 wks'}</em>` : sl ? `<em class="sale">${Math.round(sl.off * 100)}% off</em>` : ''}`).replace('<input', blocked(t) ? '<input disabled' : '<input'); }).join('');
  if ($('th-sel')) $('th-sel').innerHTML = shownThicknesses(m).map(([k, t]) => { const sl = activeSale(t), tag = noLaser(t) ? `Laser · back ${LASER_BACK.day}` : thicknessOut(t) ? (STOCK.mode === 'block' ? 'Out of stock' : 'Out · 2–3 weeks') : sl ? `${Math.round(sl.off * 100)}% off` : ''; return `<option value="${k}"${blocked(t) ? ' disabled' : ''}>${t.label}${tag ? ` · ${tag}` : ''}</option>`; }).join('');
  syncPicks();
  renderProcs();
  $('mat-blurb').textContent = m.blurb;
  const prevEdge = $('edge').value;
  $('edge').innerHTML = m.edges.map((k) => `<option value="${k}"${k === prevEdge ? ' selected' : ''}>${EDGES[k].label}${EDGES[k].perIn ? ` (${EDGES[k].note.toLowerCase()})` : ''}</option>`).join('');
  $('color-fld').hidden = !m.colors;
  $('blank-fld').hidden = !m.sign; $('edge-fld').hidden = !!m.sign;
  if (m.sign) renderBlanks();
  if (m.colors) {
    const prev = $('color').value;
    $('color-lab').textContent = m.colorLabel || 'Color';
    $('color').innerHTML = m.colors.map((c) => `<option${c === prev ? ' selected' : ''}>${c}</option>`).join('');
  }
}
// Roundovers and chamfers (EDGEWORK in pricing.js): only the ones this sheet is thick enough for, and only on router parts.
function renderProfiles() {
  const sel = $('profile');
  if (!sel) return;   // a page saved from before this choice: carry on without it
  const list = state.process === 'laser' ? [] : profilesFor(state.material, state.thickness), prev = list.includes(sel.value) ? sel.value : '';
  const group = (k, n) => { const o = list.filter((v) => { const p = profileOf(v); return p.kind === k && p.sides === n; });
    return o.length ? `<optgroup label="${k === 'r' ? 'Roundover' : 'Chamfer'}, ${n === 2 ? 'both sides' : 'one side'}">${o.map((v) => `<option value="${v}">${profileName(v)}</option>`).join('')}</optgroup>` : ''; };
  sel.innerHTML = `<option value="">None, square edges</option>${group('r', 1)}${group('r', 2)}${group('c', 1)}${group('c', 2)}`;
  sel.value = prev;
  $('profile-fld').hidden = !list.length;
}
// The box for the cutouts shows when the part has some the bit fits in.
function syncProfile(items) {
  if (!$('profile')) return;
  const v = $('profile').value, on = !!v && items.some((it) => it.width > 0 && it.profile && profileLength(it, true) > profileLength(it, false) + 1e-6);
  $('profile-hint').hidden = !v;
  $('profile-in-fld').hidden = !on;
  if (on) $('profile-in-lab').textContent = `Do the cutouts too. The bit fits in cutouts at least ${fmtFrac(profileCutout(v))} across.`;
}
// Sign blanks (ColorCore, ColorBoard): the customer picks the blank; the smallest one their sign fits is marked.
// blankAuto: the pick follows the sign's size until the customer chooses one themselves.
let blankAuto = true;
function renderBlanks() {
  const th = MATERIALS[state.material].thicknesses[state.thickness], prev = $('blank').value;
  const sp = readSpec(), fit = sp && +sp.width > 0 && +sp.height > 0 ? blankFor(+sp.width, +sp.height) : '';
  const pick = blankAuto && fit ? fit : prev || fit || SIGN.blanks[0];
  $('blank').innerHTML = SIGN.blanks.map((b) => { const [a, c] = blankDims(b), [ua, uc] = blankUsable(b), sq = blankSqFt(b);
    return `<option value="${b}"${b === pick ? ' selected' : ''}>${a}″ × ${c}″ · up to ${fmtIn(ua)} × ${fmtIn(uc)} · ${sq} sq ft · ${money(sq * (th.sqftRate || 0))}</option>`; }).join('');
}
function renderProcs() {
  const th = MATERIALS[state.material].thicknesses[state.thickness];
  if (!th.laser || (laserPaused() && !th.laserOnly)) state.process = 'router';
  if (th.laserOnly) state.process = 'laser';
  $('procs').innerHTML = [['laser', laserPaused() && th.laser ? `Laser · back ${LASER_BACK.day}` : 'Laser', th.laser && !laserPaused()], ['router', 'CNC router', !th.laserOnly]].map(([k, l, ok]) =>
    `<label${ok ? '' : ` title="${k === 'laser' ? (th.laser ? `Laser cutting is paused until ${LASER_BACK.day}` : 'The laser can’t cut this material or thickness') : 'This thickness is cut on the laser only'}"`}><input type="radio" name="proc" value="${k}"${k === state.process ? ' checked' : ''}${ok ? '' : ' disabled'}><span>${l}</span></label>`).join('');
  renderProfiles();
}
// The laser note above the first step (custom-cut.html): gone once the laser is back.
function renderLaserNote() {
  const el = $('laser-off');
  if (!el) return;
  el.hidden = !laserPaused();
  if (laserDropped) el.append(` We took ${laserDropped === 1 ? 'a laser part' : `${laserDropped} laser parts`} out of your saved order.`);
}
renderLaserNote();
function renderStatic() {
  $('shapes').innerHTML = Object.entries(SHAPES).map(([k, s]) => radio('shape', k, k === state.shape, `<span>${s.label}</span>`)).join('');
  $('holes').innerHTML = Object.entries(HOLE_LAYOUTS).map(([k, h]) => `<option value="${k}">${h.label}</option>`).join('');
  $('hs-list').innerHTML = Object.values(HOLE_SIZES).map((l) => `<option value="${l.replace('″', '')}">`).join('');
}
function setMode(mode) {
  state.mode = mode;
  $('cc-form').classList.toggle('mode-file', mode === 'file');
  $('cc-form').classList.toggle('mode-shape', mode === 'shape');
  document.querySelectorAll('input[name=mode]').forEach((r) => { r.checked = r.value === mode; });
  if (window.placeBoard) window.placeBoard();   // in custom-cut.html: the diagram's place on small screens
  showSample();
}

// The thickness of the sheets on hand (measured on the Prices page), for pocket and V-carve limits.
const realThickness = () => actualThickness(state.material, state.thickness);

function readSpec() {
  const common = { blank: MATERIALS[state.material].sign ? $('blank').value : undefined, material: state.material, thickness: state.thickness, process: state.process, edge: $('edge').value, color: $('color').value, qty: $('q').value, note: $('note').value.trim(), tight: $('tight').checked, ...($('profile') && $('profile').value ? { profile: $('profile').value, profileIn: $('profile-in').checked } : {}) };
  if (state.mode === 'file') {
    const f = state.file;
    if (!f) return null;
    return { ...common, kind: 'file', rev: 2, tooMany: !!f.m.tooMany, fileName: f.name, units: f.units, width: f.m.width, height: f.m.height, cutLength: f.m.cutLength, pierces: f.m.pierces, insideRadius: f.m.insideRadius, groups: withCarve(f.m, f.ops), ops: f.ops, pieces: piecesOf(f.split) };
  }
  return { ...common, kind: 'shape', shape: state.shape, width: $('w').value, height: $('h').value, radius: $('r').value, sides: $('n').value, holes: $('holes').value, holeSize: inches($('hs').value), holeInset: inches($('hi').value) };
}

// A file with several parts laid out in it: one spec per different part, priced and ordered on its own. Each part's quantity is how many
// the file has times the quantity typed, so "2" means two of the whole set.
function partSpecs(whole) {
  const f = state.file, q = Math.max(1, Math.floor(parseFloat(whole.qty)) || 1);
  return f.split.map((p, i) => {
    const ops = partOps(f.m, p, f.ops);
    return { ...whole, qty: p.n * q, part: i, parts: f.split.length, tooMany: !!p.m.tooMany, width: p.m.width, height: p.m.height, cutLength: p.m.cutLength, pierces: p.m.pierces, insideRadius: p.m.insideRadius, groups: withCarve(p.m, ops), ops };
  });
}
const blocked = (it) => STOCK.mode === 'block' && stockState(it) === 'out';
// The parts of the drawing on the board, priced one by one, or null when the drawing is one part or is being kept together.
// Until the customer picks, it's whichever way costs less (or the one that fits, when only one does).
function splitPrice(spec, wholeOk, wholeTotal) {
  const f = state.mode === 'file' && state.file;
  if (!f || !f.split || MATERIALS[state.material].sign) { $('split').hidden = true; return null; }
  const list = partSpecs(spec).map((s) => { const n = normalize(s); return { n, p: priceItem(n.item), count: n.item.qty }; });
  const errors = [...new Set(list.flatMap(({ n }, i) => n.ok ? (blocked(n.item) ? [`Part ${i + 1} is out of stock in this material and size.`] : []) : n.errors.map((e) => `Part ${i + 1}: ${e}`)))];
  const total = Math.round(list.reduce((t, x) => t + x.p.total, 0) * 100) / 100, ok = !errors.length;
  const apart = f.how ? f.how === 'parts' : ok && (!wholeOk || total <= wholeTotal) || (!ok && !wholeOk);
  const pieces = f.split.reduce((t, p) => t + p.n, 0);
  $('split').hidden = false;
  $('split-head').textContent = `This file has ${pieces} separate parts${pieces > f.split.length ? `, ${f.split.length} different` : ''}`;
  $('split-parts').textContent = ok ? money(total) : 'needs a change';
  $('split-whole').textContent = wholeOk ? money(wholeTotal) : 'too big or needs a change';
  $('split-whole-size').textContent = `One ${fmtIn(f.m.width)} × ${fmtIn(f.m.height)} layout, spacing kept, for sets like letters`;
  document.querySelectorAll('input[name=split]').forEach((r) => { r.checked = (r.value === 'parts') === apart; });
  $('split-list').hidden = !apart;
  $('split-list').innerHTML = apart ? list.map(({ n, p }, i) => `<li><b>${i + 1}</b><span>${fmtIn(n.item.width)} × ${fmtIn(n.item.height)}</span><span>× ${n.item.qty}</span><span>${money(p.total)}</span></li>`).join('') : '';
  return apart ? { list, errors, ok, total, pieces } : null;
}

// ---------- drawing the part ----------
function shapePath(it) {
  const w = it.width, h = it.height;
  if (it.shape === 'circle') { const r = w / 2; return `M0,${r}A${r},${r} 0 1,0 ${w},${r}A${r},${r} 0 1,0 0,${r}Z`; }
  const poly = shapePoints(it);
  if (poly) return 'M' + poly.map(([x, y]) => `${x.toFixed(4)},${y.toFixed(4)}`).join('L') + 'Z';
  if (it.shape === 'oval') { const rx = w / 2, ry = h / 2; return `M0,${ry}A${rx},${ry} 0 1,0 ${w},${ry}A${rx},${ry} 0 1,0 0,${ry}Z`; }
  if (it.shape === 'rounded') {
    const r = Math.min(it.radius, w / 2, h / 2);
    return `M${r},0H${w - r}A${r},${r} 0 0 1 ${w},${r}V${h - r}A${r},${r} 0 0 1 ${w - r},${h}H${r}A${r},${r} 0 0 1 0,${h - r}V${r}A${r},${r} 0 0 1 ${r},0Z`;
  }
  return `M0,0H${w}V${h}H0Z`;
}
// o.d is an SVG path in inches with the part's corner at 0,0.
function drawSvg(svg, o) {
  const W = o.w || 500, H = o.h || 400, pad = o.pad ?? 70, mini = !!o.mini;
  const s = Math.min((W - pad * 2) / o.width, (H - pad * 2) / o.height);
  const pw = o.width * s, ph = o.height * s, ox = (W - pw) / 2, oy = (H - ph) / 2;
  const m = MATERIALS[o.material] || MATERIALS['baltic-birch'];
  const clear = o.material === 'acrylic-clear';
  const id = 'g' + Math.random().toString(36).slice(2, 8);
  const line = mini ? '#545c63' : '#1d4fd0';
  const sw = mini ? 1 : 1.4;
  let out = `<defs><linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${m.tones[0]}" stop-opacity="${clear ? 0.75 : 1}"/><stop offset="1" stop-color="${m.tones[1]}" stop-opacity="${clear ? 0.92 : 1}"/></linearGradient></defs>`;
  const g = `transform="translate(${ox} ${oy}) scale(${s})"`;
  if (!mini) out += `<g transform="translate(${ox + 6} ${oy + 8}) scale(${s})"><path d="${o.d}" fill="rgba(15,19,22,.10)" fill-rule="evenodd"/></g>`;
  out += `<g ${g}><path d="${o.d}" fill="url(#${id})" fill-rule="evenodd" stroke="${line}" stroke-width="${sw}" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>`;
  if (o.layers) {
    const L = o.layers;
    for (const p of L.pockets) out += `<path d="${p.d}" fill="rgba(15,19,22,.30)" fill-rule="evenodd" stroke="${line}" stroke-width="1" stroke-dasharray="3 2" vector-effect="non-scaling-stroke"/>`;
    for (const p of L.lines) out += `<path d="${p.d}" fill="none" stroke="#6b3a12" stroke-width="1.6" stroke-dasharray="5 3" vector-effect="non-scaling-stroke"/>`;
    if (L.sel) out += `<path d="${L.sel}" fill="rgba(29,79,208,.12)" fill-rule="evenodd" stroke="#1d4fd0" stroke-width="3.5" vector-effect="non-scaling-stroke" class="selpath"/>`;
    for (const h of L.hits) out += `<path class="hit" data-g="${h.g}" d="${h.d}" fill="${h.closed ? 'rgba(0,0,0,0)' : 'none'}" stroke="rgba(0,0,0,0)" stroke-width="14" vector-effect="non-scaling-stroke" pointer-events="all"/>`;
  }
  if (o.warn) out += `<path d="${o.warn}" fill="rgba(224,138,0,.22)" stroke="#e08a00" stroke-width="3" vector-effect="non-scaling-stroke" pointer-events="none"/>`;
  for (const t of o.tags || []) out += `<g transform="translate(${t.x} ${t.y}) scale(${1 / s})" pointer-events="none"><circle r="11" fill="#fff" stroke="#1d4fd0"/><text text-anchor="middle" dy="4.5" font-family="IBM Plex Mono, monospace" font-size="12.5" font-weight="600" fill="#1d4fd0">${t.t}</text></g>`;
  for (const [x, y] of o.holes || []) out += `<circle cx="${x}" cy="${y}" r="${Math.max(o.holeR, (mini ? 1.2 : 2.5) / s)}" fill="#f7f8f6" stroke="${line}" stroke-width="${sw}" vector-effect="non-scaling-stroke"/>`;
  out += '</g>';
  if (!mini) {
    const c = '#1d4fd0', y1 = oy + ph + 28, x1 = ox + pw + 28, t = 6;
    const lab = (x, y, txt, rot) => `<g transform="translate(${x} ${y})${rot ? ' rotate(-90)' : ''}"><rect x="${-txt.length * 4.1 - 8}" y="-11" width="${txt.length * 8.2 + 16}" height="22" rx="6" fill="#fff"/><text text-anchor="middle" dy="4.5" font-family="IBM Plex Mono, monospace" font-size="13" font-weight="500" fill="${c}">${txt}</text></g>`;
    out += `<g stroke="${c}" stroke-width="1" fill="none"><path d="M${ox},${oy + ph + 10}V${y1 + t}M${ox + pw},${oy + ph + 10}V${y1 + t}M${ox},${y1}H${ox + pw}M${ox},${y1 - t}L${ox},${y1 + t}M${ox + pw},${y1 - t}L${ox + pw},${y1 + t}"/></g>`;
    out += lab(ox + pw / 2, y1, fmtIn(o.width));
    if (!o.circle) {
      out += `<g stroke="${c}" stroke-width="1" fill="none"><path d="M${ox + pw + 10},${oy}H${x1 + t}M${ox + pw + 10},${oy + ph}H${x1 + t}M${x1},${oy}V${oy + ph}M${x1 - t},${oy}L${x1 + t},${oy}M${x1 - t},${oy + ph}L${x1 + t},${oy + ph}"/></g>`;
      out += lab(x1, oy + ph / 2, fmtIn(o.height), true);
    }
  }
  svg.innerHTML = out;
  return s;
}
// The live drawing split by what happens to each shape: cut through (filled as material with holes),
// pocketed (shaded), or engraved (dashed line). hits let the customer click a feature to find it in the list.
function fileLayers(f) {
  if (!f.parts) f.parts = previewParts(f.m, 30000);
  const { role, groupOf, groups } = f.m;
  const cut = [], pk = {}, ln = {}, hit = {};
  f.m.contours.forEach((c, i) => {
    const d = f.parts[i], g = groupOf[i];
    if (role[i] === 'outline' || g < 0) { cut.push(d); return; }
    const op = f.ops[g];
    if (role[i] === 'feature') (hit[g] = hit[g] || []).push(d);
    if (typeof op === 'number') (pk[g] = pk[g] || []).push(d);
    else if ((op === 'e' || vDepth(op) || bevelOf(op)) && role[i] === 'feature') (ln[g] = ln[g] || []).push(d);
    else if (op !== 'e' && !vDepth(op) && !bevelOf(op)) cut.push(d);
  });
  return {
    d: cut.join(''),
    layers: {
      pockets: Object.entries(pk).map(([g, a]) => ({ g, d: a.join('') })),
      lines: Object.entries(ln).map(([g, a]) => ({ g, d: a.join('') })),
      hits: Object.entries(hit).map(([g, a]) => ({ g, d: a.join(''), closed: groups[g].closed })),
      sel: state.sel >= 0 && hit[state.sel] ? hit[state.sel].join('') : '',
    },
  };
}
function drawOpts(it, preview) {
  if (it.kind === 'file' && !preview && state.file) { const fl = fileLayers(state.file); return { d: fl.d || `M0,0H${it.width}V${it.height}H0Z`, layers: fl.layers, width: it.width, height: it.height, material: it.material }; }
  if (it.kind === 'file') return { d: preview || `M0,0H${it.width}V${it.height}H0Z`, width: it.width, height: it.height, material: it.material };
  return { d: shapePath(it), width: it.width, height: it.height, material: it.material, circle: it.shape === 'circle', holes: holeSpots(it), holeR: parseFloat(it.holeSize) / 2 };
}

// ---------- the same part in 3D, and the slot check ----------
// Everything here comes from the same measured drawing, settings, and bits as the price, so the 3D part is the part being priced.
const view3d = partView({ board: $('board'), reduced: reduce, count: (n) => step(n), onPick: (g) => { if (g !== state.sel && (g >= 0 || state.sel >= 0)) selectFeature(g, g >= 0); } });
let opened = false, serial = 0;       // opened: a drawing was just uploaded, so the next picture lifts into 3D
const outlineOf = (it) => {
  const poly = shapePoints(it); if (poly) return poly;
  const w = it.width, h = it.height, arc = (cx, cy, rx, ry, a0, a1, n) => Array.from({ length: n + 1 }, (_, i) => { const a = a0 + ((a1 - a0) * i) / n; return [cx + rx * Math.cos(a), cy + ry * Math.sin(a)]; }), P = Math.PI;
  if (it.shape === 'circle' || it.shape === 'oval') return arc(w / 2, (it.shape === 'circle' ? w : h) / 2, w / 2, (it.shape === 'circle' ? w : h) / 2, 0, 2 * P, 160).slice(0, -1);
  const r = it.shape === 'rounded' ? Math.min(it.radius, w / 2, h / 2) : 0;
  return r > 0 ? [...arc(w - r, r, r, r, -P / 2, 0, 16), ...arc(w - r, h - r, r, r, 0, P / 2, 16), ...arc(r, h - r, r, r, P / 2, P, 16), ...arc(r, r, r, r, P, 1.5 * P, 16)] : [[0, 0], [w, 0], [w, h], [0, h]];
};
function show3d(it, tags, fits) {
  const mat = MATERIALS[it.material], t = actualThickness(it.material, it.thickness), laser = it.process === 'laser', f = it.kind === 'file' ? state.file : null, plan = laser ? null : routerPlan(it);
  if (f && !f.serial) f.serial = ++serial;
  const corner = laser ? 0 : it.tight ? Math.max(minCorner(mat.thicknesses[it.thickness]), Math.min(plan.bit / 2, it.insideRadius ?? plan.bit / 2)) : plan.bit / 2;
  const bitFor = (g) => { const o = f && g >= 0 && f.ops[g], m = f && f.m.groups[g]; if (!m) return parseFloat(it.holeSize) < plan.bit ? plan.secondBit || plan.bit : plan.bit; return typeof o === 'number' ? pocketBit(plan, m) : Math.min(m.w, m.h) < plan.bit - 1e-6 ? plan.secondBit || plan.bit : plan.bit; };
  const part = f ? `f${f.serial}${f.units}` : `s${it.shape}`;
  view3d.set({
    key: JSON.stringify([part, it.material, it.thickness, t, it.process, corner, it.color, f ? f.ops : [it.width, it.height, it.radius, it.sides, it.holes, it.holeSize, it.holeInset]]), part,
    look: [mat, { key: it.material, t, color: it.color, laser }], bits: laser ? { kerf: 0.02 } : { bit: plan.bit, bitFor },
    build: (solid) => (f ? solid.modelFromFile(f.m, f.ops, { t, radius: corner, groupRadius: laser ? null : (g) => Math.min(corner, bitFor(g) / 2), laser })
      : solid.modelFromShape({ width: it.width, height: it.shape === 'circle' ? it.width : it.height, outline: outlineOf(it), holes: holeSpots(it), holeR: parseFloat(it.holeSize) / 2 }, { t, radius: corner, laser })),
    marks: (solid, model) => ({ sel: f && state.sel >= 0 ? solid.groupLines(model, state.sel) : [], warn: fits.flatMap((x) => x.runs) }),
    labels: tags, aria: `Your part in 3D: ${fmtIn(it.width)} by ${fmtIn(it.height)}, ${mat.short}, ${t.toFixed(3)} inches thick. Arrow keys turn it, plus and minus zoom.`,
  }, { fresh: opened });
  opened = false;
}
// Slots drawn for a sheet that measures something else (a warning only: the drawing is never changed).
function checkFit(it) {
  const box = $('f-fit'), mat = MATERIALS[it.material], th = mat.thicknesses[it.thickness], t = actualThickness(it.material, it.thickness);
  const list = it.kind === 'file' && state.file && !mat.sign ? fitCheck(state.file.m, state.file.ops, { t, sure: th.sure }) : [];
  box.hidden = !list.length;
  box.innerHTML = list.length ? '<b>Check your slots</b>' + fitWords(list, { t, name: `our ${th.label.split(' (')[0]} ${mat.short}` }).map((w) => `<span>${esc(w)}</span>`).join('') + '<span>They’re marked in orange on the picture. We cut your drawing as it is, so change it and upload again if they should fit.</span>' : '';
  return list;
}

// ---------- live price ----------
let shown = 0, raf = 0;
function tick(el, to) {
  cancelAnimationFrame(raf);
  const from = shown, t0 = performance.now(), dur = reduce ? 0 : 380;
  if (!(to >= 0)) to = 0;
  shown = to;
  const step = (t) => {
    // A frame's timestamp can be a little older than t0, so clamp k: without it the eased value went negative
    // and the price flashed below $0 after an upload or a mode switch.
    const k = dur ? Math.min(1, Math.max(0, (t - t0) / dur)) : 1;
    el.textContent = money(from + (to - from) * (1 - Math.pow(1 - k, 3)));
    if (k < 1) raf = requestAnimationFrame(step);
  };
  raf = requestAnimationFrame(step);
}
function emptyBoard(msg) {
  view3d.set(null); $('f-fit').hidden = true;
  $('cc-svg').innerHTML = `<text x="250" y="205" text-anchor="middle" font-family="IBM Plex Mono, monospace" font-size="13" fill="#8a9299">${msg}</text>`;
  $('cc-scale').textContent = '';
  ['t-size', 't-cut', 't-wt'].forEach((id) => { $(id).textContent = '–'; });
}


// The price of each one at every quantity step, side by side (Matt, 2026-12-23). Before there's a part to price, only the
// discounts show. A file with several parts is priced as a set. Tapping a step sets the quantity.
function renderBreaks(spec, q) {
  const box = $('breaks');
  box.hidden = !!MATERIALS[state.material].sign;
  if (box.hidden) return;
  const steps = [1, 5, ...SHOP.breaks.map(([n]) => n).sort((a, b) => a - b)].filter((n, i, a) => n <= SHOP.maxQty && a.indexOf(n) === i);
  const sets = !!(spec && state.mode === 'file' && state.file && state.file.split);
  let set = false;
  const each = steps.map((n) => {
    if (!spec) return null;
    const x = normalize({ ...spec, qty: n }), ok = x.ok && !blocked(x.item), p = x.ok ? priceItem(x.item) : null, sp = sets ? splitPrice({ ...spec, qty: n }, ok, p ? p.total : 0) : null;
    if (sp) { set = true; return sp.ok ? sp.total / n : null; }
    return ok ? p.unit : null;
  });
  // Five costs the same as one for a part with no minimum charge to spread out, so that step only shows when it saves something.
  const show = steps.filter((n, i) => n !== 5 || (each[i] !== null && money(each[i]) !== money(each[0] ?? 0)));
  box.style.setProperty('--n', show.length);
  const now = show.filter((n) => q >= n).pop();
  box.innerHTML = steps.map((n, i) => {
    if (!show.includes(n)) return '';
    const off = (SHOP.breaks.find(([b]) => n >= b) || [0, 0])[1];
    return `<button type="button" data-q="${n}" class="${n === now ? 'on' : ''}" aria-pressed="${n === now}"><b>${n}${i ? '+' : ''}</b>${each[i] === null ? '' : `<span>${money(each[i])}</span>`}<small>${off ? `${Math.round(off * 100)}% off` : each[i] === null ? 'full price' : 'each'}</small></button>`;
  }).join('');
  $('breaks-note').textContent = each.some((x) => x !== null) ? `Price for each ${set ? 'set' : 'one'}, by how many you order.` : 'Order more of one part and each one costs less.';
}

function update() {
  const m = MATERIALS[state.material], th = m.thicknesses[state.thickness];
  $('h-fld').hidden = state.shape === 'circle';
  $('r-fld').hidden = state.shape !== 'rounded';
  $('n-fld').hidden = !SIDES[state.shape];
  $('n-lab').textContent = state.shape === 'star' ? 'Points' : 'Sides';
  $('w-lab').textContent = state.shape === 'circle' ? 'Diameter' : 'Width';
  $('hs').disabled = $('holes').value === 'none';
  $('hs-fld').style.opacity = $('holes').value === 'none' ? 0.45 : 1;
  // "From edge" only applies to holes near the edges of rectangles; the placeholder shows where "auto" puts them.
  $('hi-fld').hidden = !INSET_SHAPES.includes(state.shape) || ['none', 'center'].includes($('holes').value);
  { const w = parseFloat($('w').value) || 0, h = parseFloat($('h').value) || 0; if (w && h) $('hi').placeholder = `auto (${fmtFrac(Math.round(autoInset({ width: w, height: h, holeSize: inches($('hs').value) }) * 16) / 16).replace('″', '')})`; }
  if (m.sign) renderBlanks();
  const lim = maxSize(m, th, state.process);
  if (m.sign) $('size-hint').textContent = `Your design is cut at the size in your drawing (or the size you type), centered on the blank you pick, with at least ${fmtFrac(SIGN.under / 2)} of border all round: blanks run about ${fmtFrac(SIGN.under / 2)} under their nominal size, so the usable area is ${fmtFrac(SIGN.under)} under. Signs up to ${fmtIn(blankUsable(SIGN.blanks[SIGN.blanks.length - 1])[0])} × ${fmtIn(blankUsable(SIGN.blanks[SIGN.blanks.length - 1])[1])} online. Router only.`;
  else $('size-hint').textContent = `${th.label.split(' ')[0]} ${m.short} on the ${state.process === 'laser' ? 'laser' : 'router'}: parts up to ${sizeText(lim)} online. Bigger parts are quoted.${th.laserOnly ? ' Laser only.' : th.laser ? '' : ' Router only.'}`;
  $('cc-tag').textContent = `${th.label.split(' ')[0]} ${m.short}`;
  $('t-th').textContent = th.label;
  $('t-4l').textContent = state.mode === 'file' ? 'Cut paths' : 'Weight';
  // The lead time for this part: out of stock means ordered in (or can't be ordered), even for a stocked material.
  const pr = normalize(readSpec() || {}).item, out = pr && stockState(pr) === 'out';
  const lead = out || (pr && pr.wide && !wideInStock(pr)) ? 'order' : m.lead;
  $('p-lead').className = `lead lead-${lead}`;
  $('p-lead').textContent = out ? (STOCK.mode === 'block' ? 'Out of stock' : 'Out of stock · ordered in, about 2–3 weeks') : lead === 'order' ? 'Ordered in · about 2–3 weeks' : 'In stock · next weekly batch';

  const q = Math.max(1, Math.floor(parseFloat($('q').value)) || 1);

  const spec = readSpec();
  renderBreaks(spec, q);
  minimum(null);
  if (!spec) {
    emptyBoard('Your drawing appears here');
    $('p-err').textContent = '';
    $('p-unit').textContent = 'Your price shows here as soon as you upload a drawing.';
    $('add').disabled = true; tick($('p-total'), 0); setPriced(false);
    return;
  }
  const n = normalize(spec), it = n.item;
  const p = priceItem(it);
  if (n.ok && blocked(it)) { n.ok = false; n.errors = [`${th.label.split(' ')[0]} ${m.short} is out of stock for parts this size. Pick another thickness or material, or ask us for a quote.`]; }
  const sp = splitPrice(spec, n.ok, p.total);
  if (it.width > 0 && it.height > 0) {
    const f = state.file, tags = sp && sp.pieces <= 60 ? f.split.flatMap((q, i) => q.at.map(([x, y]) => ({ t: i + 1, x: (x - f.m.bounds.x) * f.m.scale, y: (y - f.m.bounds.y) * f.m.scale }))) : [];
    const fits = checkFit(it), warn = fits.flatMap((x) => x.runs).map((r) => 'M' + r.map(([x, y]) => `${x.toFixed(4)},${y.toFixed(4)}`).join('L') + 'Z').join('');
    const s = drawSvg($('cc-svg'), { ...drawOpts(it, null), warn, tags });
    show3d(it, tags, fits);
    $('cc-scale').textContent = `1″ = ${s.toFixed(1)} px on screen`;
  } else emptyBoard('Enter a size');
  $('plan').textContent = it.width > 0 ? planText(it, sp ? sp.list[0].p.plan : p.plan) : '';
  syncProfile(sp ? sp.list.map((x) => x.n.item) : [it]);
  $('tight-fld').style.display = m.sign ? 'none' : '';
  $('tight-r').textContent = fmtRadius(2 * minCorner(th));
  $('tight-fld').hidden = !(it.width > 0) || it.process === 'laser' || (it.kind !== 'file' && it.shape !== 'star');
  $('t-size').textContent = sp ? `${sp.pieces} parts` : it.kind !== 'file' && it.shape === 'circle' ? `⌀ ${fmtIn(it.width)}` : `${fmtIn(it.width)} × ${fmtIn(it.height)}`;
  $('t-cut').textContent = `${perimeter(it).toFixed(1)}″`;
  $('t-wt').textContent = it.kind === 'file' ? String(it.pierces) : `${(p.weightLb / it.qty).toFixed(2)} lb each`;
  // When the shop doesn't take orders for out-of-stock stock, say so here instead of letting it into the cart.
  const file = needsSetup(it) ? SHOP.fileSetup : 0, fileNote = file ? ` · plus ${money(file)} setup for each material and thickness in your order` : '';
  if (touched && !(state.mode === 'file' && state.file && state.file.sample) && (sp ? sp.ok : n.ok)) seen.priced(board(), sp ? sp.list.map((x) => x.n.item) : [it], !picked);
  if (sp) {
    $('p-err').textContent = sp.errors.join(' ');
    $('add').disabled = !sp.ok; setPriced(sp.ok);
    if (sp.ok) {
      tick($('p-total'), sp.total); $('m-total').textContent = money(sp.total);
      $('p-unit').textContent = `${sp.pieces * q} parts${q > 1 ? ` (${q} sets of ${sp.pieces})` : ''}, each priced on its own size${fileNote}`;
      minimum(sp.list.map((x) => x.n.item));
    } else $('p-unit').textContent = '';
    return;
  }
  $('p-err').textContent = n.ok ? '' : n.errors.join(' ');
  $('add').disabled = !n.ok;
  if (n.ok) minimum([it]);
  setPriced(n.ok);
  if (n.ok) {
    tick($('p-total'), p.total);
    $('m-total').textContent = money(p.total);
    const fee = needsDrawing(it) ? SHOP.drawingFee : 0;
    const next = p.sign ? null : SHOP.breaks.slice().reverse().find(([b]) => it.qty < b);
    $('p-unit').textContent = `${money(p.unit)} each × ${it.qty}` + (p.sign ? ` · ${p.sign.sqft} sq ft × ${money(p.sign.rate)}, carving and cutting included` : '') + (p.discount ? ` · ${Math.round(p.discount * 100)}% off` : '') + (next ? ` · ${next[0]}+ saves ${Math.round(next[1] * 100)}%` : '')
      + (fee ? ` · plus ${money(fee)} drawing setup, once` : '') + fileNote
      + (p.sale ? ` · sale price, ${Math.round(p.sale.off * 100)}% off ${MATERIALS[it.material].thicknesses[it.thickness].label.split(' ')[0]} ${MATERIALS[it.material].short.toLowerCase()}${p.sale.until ? ` through ${saleDate(p.sale.until)}` : ''}` : '');
  } else $('p-unit').textContent = '';
}

// The price box stays a quiet placeholder until a part has a price. On phones and tablets a small bar
// at the bottom shows the price while the customer is in the form, and hides when the real price box is on screen.
// touched: the customer has done something, so a default shape's price doesn't pop up on its own.
let priced = false, buildIn = false, priceIn = false, touched = false;
// The $40 (or sign) minimum, said plainly. By the price, it counts the part on the board together with what's already in the order.
function showMinimum(el, low) { if (!el || !el.querySelector('b')) return; el.hidden = !low;   // a page saved from before this notice: carry on without it
  if (low) { el.querySelector('b').textContent = low.head; el.querySelector('span').textContent = low.body; } }
function minimum(items) { showMinimum($('p-min'), items && items.length && cart.length + items.length <= 25 ? minimumNote(priceCart([...cart, ...items])) : null); }
function setPriced(on) { priced = on; $('price').classList.toggle('empty', !on); miniBar(); }
function miniBar() { $('mini').hidden = !(priced && touched && buildIn && !priceIn); }
$('cc-form').addEventListener('input', () => { touched = true; });
$('cc-form').addEventListener('change', () => { touched = true; });
if ('IntersectionObserver' in window) {
  new IntersectionObserver(([e]) => { buildIn = e.isIntersecting; miniBar(); }).observe($('build'));
  new IntersectionObserver(([e]) => { priceIn = e.isIntersecting; miniBar(); }, { threshold: 0.6 }).observe($('price'));
}
$('mini').addEventListener('click', (e) => { e.preventDefault(); $('price').scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'center' }); });

// How the part will be cut, in plain words.
function planText(it, plan) {
  const m = MATERIALS[it.material];
  if (it.process === 'laser') {
    const wood = m.group === 'Wood';
    return `Laser: corners follow your drawing closely, since the cut is only about ${LASER.kerf} wide. ${wood ? 'Edges come out dark brown.' : 'Edges come out glossy.'}`;
  }
  const bits = [`Router: ${fmtBit(plan.bit)} bit, ${plan.passes} pass${plan.passes > 1 ? 'es' : ''}`];
  if (plan.secondBit) bits.push(`then a ${fmtBit(plan.secondBit)} bit for ${it.tight ? 'the tighter corners and small holes' : 'the small holes'}`);
  let out = bits.join(', ') + '.';
  if (plan.tabs) out += ` Held with tabs (parts under ${SHOP.tabsUnder}″ × ${SHOP.tabsUnder}″), which we sand off.`;
  if (it.profile) out += ` The ${profileOf(it.profile).kind === 'r' ? 'roundover' : 'chamfer'} is added after cutting, so the 3D view shows square edges.`;
  // Standard inside corners: the bit's radius, unless the customer asks for tighter ones.
  out += it.tight ? ` Inside corners: as tight as ${fmtRadius(2 * minCorner(m.thicknesses[it.thickness]))} radius.`
    : ` Inside corners come out rounded to about ${fmtRadius(plan.bit)} radius, the bit's own curve.${it.kind === 'file' && it.insideRadius != null && it.insideRadius < plan.bit / 2 - 1e-6 ? ' Your drawing has tighter ones: tick the box below if they matter.' : ''}${m.thicknesses[it.thickness].laser ? ' The laser cuts them nearly sharp.' : ''}`;
  return out;
}

// ---------- features: holes, cutouts, and lines in an uploaded drawing ----------
function featIcon(g) {
  if (!g.closed) return '<svg viewBox="0 0 20 20"><path d="M3 14C7 4 13 16 17 6" fill="none" stroke="#545c63" stroke-width="1.6"/></svg>';
  const round = Math.abs(g.len - Math.PI * g.w) < g.w * 0.08 && Math.abs(g.w - g.h) < g.w * 0.05;
  const r = 7, a = g.h / g.w;
  return round ? '<svg viewBox="0 0 20 20"><circle cx="10" cy="10" r="7" fill="#fff" stroke="#545c63" stroke-width="1.6"/></svg>'
    : `<svg viewBox="0 0 20 20"><rect x="3" y="${10 - r * a}" width="14" height="${2 * r * a}" rx="1" fill="#fff" stroke="#545c63" stroke-width="1.6"/></svg>`;
}
function featName(g) {
  if (!g.closed) return `${g.n > 1 ? g.n + ' lines' : 'Line'}`;
  const round = Math.abs(g.len - Math.PI * g.w) < g.w * 0.08 && Math.abs(g.w - g.h) < g.w * 0.05;
  return `${g.n > 1 ? g.n + ' × ' : ''}${round ? 'round hole' : 'cutout'}`;
}
function depthOptions(cur) {
  const max = maxPocket(realThickness());
  const ds = POCKET.depths.filter((d) => d <= max + 1e-9);
  if (!ds.includes(max)) ds.push(max);
  if (typeof cur === 'number' && !ds.includes(cur)) ds.push(cur);
  return ds.sort((a, b) => a - b).map((d) => `<option value="${d}"${d === cur ? ' selected' : ''}${d > max + 1e-9 ? ' disabled' : ''}>${fmtFrac(d)} deep</option>`).join('');
}
function vDepthOptions(cur) {
  const max = maxVcarve(realThickness());
  const ds = VCARVE.depths.filter((d) => d <= max + 2e-3);
  if (!ds.some((d) => Math.abs(d - max) < 2e-3)) ds.push(max);
  return ds.sort((a, b) => a - b).map((d) => `<option value="${d}"${Math.abs(d - cur) < 1e-6 ? ' selected' : ''}>up to ${fmtFrac(d)} deep</option>`).join('');
}
function renderFeatures() {
  const f = state.mode === 'file' && state.file;
  const groups = f ? f.m.groups : [];
  $('feats').hidden = !groups.length;
  if (!groups.length) { $('feat-list').innerHTML = ''; return; }
  const laser = state.process === 'laser';
  $('feat-list').innerHTML = groups.map((g, i) => {
    const op = f.ops[i], pocket = typeof op === 'number', vd = vDepth(op);
    const size = g.closed ? `${fmtIn(g.w)} × ${fmtIn(g.h)}` : `${fmtIn(g.len)} long`;
    return `<li data-g="${i}" class="${i === state.sel ? 'sel' : ''}">
      <span class="fsw">${featIcon(g)}</span>
      <span class="fd">${featName(g)}<small>${size}</small></span>
      <select data-op aria-label="What to do with ${esc(featName(g))}, ${esc(size)}">
        <option value="t"${op === 't' ? ' selected' : ''}>Cut through</option>
        ${bevelOf(op) ? `<option value="${op}" selected>Bevel ${bevelOf(op)}°</option>` : ''}
        ${g.closed ? `<option value="p"${pocket ? ' selected' : ''}${laser ? ' disabled' : ''}>Pocket${laser ? ' (router only)' : ''}</option>` : ''}
        <option value="e"${op === 'e' ? ' selected' : ''}>${laser ? 'Score line' : 'Engrave line'}</option>
        <option value="v"${vd ? ' selected' : ''}${laser ? ' disabled' : ''} title="A V-shaped bit carves the line or letter with crisp, angled walls. Areas too wide for the V bit get a flat bottom. Best for text and line art.">V-carve${laser ? ' (router only)' : ''}</option>
      </select>
      <select data-depth aria-label="${vd ? 'Deepest V-carve' : 'Pocket depth'}"${pocket || vd ? '' : ' hidden'}>${pocket ? depthOptions(op) : vd ? vDepthOptions(vd) : ''}</select>
    </li>`;
  }).join('');
}
function selectFeature(g, scroll) {
  state.sel = g;
  document.querySelectorAll('#feat-list li').forEach((li) => li.classList.toggle('sel', +li.dataset.g === g));
  const li = document.querySelector(`#feat-list li[data-g="${g}"]`);
  if (li && scroll) {
    const list = $('feat-list');
    list.scrollTop = li.offsetTop - list.offsetTop - list.clientHeight / 2 + li.clientHeight / 2;
    li.querySelector('select').focus({ preventScroll: true });
    const r = $('feats').getBoundingClientRect();
    if (r.top < 0 || r.bottom > innerHeight) $('feats').scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'nearest' });
  }
  update();
}
// Pockets can't go deeper than the stock allows; switching to the laser turns pockets back into through cuts.
function fixOps() {
  if (!state.file) return;
  const max = maxPocket(realThickness());
  // Settings read from the file's own layers stay as drawn: if they don't fit this stock or machine, the page says so.
  state.file.ops = state.file.ops.map((o, g) => (state.file.asDrawn[g] ? o : typeof o === 'number' ? (state.process === 'laser' ? 't' : Math.min(o, max)) : vDepth(o) ? `v${Math.min(vDepth(o), maxVcarve(realThickness()))}` : o));
}

// ---------- uploads ----------
const WARN = {
  text: 'This file has text that isn’t converted to outlines, so we left it out. Convert text to paths (outlines) and upload again if it should be cut.',
  image: 'This file has a picture in it, which we can’t cut. Only lines are priced.',
  use: 'This file uses linked copies (symbols or clones), which we skip. Unlink or expand them and upload again.',
  block: 'This DXF uses blocks, which we skip. Explode the blocks and upload again.',
};
async function loadFile(file, sample = false) {   // sample: our own example (try-b), which is priced but can't be ordered
  touched = true;
  $('f-bad').hidden = true; $('f-warn').hidden = true;
  if (!file) return;
  if (file.size > 5 * 1024 * 1024) return fileError('That file is over 5 MB. Simplify it, or send it for a quote.');
  if (!/\.(svg|dxf)$/i.test(file.name)) return fileError('Upload an SVG or DXF. For PDF, AI, DWG, or STEP files, send them for a quote.');
  const text = await file.text();
  let drawing;
  try { drawing = parseDrawing(text, file.name); } catch { return fileError('We couldn’t read this file. Save it as SVG or DXF and try again.'); }
  const m = measure(drawing, 'auto', { rev: 2 });
  if (!m.contours.length) return fileError('We couldn’t find any cut lines in this file. Make sure the shapes are lines or paths, not text or an image.');
  state.file = { name: file.name, text, drawing, m, units: 'auto', sample, ops: m.fileOps.slice(), asDrawn: m.fileOps.map((o) => o !== 't'), split: splitParts(drawing, 'auto', m), how: '', parts: null };
  state.sel = -1; opened = true;
  $('units').innerHTML = Object.entries(UNIT_CHOICES).map(([k, l]) => `<option value="${k}">${k === 'auto' ? `${l} (${autoUnitsLabel(drawing)})` : l}</option>`).join('');
  $('f-units-row').hidden = false;
  const warns = drawing.warnings.map((w) => WARN[w]).filter(Boolean);
  if (m.openPaths) warns.push(`${m.openPaths} line${m.openPaths > 1 ? 's don’t' : ' doesn’t'} close into a shape. Gaps like this usually need fixing before we can cut. If they’re meant as engraving or guides, say so in the note.`);
  if (m.duplicates) warns.push(`${m.duplicates} shape${m.duplicates > 1 ? 's are' : ' is'} drawn twice, one on top of the other. We’d remove the copies before cutting.`);
  if (m.skipped) warns.push(`We left out ${m.skipped} line${m.skipped > 1 ? 's' : ''} on layers named as notes, dimensions, or not to be cut.`);
  if (m.noDepth) warns.push('A pocket or V-carve layer in this file gives no depth. Set those shapes in the list below, or name the layer with it, like POCKET_0.250.');
  { const w = Math.min(m.width, m.height), h = Math.max(m.width, m.height), out = m.role.filter((r) => r === 'outline').length;
    if (out === 1 && m.contours.length > 2 && [[48, 96], [60, 60], [48, 48], [60, 120]].some(([a, b]) => Math.abs(w - a) < 0.2 && Math.abs(h - b) < 0.2)) warns.push('The outside rectangle is the size of a full sheet. If it’s only there to show the sheet, delete it (or put it on a layer named SHEET) and upload again, so the parts are priced instead of the sheet.'); }
  if (m.tiny) warns.push(`${m.tiny} tiny speck${m.tiny > 1 ? 's' : ''} (under 1/32″) won’t be cut. Delete ${m.tiny > 1 ? 'them' : 'it'} if ${m.tiny > 1 ? 'they’re' : 'it’s'} stray points.`);
  if (warns.length) warns.push('You can still order: we’ll email you before cutting if the file needs fixing.');
  if (warns.length) { $('f-warn').innerHTML = warns.map((w) => `<span>${esc(w)}</span>`).join(''); $('f-warn').hidden = false; }
  renderFeatures(); showSample();
  $('drop').classList.add('has');
  step(sample ? 'sample opened' : 'drawing opened');
  $('drop-b').innerHTML = `<span class="fname">${esc(file.name)}</span>`;
  $('drop-s').innerHTML = `<span class="swap">${sample ? 'Upload yours' : 'Replace'}</span>`;
  update();
}
// "Try a sample drawing": one tap prices a shelf bracket, for people who came without a file. The Add button then asks for theirs.
function showSample() {
  if (!$('try')) return;   // a page saved from before this: carry on without it
  const on = !!(state.mode === 'file' && state.file && state.file.sample);
  $('try').hidden = !!state.file; $('try-on').hidden = !on;
  $('add').firstChild.textContent = on ? 'Upload your drawing ' : 'Add to order ';
}
const SAMPLE = { file: 'drawings/sample/sample-shelf-bracket.svg', material: 'baltic-birch', thickness: '0.709' };
if ($('try-b')) $('try-b').addEventListener('click', async () => {
  const m = MATERIALS[SAMPLE.material], th = m && m.thicknesses[SAMPLE.thickness];
  try {
    const r = await fetch(SAMPLE.file);
    if (!r.ok) throw new Error(r.status);
    const text = await r.text();
    if (!picked && offered(m) && th && !th.hidden) { state.material = SAMPLE.material; state.thickness = SAMPLE.thickness; state.process = 'router'; renderMaterials(); renderThicknesses(); }
    await loadFile(new File([text], SAMPLE.file.split('/').pop()), true);
    $('board').scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'nearest' });
  } catch { fileError('We couldn’t open the sample. Refresh the page to try again, or upload your own drawing.'); }
});
function fileError(msg) { $('f-bad').textContent = msg; $('f-bad').hidden = false; state.file = null; $('f-units-row').hidden = true; showSample(); renderFeatures(); update(); }
function remeasure() {
  if (!state.file) return;
  state.file.units = $('units').value;
  const before = state.file.ops;
  state.file.m = measure(state.file.drawing, state.file.units, { rev: 2 });
  state.file.split = splitParts(state.file.drawing, state.file.units, state.file.m);
  state.file.parts = null;
  const same = state.file.m.groups.length === before.length;
  state.file.ops = state.file.m.fileOps.map((o, g) => (same && !state.file.asDrawn[g] ? before[g] : o));
  state.file.asDrawn = state.file.m.fileOps.map((o, g) => o !== 't' && (!same || state.file.asDrawn[g]));
  renderFeatures();
  update();
}
async function uploadFile(f) {
  try {
    const res = await fetch('api/upload', { method: 'POST', headers: { 'x-file-name': encodeURIComponent(f.name), 'content-type': 'application/octet-stream' }, body: f.text });
    const out = await res.json().catch(() => ({}));
    if (res.ok && out.id) return { id: out.id };
    if (res.status === 400 || res.status === 413) return { error: out.error || 'This file could not be uploaded.' };
  } catch { /* no server here: fall through */ }
  return { offline: true };
}

// ---------- cart ----------
function save() { if (cart.length) step('added to order'); quoteSent(false); try { localStorage.setItem(KEY, JSON.stringify(cart)); } catch {} }
function renderCart() {
  const c = priceCart(cart, { rush });
  const list = $('cart-list');
  list.innerHTML = c.lines.map((l, i) => `<li>
      <span class="thumb"><svg viewBox="0 0 60 60" data-i="${i}"></svg></span>
      <b>${esc(l.text)}</b>
      <span class="amt">${money(l.total)}</span>
      <span class="meta">${l.item.qty} × ${money(l.unit)}${l.discount ? ` · ${Math.round(l.discount * 100)}% off` : ''} · ${l.lead === 'order' ? (l.outOfStock ? 'out of stock, 2–3 weeks' : '2–3 weeks') : c.rushFee ? 'rush' : 'weekly batch'}${l.item.note ? ` · “${esc(l.item.note)}”` : ''}</span>
      <span class="acts">${l.item.kind === 'shape' ? `<button type="button" data-edit="${i}">Edit</button>` : ''}<button type="button" data-del="${i}">Remove</button></span>
    </li>`).join('');
  list.querySelectorAll('svg[data-i]').forEach((svg) => {
    const i = +svg.dataset.i, it = c.lines[i].item;
    drawSvg(svg, { ...drawOpts(it, cart[i] && cart[i].preview), w: 60, h: 60, pad: 6, mini: true });
  });
  $('cart-empty').hidden = c.lines.length > 0;

  // Standard or rush (Matt, 2026-12-27). Shown while there's a rush spot and every part is in stock.
  if ($('speed')) {
    $('speed').hidden = !c.rush.ok;
    $('speed').innerHTML = !c.rush.ok ? '' : [
      ['', 'Standard', 'Included', 'Ready in 7–10 days.'],
      ['1', `Rush: ready by ${rushDay(c.rush.by)}`, `+${money(c.rush.fee)}`, `${RUSH.days} business days. ${RUSH_PROMISE}`],
    ].map(([v, name, price, small]) => `<label><input type="radio" name="speed" value="${v}"${!!v === !!c.rushFee ? ' checked' : ''}><b>${name}</b><em>${price}</em><small>${small}</small></label>`).join('');
    $('speed-note').hidden = c.rush.ok || !(['order', 'big', 'stock'].includes(c.rush.why) || (c.rush.why === 'full' && rush));
    $('speed-note').innerHTML = c.rush.why === 'big' ? `Rush orders here go up to ${RUSH.maxSheets} sheets of material, and this one is bigger. Need it fast? <a href="contact.html">Ask for a quote</a> or call 845-384-2994.` : c.rush.why === 'full' ? 'Our rush spots are full right now, so this is the standard time. In a hurry? Call 845-384-2994.' : c.rush.why === 'stock' ? 'No rush option on this order: we don’t have enough of this material on hand right now. In a hurry? Call 845-384-2994.' : c.rush.why === 'order' ? 'No rush option on this order: part of it needs material we order in.' : '';
    $('s-rush-row').hidden = !c.rushFee;
    $('s-rush').textContent = money(c.rushFee);
  }

  // Live shipping: price the box to the customer's ZIP (askRate). Until there's a price, shipping shows as pending.
  if (!LIVE) c.shipping = c.shipping.filter((s) => !s.liveOnly);
  const ups = c.shipping.find((s) => s.id === 'ups');
  const zipOk = /^\d{5}$/.test(zip);
  if (LIVE && ups) {
    const key = `${ups.boxes.map((b) => `${b.name} ${b.l}x${b.w}x${b.h} ${b.packedLb}`).join(',')}|${zip}`;
    if (zipOk && shipQ.key !== key) askRate(key);
    if (shipQ.key === key && shipQ.status === 'ok') Object.assign(ups, shipQ.way);
    else if (ups.liveOnly || !(shipQ.key === key && shipQ.status === 'fail')) ups.pending = true;   // an oversize box has no flat price to fall back on
  }
  // Keep the saved choice when it still applies; fall back to pickup for this render only, so a cart
  // that's still loading or briefly too big to ship doesn't erase it.
  // Shipping turns into freight, and back, as the order grows past what UPS takes.
  const has = (id) => c.shipping.some((s) => s.id === id), wayNow = wayUsed = has(way) ? way : way === 'ups' && has('freight') ? 'freight' : way === 'freight' && has('ups') ? 'ups' : 'pickup';
  const lb = Math.max(1, Math.ceil((ups && ups.boxes.reduce((t, b) => t + b.packedLb, 0)) || c.weightLb)), inBoxes = ups && ups.boxes.length > 1 ? ` in ${ups.boxes.length} boxes` : '';
  const note = { pickup: 'We email you when it’s ready.',
    freight: `This order is over UPS’s size or weight limits. Pay for the parts now, and we email you the freight price: $${SHIPPING.freight.perPallet} per pallet plus the carrier’s charge, paid before it ships.`,
    ups: !LIVE || !ups ? `About ${lb} lb, packed flat${inBoxes}.` : ups.pending ? (shipQ.status === 'fail' ? 'No price yet.' : zipOk ? 'Getting the label price…' : 'Enter your ZIP code below for the price.') : `About ${lb} lb packed${inBoxes}${ups.live ? `, to ${ups.live.zip}` : ''}.${ups.boxes.some((b) => b.l > 48 || b.w > 30 || b.l + 2 * (b.w + b.h) > 105 || b.packedLb > 50) ? ' UPS charges extra for a box this big.' : ''}` };
  const ways = c.shipping.slice();
  if (c.upsEnabled && c.lines.length && !ups && !has('freight')) ways.push({ id: 'ups', label: 'Shipping', off: true });
  const price = (s) => (s.off ? '–' : s.quoted ? 'Priced later' : s.pending ? (zipOk ? '…' : 'ZIP?') : s.amount ? money(s.amount) : 'Free');
  $('ways').innerHTML = ways.map((s) => `<label class="${s.off ? 'off' : ''}"><input type="radio" name="way" value="${s.id}"${s.id === wayNow ? ' checked' : ''}${s.off ? ' disabled' : ''}><b>${esc(s.label)}</b><em>${price(s)}</em><small>${s.off ? 'We can’t price shipping for parts this big right now. Pick up, or call 845-384-2994.' : note[s.id] || ''}</small></label>`).join('');
  const w = c.shipping.find((s) => s.id === wayNow);
  // The ZIP box shows under the choices while shipping is picked.
  $('ship-zip').hidden = !(LIVE && ups && wayNow === 'ups');
  if (document.activeElement !== $('zip')) $('zip').value = zip;
  $('zip-note').textContent = !LIVE || !ups ? '' : shipQ.status === 'fail' && shipQ.key.endsWith(`|${zip}`) && zipOk
    ? (shipQ.error || (ups.liveOnly ? 'We couldn’t get a UPS price just now. Try again in a few minutes, or call 845-384-2994.' : 'We couldn’t get a live price just now, so this is our standard rate.'))
    : !ups.pending ? (ups.liveOnly ? 'UPS Ground, plus packing.' : 'UPS Ground or USPS Ground Advantage, whichever costs less, plus packing.') : '';
  $('s-sub').textContent = money(c.partsTotal);
  $('s-draw-row').hidden = !c.drawingFee;
  $('s-draw-lab').textContent = `Drawing setup (${c.drawings} design${c.drawings > 1 ? 's' : ''})`;
  $('s-draw').textContent = money(c.drawingFee);
  $('s-setup-row').hidden = !c.setupFee;
  $('s-setup').textContent = money(c.setupFee);
  $('s-setup-lab').textContent = `Setup (${setupWords(c)})`;
  $('s-draw-note').hidden = !c.drawingFee;
  $('s-draw-note').textContent = c.drawingFee ? `Parts built here with holes include a one-time ${money(SHOP.drawingFee)} drawing setup per design: we lay out and check the cut file before cutting. Plain shapes and your own SVG or DXF skip it.` : '';
  $('s-min-row').hidden = !c.minimumCharge;
  $('s-min').textContent = money(c.minimumCharge);
  const low = minimumNote(c);
  $('s-min-lab').textContent = low ? low.label : '';
  $('s-way-lab').textContent = w.id === 'pickup' ? 'Pickup' : w.quoted ? 'Freight' : 'Shipping';
  $('s-tot-lab').textContent = ex.on ? (w.quoted ? 'Total before freight, tax exempt' : 'Total, tax exempt') : w.quoted ? 'Total before tax and freight' : 'Total before tax';
  $('s-way').textContent = w.quoted ? 'Priced later' : w.pending ? (zipOk ? '…' : 'Enter ZIP') : w.amount ? money(w.amount) : 'Free';
  const off = dealOff(c);
  if ($('s-code-row')) { $('s-code-row').hidden = !off; $('s-code-lab').textContent = `${Math.round(CODE.pct * 100)}% off, ${CODE.name}`; $('s-code').textContent = `-${money(off)}`; }
  $('s-tot').textContent = money(c.subtotal - off + (w.pending ? 0 : w.amount));
  $('lead-fine').textContent = c.lines.length ? `${c.rushFee ? '' : `${SHOP.batch} `}${w.quoted ? c.lead.text.replace(' Shipping adds 2–5 days.', '') : c.lead.text}` : SHOP.batch;
  $('checkout').disabled = !c.lines.length || c.belowMinimum || !!w.pending;
  $('qm').hidden = !c.lines.length;
  $('c-err').textContent = '';
  if (c.lines.length) seen.order({ subtotal: +(c.subtotal - c.rushFee).toFixed(2), way: w.id, ship: ups && !ups.pending && ups.amount ? ups.amount : null });
  showMinimum($('s-min-note'), low);
  return c;
}
// Ask the server for the live shipping price of this cart's box to the ZIP. A late answer for an old cart or ZIP is dropped.
let askT2 = 0;
function askRate(key) {
  shipQ = { key, status: 'loading', way: null, error: '' };
  clearTimeout(askT2);
  askT2 = setTimeout(async () => {
    let out = null, bad = '';
    try {
      const res = await fetch('api/ship-rate', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ items: cart.map(({ preview, ...x }) => x), zip }) });
      out = await res.json().catch(() => null);
      if (res.status === 400 && out && out.error) bad = out.error;
    } catch { out = null; }
    if (shipQ.key !== key) return;
    shipQ = out && out.ok && out.way ? { key, status: 'ok', way: out.way, error: '' } : { key, status: 'fail', way: null, error: bad };
    renderCart();
  }, 200);
}
function orderText(c) {
  const w = c.shipping.find((s) => s.id === wayUsed) || c.shipping[0];
  const files = c.lines.filter((l) => l.item.kind === 'file').map((l) => l.item.fileName);
  return ['Custom cut order from hudsoncnc.com', '',
    ...c.lines.map((l, i) => `${i + 1}. ${l.text}\n   Qty ${l.item.qty} × ${money(l.unit)} = ${money(l.total)}${l.item.kind === 'file' ? `\n   ${l.item.cutLength}″ of cutting, ${l.item.pierces} cut paths, units: ${l.item.units}${l.item.insideRadius != null ? `, tightest inside corner ${l.item.insideRadius}″` : ''}` : ''}${l.item.note ? `\n   Note: ${l.item.note}` : ''}`),
    '', `Parts: ${money(c.partsTotal)}`, ...(c.drawingFee ? [`Drawing setup (${c.drawings}): ${money(c.drawingFee)}`] : []), ...(c.setupFee ? [`Setup (${setupWords(c)}): ${money(c.setupFee)}`] : []), ...(c.minimumCharge ? [`${c.minimumKind === 'sign' ? 'Sign order minimum' : 'Small-order minimum'}: ${money(c.minimumCharge)}`] : []), ...(c.rushFee ? [`Rush order, ready by ${rushDay(c.rush.by)}: ${money(c.rushFee)}`] : []), `${w.label}: ${w.pending || w.quoted ? 'please quote' : w.amount ? money(w.amount) : 'Free'}`, ...(dealOff(c) ? [`Code ${CODE.name}: -${money(dealOff(c))}`] : []), `Total before tax: ${money(c.subtotal - dealOff(c) + (w.pending ? 0 : w.amount))}`,
    files.length ? `\nDrawings to attach: ${files.join(', ')}` : '', '',
    'Name:', 'Phone:', 'Shipping address (if shipping):'].join('\n');
}

// ---------- events ----------
document.addEventListener('change', (e) => {
  const t = e.target;
  if (t.name === 'mode') { setMode(t.value); renderFeatures(); }
  else if (t.name === 'mat') { picked = true; blankAuto = true; state.material = t.value; state.process = startMachine(MATERIALS[t.value]); renderThicknesses(); fixOps(); renderFeatures(); }
  else if (t.name === 'th') { picked = true; state.thickness = t.value; syncPicks(); renderProcs(); if (MATERIALS[state.material].sign) renderBlanks(); fixOps(); renderFeatures(); }
  else if (t.name === 'proc') { state.process = t.value; renderProfiles(); fixOps(); renderFeatures(); }
  else if (t.closest && t.closest('#feat-list')) {
    const li = t.closest('li'), g = +li.dataset.g, f = state.file;
    if (t.matches('[data-op]')) f.ops[g] = t.value === 'p' ? Math.min(0.125, maxPocket(realThickness())) : t.value === 'v' ? `v${Math.min(VCARVE.def, maxVcarve(realThickness()))}` : t.value;
    else if (t.matches('[data-depth]')) f.ops[g] = vDepth(f.ops[g]) ? `v${parseFloat(t.value)}` : parseFloat(t.value);
    f.asDrawn[g] = false; state.sel = g; renderFeatures(); update(); return;
  }
  else if (t.name === 'shape') state.shape = t.value;
  else if (t.name === 'way') { way = t.value; try { localStorage.setItem(WAY_KEY, way); } catch {} renderCart(); if (way === 'ups' && LIVE && !/^\d{5}$/.test(zip)) $('zip').focus(); return; }
  else if (t.name === 'speed') { rush = !!t.value; try { sessionStorage.setItem(RUSH_KEY, rush ? '1' : ''); } catch {} renderCart(); const on = $('speed').querySelector(':checked'); if (on) on.focus({ preventScroll: true }); return; }
  else if (t.id === 'zip') return;
  else if (t.id === 'file') { loadFile(t.files[0]); t.value = ''; return; }
  else if (t.id === 'units') { remeasure(); return; }
  else if (t.name === 'split') state.file.how = t.value;
  update();
});
['w', 'h', 'r', 'n', 'hs', 'hi', 'note', 'q'].forEach((id) => $(id).addEventListener('input', update));
// ZIP for live shipping prices: digits only, the first five (a ZIP+4 pasted in works too).
$('zip').addEventListener('input', () => {
  const v = $('zip').value.replace(/\D/g, '').slice(0, 5);
  if (v === zip) return;
  zip = v;
  try { localStorage.setItem(ZIP_KEY, zip); } catch {}
  renderCart();
});
$('zip').addEventListener('blur', () => { $('zip').value = zip; });
['holes', 'edge', 'color', 'tight', 'profile', 'profile-in'].forEach((id) => $(id) && $(id).addEventListener('change', update));
$('blank').addEventListener('change', () => { blankAuto = false; update(); });
$('breaks').addEventListener('click', (e) => { const b = e.target.closest('[data-q]'); if (!b) return; $('q').value = b.dataset.q; touched = true; update(); const on = $('breaks').querySelector('.on'); if (on) on.focus({ preventScroll: true }); });
$('q-dn').addEventListener('click', () => { $('q').value = Math.max(1, (parseInt($('q').value, 10) || 1) - 1); update(); });
$('q-up').addEventListener('click', () => { $('q').value = Math.min(SHOP.maxQty, (parseInt($('q').value, 10) || 0) + 1); update(); });
$('cc-svg').addEventListener('click', (e) => { const h = e.target.closest('[data-g]'); if (h) selectFeature(+h.dataset.g, true); });
$('feat-list').addEventListener('focusin', (e) => { const li = e.target.closest('li'); if (li && +li.dataset.g !== state.sel) selectFeature(+li.dataset.g, false); });

// ---------- "describe what you need" ----------
let askT = 0;
$('ask').addEventListener('input', () => { clearTimeout(askT); askT = setTimeout(applyAsk, 350); });
// Start over: clear the request and put the shape fields back to their defaults (material stays).
$('ask-reset').addEventListener('click', () => {
  $('ask').value = ''; $('ask-out').innerHTML = ''; $('ask-fix').hidden = true;
  state.shape = 'rect';
  $('w').value = 12; $('h').value = 8; $('r').value = 0.5; $('n').value = 6;
  $('holes').value = 'none'; $('hs').value = '3/16'; $('hi').value = ''; $('q').value = 1;
  document.querySelectorAll('input[name=shape]').forEach((r) => { r.checked = r.value === state.shape; });
  update();
  $('ask').focus();
});
function applyAsk() {
  const text = $('ask').value.trim();
  $('ask-fix').hidden = !text;
  if (!text) { $('ask-out').innerHTML = ''; return; }
  const { found, said, missing } = parseRequest(text, MATERIALS);
  if (found.material && !offered(MATERIALS[found.material])) delete found.material;
  if (found.thickness && !(found.material || state.material) || (found.thickness && (MATERIALS[found.material || state.material].thicknesses[found.thickness] || {}).hidden)) delete found.thickness;
  if (found.material && found.material !== state.material) {
    state.material = found.material;
    state.process = startMachine(MATERIALS[found.material]);
    renderMaterials(); renderThicknesses();
  }
  if (found.material || found.thickness) picked = true;
  if (found.thickness) { state.thickness = found.thickness; renderThicknesses(); }
  if (found.process) { state.process = found.process; renderProcs(); }
  const wantedLaser = laserPaused() && (found.process === 'laser' || (found.thickness && (MATERIALS[state.material].thicknesses[found.thickness] || {}).laserOnly));
  if (found.shape) state.shape = found.shape;
  if (found.width) $('w').value = +found.width.toFixed(3);
  if (found.height) $('h').value = +found.height.toFixed(3);
  if (found.radius) $('r').value = found.radius;
  if (found.sides) $('n').value = found.sides;
  // A new part with no holes mentioned starts with none, so holes from an earlier request don't carry over.
  if (found.holes) $('holes').value = found.holes; else if (found.shape) $('holes').value = 'none';
  if (found.holeSize) $('hs').value = fmtFrac(+found.holeSize).replace('″', '');
  if (found.holeInset) $('hi').value = fmtFrac(+found.holeInset).replace('″', ''); else if (found.shape) $('hi').value = '';
  if (found.qty) $('q').value = Math.min(found.qty, SHOP.maxQty); else if (found.shape) $('q').value = 1;
  document.querySelectorAll('input[name=shape]').forEach((r) => { r.checked = r.value === state.shape; });
  renderProcs();
  $('ask-out').innerHTML = (said.length ? `<b>Got it:</b> ${esc(said.join(', '))}. ` : '') + (missing.length ? `<em>Still need ${esc(missing.join('; '))}.</em>` : said.length ? 'Check the details below.' : '<em>We couldn’t read a size from that. Try something like “10 rectangles 3 x 6 in 1/4 birch”.</em>')
    + (wantedLaser ? ` <em>Laser cutting is paused until ${LASER_BACK.day}, so this shows ${esc(MATERIALS[state.material].thicknesses[state.thickness].label)} on the CNC router.</em>` : '');
  update();
}

const drop = $('drop');
// "Upload a drawing" opens the file picker when there's no drawing yet, so pressing it always does something.
$('up-btn').addEventListener('click', () => { if (!state.file || state.file.sample) $('file').click(); });
// Phones and tablets: no type filter on the picker. iOS and Android grey out .dxf (and often .svg) files they
// can't map to a type, so the filter blocks the very files we want. The name check in loadFile still rejects other files.
// Computers with a mouse keep the filter so the picker opens on SVG and DXF files.
if (matchMedia('(pointer: fine)').matches && !/iPhone|iPad|iPod|Android/i.test(navigator.userAgent) && !(navigator.maxTouchPoints > 1 && /Mac/.test(navigator.platform))) $('file').accept = '.svg,.dxf,image/svg+xml';
['dragenter', 'dragover'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('over'); }));
['dragleave', 'drop'].forEach((ev) => drop.addEventListener(ev, () => drop.classList.remove('over')));
drop.addEventListener('drop', (e) => { e.preventDefault(); loadFile(e.dataTransfer.files[0]); });

$('cc-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (state.mode === 'file' && state.file && state.file.sample) { $('file').click(); return; }
  const spec = readSpec();
  if (!spec) return;
  const n = normalize(spec), hasParts = state.mode === 'file' && state.file && state.file.split;
  if (!n.ok && !hasParts) { $('p-err').textContent = n.errors.join(' '); return; }
  const btn = $('add');
  const item = { ...n.item };
  // A file with several parts, priced apart: every part goes in the order as its own line, all from the one upload.
  const sp = splitPrice(spec, n.ok && !blocked(n.item), n.ok ? priceItem(n.item).total : 0);
  if (sp) {
    if (!sp.ok) { $('p-err').textContent = sp.errors.join(' '); return; }
    if (cart.length + sp.list.length > 25) { $('p-err').textContent = 'An online order holds up to 25 different parts. Start a project and send us the file for a quote.'; return; }
    btn.disabled = true; btn.firstChild.textContent = 'Uploading… ';
    const up = await uploadFile(state.file);
    btn.disabled = false; btn.firstChild.textContent = 'Add to order ';
    if (up.error) { $('p-err').textContent = up.error; return; }
    sp.list.forEach((x, i) => cart.push({ ...x.n.item, ...(up.id ? { fileId: up.id } : {}), preview: previewPath(state.file.split[i].m, 600) }));
    seen.added(board(), cart.slice(-sp.list.length));
    save(); renderCart();
    $('cart').scrollIntoView({ behavior: reduce ? 'auto' : 'smooth' });
    return;
  }
  if (!n.ok) { $('p-err').textContent = n.errors.join(' '); return; }
  if (item.kind === 'file') {
    btn.disabled = true; btn.firstChild.textContent = 'Uploading… ';
    const up = await uploadFile(state.file);
    btn.disabled = false; btn.firstChild.textContent = 'Add to order ';
    if (up.error) { $('p-err').textContent = up.error; return; }
    if (up.id) item.fileId = up.id;
    item.preview = previewPath(state.file.m, 600);
  }
  cart.push(item); seen.added(board(), [item]); groupOf.set(item, board()); if (item.kind === 'shape') shapeGroup = seen.newGroup();
  save(); renderCart();
  btn.firstChild.textContent = 'Added '; setTimeout(() => { btn.firstChild.textContent = 'Add to order '; }, 1400);
  $('cart').scrollIntoView({ behavior: reduce ? 'auto' : 'smooth' });
});

$('cart-list').addEventListener('click', (e) => {
  const del = e.target.closest('[data-del]'), ed = e.target.closest('[data-edit]');
  if (del) { cart.splice(+del.dataset.del, 1); save(); renderCart(); }
  if (ed) {
    const it = cart[+ed.dataset.edit];
    shapeGroup = groupOf.get(it) || seen.newGroup(); picked = true;
    setMode('shape');
    Object.assign(state, { material: it.material, thickness: it.thickness, shape: it.shape, process: it.process || 'router' });
    renderMaterials(); renderThicknesses(); renderStatic();
    $('w').value = it.width; $('h').value = it.height; $('r').value = it.radius || 0.5; $('n').value = it.sides || 6;
    $('holes').value = it.holes; $('hs').value = fmtFrac(parseFloat(it.holeSize)).replace('″', ''); $('hi').value = it.holeInset ? fmtFrac(it.holeInset).replace('″', '') : ''; $('edge').value = it.edge; $('q').value = it.qty; $('note').value = it.note || ''; $('tight').checked = !!it.tight;
    if ($('profile')) { $('profile').value = it.profile || ''; $('profile-in').checked = !!it.profileIn; }
    if (it.color) $('color').value = it.color;
    if (it.blank) { blankAuto = false; renderBlanks(); $('blank').value = it.blank; }
    cart.splice(+ed.dataset.edit, 1); save(); renderCart(); update();
    $('build').scrollIntoView({ behavior: reduce ? 'auto' : 'smooth' });
  }
});

function showFallback(c) {
  $('fallback').hidden = false;
  const files = c.lines.filter((l) => l.item.kind === 'file');
  $('fb-attach').textContent = files.length ? ` with your drawing${files.length > 1 ? 's' : ''} attached` : '';
  const body = orderText(c);
  $('mail-order').href = `mailto:hudsonvalleycnc@gmail.com?subject=${encodeURIComponent('Custom cut order')}&body=${encodeURIComponent(body)}`;
  $('copy-order').onclick = async () => { try { await navigator.clipboard.writeText(body); $('copy-order').textContent = 'Copied'; } catch { $('copy-order').textContent = 'Copy failed'; } };
}
$('checkout').addEventListener('click', async () => {
  const c = renderCart();
  const btn = $('checkout');
  // Nobody pays without agreeing to the terms; the server checks it again.
  if (!$('agree').checked) { $('agree-err').textContent = 'Please tick this box to agree to the terms before you check out.'; $('agree').focus(); return; }
  const exBad = exemptProblem();
  if (exBad) { $('ex-err').textContent = exBad[1]; $(exBad[0]).focus(); return; }
  step('checkout opened'); seen.checkout();
  btn.disabled = true; btn.firstChild.textContent = 'Opening checkout… ';
  $('c-err').textContent = '';
  try {
    const res = await fetch('api/checkout', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ items: cart.map(({ preview, ...x }) => x), delivery: wayUsed, zip, ...(c.rushFee ? { rush: c.rush.by } : {}), ...(deal ? { code: deal.code, codeEmail: deal.email } : {}), ...(ex.on ? { exempt: { reason: ex.reason, email: ex.email, name: ex.name, file: ex.file } } : {}), visits: seen.visits(), source: cameFrom(), terms: TERMS.version }) });
    const out = await res.json().catch(() => ({}));
    if (res.ok && out.url) {
      // What the order comes to before shipping and tax, for ads.js on the page after paying.
      try { localStorage.setItem('hvcnc-checkout', String(+(c.subtotal - dealOff(c)).toFixed(2))); } catch { /* not kept */ }
      location.href = out.url; return;
    }
    // The last rush spot went, or stock ran out, while the page was open: load both again, and show the standard price.
    if (out.rush && out.rush !== 'moved') { await fetchSettings(); renderCart(); }
    if (out.code === 'no') { setDeal(null); showDeal(); renderCart(); }
    if (out.exempt === 'no') { $('ex-err').textContent = out.error; $('ex-box').scrollIntoView({ block: 'center', behavior: reduce ? 'auto' : 'smooth' }); }
    else if (res.status === 400 && out.error) $('c-err').textContent = out.error;
    else showFallback(c);
  } catch { showFallback(c); }
  btn.disabled = false; btn.firstChild.textContent = 'Check out securely ';
});

// ---------- discount code (worker/codes.js) ----------
function showDeal() {
  if (!$('code-form')) return;   // an older copy of the page
  $('code-go').textContent = deal ? 'Remove code' : 'Apply code';
  $('code').readOnly = $('code-email').readOnly = !!deal;
  if (deal) { $('code').value = deal.code; $('code-email').value = deal.email; $('code-box').open = true; }
  $('code-ok').textContent = deal ? `${Math.round(CODE.pct * 100)}% off is applied. It doesn’t include rush, shipping, or tax.` : '';
}
if ($('code-form')) {
  // The printed card's QR code opens this page with ?code=THANKS10.
  const given = new URLSearchParams(location.search).get('code');
  if (!deal && isCode(given)) { $('code').value = CODE.name; $('code-box').open = true; }
  showDeal();
  $('code-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = $('code-err'), btn = $('code-go'), code = $('code').value.trim(), email = $('code-email').value.trim();
    err.textContent = '';
    if (deal) { setDeal(null); showDeal(); renderCart(); return; }
    btn.disabled = true;
    try {
      const res = await fetch('api/code', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code, email }) });
      const out = await res.json().catch(() => ({}));
      if (res.ok && out.ok) { setDeal({ code: CODE.name, email }); showDeal(); renderCart(); }
      else err.textContent = out.error || 'We couldn’t check that code. Try again in a minute.';
    } catch { err.textContent = 'We couldn’t reach the server. Check your connection and try again.'; }
    btn.disabled = false;
  });
}

// ---------- tax exempt (exempt.js, worker/exempt.js) ----------
let exBusy = false;
// What's missing before checkout: [the field, what to say], or null.
function exemptProblem() {
  if (!ex.on) return null;
  if (!ex.reason) return ['ex-why', 'Pick the reason your order is tax exempt.'];
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(ex.email || '')) return ['ex-email', 'Enter your email address.'];
  if (ex.reason === ON_FILE) return null;
  if (!(ex.name || '').trim()) return ['ex-name', 'Enter the name on your form.'];
  if (exBusy) return ['ex-file', 'Your form is still uploading. Try again in a moment.'];
  return ex.file ? null : ['ex-file', 'Add your completed form.'];
}
// Updated as they type, not when they leave a box: a line that appears then moves the button they're pressing.
function exReady() {
  const onFile = ex.reason === ON_FILE;
  $('ex-ok').textContent = ex.on && !exBusy && !exemptProblem() ? `No sales tax will be charged.${onFile ? '' : ' We check your form before cutting and email you if it needs a fix.'}` : '';
}
function showEx() {
  const r = REASONS[ex.reason], onFile = ex.reason === ON_FILE;
  $('ex-on').checked = !!ex.on; $('ex-body').hidden = !ex.on;
  $('ex-why').value = ex.reason || ''; $('ex-email').value = ex.email || ''; $('ex-name').value = ex.name || '';
  $('ex-new').hidden = onFile || !r;
  $('ex-form').innerHTML = onFile ? 'Use the email from the order you sent it with.' : r ? `You need ${esc(r.form)}.${r.url ? ` <a href="${r.url}" target="_blank" rel="noopener">Get the blank form</a>` : ''}${r.help ? ` ${esc(r.help)}` : ''}` : 'We need a New York form for orders picked up or shipped in New York. Other states’ forms don’t count here.';
  $('ex-seller').textContent = r && ex.reason !== 'government' ? `Sign and date it, and put this as the seller: ${SELLER}.` : '';
  $('ex-pick').classList.toggle('has', !!ex.file);
  $('ex-file-lab').textContent = exBusy ? 'Uploading…' : ex.file ? `${ex.fileName} (tap to change)` : 'Add your completed form (PDF or photo)';
  exReady();
}
if ($('ex-on')) {
  $('ex-why').insertAdjacentHTML('beforeend', `${Object.entries(REASONS).map(([k, r]) => `<option value="${k}">${esc(r.label)}</option>`).join('')}<option value="${ON_FILE}">You already have my certificate on file</option>`);
  $('ex-file').accept = CERT.accept;
  const changed = (d) => { $('ex-err').textContent = ''; setEx(d); showEx(); };
  $('ex-on').addEventListener('change', (e) => { changed({ on: e.target.checked, email: ex.email || (deal ? deal.email : '') }); renderCart(); });
  $('ex-why').addEventListener('change', (e) => changed({ reason: e.target.value }));
  $('ex-email').addEventListener('input', (e) => { const v = e.target.value; setEx({ email: v.trim() }); $('ex-err').textContent = ''; exReady(); });
  $('ex-name').addEventListener('input', (e) => { setEx({ name: e.target.value }); $('ex-err').textContent = ''; exReady(); });
  $('ex-file').addEventListener('change', async (e) => {
    const f = e.target.files[0]; e.target.value = '';
    if (!f || exBusy) return;
    let bad = f.size > CERT.max ? 'Files up to 10 MB, please.' : '';
    if (!bad) {
      exBusy = true; changed({});
      try {
        const res = await fetch('api/exempt/upload', { method: 'POST', headers: { 'x-file-name': encodeURIComponent(f.name), 'content-type': 'application/octet-stream' }, body: f });
        const out = await res.json().catch(() => ({}));
        if (res.ok && out.id) setEx({ file: out.id, fileName: out.name }); else bad = (res.status < 500 && out.error) || 'We couldn’t upload your form. Try again in a minute, or call 845-384-2994.';
      } catch { bad = 'We couldn’t reach the server. Check your connection and try again.'; }
      exBusy = false;
    }
    changed({}); $('ex-err').textContent = bad;
  });
  showEx();
}

$('agree').addEventListener('change', () => { $('agree-err').textContent = ''; });

// ---------- email me this price (worker/quote-mail.js) ----------
function quoteSent(on, text = '') { const f = $('qm'); if (!f) return; f.classList.toggle('sent', on); $('qm-ok').textContent = text; if (!on) $('qm-err').textContent = ''; }
$('qm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = $('qm-go'), email = $('qm-email').value.trim(), err = $('qm-err');
  err.textContent = '';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { err.textContent = 'Enter your email address.'; $('qm-email').focus(); return; }
  btn.disabled = true; btn.textContent = 'Sending…';
  let out = {};
  try {
    const res = await fetch('api/quote-email', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, leave_blank: $('qm').elements.leave_blank.value, items: cart.map(({ preview, ...x }) => x), delivery: wayUsed, zip, rush, visits: seen.visits(), source: cameFrom() }) });
    out = await res.json().catch(() => ({}));
    if (res.ok && out.ok) { step('price emailed'); quoteSent(true, `Sent to ${email}. The link in it brings back these parts and drawings for 30 days.`); }
    else err.textContent = out.error || 'The email didn’t go out. Your order is still saved in this browser.';
  } catch { err.textContent = 'We couldn’t reach the server. Check your connection and try again.'; }
  btn.disabled = false; btn.textContent = 'Email it';
});

// The "?" note opens on hover or focus; a tap toggles it on phones.
const info = $('proc-info');
info.querySelector('button').addEventListener('click', (e) => { e.stopPropagation(); info.classList.toggle('open'); });
document.addEventListener('click', (e) => { if (!info.contains(e.target)) info.classList.remove('open'); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') info.classList.remove('open'); });
$('proc-tip').querySelector('[data-kerf]').textContent = LASER.kerf;

// Numbers in the page copy come from the live prices, so the page and the cart always agree.
document.querySelectorAll('[data-maxbreak]').forEach((el) => { el.textContent = `Up to ${maxBreak()}% off`; });
document.querySelectorAll('[data-minimum]').forEach((el) => { el.textContent = `${money(SHOP.orderMinimum).replace('.00', '')} minimum`; });
// Every screen starts on "Upload a drawing", phones too (Matt, 2026-12-23).
if (matchMedia('(pointer: coarse)').matches) $('drop-b').textContent = 'Tap to choose an SVG or DXF';
renderMaterials(); renderThicknesses(); renderStatic(); setMode('file'); update(); renderCart();

// ---------- hand-off from the homepage's instant price tool ----------
// A dropped drawing arrives once in sessionStorage; a typed request arrives as ?ask=.
{
  let h = null;
  try { h = JSON.parse(sessionStorage.getItem('hvcnc-quote') || 'null'); sessionStorage.removeItem('hvcnc-quote'); } catch { h = null; }
  const ask = (new URLSearchParams(location.search).get('ask') || '').trim().slice(0, 300);
  // ?item=<key>: a ready-to-order part (ready.js), with its drawing opened and its material picked. &in= picks another it comes in.
  const ready = Object.hasOwn(READY, new URLSearchParams(location.search).get('item') || '') ? READY[new URLSearchParams(location.search).get('item')] : null;
  if (ready) {
    const [mat, th] = [[ready.material, ready.thickness], ...ready.also].find(([m]) => m === new URLSearchParams(location.search).get('in')) || [ready.material, ready.thickness];
    if (MATERIALS[mat] && offered(MATERIALS[mat]) && MATERIALS[mat].thicknesses[th] && !MATERIALS[mat].thicknesses[th].hidden) { state.material = mat; state.thickness = th; state.process = 'router'; renderMaterials(); renderThicknesses(); }
    picked = true; setMode('file');
    fetch(ready.file).then((r) => (r.ok ? r.text() : Promise.reject(new Error(r.status)))).then((text) => loadFile(new File([text], ready.file.split('/').pop())))
      .catch(() => fileError('We couldn’t open that drawing. Refresh the page to try again.'));
    requestAnimationFrame(() => $('build').scrollIntoView({ block: 'start' }));
  } else if (h && h.kind === 'file' && typeof h.text === 'string' && typeof h.name === 'string') {
    setMode('file');
    loadFile(new File([h.text], h.name));
  } else if (ask) {
    setMode('shape'); touched = true;
    $('ask').value = ask;
    applyAsk();
  }
  if ((h && h.kind === 'file') || ask) requestAnimationFrame(() => $('build').scrollIntoView({ block: 'start' }));
}

// ---------- a saved quote from Claude or ChatGPT (?quote=<id>) ----------
// The pricing connector (/mcp) saves the parts it priced and links here. They're priced again with today's numbers and
// shown in a panel above the tabs. Nothing goes into the order until the customer presses the button.
const QUOTE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// A part's preview goes into the page as SVG path data, so only path data is taken.
const PATH_DATA = /^[MmLlHhVvCcSsQqTtAaZz0-9eE+\-.,\s]*$/;
function quoteItem(raw) {
  try {
    const n = normalize(raw);
    // A drawing without its stored file can't be checked out.
    if (!n.ok || blocked(n.item) || (n.item.kind === 'file' && !n.item.fileId)) return null;
    const d = raw.preview;
    return n.item.kind === 'file' && typeof d === 'string' && d.length <= 200000 && PATH_DATA.test(d) ? { ...n.item, preview: d } : n.item;
  } catch { return null; }
}
// Takes ?quote off the address, so a refresh doesn't offer the same parts again.
function dropQuoteParam() {
  const u = new URL(location.href);
  u.searchParams.delete('quote'); u.searchParams.delete('utm_source');
  if (/^#again=/.test(u.hash)) u.hash = '';
  history.replaceState(history.state, '', u.pathname + u.search + u.hash);
}
const count = (n) => `${n} part${n === 1 ? '' : 's'}`;
function quoteMessage(title, text) {
  $('sq').innerHTML = `<h2>${title}</h2><p>${text}</p>`;
}
async function showQuote(id, past = '') {   // past: the private id of a paid order, to order its parts again
  const box = $('sq');
  box.hidden = false;
  const show = () => requestAnimationFrame(() => box.scrollIntoView({ block: 'start' }));
  const missing = () => past ? quoteMessage('We couldn’t find that order', 'Check that the whole link was copied, or call 845-384-2994 and we’ll set it up again.') : quoteMessage('We couldn’t find that quote', 'Check that the whole link was copied, or ask for a new price. You can also price your parts right here.');
  if (!QUOTE_ID.test(id)) { missing(); show(); return; }
  const title = past ? 'Order these parts again' : 'Your saved quote';
  quoteMessage(title, 'Loading…');
  show();
  let res, out;
  try {
    res = await fetch(past ? `api/again/${id}` : `api/quote/${id}`);
    out = await res.json().catch(() => null);
  } catch { res = null; }
  if (res && res.status === 410) return quoteMessage('This quote has expired', 'Saved quotes last 30 days. Ask for a new price, or price your parts right here.');
  if (res && res.status === 404) return missing();
  if (!res || !res.ok || !out || !Array.isArray(out.items)) return quoteMessage('We couldn’t load your quote', 'Refresh the page to try again. If it still doesn’t load, call 845-384-2994.');

  const sent = out.items.slice(0, 25);
  const items = sent.map(quoteItem).filter(Boolean);
  const left = sent.length - items.length;
  if (!items.length) return quoteMessage('This quote can’t be ordered online now', 'Its material, size, or drawing is no longer available in the price tool. Price your parts again here, or <a class="link" href="contact.html">ask us for a quote</a>.');
  const c = priceCart(items);
  const row = (label, amount, cls = '') => `<div class="${cls}"><span>${label}</span><span>${money(amount)}</span></div>`;
  box.innerHTML = `<h2>${title}</h2>
    <p>${past ? `The parts from order ${esc(out.number)}, priced` : 'Priced'} with today’s prices. Nothing is in your order until you add it.</p>
    <ul>${c.lines.map((l) => `<li>
      <span class="thumb"><svg viewBox="0 0 60 60" aria-hidden="true"></svg></span>
      <span class="what"><b>${esc(l.text)}</b><small>${l.item.qty} × ${money(l.unit)}${l.discount ? ` · ${Math.round(l.discount * 100)}% off` : ''}${l.outOfStock ? ' · out of stock, 2–3 weeks' : ''}${l.item.note ? ` · “${esc(l.item.note)}”` : ''}</small></span>
      <span class="amt">${money(l.total)}</span></li>`).join('')}</ul>
    ${left ? `<p class="sq-warn">${count(left)} in this quote can’t be ordered online now, so ${left === 1 ? 'it is' : 'they are'} left out. <a class="link" href="contact.html">Ask us for a quote →</a></p>` : ''}
    <div class="sumrows">
      ${row('Parts', c.partsTotal)}
      ${c.drawingFee ? row('Drawing setup', c.drawingFee) : ''}
      ${c.setupFee ? row(`Setup (${setupWords(c)})`, c.setupFee) : ''}
      ${c.minimumCharge ? row(minimumNote(c).label, c.minimumCharge) : ''}
      ${row('Today’s total, before tax and shipping', c.subtotal, 'tot')}
    </div>
    <p>${esc(c.lead.text)}</p>
    ${cart.length ? `<p>You already have ${count(cart.length)} in your order. These are added to them, and the order summary below shows the new total.</p>` : ''}
    <p class="sq-err" id="sq-err" role="alert"></p>
    <div class="sq-acts"><button type="button" class="btn" id="sq-add">Add ${count(items.length)} to my order <span class="arr">→</span></button><button type="button" class="btn light" id="sq-no">No thanks</button></div>`;
  box.querySelectorAll('li svg').forEach((svg, i) => drawSvg(svg, { ...drawOpts(c.lines[i].item, items[i].preview), w: 60, h: 60, pad: 6, mini: true }));
  show();
  $('sq-no').addEventListener('click', () => { dropQuoteParam(); box.hidden = true; box.innerHTML = ''; });
  $('sq-add').addEventListener('click', () => {
    const room = 25 - cart.length;
    if (items.length > room) {
      $('sq-err').textContent = `An online order holds up to 25 different parts, and yours has room for ${room} more. Remove ${count(items.length - room)} from your order below, then press Add again.`;
      return;
    }
    if (!past) seen.opened(id);
    items.forEach((x) => { const g = seen.newGroup(); seen.added(g, [x]); groupOf.set(x, g); });
    cart.push(...items); save(); renderCart();
    dropQuoteParam();
    box.innerHTML = `<h2>Added to your order</h2><p>${count(items.length)} added. <a class="link" href="#cart">Review and check out ↓</a></p>`;
    $('cart').scrollIntoView({ behavior: reduce ? 'auto' : 'smooth' });
  });
}
// #again=<id>: the parts of a past order, from its status page or our last email about it. After the #, so it never reaches
// server logs or visit counts.
{
  const id = new URLSearchParams(location.search).get('quote'), past = location.hash.match(/^#again=([a-f0-9-]{36})$/i);
  if (past) showQuote(past[1].toLowerCase(), past[1]);
  else if (id !== null) showQuote(id.trim());
}
