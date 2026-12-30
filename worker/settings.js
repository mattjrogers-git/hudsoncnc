// Prices changed on the admin page (/admin/prices), kept in R2 so nobody has to edit shop/pricing.js to change a number.
//
// R2 key settings/pricing.json, schema "hvcnc-pricing/1":
//   { schema, updated,
//     values: { '<path>': number | boolean },          only the settings that differ from shop/pricing.js
//     sales:  { '<material>/<thickness>': { off: 0.3, from: '', until: '2027-01-31', note } },
//     custom: { materials: { key: material }, thicknesses: { materialKey: { thicknessKey: thickness } } },   added on /admin/prices/add
//     hidden: [ 'pvc', 'mdf/0.75' ],                    off the quote page
//     names:  { '<material>': { name, short } },       renamed on /admin/prices/rename (the key stays the same)
//     deleted: [ 'mdf' ],                               deleted on /admin/prices: off the quote and Prices pages, kept for old orders
//     meta:   { '<path>' | 'sale:<material>/<thickness>': { at, confirmed } },   when it last changed; confirmed = Matt checked it
//     log:    [{ at, path, from, to }] }                newest first, the last 300 changes
// Paths are the ones listed by pricingFields() in shop/pricing.js.
//
// Every request that prices something (the quote page's /api/pricing, checkout, the admin pages) calls usePricing()
// first, so the quote page and the server always price from the same numbers.
import { applySettings } from '../shop/pricing.js';
import { loadStock, publicStock } from './stock.js';
import { loadRush } from './rush.js';

export const KEY = 'settings/pricing.json';
export const SCHEMA = 'hvcnc-pricing/1';
const empty = () => ({ schema: SCHEMA, values: {}, sales: {}, meta: {}, log: [] });

// Numbers Matt has since replaced in shop/pricing.js. One saved on the Prices page before the date steps aside for the new
// number; one saved after it counts. (Matt, 2026-12-23: every quantity discount goes up. 100+ and 50+ had saved numbers.)
// 2026-12-29: 3 mm Baltic birch measures 2.9 mm, not the 2.8 that was saved.
const REPLACED = { 'MATERIALS/baltic-birch/thicknesses/0.118/measured': '2026-12-30T01:00:00Z', 'SHOP/breaks/0/1': '2026-12-24T04:00:00Z', 'SHOP/breaks/1/1': '2026-12-24T04:00:00Z' };
// The same for sales Matt has ended (2026-12-26: the 50% off 1/8″ clear acrylic). One set again on the Prices page counts.
const ENDED = { 'acrylic-clear/0.118': '2026-12-26T13:30:00Z' };
export function dropReplaced(s) {
  const sales = { ...s.sales };
  for (const [key, since] of Object.entries(ENDED)) if (key in sales && !((((s.meta || {})[`sale:${key}`] || {}).at || '') >= since)) delete sales[key];
  const values = { ...s.values }, meta = { ...s.meta };
  for (const [path, since] of Object.entries(REPLACED)) if (path in values && !(((meta[path] || {}).at || '') >= since)) { delete values[path]; delete meta[path]; }
  return { ...s, values, sales, meta };
}

// One copy per Worker instance, re-read from R2 at most every few seconds, so a saved change is live almost at once.
let cache = null, cachedAt = 0;
const TTL = 5000;

export async function loadSettings(env, fresh = false) {
  if (!env || !env.FILES) return empty();
  if (!fresh && cache && Date.now() - cachedAt < TTL) return cache;
  const o = await env.FILES.get(KEY);
  let s = null;
  try { s = o ? await o.json() : null; } catch { s = null; }
  cache = dropReplaced({ ...empty(), ...(s || {}) });
  cachedAt = Date.now();
  return cache;
}
export async function saveSettings(env, s) {
  const out = { ...s, schema: SCHEMA, updated: new Date().toISOString(), log: (s.log || []).slice(0, 300) };
  await env.FILES.put(KEY, JSON.stringify(out, null, 1), { httpMetadata: { contentType: 'application/json' } });
  cache = out; cachedAt = Date.now();
  return out;
}
// Load the saved prices and lay them over shop/pricing.js. Returns the settings.
// Sheet stock (worker/stock.js) comes along as settings.stock, so out-of-stock items price the same everywhere.
export async function usePricing(env, fresh = false) {
  const s = await loadSettings(env, fresh);
  const [st, rush] = await Promise.all([loadStock(env, fresh).catch(() => null), loadRush(env, fresh).catch(() => null)]);
  const withStock = { ...s, stock: st ? publicStock(st) : null, rush };
  applySettings(withStock);
  return withStock;
}
// What the quote page needs: values, sales, added, hidden, renamed and deleted materials (not the change log or notes).
export const publicSettings = (s) => ({ schema: SCHEMA, updated: s.updated || null, values: s.values || {}, sales: s.sales || {}, custom: s.custom || {}, hidden: s.hidden || [], names: s.names || {}, deleted: s.deleted || [], stock: s.stock || null, rush: s.rush || null });
