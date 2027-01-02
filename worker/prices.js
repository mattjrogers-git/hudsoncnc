// /admin/prices: every number the instant quote uses, on one page. Type a new sheet price when a quote comes in,
// put a material on sale for a while, change the order minimum, and save. Changes go live on the quote page and at
// checkout within a few seconds (worker/settings.js); shop/pricing.js keeps the defaults.
import { MATERIALS, pricingFields, defaultValue, currentValue, sheetSqFt, stockSize, maxSize, sizeText, saleKey, shopToday, activeSale, isBuiltIn, shown,
  cleanMaterial, cleanThickness, materialKey, thicknessKey, MATERIAL_GROUPS, fmtFrac, EDGES, originalName, orderedIn } from '../shop/pricing.js';
import { loadInventory } from './offcuts.js';
import { loadSettings, saveSettings, usePricing } from './settings.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const slug = (g) => g.replace(/\W+/g, '-');
const r = (n, d = 2) => Math.round(n * 10 ** d) / 10 ** d;
// Settings of a material or thickness added on the admin page (their numbers live in settings.custom, not in values).
export function customPath(path) {
  const p = path.split('/');
  if (p[0] !== 'MATERIALS') return null;
  if (!isBuiltIn(p[1])) return { kind: 'material', mk: p[1], sub: p.slice(2) };
  if (p[2] === 'thicknesses' && !isBuiltIn(p[1], p[3])) return { kind: 'thickness', mk: p[1], tk: p[3], sub: p.slice(4) };
  return null;
}
const thOf = (fl) => { const [, mk, , tk] = fl.path.split('/'); return MATERIALS[mk].thicknesses[tk]; };
const day = (iso) => (iso ? new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'America/New_York' }) : '');

// Stored value -> what's in the box, and back.
function show(fl, v) {
  if (v === undefined || v === null) return '';
  switch (fl.kind) {
    case 'bool': return v ? '1' : '';
    case 'pct': return String(r((fl.plus1 ? v - 1 : v) * 100, 3));
    case 'sheet': return (v * sheetSqFt(thOf(fl), fl.laser)).toFixed(2);
    case 'mm': case 'thick': return String(r(v * 25.4, 2));
    case 'money': return Number.isInteger(v) ? String(v) : v.toFixed(Math.abs(v * 100 - Math.round(v * 100)) > 1e-9 ? 3 : 2);
    default: return String(v);
  }
}
function parse(fl, raw) {
  if (fl.kind === 'bool') return raw === '1' || raw === 'on';
  if (fl.kind === 'thick') {
    // Calipers read in mm or inches: "17.8", "17.8 mm", "0.701 in" and "0.701″" all work. A bare number under 1.2 is inches.
    const [, n, u] = /^\s*(\d*\.?\d+)\s*(mm|in|inch|inches|"|″)?\s*$/i.exec(String(raw ?? '')) || [];
    if (!String(raw ?? '').trim()) return undefined;
    return n === undefined ? NaN : (u ? /^mm$/i.test(u) : +n >= 1.2) ? +n / 25.4 : +n;
  }
  const t = String(raw ?? '').replace(/[$,%\s]|mm$/gi, '');
  if (t === '') return undefined;
  const n = Number(t);
  if (!Number.isFinite(n)) return NaN;
  switch (fl.kind) {
    case 'pct': return fl.plus1 ? 1 + n / 100 : n / 100;
    case 'sheet': return n / sheetSqFt(thOf(fl), fl.laser);
    case 'mm': return n / 25.4;
    case 'int': return Math.round(n);
    default: return n;
  }
}
// What a value may be. Returns an error, or ''.
function check(fl, v) {
  if (Number.isNaN(v)) return 'is not a number';
  if (fl.kind === 'bool') return '';
  if (fl.kind === 'thick') {
    if (v === undefined) return '';
    const listed = parseFloat(fl.th);
    return Math.abs(v - listed) > listed * 0.2 ? `(${r(v * 25.4, 2)} mm) is too far from the listed ${listedMm(fl.th)} mm. Check the number, or add it as a new thickness` : '';
  }
  if (v < 0) return 'can’t be negative';
  const p = fl.path;
  if (fl.kind === 'pct' && !fl.plus1 && v >= 1) return 'must be under 100%';
  if (/markupTaper\/\d\/1$|priceFactor$|\/pf$/.test(p) && !(v > 0)) return 'must be more than 0';
  if (/ipm$|rapidIpm$|\/passes\/|maxQty$|breaks\/\d\/0$|ROUTER_BITS|stepDown$/.test(p) && !(v > 0)) return 'must be more than 0';
  if (fl.kind === 'mm' && v * 25.4 > 25.5) return 'is bigger than 25 mm';
  return '';
}
// "On the quote page" switch for a material ('mdf') or thickness ('mdf/0.5'). Unticked = hidden.
const showBox = (key, on, posted, label) => {
  const n = `show:${key}`, v = posted && n in posted ? posted[n] === '1' : on;
  return `<label class="chk"><input type="hidden" name="${esc(n)}" value=""><input type="checkbox" name="${esc(n)}" value="1"${v ? ' checked' : ''}> ${esc(label)}</label>`;
};
const unitPre = (fl) => (['money', 'sheet'].includes(fl.kind) ? '$' : '');
const unitPost = (fl) => (fl.kind === 'pct' ? '%' : fl.kind === 'mm' || fl.kind === 'thick' ? 'mm' : fl.kind === 'sheet' ? '/ sheet' : '');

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
  if (customPath(fl.path)) return `<span class="pill s-ready" title="A material or thickness you added">${m && m.at ? `Yours · ${esc(day(m.at))}` : 'Added by you'}</span>`;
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
  if (customPath(fl.path)) return '';
  const set = Object.prototype.hasOwnProperty.call(s.values || {}, fl.path), m = (s.meta || {})[fl.path];
  return fl.src === 'claude' && !set && !(m && m.confirmed) ? `<label class="chk muted"><input type="checkbox" name="c:${esc(fl.path)}" value="1"> Looks right</label>` : '';
};
const row = (fl, s, posted) => `<tr><td><b>${esc(fl.label)}</b>${fl.note ? `<div class="muted">${esc(fl.note)}</div>` : ''}</td><td>${box(fl, s, posted)}</td>
  <td class="muted mono def">${customPath(fl.path) ? '—' : fl.kind === 'bool' ? (defaultValue(fl.path) ? 'On' : 'Off') : esc(unitPre(fl) + show(fl, defaultValue(fl.path)) + (unitPost(fl) && fl.kind !== 'sheet' ? unitPost(fl) : ''))}</td><td>${sourcePill(fl, s)} ${confirmBox(fl, s)}</td></tr>`;

