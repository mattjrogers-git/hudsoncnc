// Sheet offcuts: the rectangles left after a router batch, kept in R2 so the next weekly batch cuts from them first.
//
// R2 key offcuts/inventory.json, schema "hvcnc-offcuts/1":
//   { schema, offcuts: [{ id, material, thickness, xIn, yIn, outline, status, added, from, usedOn, note }] }
//   material and thickness are MATERIALS keys (shop/pricing.js); xIn x yIn in inches with the long side on Y,
//   the way the piece sits on the router table; outline is the piece as [[x, y], ...] inches from its corner
//   (a rectangle for now); grain is 'y' or 'x', the way the face grain runs with the piece long side on Y;
//   status is available, used, or discarded.
import { MATERIALS } from '../shop/pricing.js';

export const KEY = 'offcuts/inventory.json';
export const SCHEMA = 'hvcnc-offcuts/1';

// Smallest piece worth keeping (Matt, 2026-12-06): 12 mm plywood at least 2 sq ft and 12" wide; acrylic at
// least 12" x 12" (smaller needs its own tabs and is hard to hold). Other wood uses the plywood rule and
// everything else 6" a side: guesses, not yet confirmed by Matt.
export function offcutMin(material) {
  const mat = MATERIALS[material];
  if (!mat) return { side: 12, area: 144, guess: true };
  if (mat.group === 'Acrylic') return { side: 12, area: 144 };
  if (mat.group === 'Wood') return { side: 12, area: 288, guess: material !== 'baltic-birch' };
  return { side: 6, area: 36, guess: true };
}
export const keeper = (material) => { const m = offcutMin(material); return (w, h) => Math.min(w, h) >= m.side - 1e-6 && w * h >= m.area - 1e-6; };

export async function loadInventory(env) {
  const o = await env.FILES.get(KEY);
  const inv = o ? await o.json() : null;
  return inv && Array.isArray(inv.offcuts) ? inv : { schema: SCHEMA, offcuts: [] };
}
export const saveInventory = (env, inv) => env.FILES.put(KEY, JSON.stringify({ ...inv, schema: SCHEMA, updated: new Date().toISOString() }, null, 1), { httpMetadata: { contentType: 'application/json' } });

export const available = (inv, material, thickness) => inv.offcuts.filter((o) => o.status === 'available' && o.material === material && o.thickness === thickness);

const rect = (x, y) => [[0, 0], [x, 0], [x, y], [0, y]];
const r8 = (n) => Math.floor(n * 8 + 1e-6) / 8;   // round down to 1/8"
export function newId(existing, when = new Date()) {
  const day = when.toISOString().slice(2, 10).replace(/-/g, '');
  const ids = new Set(existing.map((o) => o.id));
  let id;
  do id = `OC-${day}-${Math.random().toString(36).slice(2, 5).padEnd(3, '0')}`; while (ids.has(id));
  return id;
}
// A new piece, long side on Y.
// grainX: the face grain runs along X as the piece was measured (w x h). Turning it long side on Y flips that.
export function makeOffcut(inv, { material, thickness, w, h, from, note, grainX = false }) {
  const xIn = r8(Math.min(w, h)), yIn = r8(Math.max(w, h));
  const turned = w > h;
  const o = { id: newId(inv.offcuts), material, thickness, xIn, yIn, outline: rect(xIn, yIn), grain: grainX !== turned ? 'x' : 'y', status: 'available', added: new Date().toISOString(), from: from || '', usedOn: null };
  if (note) o.note = String(note).slice(0, 200);
  inv.offcuts.push(o);
  return o;
}
export function setStatus(inv, id, status, why) {
  const o = inv.offcuts.find((x) => x.id === id);
  if (!o || !['available', 'used', 'discarded'].includes(status)) return null;
  o.status = status;
  o.usedOn = status === 'available' ? null : new Date().toISOString();
  if (why) o.usedFor = why;
  return o;
}
