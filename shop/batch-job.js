// "Add to the weekly batch" on the shop's Open orders page (/admin). The section itself is made by worker/jobs.js, which also checks and
// saves everything sent from here; this reads the drawings in the browser, the same way the price page does, so each file shows its
// picture, size, and cut settings before it's added.
import { parseDrawing, measure, splitParts, previewParts, autoUnitsLabel, UNIT_CHOICES } from './drawing.js';
import { POCKET, VCARVE, vDepth, bevelOf, fmtFrac, fmtIn } from './pricing.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const plural = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;
const DATA = JSON.parse($('jb-data').textContent), MB = 1024 * 1024;
const parts = [];
let nextId = 1, ref = crypto.randomUUID(), request = '', busy = false;
const matOf = (p) => DATA.materials.find((m) => m.key === p.material), thOf = (p) => { const m = matOf(p); return m && m.th.find((t) => t.key === p.thickness); };

// What the file's layers say to do with each shape. A line that doesn't close can only be engraved.
const startOps = (m) => m.fileOps.map((o, i) => (o === 't' && !m.groups[i].closed ? 'e' : o));
const WARN = {
  text: 'This file has text that isn’t converted to outlines, so it’s left out.', image: 'This file has a picture in it. Only lines are cut.',
  use: 'This file uses linked copies (symbols or clones), which are left out. Expand them and add the file again.', block: 'This DXF uses blocks, which are left out. Explode them and add the file again.',
};
function warnings(p) {
  const m = p.m, w = p.drawing.warnings.map((x) => WARN[x]).filter(Boolean);
  if (m.openPaths) w.push(`${plural(m.openPaths, 'line')} ${m.openPaths === 1 ? 'doesn’t close into a shape, so it’s' : 'don’t close into shapes, so they’re'} set to engrave. If ${m.openPaths === 1 ? 'it' : 'they'} should be cut, close the gap in the drawing and add the file again.`);
  if (m.duplicates) w.push(`${plural(m.duplicates, 'shape')} drawn twice. The extra ${m.duplicates === 1 ? 'copy is' : 'copies are'} left out.`);
  if (m.skipped) w.push(`${plural(m.skipped, 'shape')} left out, on a layer named as a sheet, notes, dimensions, or no-cut.`);
  if (m.noDepth) w.push('A pocket or V-carve layer has no depth in its name, so it’s set to cut through. Set its depth below.');
  if (m.marksDropped) w.push('Every line here is on a pocket or engrave layer, so none of it reads as a part outline and the layer names weren’t used. Check each setting below.');
  const lo = Math.min(m.width, m.height), hi = Math.max(m.width, m.height);
  if (m.role.filter((r) => r === 'outline').length === 1 && m.contours.length > 2 && [[48, 96], [60, 60], [59.84, 59.84], [48, 48], [60, 120]].some(([a, b]) => Math.abs(lo - a) < 0.2 && Math.abs(hi - b) < 0.2)) w.push('The outside rectangle is the size of a full sheet. If it only shows the sheet, put it on a layer named SHEET and add the file again, or the whole sheet is treated as one part.');
  return w;
}

// ---------- adding files ----------
function say(msg) { $('jb-bad').textContent = msg; $('jb-bad').hidden = !msg; }
async function addText(name, text) {
  if (!/\.(dxf|svg)$/i.test(name)) return `${name}: only DXF and SVG files can be nested.`;
  if (text.length > 5 * MB) return `${name} is over 5 MB.`;
  let drawing, m;
  try { drawing = parseDrawing(text, name); m = measure(drawing, 'auto', { rev: 2 }); } catch { return `${name} couldn’t be read. Save it as DXF or SVG again.`; }
  if (!m.contours.length) return `${name} has no cut lines in it.`;
  if (!m.role.includes('outline')) return `${name} has no closed outline, so there’s no part to cut. Close the gaps in the drawing and add it again.`;
  const last = parts[parts.length - 1];
  const p = { id: nextId++, name, text, drawing, m, units: 'auto', ops: startOps(m), drawn: m.fileOps.map((o) => o !== 't'), split: splitParts(drawing, 'auto', m), material: last ? last.material : '', thickness: last ? last.thickness : '', process: last ? last.process : 'router', set: false, qty: '1', note: '', fileId: '', error: '' };
  fixOps(p); parts.push(p);
  $('jb-form').hidden = false;
  $('jb-parts').insertAdjacentHTML('beforeend', `<div class="jb-part" data-id="${p.id}"></div>`);
  draw(p);
  return '';
}
async function addFiles(files) {
  const bad = [];
  for (const f of files) {
    if (parts.length >= DATA.max) { bad.push(`Up to ${DATA.max} drawings at a time.`); break; }
    const e = f.size > 5 * MB ? `${f.name} is over 5 MB.` : await addText(f.name, await f.text());
    if (e) bad.push(e);
  }
  say(bad.join(' '));
}