// The listed thickness in mm, without the rounding of its key in inches (0.472″ is 12 mm, not 11.99).
const listedMm = (tk) => r(Math.round(parseFloat(tk) * 25.4 * 20) / 20, 2);
// What the sheets on hand measure, typed in when a delivery arrives. Blank = not measured, so the listed thickness is used.
function measuredBox(fl, tk, s, posted) {
  const now = currentValue(fl.path), m = (s.meta || {})[fl.path];
  return `<div class="meas"><label>Measured thickness${box(fl, s, posted)}</label><div class="muted">Listed: <span class="mono">${listedMm(tk)} mm (${r(parseFloat(tk), 3)}″)</span>${now && m && m.at ? `<br>Measured ${esc(day(m.at))}` : ''}</div></div>`;
}

// A sign-blank thickness (ColorCore, ColorBoard): the price per square foot of blank, our cost for reference, weight, and sale.
function signRow(mk, tk, th, f, s, posted, today) {
  const rate = f('/sqftRate'), got = f('/measured'), cost = f('/cost'), lb = f('/lbPerSqFt');
  const key = saleKey(mk, tk), sl = (s.sales || {})[key] || {};
  const pv = (n, d) => (posted && n in posted ? posted[n] : d);
  const live = activeSale(th, today), ended = sl.off > 0 && sl.until && sl.until < today;
  const cell = (fl) => `<td>${box(fl, s, posted)}<div class="muted mono">default ${esc(unitPre(fl) + show(fl, defaultValue(fl.path)))}</div><div>${sourcePill(fl, s)} ${confirmBox(fl, s)}</div>${fl.note ? `<div class="muted">${esc(fl.note)}</div>` : ''}</td>`;
  return `<tr data-mat="${esc(mk)}" data-th="${esc(tk)}" class="${th.hidden ? 'off' : ''}"><td><b>${esc(th.label)}</b><div class="muted">bought per sign, blanks up to 24″ × 48″, router only</div>${measuredBox(got, tk, s, posted)}${showBox(`${mk}/${tk}`, !th.hidden, posted, 'On the quote page')}</td>
    ${cell(rate)}${cell(cost)}${cell(lb)}
    <td class="sale-cell"><span class="inp"><input type="text" inputmode="decimal" name="so:${esc(key)}" value="${esc(pv(`so:${key}`, sl.off > 0 ? String(r(sl.off * 100, 2)) : ''))}" placeholder="0" aria-label="Sale percent off"><i>% off</i></span>
      <label class="muted" style="margin-top:6px">Ends (blank = until you clear it)<input type="date" name="su:${esc(key)}" value="${esc(pv(`su:${key}`, sl.until || ''))}"></label>
      <label class="muted">Note<input type="text" name="sn:${esc(key)}" value="${esc(pv(`sn:${key}`, sl.note || ''))}"></label>
      ${live ? '<span class="pill s-ready">On sale now</span>' : ended ? `<span class="pill">Ended ${esc(sl.until)}</span>` : ''}</td>
    <td class="mono ex" data-mat="${esc(mk)}" data-th="${esc(tk)}">…</td></tr>`;
}

