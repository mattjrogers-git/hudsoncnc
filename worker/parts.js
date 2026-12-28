// How many separate parts an order has, so none is left out of the box (Matt, 2026-12-28). It's shown on the orders list and the order
// page, and a shipping label can't be bought until the parts packed have been counted and the count matches (worker/labels.js).
//
// A line is its quantity times the separate parts in its drawing: 2 of a drawing with 3 parts in it is 6 parts.
import { piecesIn } from './nest.js';

export const eachOf = (it) => (it.pieces ? it.pieces.reduce((t, p) => t + p.n, 0) : 1) || 1;
export const lineParts = (l) => (+l.item.qty || 0) * eachOf(l.item);
export const totalParts = (o) => o.lines.reduce((t, l) => t + lineParts(l), 0);
export const partsWord = (n) => `${n} part${n === 1 ? '' : 's'}`;
// The parts planned for one of several boxes, from its contents ("4 of 10 × 20 × 0.71"), or null.
export function boxParts(b) {
  const n = ((b && b.contents) || []).reduce((t, s) => t + parseInt(s, 10), 0);
  return n > 0 ? n : null;
}

// Orders paid before 2026-12-22 6:41 pm New York time didn't keep how many parts each drawing has: read it from the drawing.
const PIECES_SINCE = '2026-12-22T23:45:00Z';
export async function knowParts(o, getText) {
  if (!o || (o.created || '') >= PIECES_SINCE) return o;
  await Promise.all(o.lines.map(async ({ item: it }) => {
    if (it.kind !== 'file' || it.rev !== 2 || it.pieces || Number.isInteger(it.part)) return;
    try {
      const text = await getText(it.fileId), found = text && piecesIn(it, text);
      if (found) it.pieces = found.map((p) => ({ n: p.n, w: Math.round(p.w * 100) / 100, h: Math.round(p.h * 100) / 100 }));
    } catch { /* can't be read: counted as one part */ }
  }));
  return o;
}

// ---------- the check before a label is bought ----------
// o is the order, or one of its boxes (labels.js boxView: boxCount, and others, the parts in the boxes that already have a label).
// want: how many belong in this box. exact: the count has to be want. Until the last box of several, parts may be packed differently
// from the plan, so only more than the order has left is wrong; the last box has to bring the total to the whole order.
export function partsDue(o) {
  const total = totalParts(o), left = Math.max(0, total - (o.others || 0)), exact = !(o.boxCount > 1) || !!o.lastBox;
  return { total, left, exact, want: exact ? left : boxParts(o.delivery.box) };
}
// What's wrong with a count, or '' when the label can be bought.
export function countTrouble(o, typed) {
  const s = String(typed ?? '').trim(), n = /^\d{1,6}$/.test(s) ? +s : 0, { total, left, exact } = partsDue(o), many = o.boxCount > 1;
  if (!n) return 'Count the parts in the box and type how many.';
  if (exact ? n === left : n <= left) return '';
  const short = left - n, rest = many && o.others ? `, and ${o.others} went in the other box${o.boxCount > 2 ? 'es' : ''}` : '';
  return `You counted ${n}${rest}, but this order has ${partsWord(total)}: ${Math.abs(short)} ${short > 0 ? 'missing' : 'too many'}.`;
}