// ---------- one drawing ----------
const cardOf = (p) => $('jb-parts').querySelector(`[data-id="${p.id}"]`);
const partOf = (el) => { const c = el.closest('.jb-part'); return c && parts.find((p) => p.id === +c.dataset.id); };
// The same colors as the batch's sheet pictures and the DXF layers.
function picture(p) {
  if (!p.paths) p.paths = previewParts(p.m, 20000);
  const { role, groupOf, width: w, height: h } = p.m, groups = new Map(), out = [];
  p.m.contours.forEach((c, i) => { const g = groupOf[i], k = role[i] === 'outline' || g < 0 ? 'o' : g; groups.set(k, [...(groups.get(k) || []), p.paths[i]]); });
  const style = (g) => {
    const o = p.ops[g];
    if (typeof o === 'number') return 'fill="rgba(39,174,96,.28)" stroke="#27ae60"';
    if (o === 'e') return 'fill="none" stroke="#1d4fd0" stroke-dasharray="4 3"';
    if (vDepth(o)) return 'fill="rgba(0,165,184,.18)" stroke="#00a5b8"';
    if (bevelOf(o)) return 'fill="none" stroke="#e67e22" stroke-width="3"';
    return 'fill="none" stroke="#8e44ad"';
  };
  if (groups.has('o')) out.push(`<path d="${groups.get('o').join('')}" fill="none" stroke="#c0392b" stroke-width="1.5"/>`);
  for (const [g, d] of groups) if (g !== 'o') out.push(`<path data-g="${g}" d="${d.join('')}" ${style(g)}/>`);
  const pad = Math.max(w, h) * 0.02;
  return `<svg viewBox="${-pad} ${-pad} ${w + 2 * pad} ${h + 2 * pad}" role="img" aria-label="${esc(p.name)}">${out.join('')}</svg>`;
}
function sizeLine(p) {
  const n = p.split ? p.split.reduce((t, s) => t + s.n, 0) : 1;
  return `${fmtIn(p.m.width)} × ${fmtIn(p.m.height)}${n > 1 ? `, ${n} separate parts, nested one by one` : ''}`;
}
const depths = (list, max, cur) => { const ds = list.filter((d) => d <= max + 1e-9); if (!ds.some((d) => Math.abs(d - max) < 2e-3)) ds.push(max); if (cur && !ds.some((d) => Math.abs(d - cur) < 1e-6)) ds.push(cur); return ds.sort((a, b) => a - b); };
function opRow(p, g, i) {
  const op = p.ops[i], pocket = typeof op === 'number', vd = vDepth(op), th = thOf(p), laser = p.process === 'laser', round = g.closed && Math.abs(g.len - Math.PI * g.w) < g.w * 0.08 && Math.abs(g.w - g.h) < g.w * 0.05;
  const name = !g.closed ? 'line' : round ? 'round hole' : 'cutout', size = g.closed ? `${fmtIn(g.w)} × ${fmtIn(g.h)}` : `${fmtIn(g.len)} long`, opt = (v, words, on, off) => `<option value="${v}"${on ? ' selected' : ''}${off ? ' disabled' : ''}>${words}</option>`;
  let deep = '';
  if (pocket) deep = depths(POCKET.depths, th ? th.pocket : 0.5, th && Math.abs(op - th.t) < 1e-6 ? 0 : op).map((d) => opt(d, `${fmtFrac(d)} deep`, Math.abs(d - op) < 1e-6)).join('') + (th ? opt(th.t, 'All the way through', Math.abs(op - th.t) < 1e-6) : '');
  if (vd) deep = depths(VCARVE.depths, th ? th.v : 0.5, vd).map((d) => opt(d, `up to ${fmtFrac(d)} deep`, Math.abs(d - vd) < 1e-6)).join('');
  return `<li data-g="${i}"><span>${g.n > 1 ? `${g.n} ${name}s` : name[0].toUpperCase() + name.slice(1)}<small>${size}</small></span>
    <select data-op aria-label="What to do with the ${name}, ${esc(size)}">${g.closed ? opt('t', 'Cut through', op === 't') : ''}${bevelOf(op) ? opt(op, `Bevel ${bevelOf(op)}°`, true) : ''}${g.closed ? opt('p', 'Pocket', pocket, laser) : ''}${opt('e', laser ? 'Score' : 'Engrave', op === 'e')}${opt('v', 'V-carve', !!vd, laser)}</select>
    <select data-depth aria-label="Depth"${pocket || vd ? '' : ' hidden'}>${deep}</select></li>`;
}
function draw(p) {
  const card = cardOf(p), m = matOf(p), th = thOf(p), groupsOf = (hidden) => DATA.materials.filter((x) => x.hidden === hidden).map((x) => `<option value="${esc(x.key)}"${x.key === p.material ? ' selected' : ''}>${esc(x.name)}</option>`).join('');
  const off = groupsOf(true), w = warnings(p);
  card.innerHTML = `<div class="jb-pic">${picture(p)}</div><div>
    <div class="jb-head"><div><b>${esc(p.name)}</b><div class="muted" data-size>${sizeLine(p)}</div></div><button type="button" class="light" data-remove aria-label="Remove ${esc(p.name)}">Remove</button></div>
    <div class="jb-set">
      <label class="mat">Material<select data-k="material"><option value="">Pick a material</option>${groupsOf(false)}${off ? `<optgroup label="Not on the quote page">${off}</optgroup>` : ''}</select></label>
      <label class="th">Thickness<select data-k="thickness"${m ? '' : ' disabled'}><option value="">${m ? 'Pick a thickness' : ''}</option>${m ? m.th.map((t) => `<option value="${esc(t.key)}"${t.key === p.thickness ? ' selected' : ''}>${esc(t.label)}</option>`).join('') : ''}</select></label>
      ${th && th.laser ? `<label>Machine<select data-k="process"${th.only ? ' disabled' : ''}><option value="router"${p.process === 'laser' ? '' : ' selected'}>Router</option><option value="laser"${p.process === 'laser' ? ' selected' : ''}>Laser</option></select></label>` : ''}
      <label>${p.split ? 'Copies of the whole file' : 'Quantity'}<input type="text" inputmode="numeric" data-k="qty" value="${esc(p.qty)}"></label>
      <label class="un">Drawing units<select data-k="units">${Object.entries(UNIT_CHOICES).map(([k, l]) => `<option value="${k}"${k === p.units ? ' selected' : ''}>${esc(k === 'auto' ? `${l} (${autoUnitsLabel(p.drawing)})` : l)}</option>`).join('')}</select></label>
      <label class="note">Note for the batch sheet (optional)<input type="text" data-k="note" maxlength="200" value="${esc(p.note)}"></label></div>
    ${w.length ? `<div class="jb-warn">${w.map((x) => `<p>${esc(x)}</p>`).join('')}</div>` : ''}
    ${p.m.groups.length ? `<ul class="jb-ops" aria-label="Holes, pockets, and lines">${p.m.groups.map((g, i) => opRow(p, g, i)).join('')}</ul>` : ''}
    <p class="jb-err" data-err role="alert"${p.error ? '' : ' hidden'}>${esc(p.error)}</p></div>`;
}
const redraw = (p, focus) => { draw(p); const el = focus && cardOf(p).querySelector(focus); if (el) el.focus({ preventScroll: true }); };
// Keeps the settings possible for the material. A depth from the file's own layer names stays as drawn, so if it's too deep, adding the job
// says so; one at the material's thickness (or a hair more, to be sure) goes all the way through. was: the thickness before a change, so
// a pocket set by hand to go through still does.
function fixOps(p, was) {
  const th = thOf(p), laser = p.process === 'laser';
  if (!th) return;
  p.ops = p.ops.map((o, i) => {
    const d = p.drawn[i] ? startOps(p.m)[i] : o, n = typeof d === 'number';
    if (n && ((d >= th.t - 1e-6 && d <= th.t + 0.03) || (!p.drawn[i] && was && Math.abs(d - was) < 1e-6))) return laser ? 't' : th.t;
    if (p.drawn[i]) return d;
    if (laser && (n || vDepth(d))) return 't';
    return n ? Math.min(d, th.pocket) : vDepth(d) ? `v${Math.min(vDepth(d), th.v)}` : d;
  });
}
function setMaterial(p, k, v) {
  const was = (thOf(p) || {}).t;
  if (k === 'material') { p.material = v; const m = matOf(p); if (!m || !m.th.some((t) => t.key === p.thickness)) p.thickness = m && m.th.length === 1 ? m.th[0].key : ''; } else p[k] = v;
  const th = thOf(p);
  if (th) p.process = th.only ? 'laser' : th.laser ? p.process : 'router';
  p.error = ''; fixOps(p, was);
}

