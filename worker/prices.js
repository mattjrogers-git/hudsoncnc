// /admin/prices: every number the instant quote uses, on one page. Type a new sheet price when a quote comes in,
// put a material on sale for a while, change the order minimum, and save. Changes go live on the quote page and at
// checkout within a few seconds (worker/settings.js); shop/pricing.js keeps the defaults.
import { MATERIALS, pricingFields, defaultValue, currentValue, sheetSqFt, saleKey, shopToday, activeSale } from '../shop/pricing.js';
import { loadSettings, saveSettings, usePricing } from './settings.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const slug = (g) => g.replace(/\W+/g, '-');
const r = (n, d = 2) => Math.round(n * 10 ** d) / 10 ** d;
const thOf = (fl) => { const [, mk, , tk] = fl.path.split('/'); return MATERIALS[mk].thicknesses[tk]; };
const day = (iso) => (iso ? new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'America/New_York' }) : '');

// Stored value -> what's in the box, and back.
function show(fl, v) {
  if (v === undefined || v === null) return '';
  switch (fl.kind) {
    case 'bool': return v ? '1' : '';
    case 'pct': return String(r((fl.plus1 ? v - 1 : v) * 100, 3));
    case 'sheet': return (v * sheetSqFt(thOf(fl))).toFixed(2);
    case 'mm': return String(r(v * 25.4, 2));
    case 'money': return Number.isInteger(v) ? String(v) : v.toFixed(Math.abs(v * 100 - Math.round(v * 100)) > 1e-9 ? 3 : 2);
    default: return String(v);
  }
}
function parse(fl, raw) {
  if (fl.kind === 'bool') return raw === '1' || raw === 'on';
  const t = String(raw ?? '').replace(/[$,%\s]|mm$/gi, '');
  if (t === '') return undefined;
  const n = Number(t);
  if (!Number.isFinite(n)) return NaN;
  switch (fl.kind) {
    case 'pct': return fl.plus1 ? 1 + n / 100 : n / 100;
    case 'sheet': return n / sheetSqFt(thOf(fl));
    case 'mm': return n / 25.4;
    case 'int': return Math.round(n);
    default: return n;
  }
}
// What a value may be. Returns an error, or ''.
function check(fl, v) {
  if (Number.isNaN(v)) return 'is not a number';
  if (fl.kind === 'bool') return '';
  if (v < 0) return 'can’t be negative';
  const p = fl.path;
  if (fl.kind === 'pct' && !fl.plus1 && v >= 1) return 'must be under 100%';
  if (/markupTaper\/\d\/1$|priceFactor$|\/pf$/.test(p) && !(v > 0)) return 'must be more than 0';
  if (/ipm$|rapidIpm$|\/passes\/|maxQty$|breaks\/\d\/0$|ROUTER_BITS|stepDown$/.test(p) && !(v > 0)) return 'must be more than 0';
  if (fl.kind === 'mm' && v * 25.4 > 25.5) return 'is bigger than 25 mm';
  return '';
}
const unitPre = (fl) => (['money', 'sheet'].includes(fl.kind) ? '$' : '');
const unitPost = (fl) => (fl.kind === 'pct' ? '%' : fl.kind === 'mm' ? 'mm' : fl.kind === 'sheet' ? '/ sheet' : '');

const GROUP_NOTES = {
  'Order and markup': 'Material cost is marked up by a sliding amount: the cheap-stock markup up to the first price per square foot, sliding to the expensive-stock markup at the second.',
  'Quantity discounts': 'Off the price of each piece when someone orders this many of one part.',
  'Shop time and labor': 'These turn cutting minutes and handling into dollars.',
  Machine: 'Speeds and bits the price formula uses to estimate cutting time and spacing. The weekly batch uses the same bits. Profile cut feeds and passes depend on the material, so they are in each material’s box under Materials.',
  Edges: '',
  Shipping: 'The smallest box that fits every part is used.',
};