export async function pricesPage(env, url, msg = '', posted = null, errors = []) {
  const s = await usePricing(env, true);
  const fields = pricingFields();
  const groups = [...new Set(fields.map((f) => f.group))];
  const today = shopToday();
  const head = '<tr><th>Setting</th><th>Value</th><th>Default</th><th>Source</th></tr>';
  const general = groups.filter((g) => !g.startsWith('mat:')).map((g) => `<section class="card" id="g-${slug(g)}"><h2>${esc(g)}</h2>${GROUP_NOTES[g] ? `<p class="muted" style="margin:-4px 0 12px">${esc(GROUP_NOTES[g])}</p>` : ''}
    <table>${head}${fields.filter((f) => f.group === g).map((f) => row(f, s, posted)).join('')}</table></section>`).join('');

  const mats = Object.entries(MATERIALS).filter(([, m]) => !m.deleted).map(([mk, m]) => {
    const fs = fields.filter((f) => f.group === `mat:${mk}`);
    const top = fs.filter((f) => !f.th);
    const ths = Object.entries(m.thicknesses).map(([tk, th]) => {
      const f = (end) => fs.find((x) => x.th === tk && x.path.endsWith(end));
      if (m.sign) return signRow(mk, tk, th, f, s, posted, today);
      const cost = f('/cost'), lcost = f('/laserCost'), pf = f('/pf'), lb = f('/lbPerSqFt');
      const key = saleKey(mk, tk), sl = (s.sales || {})[key] || {};
      const pv = (n, d) => (posted && n in posted ? posted[n] : d);
      const live = activeSale(th, today);
      const ended = sl.off > 0 && sl.until && sl.until < today;
      const sqft = sheetSqFt(th);
      const added = !isBuiltIn(mk, tk);
      return `<tr data-mat="${esc(mk)}" data-th="${esc(tk)}" class="${th.hidden ? 'off' : ''}"><td><b>${esc(th.label)}</b>${added && isBuiltIn(mk) ? ' <span class="pill s-ready">Added</span>' : ''}<div class="muted">${stockSize(th)}, ${r(sqft, 1)} sq ft, ${th.laserOnly ? 'laser only' : th.laser ? (th.laserSheet ? `router; laser from ${th.laserSheet[0] / 12}′ × ${th.laserSheet[1] / 12}′` : 'laser or router') : 'router only'}</div>
        <div class="muted mono">parts up to ${sizeText(maxSize(MATERIALS[mk], th, 'router'))}</div>
        ${measuredBox(f('/measured'), tk, s, posted)}
        ${showBox(`${mk}/${tk}`, !th.hidden, posted, 'On the quote page')}
        ${added && (isBuiltIn(mk) || Object.keys(m.thicknesses).length > 1) ? `<div><a class="muted" href="/admin/prices/remove?key=${encodeURIComponent(`${mk}/${tk}`)}">Remove…</a></div>` : ''}</td>
        <td>${box(cost, s, posted)}<div class="muted mono persq" data-sqft="${sqft}">$${currentValue(cost.path).toFixed(2)} / sq ft</div>${added ? '' : `<div class="muted mono">default $${show(cost, defaultValue(cost.path))}</div>`}<div>${sourcePill(cost, s)} ${confirmBox(cost, s)}</div>${cost.note ? `<div class="muted">${esc(cost.note)}</div>` : ''}${lcost ? `<div style="margin-top:8px"><div class="muted">Laser sheet (${th.laserSheet[0] / 12}′ × ${th.laserSheet[1] / 12}′)</div>${box(lcost, s, posted)}<div class="muted mono persq" data-sqft="${sheetSqFt(th, true)}">$${currentValue(lcost.path).toFixed(2)} / sq ft</div>${added ? '' : `<div class="muted mono">default $${show(lcost, defaultValue(lcost.path))}</div>`}<div>${sourcePill(lcost, s)} ${confirmBox(lcost, s)}</div></div>` : ''}</td>
        <td>${box(pf, s, posted)}${added ? '' : `<div class="muted mono">default ${show(pf, defaultValue(pf.path))}</div>`}</td>
        <td>${box(lb, s, posted)}${added ? '' : `<div class="muted mono">default ${show(lb, defaultValue(lb.path))}</div>`}</td>
        <td class="sale-cell"><span class="inp"><input type="text" inputmode="decimal" name="so:${esc(key)}" value="${esc(pv(`so:${key}`, sl.off > 0 ? String(r(sl.off * 100, 2)) : ''))}" placeholder="0" aria-label="Sale percent off"><i>% off</i></span>
          <label class="muted" style="margin-top:6px">Ends (blank = until you clear it)<input type="date" name="su:${esc(key)}" value="${esc(pv(`su:${key}`, sl.until || ''))}"></label>
          <label class="muted">Note<input type="text" name="sn:${esc(key)}" value="${esc(pv(`sn:${key}`, sl.note || ''))}" placeholder="e.g. Berta offcuts"></label>
          ${live ? `<span class="pill s-ready">On sale now</span>` : ended ? `<span class="pill">Ended ${esc(sl.until)}</span>` : sl.off > 0 && sl.from > today ? '<span class="pill s-hold">Not started</span>' : ''}</td>
        <td class="mono ex" data-mat="${esc(mk)}" data-th="${esc(tk)}">…</td></tr>`;
    }).join('');
    const orig = originalName(mk);
    return `<section class="card mat${m.hidden ? ' off' : ''}" id="m-${esc(mk)}"><div class="row" style="justify-content:space-between"><h2 style="margin:0">${esc(m.name)}${isBuiltIn(mk) ? '' : ` <span class="pill s-ready">Added${m.added ? ` ${esc(day(m.added))}` : ''}</span>`}${orig && orig.name !== m.name ? ` <span class="muted" style="font-size:14px;font-weight:400">was ${esc(orig.name)}</span>` : ''}</h2>
      <div class="row">${showBox(mk, !m.hidden, posted, 'Offer this material')}<a class="btn light" href="/admin/prices/add?mat=${encodeURIComponent(mk)}">Add a thickness</a><a class="btn light" href="/admin/prices/rename?mat=${encodeURIComponent(mk)}">Rename</a><a class="muted" href="/admin/prices/remove?key=${encodeURIComponent(mk)}">Delete…</a></div></div>
      <p class="muted" style="margin:6px 0 12px">${esc(m.group)} · ${orderedIn(m) ? 'ordered in (2–3 weeks)' : 'in stock'} · edges: ${esc(m.edges.join(', '))}${!shown(m) ? ' · <b>not on the quote page</b>' : ''}</p>
      <table class="top">${head}${top.map((f) => row(f, s, posted)).join('')}</table>
      <table class="ths">${m.sign ? '<tr><th>Thickness</th><th>Price per sq ft of blank</th><th>Our cost per sq ft</th><th>Lb / sq ft</th><th>Sale</th><th>12″ × 12″ blank<br>1 · 10 signs</th></tr>' : '<tr><th>Thickness</th><th>Sheet price</th><th>Price factor</th><th>Lb / sq ft</th><th>Sale</th><th>12″ × 12″ square<br>1 · 10 pieces</th></tr>'}${ths}</table></section>`;
  }).join('');

  const gone = Object.entries(MATERIALS).filter(([, m]) => m.deleted);
  const labels = Object.fromEntries(fields.map((f) => [f.path, f.group.startsWith('mat:') ? `${MATERIALS[f.path.split('/')[1]].short}, ${f.label}` : f.label]));
  const logRows = (s.log || []).slice(0, 40).map((l) => `<tr><td class="mono">${esc(day(l.at))}</td><td>${esc(logLabel(l.path, labels))}</td><td class="mono">${esc(fmtLog(l.path, l.from))}</td><td class="mono">${esc(fmtLog(l.path, l.to))}</td></tr>`).join('');

  return `<style>
  .inp{display:inline-flex;align-items:center;gap:4px}.inp input{width:104px;text-align:right}.inp i{font-style:normal;color:#6b737a;font-size:13px;white-space:nowrap}
  input.changed{background:#fff7e0;border-color:#e3b85a}.chk{display:inline-flex;flex-direction:row;align-items:center;gap:6px;font-size:13px}
  td.def{white-space:nowrap}table.top{margin-bottom:12px}table.ths td{min-width:110px}.sale-cell{min-width:190px}.sale-cell label{margin-top:4px}
  .ex b{display:block;font-size:15px}.ex s{color:#8a2b1d}.bar{position:sticky;bottom:0;background:#0f1316;color:#fff;padding:12px 18px;border-radius:14px;display:flex;gap:14px;align-items:center;flex-wrap:wrap;z-index:5}
  .bar button{background:#fff;color:#0f1316}.err{background:#fdeceb;border-color:#f3c5bf;color:#8a2b1d}.toc a{margin-right:12px}.meas{margin:10px 0;padding:10px 12px;background:#f2f4f0;border-radius:10px;font-size:13px}.meas label{font-weight:600;color:#0f1316}.meas .muted{margin-top:4px}.off{opacity:.55}.off:hover,.off:focus-within{opacity:1}
  @media(max-width:800px){table.ths,table.ths tbody,table.ths tr,table.ths td{display:block;width:100%}table.ths tr:first-child{display:none}table.ths tr{border-bottom:2px solid #e1e3df;padding:8px 0}}
  </style>
  ${msg ? `<div class="card" style="background:#e3f5e8;border-color:#bfe3c9">${esc(msg)}</div>` : ''}
  ${errors.length ? `<div class="card err"><b>Nothing was saved.</b> Fix these and save again:<ul>${errors.map((e) => `<li>${esc(e)}</li>`).join('')}</ul></div>` : ''}
  <div class="row" style="justify-content:space-between"><h1>Prices</h1><a class="btn" href="/admin/prices/add">Add a material</a></div>
  <p class="sub">Every number the instant quote uses. Change any of them and press <b>Save prices</b>: the quote page and checkout use the new numbers within a few seconds. Sheet prices are what you pay for one sheet; the page works out the cost per square foot. When sheets arrive, type what they measure under <b>Measured thickness</b>, in mm or inches: it goes on the quote page, the AI drawing rules, and your cut sheets, and sets how deep pockets can go. It doesn’t change prices. Yellow boxes differ from the default in the code. <b>Estimate</b> means the default is Claude’s guess: type the real number, or tick <b>Looks right</b> if it is. A sale takes a percent off every part in that material and thickness, through the end date (New York time), and shows a badge on the quote page.</p>
  <p class="toc muted">Jump to: ${groups.filter((g) => !g.startsWith('mat:')).map((g) => `<a href="#g-${slug(g)}">${esc(g)}</a>`).join('')}${Object.entries(MATERIALS).filter(([, m]) => !m.deleted).map(([mk, m]) => `<a href="#m-${esc(mk)}">${esc(m.short)}</a>`).join('')}${logRows ? '<a href="#log">Changes</a>' : ''}</p>
  <form method="post" action="/admin/prices" id="prices">
    ${general}
    <h2 style="margin-top:32px">Materials</h2>
    ${mats}
    <div class="bar"><button>Save prices</button><span id="dirty">No changes yet.</span><span class="muted" style="color:#c9cdd1">Example prices update as you type; nothing changes on the site until you save.</span></div>
  </form>
  ${gone.length ? `<section class="card" id="deleted" style="margin-top:24px"><h2 style="margin-top:0">Deleted materials</h2><p class="muted" style="margin:-4px 0 12px">Not on the quote page or above. Old orders, invoices and offcuts that use them still show their names. Restore one to bring it back with its prices as they were.</p>
    <table>${gone.map(([mk, m]) => `<tr><td><b>${esc(m.name)}</b><div class="muted">${esc(Object.values(m.thicknesses).map((t) => t.label.split(' ')[0]).join(', '))}</div></td><td style="text-align:right"><form method="post" action="/admin/prices/restore" style="margin:0"><input type="hidden" name="key" value="${esc(mk)}"><button class="btn light">Restore</button></form></td></tr>`).join('')}</table></section>` : ''}
  ${logRows ? `<h2 id="log">Recent changes</h2><table><tr><th>When</th><th>Setting</th><th>Was</th><th>Now</th></tr>${logRows}</table>` : ''}
  <script type="module">
  import * as P from '/shop/pricing.js';
  const SAVED = ${JSON.stringify({ custom: s.custom || {} }).replace(/</g, '\\u003c')};
  const form = document.getElementById('prices');
  const fields = P.pricingFields();
  const byPath = Object.fromEntries(fields.map((f) => [f.path, f]));
  const sheetOf = (f) => { const [, mk, , tk] = f.path.split('/'); return P.MATERIALS[mk].thicknesses[tk]; };
  const num = (t) => Number(String(t).replace(/[$,%\\s]|mm$/gi, ''));
  function parse(f, el) {
    if (f.kind === 'bool') return el.checked;
    if (f.kind === 'thick' || String(el.value).trim() === '') return undefined;   // a measurement doesn't change prices
    const n = num(el.value); if (!Number.isFinite(n)) return undefined;
    return f.kind === 'pct' ? (f.plus1 ? 1 + n / 100 : n / 100) : f.kind === 'sheet' ? n / P.sheetSqFt(sheetOf(f), f.laser) : f.kind === 'mm' ? n / 25.4 : f.kind === 'int' ? Math.round(n) : n;
  }
  function settingsFromForm() {
    const values = {}, sales = {}, custom = SAVED.custom;
    form.querySelectorAll('[data-path]').forEach((el) => { const f = byPath[el.dataset.path]; if (!f) return; const v = parse(f, el); if (v !== undefined) values[f.path] = v; });
    form.querySelectorAll('input[name^="so:"]').forEach((el) => {
      const key = el.name.slice(3), off = num(el.value) / 100;
      if (off > 0 && off < 1) sales[key] = { off, until: form.elements['su:' + key].value || '' };
    });
    return { values, sales, custom };
  }
  const money = (n) => '$' + n.toFixed(2);
  function examples() {
    P.applySettings(SAVED);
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
    const side = P.MATERIALS[mk].sign ? 11 : 12;   // a sign blank: the biggest sign on a 12" x 12" blank
    const it = { material: mk, thickness: tk, kind: 'shape', shape: 'rect', width: Math.min(side, th.maxW), height: Math.min(side, th.maxL), holes: 'none', qty: 1 };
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

function logLabel(path, labels) {
  if (path.startsWith('sale:')) return `Sale: ${saleName(path.slice(5))}`;
  if (path.startsWith('show:')) return `Shown: ${saleName(path.slice(5))}`;
  if (path.startsWith('add:')) return `Added ${path.slice(4).includes('/') ? 'thickness' : 'material'}`;
  if (path.startsWith('remove:')) return `Removed ${path.slice(7).includes('/') ? 'thickness' : 'material'}`;
  if (path.startsWith('rename:')) return 'Renamed material';
  if (path.startsWith('delete:')) return `Deleted ${saleName(path.slice(7))}`;
  if (path.startsWith('restore:')) return `Restored ${saleName(path.slice(8))}`;
  if (path.endsWith('#confirmed')) return `${labels[path.slice(0, -10)] || path}: checked`;
  return labels[path] || path;
}
function saleName(key) {
  const [mk, tk] = key.split('/'); const m = MATERIALS[mk];
  if (m && tk === undefined) return m.name;
  return m && m.thicknesses[tk] ? `${m.thicknesses[tk].label.split(' ')[0]} ${m.short}` : key;
}
function fmtLog(path, v) {
  if (v === undefined || v === null) return '—';
  if (path.startsWith('show:')) return v ? 'on the quote page' : 'hidden';
  if (/^(add|remove|rename|delete|restore):/.test(path)) return v ? String(v) : '—';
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
  const custom = JSON.parse(JSON.stringify(s.custom || {})), hidden = new Set(Array.isArray(s.hidden) ? s.hidden : []);
  // A setting of an added material or thickness is changed in its own definition.
  const setCustom = (cp, v) => {
    const def = cp.kind === 'material' ? custom.materials && custom.materials[cp.mk] : custom.thicknesses && custom.thicknesses[cp.mk] && custom.thicknesses[cp.mk][cp.tk];
    if (!def) return false;
    const last = cp.sub[cp.sub.length - 1];
    const o = cp.sub.slice(0, -1).reduce((x, k) => (x == null ? x : x[k]), def);
    if (o == null || typeof o !== 'object') return false;
    o[last] = v;
    return true;
  };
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
    if (v === undefined && fl.kind !== 'thick') v = customPath(fl.path) ? currentValue(fl.path) : def;   // an empty box goes back to the default (an added one keeps its number)
    const err = check(fl, v);
    if (err) { errors.push(`${label(fl)} ${err}.`); continue; }
    const cur = currentValue(fl.path);
    // Compare what's shown, so a sheet price typed back in the same as before isn't counted as a change.
    if (show(fl, v) === show(fl, cur)) {
      if (fl.kind === 'thick') continue;
      if (form.get(`c:${fl.path}`) && !(meta[fl.path] && meta[fl.path].confirmed)) { meta[fl.path] = { at, confirmed: true }; log.unshift({ at, path: fl.path + '#confirmed', from: false, to: true }); n++; }
      continue;
    }
    const cp = customPath(fl.path);
    if (cp) { if (!setCustom(cp, v)) continue; }
    else if (v === undefined || show(fl, v) === show(fl, def)) delete values[fl.path]; else values[fl.path] = v;
    meta[fl.path] = { at, confirmed: true };
    log.unshift({ at, path: fl.path, from: cur, to: v });
    n++;
  }
  // On the quote page or not.
  for (const [mk, m] of Object.entries(MATERIALS)) for (const key of [mk, ...Object.keys(m.thicknesses).map((tk) => `${mk}/${tk}`)]) {
    if (!form.has(`show:${key}`)) continue;
    const on = form.getAll(`show:${key}`).map(String).includes('1');
    if (on === !hidden.has(key)) continue;
    if (on) hidden.delete(key); else hidden.add(key);
    meta[`show:${key}`] = { at };
    log.unshift({ at, path: `show:${key}`, from: !on, to: on });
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
  await saveSettings(env, { ...s, values, sales, meta, log, custom, hidden: [...hidden] });
  await usePricing(env, true);
  return { msg: `Saved ${n} change${n > 1 ? 's' : ''}. The quote page and checkout use them now.` };
}

// ---------- adding and removing materials and thicknesses ----------

const SHEETS = { '48x96': [48, 96, '4′ × 8′'], '60x60': [60, 60, '5′ × 5′'], '48x48': [48, 48, '4′ × 4′'], '24x48': [24, 48, '2′ × 4′'] };
// Weight per sq ft from thickness: inches × density (lb per cubic foot) / 12. Plywood about 40, acrylic 74, PVC foam board 34.
const DENSITY = { Wood: 40, Acrylic: 74, Plastic: 34 };
const nominal = (inches) => { const f = Math.round(inches * 32) / 32; return f > 0 ? fmtFrac(f) : `${r(inches, 3)}″`; };
// "6 mm (1/4″)" when typed in mm, "1/4″ (6 mm)" when typed in inches.
const autoLabel = (inches, unit) => { const mm = r(inches * 25.4, 1); return unit === 'mm' ? `${mm} mm (${nominal(inches)})` : `${nominal(inches)} (${mm} mm)`; };

function thicknessFields(p, group = 'Wood') {
  const v = (k, d = '') => esc(p[k] ?? d);
  return `<div class="grid">
    <label>Actual thickness<span class="row" style="flex-wrap:nowrap"><input type="text" inputmode="decimal" name="t" value="${v('t')}" placeholder="18" required><select name="tu" style="width:auto">${['mm', 'in'].map((u) => `<option${(p.tu || 'mm') === u ? ' selected' : ''}>${u}</option>`).join('')}</select></span><span class="muted">Measure a sheet: plywood and acrylic run under nominal.</span></label>
    <label>Label on the quote page<input type="text" name="label" value="${v('label')}" placeholder="made from the thickness, e.g. 3/4″ (18 mm)"></label>
    <label>Sheet price<span class="row" style="flex-wrap:nowrap">$<input type="text" inputmode="decimal" name="price" value="${v('price')}" placeholder="95.00" required></span></label>
    <label>Sheet size<select name="sheet">${Object.entries(SHEETS).map(([k, [, , l]]) => `<option value="${k}"${(p.sheet || '48x96') === k ? ' selected' : ''}>${l}</option>`).join('')}</select></label>
    <label>Largest part online (inches)<span class="row" style="flex-wrap:nowrap"><input type="text" inputmode="decimal" name="maxW" value="${v('maxW')}" placeholder="47.5"> × <input type="text" inputmode="decimal" name="maxL" value="${v('maxL')}" placeholder="95.5"></span><span class="muted">Blank = the sheet, up to 48 × 96.</span></label>
    <label>Pounds per sq ft<input type="text" inputmode="decimal" name="lb" value="${v('lb')}" placeholder="worked out from the thickness"><span class="muted">For shipping and handling. Blank = estimated (${Object.entries(DENSITY).map(([g, d]) => `${g.toLowerCase()} ${d} lb/ft³`).join(', ')}).</span></label>
    <label>Price factor<input type="text" inputmode="decimal" name="pf" value="${v('pf', '1')}"><span class="muted">1 = formula price. Thick stock is usually 1.1 to 1.25.</span></label>
    <label class="chk" style="align-self:center"><input type="checkbox" name="laser" value="1"${p.laser ? ' checked' : ''}> The laser can cut it too</label>
    <label class="chk" style="align-self:center"><input type="checkbox" name="show" value="1"${p.show === undefined || p.show ? ' checked' : ''}> Show it on the quote page now</label>
  </div>`;
}
// A thickness from the form. Returns { key, th } or { error }.
function readThickness(f, group, mat) {
  const num = (k) => { const t = String(f.get(k) ?? '').replace(/[$,\s"″]/g, ''); return t === '' ? undefined : Number(t); };
  const unit = f.get('tu') === 'in' ? 'in' : 'mm';
  const t = num('t');
  if (!(t > 0)) return { error: 'Enter the actual thickness.' };
  const inches = unit === 'mm' ? t / 25.4 : t;
  if (inches < 0.02 || inches > 1.0001) return { error: 'Thickness must be between 0.5 mm and 1″ (the router bits go to 25 mm).' };
  const key = thicknessKey(inches);
  if (mat && mat.thicknesses[key]) return { error: `${mat.name} already has ${mat.thicknesses[key].label}${mat.thicknesses[key].hidden ? ' (hidden: tick it back on, on the Prices page)' : ''}.` };
  const [SW, SL] = SHEETS[f.get('sheet')] || SHEETS['48x96'];
  const price = num('price');
  if (!(price > 0)) return { error: 'Enter what one sheet costs you.' };
  let maxW = num('maxW') ?? Math.min(SW, SL) - 0.5, maxL = num('maxL') ?? Math.max(SW, SL) - 0.5;
  if (!(maxW > 0 && maxL > 0)) return { error: 'The largest part needs a width and a length.' };
  if (maxW > maxL) [maxW, maxL] = [maxL, maxW];
  if (maxW > Math.min(SW, SL) - 0.5 + 1e-6 || maxL > Math.max(SW, SL) - 0.5 + 1e-6) return { error: `The largest part is 1/2″ under the sheet each way: ${Math.min(SW, SL) - 0.5}″ × ${Math.max(SW, SL) - 0.5}″.` };
  const lb = num('lb') ?? Math.round(inches * DENSITY[group] / 12 * 100) / 100;
  const pf = num('pf') ?? 1;
  if (!(lb > 0)) return { error: 'Pounds per sq ft must be more than 0.' };
  if (!(pf > 0 && pf <= 10)) return { error: 'The price factor must be more than 0 (1 = formula price).' };
  const sheet = SW === 48 && SL === 96 ? undefined : [SW, SL];
  const th = cleanThickness({ label: String(f.get('label') || '').trim() || autoLabel(inches, unit), cost: price / ((SW * SL) / 144), maxW, maxL, lbPerSqFt: lb, pf, laser: f.get('laser') === '1', sheet, added: new Date().toISOString() });
  if (!th) return { error: 'Check the numbers: one of them is out of range.' };
  return { key, th, show: f.get('show') === '1' };
}

export async function addPage(env, url, msg = '', posted = null) {
  await usePricing(env, true);
  const p = posted || {};
  const mk = p.mat || url.searchParams.get('mat') || '';
  const m = MATERIALS[mk];
  const tone = (i, d) => esc(p[`tone${i}`] || d);
  const groupSel = (sel) => MATERIAL_GROUPS.map((g) => `<option${sel === g ? ' selected' : ''}>${g}</option>`).join('');
  const thick = m ? `<form method="post" action="/admin/prices/add" class="card"><input type="hidden" name="what" value="thickness">
      <h2 style="margin-top:0">Add a thickness to ${esc(m.name)}</h2>
      <p class="muted">It has ${Object.values(m.thicknesses).map((t) => esc(t.label)).join(', ')}. The router bit comes from the thickness: 1/8″ up to 4.5 mm, 6 mm up to 8.5 mm, and 8 mm above that. The weekly batch nests it on the sheet size you pick.</p>
      <input type="hidden" name="mat" value="${esc(mk)}">${thicknessFields(p, m.group)}
      <div class="row" style="margin-top:14px"><button>Add this thickness</button><a href="/admin/prices#m-${esc(mk)}">Cancel</a></div></form>` : '';
  const mat = `<form method="post" action="/admin/prices/add" class="card"><input type="hidden" name="what" value="material">
      <h2 style="margin-top:0">Add a new material</h2>
      <div class="grid">
        <label>Name<input type="text" name="name" value="${esc(p.name || '')}" placeholder="Hard maple plywood" required></label>
        <label>Short name (cart, labels, cut sheets)<input type="text" name="short" value="${esc(p.short || '')}" placeholder="Maple plywood"></label>
        <label>Group<select name="group">${groupSel(p.group || 'Wood')}</select><span class="muted">Acrylic offcuts become 12″, 8″, and 6″ blanks; wood and plastic 12″ only.</span></label>
        <label>Stock<select name="lead"><option value="stock"${p.lead !== 'order' ? ' selected' : ''}>In stock (next weekly batch)</option><option value="order"${p.lead === 'order' ? ' selected' : ''}>Ordered in (2–3 weeks)</option></select></label>
        <label style="grid-column:1/-1">One line for the quote page<input type="text" name="blurb" value="${esc(p.blurb || '')}" placeholder="What it's good for, how it looks, and anything to know."></label>
        <label>Swatch colors<span class="row" style="flex-wrap:nowrap"><input type="color" name="tone1" value="${tone(1, '#e8d5b0')}" style="width:60px;padding:2px"><input type="color" name="tone2" value="${tone(2, '#cdb183')}" style="width:60px;padding:2px"></span><span class="muted">Light and dark, blended on the material button.</span></label>
        <fieldset style="border:0;padding:0;margin:0"><legend class="muted" style="font-size:13px">Edge finishes offered (as cut is always offered)</legend>${Object.entries(EDGES).filter(([k]) => k !== 'cut').map(([k, e]) => `<label class="chk"><input type="checkbox" name="edge" value="${k}"${(p.edges || []).includes(k) ? ' checked' : ''}> ${esc(e.label)}</label>`).join(' ')}</fieldset>
        <label>Profile cut feed (inches per minute)<input type="text" inputmode="decimal" name="ipm" value="${esc(p.ipm || '')}" placeholder="400 wood, 150 acrylic" required></label>
        <label>Profile cut passes<span class="row" style="flex-wrap:nowrap"><input type="text" inputmode="numeric" name="p1" value="${esc(p.p1 || '2')}" style="width:70px"> up to 1/2″, <input type="text" inputmode="numeric" name="p2" value="${esc(p.p2 || '3')}" style="width:70px"> thicker</span></label>
        <label>Price factor (whole material)<input type="text" inputmode="decimal" name="mpf" value="${esc(p.mpf || '1')}"><span class="muted">Acrylic is 1.25.</span></label>
      </div>
      <h3>First thickness</h3>${thicknessFields(p, p.group || 'Wood')}
      <div class="row" style="margin-top:14px"><button>Add this material</button><a href="/admin/prices">Cancel</a></div></form>`;
  return `${msg ? `<div class="card err">${esc(msg)}</div>` : ''}<style>.err{background:#fdeceb;border-color:#f3c5bf;color:#8a2b1d}.chk{display:inline-flex;flex-direction:row;align-items:center;gap:6px;font-size:14px;color:#0f1316}fieldset .chk{margin:6px 14px 0 0}</style>
    <p><a href="/admin/prices">← Prices</a></p><h1>${m ? 'Add a thickness' : 'Add a material'}</h1>
    <p class="sub">New materials and thicknesses show on the quote page as soon as you add them (untick “Show it” to set it up first), price with the same formula as the rest, and go into the weekly batch and the offcut list like any other. You can change all their numbers on the Prices page afterwards, hide them, or remove them while nothing has been ordered in them.</p>
    ${thick}${m ? `<p class="muted">Or <a href="/admin/prices/add">add a whole new material</a>.</p>` : mat}`;
}

export async function saveAdd(request, env) {
  const f = await request.formData();
  const posted = Object.fromEntries([...f.entries()].map(([k, v]) => [k, String(v)]));
  posted.edges = f.getAll('edge').map(String);
  if (f.get('laser') !== '1') delete posted.laser;
  posted.show = f.get('show') === '1';
  await usePricing(env, true);
  const s = await loadSettings(env, true);
  const custom = JSON.parse(JSON.stringify(s.custom || {}));
  custom.materials = custom.materials || {}; custom.thicknesses = custom.thicknesses || {};
  const hidden = new Set(Array.isArray(s.hidden) ? s.hidden : []);
  const at = new Date().toISOString();
  let back, logPath, logTo;
  if (f.get('what') === 'thickness') {
    const mk = String(f.get('mat') || ''), m = MATERIALS[mk];
    if (!m) return { error: 'That material wasn’t found.', posted };
    const t = readThickness(f, m.group, m);
    if (t.error) return { error: t.error, posted };
    if (isBuiltIn(mk)) (custom.thicknesses[mk] = custom.thicknesses[mk] || {})[t.key] = t.th;
    else custom.materials[mk].thicknesses[t.key] = t.th;
    if (!t.show) hidden.add(`${mk}/${t.key}`);
    back = `/admin/prices?msg=${encodeURIComponent(`Added ${t.th.label} ${m.short}${t.show ? '. It’s on the quote page now.' : ', hidden for now.'}`)}#m-${mk}`;
    logPath = `add:${mk}/${t.key}`; logTo = `${t.th.label} ${m.short}`;
  } else {
    const name = String(f.get('name') || '').trim();
    if (!name) return { error: 'Give the material a name.', posted };
    if (Object.values(MATERIALS).some((m) => m.name.toLowerCase() === name.toLowerCase())) return { error: `There is already a material called ${name}.`, posted };
    const group = MATERIAL_GROUPS.includes(f.get('group')) ? String(f.get('group')) : 'Wood';
    const t = readThickness(f, group, null);
    if (t.error) return { error: t.error, posted };
    const ipm = Number(f.get('ipm')), p1 = Math.round(Number(f.get('p1'))), p2 = Math.round(Number(f.get('p2'))), mpf = Number(f.get('mpf') || 1);
    if (!(ipm >= 10 && ipm <= 2000)) return { error: 'Enter the profile cut feed in inches per minute (10 to 2000).', posted };
    if (!(p1 >= 1 && p1 <= 10 && p2 >= 1 && p2 <= 10)) return { error: 'Passes must be 1 to 10.', posted };
    if (!(mpf > 0 && mpf <= 10)) return { error: 'The price factor must be more than 0.', posted };
    const mk = materialKey(name, MATERIALS);
    const m = cleanMaterial({ name, short: String(f.get('short') || '').trim() || name, group, lead: f.get('lead'), blurb: String(f.get('blurb') || '').trim(),
      tones: [f.get('tone1'), f.get('tone2')], edges: f.getAll('edge').map(String), router: { ipm, passes: [[0.5, p1], [1, p2]] }, priceFactor: mpf, thicknesses: { [t.key]: t.th }, added: at });
    if (!m) return { error: 'Check the material’s details.', posted };
    delete m.custom;
    custom.materials[mk] = m;
    if (!t.show) hidden.add(mk);
    back = `/admin/prices?msg=${encodeURIComponent(`Added ${name}${t.show ? '. It’s on the quote page now.' : ', hidden for now.'}`)}#m-${mk}`;
    logPath = `add:${mk}`; logTo = name;
  }
  const log = [{ at, path: logPath, from: null, to: logTo }, ...(s.log || [])];
  await saveSettings(env, { ...s, custom, hidden: [...hidden], log });
  await usePricing(env, true);
  return { redirect: back };
}