$('jb-parts').addEventListener('change', (e) => {
  const p = partOf(e.target), t = e.target, k = t.dataset.k;
  if (!p) return;
  if (['material', 'thickness', 'process'].includes(k)) {
    p.set = true; setMaterial(p, k, t.value); redraw(p, `[data-k="${k}"]`);
    // Drawings whose material hasn't been picked by hand follow the one that was.
    for (const q of parts) if (!q.set) { setMaterial(q, 'material', p.material); setMaterial(q, 'thickness', p.thickness); setMaterial(q, 'process', p.process); draw(q); }
  } else if (k === 'units') {
    const was = p.ops, drawn = p.drawn;
    p.units = t.value; p.m = measure(p.drawing, p.units, { rev: 2 }); p.split = splitParts(p.drawing, p.units, p.m); p.paths = null;
    const same = p.m.groups.length === was.length;
    p.ops = startOps(p.m).map((o, i) => (same && !drawn[i] ? was[i] : o)); p.drawn = p.m.fileOps.map((o, i) => o !== 't' && (!same || drawn[i]));
    p.error = ''; fixOps(p); redraw(p, '[data-k="units"]');
  } else if (t.matches('[data-op],[data-depth]')) {
    const i = +t.closest('li').dataset.g, th = thOf(p), depth = t.matches('[data-depth]');
    p.ops[i] = depth ? (vDepth(p.ops[i]) ? `v${t.value}` : +t.value) : t.value === 'p' ? Math.min(0.25, th ? th.pocket : 0.25) : t.value === 'v' ? `v${Math.min(VCARVE.def, th ? th.v : VCARVE.def)}` : t.value;
    p.drawn[i] = false;
    const top = cardOf(p).querySelector('.jb-ops').scrollTop;
    p.error = ''; redraw(p, `li[data-g="${i}"] [data-${depth ? 'depth' : 'op'}]`); cardOf(p).querySelector('.jb-ops').scrollTop = top; light(p, i);
  }
});
$('jb-parts').addEventListener('input', (e) => { const p = partOf(e.target), k = e.target.dataset.k; if (p && (k === 'qty' || k === 'note')) { p[k] = e.target.value; e.target.removeAttribute('aria-invalid'); } });
$('jb-parts').addEventListener('click', (e) => {
  const p = partOf(e.target);
  if (!p || !e.target.closest('[data-remove]')) return;
  cardOf(p).remove(); parts.splice(parts.indexOf(p), 1);
  if (!parts.length) clear();
});
// Pointing at a hole or pocket in the list shows it in the picture.
const light = (p, g) => cardOf(p).querySelectorAll('.jb-pic path[data-g]').forEach((x) => x.classList.toggle('lit', +x.dataset.g === g));
for (const [on, off] of [['mouseover', 'mouseout'], ['focusin', 'focusout']]) {
  $('jb-parts').addEventListener(on, (e) => { const li = e.target.closest('.jb-ops li'); if (li) light(partOf(li), +li.dataset.g); });
  $('jb-parts').addEventListener(off, (e) => { const li = e.target.closest('.jb-ops li'); if (li && !li.contains(e.relatedTarget)) light(partOf(li), -1); });
}

