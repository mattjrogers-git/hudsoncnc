// How many rush orders come due each week, so the cart stops offering rush when a week is full (Matt, 2026-12-27: 5 a week).
// The rules and the price are in shop/pricing.js (RUSH, rushBy).
//
// R2 key rush/<Monday of the week it's due>/<order ref>: one empty object per paid rush order, taken away when it's cancelled.
// A paid order keeps rush: { fee, by }.
import { rushBy, rushWeek } from '../shop/pricing.js';

const key = (o) => `rush/${rushWeek(o.rush.by)}/${o.ref}`;
const TTL = 5000;
let cache = null, at = 0;

// { due: { '<Monday>': n } } for the week an order placed now would be due, for the cart and checkout.
export async function loadRush(env, fresh = false) {
  if (!env || !env.FILES) return { due: {} };
  const week = rushWeek(rushBy().by);
  if (!fresh && cache && week in cache.due && Date.now() - at < TTL) return cache;
  const page = await env.FILES.list({ prefix: `rush/${week}/`, limit: 1000 });
  cache = { due: { [week]: page.objects.length } }; at = Date.now();
  return cache;
}
// After an order is paid, or its status changes.
export async function countRush(env, o) {
  if (!o || !o.rush || !o.rush.by) return;
  if (o.status === 'cancelled') await env.FILES.delete(key(o)); else await env.FILES.put(key(o), '');
  cache = null;
}