function sourcePill(fl, s) {
  const m = (s.meta || {})[fl.path];
  const set = Object.prototype.hasOwnProperty.call(s.values || {}, fl.path);
  if (set) return `<span class="pill s-ready" title="You changed this">Yours · ${esc(day(m && m.at))}</span>`;
  if (m && m.confirmed) return `<span class="pill s-ready" title="You checked the default">Checked · ${esc(day(m.at))}</span>`;
  if (fl.src === 'claude') return `<span class="pill s-hold" title="Claude's estimate: check it">Estimate</span>`;
  return '<span class="pill" title="From Matt, in the code">Matt’s number</span>';
}
function box(fl, s, posted) {
  const name = `v:${fl.path}`;
  const val = posted && name in posted ? posted[name] : show(fl, currentValue(fl.path));
  const def = show(fl, defaultValue(fl.path));
  if (fl.kind === 'bool') return `<label class="chk"><input type="hidden" name="${esc(name)}" value=""><input type="checkbox" name="${esc(name)}" value="1"${val ? ' checked' : ''} data-path="${esc(fl.path)}"> On</label>`;
  return `<span class="inp">${unitPre(fl) ? `<i>${unitPre(fl)}</i>` : ''}<input type="text" inputmode="decimal" name="${esc(name)}" value="${esc(val)}" data-path="${esc(fl.path)}" data-def="${esc(def)}" class="${val !== def ? 'changed' : ''}" aria-label="${esc(fl.label)}">${unitPost(fl) ? `<i>${unitPost(fl)}</i>` : ''}</span>`;
}
const confirmBox = (fl, s) => {
  const set = Object.prototype.hasOwnProperty.call(s.values || {}, fl.path), m = (s.meta || {})[fl.path];
  return fl.src === 'claude' && !set && !(m && m.confirmed) ? `<label class="chk muted"><input type="checkbox" name="c:${esc(fl.path)}" value="1"> Looks right</label>` : '';
};
const row = (fl, s, posted) => `<tr><td><b>${esc(fl.label)}</b>${fl.note ? `<div class="muted">${esc(fl.note)}</div>` : ''}</td><td>${box(fl, s, posted)}</td>
  <td class="muted mono def">${fl.kind === 'bool' ? (defaultValue(fl.path) ? 'On' : 'Off') : esc(unitPre(fl) + show(fl, defaultValue(fl.path)) + (unitPost(fl) && fl.kind !== 'sheet' ? unitPost(fl) : ''))}</td><td>${sourcePill(fl, s)} ${confirmBox(fl, s)}</td></tr>`;