// ---------- files from the computer ----------
const drop = $('jb-drop');
$('jb-files').addEventListener('change', async (e) => { const fs = [...e.target.files]; await addFiles(fs); e.target.value = ''; });
for (const t of ['dragenter', 'dragover']) $('add-job').addEventListener(t, (e) => { e.preventDefault(); drop.classList.add('over'); });
for (const t of ['dragleave', 'drop']) $('add-job').addEventListener(t, (e) => { e.preventDefault(); if (t === 'drop' || !$('add-job').contains(e.relatedTarget)) drop.classList.remove('over'); });
$('add-job').addEventListener('drop', (e) => { if (e.dataTransfer && e.dataTransfer.files.length) addFiles([...e.dataTransfer.files]); });

// ---------- files from a project request ----------
let requests = null;
const usable = (f) => (!/\.(dxf|svg)$/i.test(f.name) ? 'not a DXF or SVG' : f.size > 5 * MB ? 'over 5 MB' : '');
async function openRequests(pick = '') {
  const box = $('jb-req');
  box.hidden = false;
  if (!requests) {
    box.innerHTML = '<span class="muted">Getting your project requests…</span>';
    try { const r = await fetch('/admin/job/requests'); if (!r.ok) throw new Error(); requests = (await r.json()).requests; } catch { box.innerHTML = '<span>Couldn’t get your project requests. Refresh the page and try again.</span>'; return; }
  }
  if (!requests.length) { box.innerHTML = '<span>No project requests with files yet.</span>'; return; }
  const good = (r) => r.files.some((f) => !usable(f)), day = (iso) => new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  const opts = (list) => list.map((r) => `<option value="${esc(r.ref)}"${r.ref === pick ? ' selected' : ''}>${esc(r.name)}${r.company ? `, ${esc(r.company)}` : ''}: ${esc(r.project || 'project')} (${esc(r.number)}, ${esc(day(r.created))})</option>`).join('');
  const rest = requests.filter((r) => !good(r));
  box.innerHTML = `<label>Project request<select id="jb-req-pick"><option value="">Pick a request</option>${opts(requests.filter(good))}${rest.length ? `<optgroup label="No DXF or SVG files">${opts(rest)}</optgroup>` : ''}</select></label><div id="jb-req-files"></div>`;
  $('jb-req-pick').addEventListener('change', showFiles);
  if (pick) showFiles(); else $('jb-req-pick').focus();
}
function showFiles() {
  const r = requests.find((x) => x.ref === $('jb-req-pick').value), n = r ? r.files.filter((f) => !usable(f)).length : 0;
  $('jb-req-files').innerHTML = !r ? '' : `<ul>${r.files.map((f) => { const no = usable(f); return `<li class="${no ? 'no' : ''}"><label><input type="checkbox" value="${esc(f.id)}"${no ? ' disabled' : ' checked'}><span>${esc(f.name)}${no ? ` (${no})` : ''}</span></label></li>`; }).join('')}</ul>
    <div class="row" style="margin-top:12px">${n ? '<button type="button" id="jb-req-add">Use these files</button>' : '<span>This request has nothing to nest. Draw it first, then add your DXF above.</span>'}</div>`;
  if (n) $('jb-req-add').addEventListener('click', () => useRequest(r));
}
async function useRequest(r) {
  const ids = [...$('jb-req-files').querySelectorAll('input:checked')].map((x) => x.value), bad = [], go = $('jb-req-add');
  if (!ids.length) return say('Check at least one file.');
  go.disabled = true; go.textContent = 'Getting the files…';
  for (const id of ids) {
    const f = r.files.find((x) => x.id === id);
    if (parts.length >= DATA.max) { bad.push(`Up to ${DATA.max} drawings at a time.`); break; }
    try { const res = await fetch(`/admin/request/${r.ref}/file/${id}`); if (!res.ok) throw new Error(); const e = await addText(f.name, await res.text()); if (e) bad.push(e); } catch { bad.push(`${f.name} couldn’t be opened.`); }
  }
  say(bad.join(' '));
  if (parts.length) {
    request = r.ref; $('jb-req').hidden = true;
    if (!$('jb-name').value) $('jb-name').value = (r.company || r.name).slice(0, 80);
    // Never filled in by itself: an address here means the customer gets emails.
    $('jb-email-hint').innerHTML = r.email ? `<a href="#" class="fill">Use ${esc(r.email)}</a>` : '';
    const a = $('jb-email-hint').querySelector('a');
    if (a) a.addEventListener('click', (e) => { e.preventDefault(); $('jb-email').value = r.email; if (!$('jb-person').value) $('jb-person').value = r.name; $('jb-email-hint').innerHTML = ''; emailRows(); $('jb-email').focus(); });
  }
  go.disabled = false; go.textContent = 'Use these files';
}
$('jb-req-open').addEventListener('click', () => { if ($('jb-req').hidden) openRequests(); else $('jb-req').hidden = true; });

