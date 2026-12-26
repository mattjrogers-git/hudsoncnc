// Sheet stock: how many full sheets of each material and thickness are on the shelf (Matt types them on /admin/stock and
// adds sheets when an order of stock comes in), and what's free once the open orders take what they need.
//
// R2 key stock/sheets.json, schema "hvcnc-stock/1":
//   { schema, updated, mode: 'order' | 'block',
//     counts: { '<material>/<thickness>': sheets },      only tracked ones; a blank box on the page means not tracked
//             '<material>/<thickness>/5x5': the 5' x 5' sheets of a thickness sold in both sizes (Baltic birch); not tracked
//             means ordered in, not always in stock
//     avail:  { '<material>/<thickness>': { free, reserved, offcuts: [[w, h], ...] } },   worked out by recomputeStock (admin.js)
//     log:    [{ at, key, from, to, why }] }              newest first, the last 300 changes
// Sheets can be fractions (laser work uses part of a sheet). Full sheets come out of stock when a weekly batch group is
// marked cut, by the number of full sheets its layout used (offcuts are used first, and tracked on /admin/offcuts).
export const KEY = 'stock/sheets.json';
export const SCHEMA = 'hvcnc-stock/1';
const empty = () => ({ schema: SCHEMA, mode: 'order', counts: {}, avail: {}, log: [] });

// 5' x 5' Baltic birch on hand when those counts started (Matt, 2026-12-26). Put in once; the Stock page keeps them from then on.
const START = { tag: '5x5-2026-12-26', counts: { 'baltic-birch/0.709/5x5': 2, 'baltic-birch/0.945/5x5': 2 } };
export function addStart(s) {
  if ((s.started || []).includes(START.tag)) return s;
  const out = { ...s, started: [...(s.started || []), START.tag], counts: { ...s.counts }, avail: { ...s.avail }, log: [...(s.log || [])] };
  for (const [k, n] of Object.entries(START.counts)) if (!(k in out.counts)) { out.counts[k] = n; out.avail[k] = { free: n, reserved: 0, offcuts: [] }; out.log.unshift({ at: '2026-12-26T13:27:00.000Z', key: k, from: null, to: n, why: 'on hand when 5′ × 5′ counts started' }); }
  return out;
}

let cache = null, cachedAt = 0;
export async function loadStock(env, fresh = false) {
  if (!env || !env.FILES) return empty();
  if (!fresh && cache && Date.now() - cachedAt < 5000) return cache;
  const o = await env.FILES.get(KEY);
  let s = null;
  try { s = o ? await o.json() : null; } catch { s = null; }
  cache = addStart({ ...empty(), ...(s || {}) });
  cachedAt = Date.now();
  return cache;
}
export async function saveStock(env, s) {
  const out = { ...s, schema: SCHEMA, updated: new Date().toISOString(), log: (s.log || []).slice(0, 300) };
  await env.FILES.put(KEY, JSON.stringify(out, null, 1), { httpMetadata: { contentType: 'application/json' } });
  cache = out; cachedAt = Date.now();
  return out;
}
// What the quote page and checkout need.
export const publicStock = (s) => ({ mode: s.mode === 'block' ? 'block' : 'order', avail: Object.fromEntries(Object.entries(s.avail || {}).filter(([k]) => k in (s.counts || {})).map(([k, a]) => [k, { free: a.free, offcuts: a.offcuts || [] }])) });
// Round to a quarter sheet, the finest Matt counts.
export const quarter = (n) => Math.round(n * 4) / 4;