export async function pricesPage(env, url, msg = '', posted = null, errors = []) {
  const s = await usePricing(env, true);
  const fields = pricingFields();
  const groups = [...new Set(fields.map((f) => f.group))];
  const today = shopToday();
  const head = '<tr><th>Setting</th><th>Value</th><th>Default</th><th>Source</th></tr>';
  const general = groups.filter((g) => !g.startsWith('mat:')).map((g) => `<section class="card" id="g-${slug(g)}"><h2>${esc(g)}</h2>${GROUP_NOTES[g] ? `<p class="muted" style="margin:-4px 0 12px">${esc(GROUP_NOTES[g])}</p>` : ''}
    <table>${head}${fields.filter((f) => f.group === g).map((f) => row(f, s, posted)).join('')}</table></section>`).join('');

  const mats = Object.entries(MATERIALS).map(([mk, m]) => {
    const fs = fields.filter((f) => f.group === `mat:${mk}`);
    const top = fs.filter((f) => !f.th);
    const ths = Object.entries(m.thicknesses).map(([tk, th]) => {
      const f = (end) => fs.find((x) => x.th === tk && x.path.endsWith(end));
      const cost = f('/cost'), pf = f('/pf'), lb = f('/lbPerSqFt');
      const key = saleKey(mk, tk), sl = (s.sales || {})[key] || {};
      const pv = (n, d) => (posted && n in posted ? posted[n] : d);
      const live = activeSale(th, today);
      const ended = sl.off > 0 && sl.until && sl.until < today;
      const sqft = sheetSqFt(th);
      return `<tr data-mat="${esc(mk)}" data-th="${esc(tk)}"><td><b>${esc(th.label)}</b><div class="muted">${th.sheet ? `${th.sheet[0] / 12}′ × ${th.sheet[1] / 12}′` : '4′ × 8′'} sheet, ${r(sqft, 1)} sq ft</div></td>
        <td>${box(cost, s, posted)}<div class="muted mono persq" data-sqft="${sqft}">$${currentValue(cost.path).toFixed(2)} / sq ft</div><div class="muted mono">default $${show(cost, defaultValue(cost.path))}</div><div>${sourcePill(cost, s)} ${confirmBox(cost, s)}</div>${cost.note ? `<div class="muted">${esc(cost.note)}</div>` : ''}</td>
        <td>${box(pf, s, posted)}<div class="muted mono">default ${show(pf, defaultValue(pf.path))}</div></td>
        <td>${box(lb, s, posted)}<div class="muted mono">default ${show(lb, defaultValue(lb.path))}</div></td>
        <td class="sale-cell"><span class="inp"><input type="text" inputmode="decimal" name="so:${esc(key)}" value="${esc(pv(`so:${key}`, sl.off > 0 ? String(r(sl.off * 100, 2)) : ''))}" placeholder="0" aria-label="Sale percent off"><i>% off</i></span>
          <label class="muted" style="margin-top:6px">Ends (blank = until you clear it)<input type="date" name="su:${esc(key)}" value="${esc(pv(`su:${key}`, sl.until || ''))}"></label>
          <label class="muted">Note<input type="text" name="sn:${esc(key)}" value="${esc(pv(`sn:${key}`, sl.note || ''))}" placeholder="e.g. Berta offcuts"></label>
          ${live ? `<span class="pill s-ready">On sale now</span>` : ended ? `<span class="pill">Ended ${esc(sl.until)}</span>` : sl.off > 0 && sl.from > today ? '<span class="pill s-hold">Not started</span>' : ''}</td>
        <td class="mono ex" data-mat="${esc(mk)}" data-th="${esc(tk)}">…</td></tr>`;
    }).join('');
    return `<section class="card mat" id="m-${esc(mk)}"><h2>${esc(m.name)}</h2>
      <table class="top">${head}${top.map((f) => row(f, s, posted)).join('')}</table>
      <table class="ths"><tr><th>Thickness</th><th>Sheet price</th><th>Price factor</th><th>Lb / sq ft</th><th>Sale</th><th>12″ × 12″ square<br>1 · 10 pieces</th></tr>${ths}</table></section>`;
  }).join('');

  const labels = Object.fromEntries(fields.map((f) => [f.path, f.group.startsWith('mat:') ? `${MATERIALS[f.path.split('/')[1]].short}, ${f.label}` : f.label]));
  const logRows = (s.log || []).slice(0, 40).map((l) => `<tr><td class="mono">${esc(day(l.at))}</td><td>${esc(l.path.startsWith('sale:') ? `Sale: ${saleName(l.path.slice(5))}` : labels[l.path] || l.path)}</td><td class="mono">${esc(fmtLog(l.path, l.from))}</td><td class="mono">${esc(fmtLog(l.path, l.to))}</td></tr>`).join('');

  return `<style>
  .inp{display:inline-flex;align-items:center;gap:4px}.inp input{width:104px;text-align:right}.inp i{font-style:normal;color:#6b737a;font-size:13px;white-space:nowrap}
  input.changed{background:#fff7e0;border-color:#e3b85a}.chk{display:inline-flex;flex-direction:row;align-items:center;gap:6px;font-size:13px}
  td.def{white-space:nowrap}table.top{margin-bottom:12px}table.ths td{min-width:110px}.sale-cell{min-width:190px}.sale-cell label{margin-top:4px}
  .ex b{display:block;font-size:15px}.ex s{color:#8a2b1d}.bar{position:sticky;bottom:0;background:#0f1316;color:#fff;padding:12px 18px;border-radius:14px;display:flex;gap:14px;align-items:center;flex-wrap:wrap;z-index:5}
  .bar button{background:#fff;color:#0f1316}.err{background:#fdeceb;border-color:#f3c5bf;color:#8a2b1d}.toc a{margin-right:12px}
  @media(max-width:800px){table.ths,table.ths tbody,table.ths tr,table.ths td{display:block;width:100%}table.ths tr:first-child{display:none}table.ths tr{border-bottom:2px solid #e1e3df;padding:8px 0}}
  </style>
  ${msg ? `<div class="card" style="background:#e3f5e8;border-color:#bfe3c9">${esc(msg)}</div>` : ''}
  ${errors.length ? `<div class="card err"><b>Nothing was saved.</b> Fix these and save again:<ul>${errors.map((e) => `<li>${esc(e)}</li>`).join('')}</ul></div>` : ''}
  <h1>Prices</h1>
  <p class="sub">Every number the instant quote uses. Change any of them and press <b>Save prices</b>: the quote page and checkout use the new numbers within a few seconds. Sheet prices are what you pay for one sheet; the page works out the cost per square foot. Yellow boxes differ from the default in the code. <b>Estimate</b> means the default is Claude’s guess: type the real number, or tick <b>Looks right</b> if it is. A sale takes a percent off every part in that material and thickness, through the end date (New York time), and shows a badge on the quote page.</p>
  <p class="toc muted">Jump to: ${groups.filter((g) => !g.startsWith('mat:')).map((g) => `<a href="#g-${slug(g)}">${esc(g)}</a>`).join('')}${Object.entries(MATERIALS).map(([mk, m]) => `<a href="#m-${esc(mk)}">${esc(m.short)}</a>`).join('')}${logRows ? '<a href="#log">Changes</a>' : ''}</p>
  <form method="post" action="/admin/prices" id="prices">
    ${general}
    <h2 style="margin-top:32px">Materials</h2>
    ${mats}
    <div class="bar"><button>Save prices</button><span id="dirty">No changes yet.</span><span class="muted" style="color:#c9cdd1">Example prices update as you type; nothing changes on the site until you save.</span></div>
  </form>
  ${logRows ? `<h2 id="log">Recent changes</h2><table><tr><th>When</th><th>Setting</th><th>Was</th><th>Now</th></tr>${logRows}</table>` : ''}
  <script type="module">
  import * as P from '/shop/pricing.js';
  const form = document.getElementById('prices');
  const fields = P.pricingFields();
  const byPath = Object.fromEntries(fields.map((f) => [f.path, f]));
  const sheetOf = (f) => { const [, mk, , tk] = f.path.split('/'); return P.MATERIALS[mk].thicknesses[tk]; };
  const num = (t) => Number(String(t).replace(/[$,%\\s]|mm$/gi, ''));
  function parse(f, el) {
    if (f.kind === 'bool') return el.checked;
    if (String(el.value).trim() === '') return undefined;
    const n = num(el.value); if (!Number.isFinite(n)) return undefined;
    return f.kind === 'pct' ? (f.plus1 ? 1 + n / 100 : n / 100) : f.kind === 'sheet' ? n / P.sheetSqFt(sheetOf(f)) : f.kind === 'mm' ? n / 25.4 : f.kind === 'int' ? Math.round(n) : n;
  }
  function settingsFromForm() {
    const values = {}, sales = {};
    form.querySelectorAll('[data-path]').forEach((el) => { const f = byPath[el.dataset.path]; if (!f) return; const v = parse(f, el); if (v !== undefined) values[f.path] = v; });
    form.querySelectorAll('input[name^="so:"]').forEach((el) => {
      const key = el.name.slice(3), off = num(el.value) / 100;
      if (off > 0 && off < 1) sales[key] = { off, until: form.elements['su:' + key].value || '' };
    });
    return { values, sales };
  }
  const money = (n) => '$' + n.toFixed(2);
  function examples() {
    P.applySettings({});
    const base = {};
    document.querySelectorAll('td.ex').forEach((td) => { base[td.dataset.mat + '/' + td.dataset.th] = price(td.dataset.mat, td.dataset.th); });
    P.applySettings(settingsFromForm());
    document.querySelectorAll('td.ex').forEach((td) => {
      const now = price(td.dataset.mat, td.dataset.th), was = base[td.dataset.mat + '/' + td.dataset.th];
      const diff = Math.abs(now[0] - was[0]) > 0.004;
      td.innerHTML = '<b>' + money(now[0]) + '</b>' + money(now[1]) + ' each for 10' + (diff ? '<div class="muted">default ' + money(was[0]) + '</div>' : '');
    });
    document.querySelectorAll('.persq').forEach((el) => { const inp = el.parentElement.querySelector('input'); const v = num(inp.value); el.textContent = Number.isFinite(v) ? '$' + (v / +el.dataset.sqft).toFixed(2) + ' / sq ft' : ''; });
  }
  function price(mk, tk) {
    const th = P.MATERIALS[mk].thicknesses[tk];
    const it = { material: mk, thickness: tk, kind: 'shape', shape: 'rect', width: Math.min(12, th.maxW), height: Math.min(12, th.maxL), holes: 'none', qty: 1 };
    const one = P.priceItem(P.normalize(it).item).unit, ten = P.priceItem(P.normalize({ ...it, qty: 10 }).item).unit;
    return [one, ten];
  }
  let changed = 0;
  form.addEventListener('input', (e) => {
    const el = e.target;
    if (el.dataset && el.dataset.def !== undefined) el.classList.toggle('changed', el.value.trim() !== el.dataset.def);
    changed++; document.getElementById('dirty').textContent = 'Unsaved changes.';
    examples();
  });
  window.addEventListener('beforeunload', (e) => { if (changed && !form.dataset.sending) { e.preventDefault(); e.returnValue = ''; } });
  form.addEventListener('submit', () => { form.dataset.sending = '1'; });
  examples();
  </script>`;
}