// ---------- the job ----------
const to = () => ($('jb-to') ? $('jb-to').value : '');
function emailRows() {
  document.querySelectorAll('.jb-new').forEach((x) => { x.hidden = !!to(); });
  if (!to()) document.querySelectorAll('.jb-cust').forEach((x) => { x.hidden = !$('jb-email').value.trim(); });
}
$('jb-email').addEventListener('input', () => { emailRows(); $('jb-email').removeAttribute('aria-invalid'); });
$('jb-name').addEventListener('input', () => $('jb-name').removeAttribute('aria-invalid'));
if ($('jb-to')) $('jb-to').addEventListener('change', emailRows);
function clear() {
  parts.length = 0; request = ''; ref = crypto.randomUUID();
  $('jb-parts').innerHTML = ''; $('jb-form').reset(); $('jb-form').hidden = true; $('jb-email-hint').innerHTML = ''; say(''); $('jb-say').textContent = ''; emailRows();
}
$('jb-clear').addEventListener('click', clear);

async function upload(p) {
  if (p.fileId) return;
  const res = await fetch('/api/upload', { method: 'POST', headers: { 'x-file-name': encodeURIComponent(p.name), 'content-type': 'application/octet-stream' }, body: p.text }), out = await res.json().catch(() => ({}));
  if (!res.ok || !out.id) throw Object.assign(new Error(out.error || 'This file could not be uploaded.'), { part: p });
  p.fileId = out.id;
}
function problem(p, msg) { p.error = msg; const el = cardOf(p).querySelector('[data-err]'); el.textContent = msg; el.hidden = !msg; }
function check() {
  let first = null;
  const mark = (el, bad) => { if (bad) { el.setAttribute('aria-invalid', 'true'); first = first || el; } else el.removeAttribute('aria-invalid'); };
  for (const p of parts) {
    const c = cardOf(p), q = Number(p.qty);
    mark(c.querySelector('[data-k="material"]'), !p.material); mark(c.querySelector('[data-k="thickness"]'), !!p.material && !p.thickness);
    const badQty = !(Number.isInteger(q) && q >= 1 && q <= DATA.maxQty); mark(c.querySelector('[data-k="qty"]'), badQty);
    problem(p, !p.material ? 'Pick a material.' : !p.thickness ? 'Pick a thickness.' : badQty ? `Quantity has to be a whole number from 1 to ${DATA.maxQty}.` : '');
  }
  if (!to()) { mark($('jb-name'), !$('jb-name').value.trim()); }
  if (first) { first.focus(); say(first === $('jb-name') ? 'Give the job a name.' : ''); }
  return !first;
}
$('jb-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (busy) return;
  say('');
  if (!check()) return;
  busy = true;
  const go = $('jb-go');
  go.disabled = true; $('jb-say').textContent = 'Adding…';
  try {
    for (const p of parts) await upload(p);
    const res = await fetch('/admin/job', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({
      ref, to: to(), request, name: $('jb-name').value, email: $('jb-email').value.trim(), person: $('jb-person').value, way: $('jb-way').value,
      items: parts.map((p) => ({ fileId: p.fileId, fileName: p.name, units: p.units, material: p.material, thickness: p.thickness, process: p.process, qty: Number(p.qty), note: p.note, ops: p.ops })) }) });
    const out = await res.json().catch(() => null);
    if (res.status === 401 || !out) throw new Error('You’ve been signed out. Open this page in a new tab, sign in, then press the button again.');
    if (out.to) { $('jb-say').textContent = 'Added. Nesting the sheets…'; location.href = out.to; return; }
    const er = out.errors || {};
    let first = null;
    for (const [i, msg] of Object.entries(er.parts || {})) if (parts[i]) { problem(parts[i], msg); first = first || cardOf(parts[i]); }
    for (const [k, id] of [['name', 'jb-name'], ['email', 'jb-email']]) if (er[k]) { $(id).setAttribute('aria-invalid', 'true'); first = first || $(id); }
    say([er.form, er.name, er.email, first && er.parts ? 'Nothing was added yet. See the message under each drawing.' : '', out.error].filter(Boolean).join(' ') || 'Something went wrong. Try again.');
    (first || $('jb-bad')).scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion:reduce)').matches ? 'auto' : 'smooth' });
  } catch (err) {
    if (err.part) { problem(err.part, err.message); cardOf(err.part).scrollIntoView({ block: 'center' }); } else say(err.message || 'Something went wrong. Try again.');
  }
  busy = false; go.disabled = false; $('jb-say').textContent = '';
});
// From a request's own page ("Add its drawings to the weekly batch").
const asked = new URLSearchParams(location.search).get('request');
if (asked) openRequests(asked);