// Orders and offcuts that use a material ('mk') or thickness ('mk/tk'). Something in use can be hidden, not removed.
async function usedBy(env, key) {
  const [mk, tk] = key.split('/');
  const hit = (mat, th) => mat === mk && (tk === undefined || th === tk);
  const out = { orders: [], offcuts: [] };
  let cursor;
  do {
    const page = await env.FILES.list({ prefix: 'orders/paid/', cursor, limit: 1000 });
    for (const o of page.objects) {
      const obj = await env.FILES.get(o.key);
      const ord = obj ? await obj.json().catch(() => null) : null;
      if (ord && (ord.lines || []).some((l) => l.item && hit(l.item.material, l.item.thickness))) out.orders.push(ord.number || ord.ref);
    }
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  const inv = await loadInventory(env);
  out.offcuts = inv.offcuts.filter((o) => hit(o.material, o.thickness)).map((o) => o.id);
  return out;
}
// Removable: any material (not already deleted), or a thickness you added (on an added material, only while it has another one).
const keyOk = (key) => {
  const [mk, tk] = String(key || '').split('/'), m = MATERIALS[mk];
  if (!m || m.deleted) return false;
  return tk === undefined ? true : !!m.thicknesses[tk] && !isBuiltIn(mk, tk) && (isBuiltIn(mk) || Object.keys(m.thicknesses).length > 1);
};

export async function removePage(env, key) {
  await usePricing(env, true);
  if (!keyOk(key)) return `<p><a href="/admin/prices">← Prices</a></p><div class="card">That wasn’t found, or it is already deleted. Built-in thicknesses can be hidden instead: untick them on the Prices page.</div>`;
  const used = await usedBy(env, key), name = saleName(key);
  const busy = used.orders.length || used.offcuts.length;
  if (!key.includes('/')) {
    const mk = key, full = !isBuiltIn(mk) && !busy;
    const uses = busy ? `${used.orders.length ? `${used.orders.length} order${used.orders.length > 1 ? 's' : ''} (${esc(used.orders.slice(0, 8).join(', '))}${used.orders.length > 8 ? '…' : ''})` : ''}${used.orders.length && used.offcuts.length ? ' and ' : ''}${used.offcuts.length ? `${used.offcuts.length} offcut${used.offcuts.length > 1 ? 's' : ''}` : ''} ${used.orders.length + used.offcuts.length === 1 ? 'uses' : 'use'} it` : '';
    return `<p><a href="/admin/prices#m-${esc(mk)}">← Prices</a></p><h1>Delete ${esc(name)}?</h1>
      <form method="post" class="card"><input type="hidden" name="key" value="${esc(key)}">
      ${full ? `<p>No orders or offcuts use it, so deleting it removes it for good: it comes off the quote page and its prices and all its thicknesses (${esc(Object.values(MATERIALS[mk].thicknesses).map((t) => t.label.split(' ')[0]).join(', '))}) are deleted. Carts that already have it in them will ask the customer to pick again.</p>`
      : `<p>It comes off the quote page, the cut-to-size tables and this Prices page, and it can’t be ordered. ${busy ? `${uses}, so` : 'It is built into the site, so'} its prices are kept in the background: old orders, invoices and offcuts still show its name, and you can restore it from the bottom of the Prices page.</p>`}
      <div class="row"><button style="background:#8a2b1d;border-color:#8a2b1d">Yes, delete ${esc(name)}</button><a href="/admin/prices#m-${esc(mk)}">Cancel</a></div></form>`;
  }
  return `<p><a href="/admin/prices">← Prices</a></p><h1>Remove ${esc(name)}</h1>
    ${busy ? `<div class="card"><p><b>This can’t be removed:</b> ${used.orders.length ? `${used.orders.length} order${used.orders.length > 1 ? 's' : ''} (${esc(used.orders.slice(0, 8).join(', '))}${used.orders.length > 8 ? '…' : ''})` : ''}${used.orders.length && used.offcuts.length ? ' and ' : ''}${used.offcuts.length ? `${used.offcuts.length} offcut${used.offcuts.length > 1 ? 's' : ''} (${esc(used.offcuts.slice(0, 8).join(', '))})` : ''} use it, and they need to know what it is.</p>
      <p>Untick it on the Prices page instead: it comes off the quote page but stays known to those orders and offcuts.</p><a class="btn" href="/admin/prices">Back to Prices</a></div>`
    : `<form method="post" class="card"><input type="hidden" name="key" value="${esc(key)}"><p>No orders or offcuts use it. Removing it takes it off the quote page and deletes its numbers${key.includes('/') ? '' : ' and all its thicknesses'}. Carts that already have it in them will ask the customer to pick again.</p>
      <div class="row"><button>Remove ${esc(name)}</button><a href="/admin/prices">Cancel</a></div></form>`}`;
}
export async function saveRemove(request, env) {
  const key = String((await request.formData()).get('key') || '');
  await usePricing(env, true);
  if (!keyOk(key)) return 'That wasn’t found, or it is already deleted.';
  const used = await usedBy(env, key), busy = used.orders.length || used.offcuts.length;
  const s = await loadSettings(env, true), name = saleName(key), at = new Date().toISOString();
  // A built-in material, or one that orders or offcuts use, is marked deleted: gone from the quote and Prices pages, kept for old orders.
  if (!key.includes('/') && (isBuiltIn(key) || busy)) {
    const deleted = [...new Set([...(Array.isArray(s.deleted) ? s.deleted : []), key])];
    await saveSettings(env, { ...s, deleted, log: [{ at, path: `delete:${key}`, from: name, to: null }, ...(s.log || [])] });
    await usePricing(env, true);
    return `Deleted ${name}. It’s off the quote page; old orders still show it. Restore it at the bottom of this page.`;
  }
  if (busy) return 'Orders or offcuts use it, so it was left as it is. Untick it to hide it.';
  const custom = JSON.parse(JSON.stringify(s.custom || {}));
  const [mk, tk] = key.split('/');
  if (tk === undefined) delete (custom.materials || {})[mk];
  else if (!isBuiltIn(mk)) delete custom.materials[mk].thicknesses[tk];
  else if (custom.thicknesses && custom.thicknesses[mk]) { delete custom.thicknesses[mk][tk]; if (!Object.keys(custom.thicknesses[mk]).length) delete custom.thicknesses[mk]; }
  const strip = (k) => k === key || k.startsWith(key + '/');
  const values = Object.fromEntries(Object.entries(s.values || {}).filter(([p]) => !p.startsWith(`MATERIALS/${mk}/${tk === undefined ? '' : `thicknesses/${tk}/`}`)));
  const sales = Object.fromEntries(Object.entries(s.sales || {}).filter(([k]) => !strip(k)));
  const hidden = (s.hidden || []).filter((k) => !strip(k));
  const names = { ...(s.names || {}) }; if (tk === undefined) delete names[mk];
  const deleted = (s.deleted || []).filter((k) => k !== key);
  await saveSettings(env, { ...s, custom, values, sales, hidden, names, deleted, log: [{ at, path: `remove:${key}`, from: name, to: null }, ...(s.log || [])] });
  await usePricing(env, true);
  return `${tk === undefined ? 'Deleted' : 'Removed'} ${name}.`;
}
export async function saveRestore(request, env) {
  const key = String((await request.formData()).get('key') || '');
  await usePricing(env, true);
  const s = await loadSettings(env, true);
  if (!(s.deleted || []).includes(key) || !MATERIALS[key]) return 'That material wasn’t found among the deleted ones.';
  const name = MATERIALS[key].name, at = new Date().toISOString();
  await saveSettings(env, { ...s, deleted: s.deleted.filter((k) => k !== key), log: [{ at, path: `restore:${key}`, from: null, to: name }, ...(s.log || [])] });
  await usePricing(env, true);
  return `Restored ${name}.${(s.hidden || []).includes(key) ? ' It is still unticked, so tick “Offer this material” to put it back on the quote page.' : ' It’s on the quote page again.'}`;
}

// ---------- renaming a material ----------
// A built-in material's new name is kept in settings.names; an added one's is changed in its own definition.
// The key (baltic-birch) never changes, so prices, sales, stock counts, offcuts and orders stay attached to it.
export async function renamePage(env, url, msg = '', posted = null) {
  await usePricing(env, true);
  const mk = (posted && posted.mat) || url.searchParams.get('mat') || '';
  const m = MATERIALS[mk];
  if (!m || m.deleted) return `<p><a href="/admin/prices">← Prices</a></p><div class="card">That material wasn’t found.</div>`;
  const orig = originalName(mk), p = posted || {};
  return `${msg ? `<div class="card" style="background:#fdeceb;border-color:#f3c5bf;color:#8a2b1d">${esc(msg)}</div>` : ''}
    <p><a href="/admin/prices#m-${esc(mk)}">← Prices</a></p><h1>Rename ${esc(m.name)}</h1>
    <form method="post" action="/admin/prices/rename" class="card"><input type="hidden" name="mat" value="${esc(mk)}">
      <div class="grid">
        <label>Name (quote page, cut-to-size tables, invoices)<input type="text" name="name" maxlength="60" value="${esc(p.name ?? m.name)}" required></label>
        <label>Short name (cart, sale badges, labels, cut sheets)<input type="text" name="short" maxlength="40" value="${esc(p.short ?? m.short)}" placeholder="blank = same as the name"></label>
      </div>
      <p class="muted">The new name shows everywhere the material is named, old orders included. Its prices, sales, stock counts and offcuts stay as they are.${orig ? ` Name in the site’s code: ${esc(orig.name)} (short: ${esc(orig.short)}).` : ''}</p>
      <div class="row"><button>Save the new name</button>${orig && (orig.name !== m.name || orig.short !== m.short) ? `<button class="btn light" name="reset" value="1" formnovalidate>Go back to ${esc(orig.name)}</button>` : ''}<a href="/admin/prices#m-${esc(mk)}">Cancel</a></div>
    </form>`;
}
export async function saveRename(request, env) {
  const f = await request.formData();
  const posted = Object.fromEntries([...f.entries()].map(([k, v]) => [k, String(v)]));
  await usePricing(env, true);
  const mk = posted.mat || '', m = MATERIALS[mk];
  if (!m || m.deleted) return { error: 'That material wasn’t found.', posted };
  const orig = originalName(mk);
  let name = String(posted.name || '').trim().replace(/\s+/g, ' ').slice(0, 60), short = String(posted.short || '').trim().replace(/\s+/g, ' ').slice(0, 40);
  if (posted.reset && orig) ({ name, short } = orig);
  if (!name) return { error: 'Give the material a name.', posted };
  if (!short) short = name;
  const clash = Object.entries(MATERIALS).find(([k, x]) => k !== mk && x.name.toLowerCase() === name.toLowerCase());
  if (clash) return { error: `There is already a material called ${clash[1].name}${clash[1].deleted ? ' (deleted)' : ''}.`, posted };
  if (name === m.name && short === m.short) return { redirect: `/admin/prices?msg=${encodeURIComponent('Nothing changed.')}#m-${mk}` };
  const s = await loadSettings(env, true), at = new Date().toISOString();
  const names = { ...(s.names || {}) }, custom = JSON.parse(JSON.stringify(s.custom || {}));
  if (orig) {
    if (name === orig.name && short === orig.short) delete names[mk]; else names[mk] = { name, short };
  } else {
    const def = custom.materials && custom.materials[mk];
    if (!def) return { error: 'That material wasn’t found.', posted };
    def.name = name; def.short = short; delete names[mk];
  }
  const was = m.name, from = m.name === name ? `${m.short} (short)` : m.name, to = m.name === name ? `${short} (short)` : name;
  await saveSettings(env, { ...s, names, custom, log: [{ at, path: `rename:${mk}`, from, to }, ...(s.log || [])] });
  await usePricing(env, true);
  return { redirect: `/admin/prices?msg=${encodeURIComponent(was === name ? `Changed the short name of ${name} to ${short}.` : `Renamed ${was} to ${name}.`)}#m-${mk}` };
}
