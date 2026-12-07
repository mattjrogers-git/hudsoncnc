// Sheet offcuts: the rectangles left after a router batch, kept in R2 so the next weekly batch cuts from them first.
//
// R2 key offcuts/inventory.json, schema "hvcnc-offcuts/1":
//   { schema, offcuts: [{ id, material, thickness, xIn, yIn, outline, status, added, from, usedOn, note }] }
//   material and thickness are MATERIALS keys (shop/pricing.js); xIn x yIn in inches with the long side on Y,
//   the way the piece sits on the router table; outline is the piece as [[x, y], ...] inches from its corner
//   (a rectangle, or the stepped shape of a sheet kept whole after a batch); cutouts (shaped pieces only) are the
//   rectangles of the bounding box that are gone, [[x, y, w, h], ...], which the nesting treats as used; grain is 'y' or 'x', the way the face grain runs with the piece long side on Y;
//   status is available, used, or discarded.
import { MATERIALS } from '../shop/pricing.js';

export const KEY = 'offcuts/inventory.json';
export const SCHEMA = 'hvcnc-offcuts/1';

// Smallest piece worth keeping (Matt, 2026-12-06): 12" x 12" in every material, the smallest he'd use on the laser.
export function offcutMin() { return { side: 12, area: 144 }; }
// Square blanks cut from the waste between parts (Matt, 2026-12-06): 12", then 8", then 6" on acrylic; wood and PVC
// only 12" (PVC is treated as wood).
export function blankSizes(material) { const mat = MATERIALS[material]; return mat && mat.group === 'Acrylic' ? [12, 8, 6] : [12]; }
// When the rest of a router sheet is kept whole, as one shaped offcut, instead of squaring it off and cutting blanks
// (Matt, 2026-12-06): more than 2 sq ft left, with a section at least 12" wide (a 12" x 12" square fits in it).
export const KEEP_WHOLE = { area: 288, side: 12 };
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
// Tracking numbers run OC-0001, OC-0002, ... (Matt, 2026-12-06: a unique number on a printed sticker).
// Numbers are never reused: used and discarded pieces stay in the inventory.
export function newId(existing) {
  const n = Math.max(0, ...existing.map((o) => /^OC-(\d+)$/.exec(o.id)).filter(Boolean).map((m) => parseInt(m[1], 10)));
  return `OC-${String(n + 1).padStart(4, '0')}`;
}
// A new piece, long side on Y.
// grainX: the face grain runs along X as the piece was measured (w x h). Turning it long side on Y flips that.
// shape (optional): { outline, cutouts } of a sheet kept whole, measured as w x h with w <= h.
export function makeOffcut(inv, { material, thickness, w, h, from, note, grainX = false, shape = null }) {
  const xIn = r8(Math.min(w, h)), yIn = r8(Math.max(w, h));
  const turned = w > h && !shape;
  const o = { id: newId(inv.offcuts), material, thickness, xIn, yIn, outline: shape ? shape.outline : rect(xIn, yIn), ...(shape ? { cutouts: shape.cutouts } : {}), grain: grainX !== turned ? 'x' : 'y', status: 'available', added: new Date().toISOString(), from: from || '', usedOn: null };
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