function saleName(key) {
  const [mk, tk] = key.split('/'); const m = MATERIALS[mk];
  return m && m.thicknesses[tk] ? `${m.thicknesses[tk].label.split(' ')[0]} ${m.short}` : key;
}
function fmtLog(path, v) {
  if (v === undefined || v === null) return '—';
  if (path.startsWith('sale:')) return v && v.off ? `${r(v.off * 100, 2)}% off${v.until ? ` through ${v.until}` : ''}` : 'no sale';
  if (path.endsWith('#confirmed')) return v ? 'checked' : '';
  const fl = pricingFields().find((f) => f.path === path);
  return fl ? `${unitPre(fl)}${show(fl, v)}${unitPost(fl) ? ' ' + unitPost(fl) : ''}` : String(v);
}

// Save the form. Returns { msg } or { errors, posted }.
export async function savePrices(request, env) {
  const form = await request.formData();
  const posted = {};
  for (const [k, v] of form.entries()) posted[k] = String(v);   // a checkbox's hidden "" comes first, then "1" if ticked
  const s = await loadSettings(env, true);
  const values = { ...(s.values || {}) }, sales = { ...(s.sales || {}) }, meta = { ...(s.meta || {}) }, log = [...(s.log || [])];
  const at = new Date().toISOString(), errors = [];
  let n = 0;
  const fields = pricingFields();
  const label = (fl) => (fl.group.startsWith('mat:') ? `${MATERIALS[fl.path.split('/')[1]].short}, ${fl.label}` : fl.label);
  for (const fl of fields) {
    const key = `v:${fl.path}`;
    if (!form.has(key)) continue;
    const all = form.getAll(key).map(String);
    const raw = fl.kind === 'bool' ? (all.includes('1') ? '1' : '') : all[all.length - 1];
    let v = parse(fl, raw);
    const def = defaultValue(fl.path);
    if (v === undefined) v = def;   // an empty box goes back to the default
    const err = check(fl, v);
    if (err) { errors.push(`${label(fl)} ${err}.`); continue; }
    const cur = currentValue(fl.path);
    // Compare what's shown, so a sheet price typed back in the same as before isn't counted as a change.
    if (show(fl, v) === show(fl, cur)) {
      if (form.get(`c:${fl.path}`) && !(meta[fl.path] && meta[fl.path].confirmed)) { meta[fl.path] = { at, confirmed: true }; log.unshift({ at, path: fl.path + '#confirmed', from: false, to: true }); n++; }
      continue;
    }
    if (show(fl, v) === show(fl, def)) delete values[fl.path]; else values[fl.path] = v;
    meta[fl.path] = { at, confirmed: true };
    log.unshift({ at, path: fl.path, from: cur, to: v });
    n++;
  }
  for (const [mk, m] of Object.entries(MATERIALS)) for (const tk of Object.keys(m.thicknesses)) {
    const key = saleKey(mk, tk);
    if (!form.has(`so:${key}`)) continue;
    const t = String(form.get(`so:${key}`) || '').replace(/[%\s]/g, '');
    const off = t === '' ? 0 : Number(t) / 100;
    const until = String(form.get(`su:${key}`) || '');
    const note = String(form.get(`sn:${key}`) || '').trim().slice(0, 120);
    if (!Number.isFinite(off) || off < 0 || off >= 0.9) { errors.push(`Sale on ${saleName(key)} must be 0 to 89% off.`); continue; }
    if (until && !/^\d{4}-\d{2}-\d{2}$/.test(until)) { errors.push(`Sale end date on ${saleName(key)} isn’t a date.`); continue; }
    const before = sales[key] || null;
    const next = off > 0 ? { off: r(off, 4), until, note, from: (before && before.off > 0 && before.from) || '' } : null;
    if (JSON.stringify(before && { off: before.off, until: before.until || '', note: before.note || '' }) === JSON.stringify(next && { off: next.off, until: next.until, note: next.note })) continue;
    if (next) sales[key] = next; else delete sales[key];
    meta[`sale:${key}`] = { at };
    log.unshift({ at, path: `sale:${key}`, from: before, to: next });
    n++;
  }
  if (errors.length) return { errors, posted };
  if (!n) return { msg: 'Nothing changed.' };
  await saveSettings(env, { ...s, values, sales, meta, log });
  await usePricing(env, true);
  return { msg: `Saved ${n} change${n > 1 ? 's' : ''}. The quote page and checkout use them now.` };
}
