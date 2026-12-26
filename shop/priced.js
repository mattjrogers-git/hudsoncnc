// Tells the shop which prices people saw (Matt, 2026-12-26), so the weekly report can show what was priced and not ordered.
// Sent to POST /api/priced (worker/priced.js), a few seconds after a price settles: the parts' sizes, material, quantity, and file
// name, how far the visit got, and where it came from. No name, email, ZIP, note, or drawing. The server works out the prices itself.
// A visit gets a random id, kept in this browser. An order carries the ids of the last 30 days, which is how the shop tells what
// was ordered. Nothing is sent from a browser that has the shop's order pages open on it (they set hvcnc-shop).
const KEY = 'hvcnc-visits', KEEP = 30, WAIT = 3500;
const day = () => new Date().toISOString().slice(0, 10);
const read = () => { try { const v = JSON.parse(localStorage.getItem(KEY) || '[]'); return Array.isArray(v) ? v.filter((x) => x && typeof x.id === 'string' && Date.now() - x.at < KEEP * 864e5).slice(-20) : []; } catch { return []; } };
let shop = false, id = '', timer = 0, sent = '';
try { shop = localStorage.getItem('hvcnc-shop') === '1'; } catch { /* no storage */ }
const load = Math.random().toString(36).slice(2, 8);   // keeps the groups of two page loads in one visit apart
let n = 0;
export const newGroup = () => `${load}-${++n}`;

// The current visit's id, made the first time there is something to send: a new one each day.
function visit() {
  if (id && id.startsWith(day())) return id;
  const list = read(), last = list[list.length - 1];
  if (last && last.id.startsWith(day())) return (id = last.id);
  if (!crypto.randomUUID) return '';
  id = `${day()}-${crypto.randomUUID()}`;
  try { localStorage.setItem(KEY, JSON.stringify([...list, { id, at: Date.now() }])); } catch { /* this page only */ }
  sent = '';
  return id;
}
export const visits = () => { const l = read().map((x) => x.id); return id && !l.includes(id) ? [...l, id] : l; };

const tries = new Map();   // "<group> <material> <thickness> <machine>" -> { g, def, cart, items }
const now = { stage: 'priced', quotes: [], cart: null };
const slim = ({ preview, note, ...it }) => it;
function send(beacon) {
  clearTimeout(timer);
  if (shop || !tries.size) return;
  const v = visit();
  if (!v) return;
  let source = null;
  try { source = JSON.parse(localStorage.getItem('hvcnc-source') || 'null'); } catch { /* unknown */ }
  const body = JSON.stringify({ id: v, stage: now.stage, quotes: now.quotes, cart: now.cart, tries: [...tries.values()].slice(-40), source });
  if (body === sent || body.length > 250000) return;
  sent = body;
  try {
    if (beacon && body.length < 60000 && navigator.sendBeacon && navigator.sendBeacon('/api/priced', new Blob([body], { type: 'text/plain' }))) return;
    fetch('/api/priced', { method: 'POST', headers: { 'content-type': 'text/plain' }, body, keepalive: body.length < 60000 }).catch(() => {});
  } catch { /* never in the customer's way */ }
}
const soon = () => { clearTimeout(timer); timer = setTimeout(send, WAIT); };

// A price is on the page. items: the part, or every part of a drawing priced apart. def: the material is the one the page starts on.
let waiting = 0, lastAdded = '';
const brief = (items) => JSON.stringify(items.map((x) => [x.material, x.thickness, x.width, x.height, x.qty, x.fileName, x.shape]));
export function priced(g, items, def) {
  clearTimeout(waiting);
  if (brief(items) === lastAdded) return;   // still on the board after it went in the order
  // Only once it has stopped changing, so sizes half typed aren't counted.
  waiting = setTimeout(() => { note(g, items, def, false); soon(); }, 1500);
}
function note(g, items, def, cart) {
  const it = items[0]; if (!it) return;
  const k = `${g} ${it.material} ${it.thickness} ${it.process}`, was = tries.get(k);
  tries.delete(k);
  tries.set(k, { g, def: !!def && !(was && !was.def), cart: cart || !!(was && was.cart), items: items.slice(0, 40).map(slim) });
}
export function added(g, items) { clearTimeout(waiting); lastAdded = brief(items); note(g, items, false, true); if (now.stage === 'priced') now.stage = 'cart'; soon(); }
export function opened(quote) { if (!now.quotes.includes(quote)) now.quotes.push(quote); }
// The order as it stands: { subtotal, way, ship } (ship: the shipping price shown, null when there's none).
export function order(cart) { if (JSON.stringify(cart) === JSON.stringify(now.cart)) return; now.cart = cart; if (tries.size) soon(); }
export function checkout() { now.stage = 'checkout'; send(true); }
addEventListener('pagehide', () => send(true));
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') send(true); });
