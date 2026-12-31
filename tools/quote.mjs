#!/usr/bin/env node
// Price parts exactly the way the instant price tool on hudsoncnc.com does, from the command line.
//
// The live prices are NOT all in this repo: anything Matt changes on /admin/prices (machine rate, material costs,
// added materials, sales, hidden materials, stock) is saved in R2 and served at https://hudsoncnc.com/api/pricing.
// The "Pricing snapshot" GitHub Action copies that response to data/pricing-live.json on the pricing-snapshot branch
// (tools/fetch-live-pricing.sh runs it on demand and downloads the result). Pass that file with --settings;
// this script lays it over shop/pricing.js with applySettings(), the same call the site and checkout make.
//
//   node tools/quote.mjs --settings live.json --list
//   node tools/quote.mjs --settings live.json --file part.dxf --material baltic-birch --thickness 0.709 --qty 2
//   node tools/quote.mjs --settings live.json --shape rect --width 18 --height 10.8 --material baltic-birch --thickness 0.709 --qty 2
//   node tools/quote.mjs --settings live.json --parts parts.json        (array, or { parts: [...] }; same fields as the flags,
//                                                                       with "file" a path relative to parts.json)
// Options per part: --units auto|in|mm|cm|pt|px, --process router|laser, --edge cut|sanded|polished, --profile r0.25x1 (r roundover, c chamfer; size; sides), --profile-in (cutouts too), --tight,
//   --ops t,t,0.25,e,v0.125 (one per feature group: t through, a number = pocket depth, e = engrave/score, vN = V-carve),
//   --whole (price a file with several parts as one piece) or --split (always price its parts apart; without either, the cheaper way,
//   as the page does), --color, --note. Global: --json (raw output), --show-hidden (price materials hidden on the quote page),
//   --defaults (run without live settings: repo numbers only, NOT what the site charges).
import { readFileSync } from 'node:fs';
import { dirname, resolve, basename } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const P = await import(resolve(here, '../shop/pricing.js'));
const D = await import(resolve(here, '../shop/drawing.js'));

// ---------- arguments ----------
const argv = process.argv.slice(2), opt = {};
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (!a.startsWith('--')) continue;
  const k = a.slice(2), nxt = argv[i + 1];
  if (['json', 'list', 'whole', 'split', 'tight', 'profile-in', 'defaults', 'show-hidden'].includes(k)) opt[k] = true;
  else { opt[k] = nxt; i++; }
}
const die = (m) => { console.error(m); process.exit(1); };

// ---------- live settings ----------
let settings = null;
if (opt.settings) {
  try { settings = JSON.parse(readFileSync(opt.settings, 'utf8')); } catch (e) { die(`Could not read settings ${opt.settings}: ${e.message}`); }
  if (settings.schema !== 'hvcnc-pricing/1') die(`${opt.settings} is not a hudsoncnc.com/api/pricing response (schema ${settings.schema}).`);
} else if (!opt.defaults) die('No --settings file. Run tools/fetch-live-pricing.sh first, or pass --defaults to price from the repo numbers only (not what the site charges).');
P.applySettings(settings || {});
const showHidden = !!opt['show-hidden'];
if (showHidden) for (const m of Object.values(P.MATERIALS)) { delete m.hidden; for (const t of Object.values(m.thicknesses)) delete t.hidden; }

const money = (n) => `$${(Math.round(n * 100) / 100).toFixed(2)}`;
const head = settings
  ? `Live prices: hudsoncnc.com/api/pricing, last saved on /admin/prices ${settings.updated || '(never)'}; ${Object.keys(settings.values || {}).length} changed values, ${Object.keys(settings.sales || {}).length} sales, ${Object.keys((settings.custom || {}).materials || {}).length} added materials`
  : 'WARNING: repo default prices only (--defaults). The site charges what /admin/prices says.';

// ---------- list materials ----------
if (opt.list) {
  if (opt.json) { console.log(JSON.stringify({ settings: settings && settings.updated, materials: P.MATERIALS, SHOP: P.SHOP }, null, 1)); process.exit(0); }
  console.log(head);
  console.log(`Machine rate ${money(P.SHOP.machineRate)}/hr · order minimum ${money(P.SHOP.orderMinimum)} · drawing fee ${money(P.SHOP.drawingFee)} (${P.SHOP.drawingFeeFor})`);
  for (const [mk, m] of Object.entries(P.MATERIALS)) {
    console.log(`\n${mk}${m.deleted ? ' (deleted on the Prices page)' : m.hidden ? ' (hidden on the quote page)' : ''}: ${m.name}${m.priceFactor && m.priceFactor !== 1 ? ` · price factor ${m.priceFactor}` : ''} · edges ${m.edges.join('/')}`);
    for (const [tk, th] of Object.entries(m.thicknesses)) {
      const sale = P.activeSale(th), st = th.stock ? (P.thicknessOut(th) ? 'OUT of stock' : `${th.stock.free} sheets free`) : '';
      console.log(`  ${tk.padEnd(6)} ${th.label.padEnd(26)} ${money(th.cost)}/sq ft${th.sheet ? ` · sheet ${th.sheet.join('×')}` : ''}${th.laserCost ? ` · laser ${money(th.laserCost)}/sq ft on ${th.laserSheet.join('×')}` : ''}${th.measured ? ` · measured ${Math.round(th.measured * 254) / 10} mm` : ''}${th.pf && th.pf !== 1 ? ` · pf ${th.pf}` : ''}${th.laserOnly ? ' · laser only' : th.laser ? ' · laser ok' : ''}${th.hidden ? ' · hidden' : ''}${th.custom ? ' · added on admin' : ''}${sale ? ` · SALE ${Math.round(sale.off * 100)}% off${sale.until ? ` until ${sale.until}` : ''}` : ''}${st ? ` · ${st}` : ''}`);
    }
  }
  process.exit(0);
}

// ---------- parts ----------
let raw = [];
let baseDir = process.cwd();
if (opt.parts) {
  baseDir = dirname(resolve(opt.parts));
  const j = JSON.parse(readFileSync(opt.parts, 'utf8'));
  raw = Array.isArray(j) ? j : j.parts;
} else raw = [{ file: opt.file, shape: opt.shape, width: opt.width, height: opt.height, radius: opt.radius, sides: opt.sides, holes: opt.holes, holeSize: opt.holeSize, holeInset: opt.holeInset, material: opt.material, thickness: opt.thickness, qty: opt.qty, units: opt.units, process: opt.process, edge: opt.edge, profile: opt.profile, profileIn: opt['profile-in'], tight: opt.tight, whole: opt.whole, split: opt.split, ops: opt.ops, color: opt.color, note: opt.note }];
if (!Array.isArray(raw) || !raw.length) die('No parts given.');

const checks = [];   // drawing problems, the same warnings the quote page shows
const items = raw.flatMap((r, i) => {
  const it = { ...r };
  for (const k of Object.keys(it)) if (it[k] === undefined) delete it[k];
  if (typeof it.ops === 'string') it.ops = it.ops.split(',').map((s) => s.trim());
  if (it.thickness !== undefined) it.thickness = String(it.thickness);
  if (!it.file) { it.kind = 'shape'; return it; }
  const path = resolve(baseDir, it.file);
  const text = readFileSync(path, 'utf8');
  const drawing = D.parseDrawing(text, basename(path));
  const units = it.units || 'auto';
  const m = D.measure(drawing, units, { rev: 2 });
  if (!m.contours.length) die(`Part ${i + 1}: no cut lines found in ${it.file}.`);
  const ops = Array.isArray(it.ops) && it.ops.length === m.groups.length ? it.ops.map((o) => (/^[0-9.]+$/.test(o) ? Number(o) : o)) : m.fileOps.slice();
  if (Array.isArray(it.ops) && it.ops.length !== m.groups.length) checks.push(`Part ${i + 1}: --ops has ${it.ops.length} entries but the drawing has ${m.groups.length} feature groups; using what the file's layers say, else cut through.`);
  const w = [];
  if (m.openPaths) w.push(`${m.openPaths} open path(s)`);
  if (m.duplicates) w.push(`${m.duplicates} doubled shape(s)`);
  if (m.skipped) w.push(`${m.skipped} line(s) left out (note or no-cut layers)`);
  if (m.noDepth) w.push('a pocket or V-carve layer gives no depth');
  if (m.fileOps.some((o) => o !== 't')) w.push(`settings read from the file's layers: ${m.fileOps.join(', ')}`);
  if (m.tiny) w.push(`${m.tiny} speck(s) under 1/32"`);
  for (const x of drawing.warnings || []) w.push(`file has ${x === 'text' ? 'unconverted text' : x === 'image' ? 'an image' : x === 'use' ? 'linked symbols' : x === 'block' ? 'DXF blocks (skipped)' : x}`);
  checks.push(`Part ${i + 1} (${basename(path)}): ${m.width}" × ${m.height}", ${m.cutLength}" of cutting, ${m.pierces} cut paths, units ${units === 'auto' ? `auto → ${D.autoUnitsLabel(drawing)}` : units}, ${m.groups.length} feature group(s)${m.insideRadius != null ? `, tightest inside corner R${m.insideRadius}"` : ''}${w.length ? `. CHECK: ${w.join(', ')}` : ''}`);
  const spec = (x, o, more) => ({ ...it, kind: 'file', rev: 2, fileName: basename(path), units, width: x.width, height: x.height, cutLength: x.cutLength, pierces: x.pierces, insideRadius: x.insideRadius, tooMany: !!x.tooMany, groups: D.withCarve(x, o), ops: o, ...more });
  const found = D.splitParts(drawing, units, m), whole = spec(m, ops, { pieces: D.piecesOf(found) }), split = it.whole ? null : found;
  if (!split) return whole;
  const q = Math.max(1, Math.floor(+it.qty) || 1);
  const apart = split.map((p, k) => spec(p.m, D.partOps(m, p, ops), { qty: p.n * q, part: k, parts: split.length }));
  const cost = (list) => { const n = list.map((x) => P.normalize(x)); return n.every((x) => x.ok) ? n.reduce((t, x) => t + P.priceItem(x.item).total, 0) : Infinity; };
  const a = cost(apart), b = cost([whole]), fmt = (x) => (x === Infinity ? 'not orderable online' : money(x));
  const use = it.split || a <= b ? apart : [whole];
  checks.push(`Part ${i + 1}: the file has ${split.reduce((t, p) => t + p.n, 0)} separate parts (${split.length} different). Priced apart ${fmt(a)}, kept together ${fmt(b)}; showing ${use === apart ? 'apart' : 'together'}.`);
  return use;
});

const cart = P.priceCart(items);
// Parts the online tool would refuse (too big, hidden material...): price them anyway with the same formula, flagged.
const forced = [];
items.forEach((it, i) => {
  const n = P.normalize(it);
  if (n.ok || !n.item || !P.MATERIALS[n.item.material]) return;
  try { const p = P.priceItem(n.item); forced.push({ part: i + 1, errors: n.errors, item: n.item, ...p, text: P.describe(n.item) }); } catch { /* unpriceable */ }
});

if (opt.json) { console.log(JSON.stringify({ settings: settings ? { updated: settings.updated } : null, checks, cart, forced }, null, 1)); process.exit(0); }

console.log(head);
console.log(`Machine rate ${money(P.SHOP.machineRate)}/hr · tool order minimum ${money(P.SHOP.orderMinimum)}`);
for (const c of checks) console.log(`  ${c}`);
console.log('');
for (const l of cart.lines) {
  console.log(`${l.text}`);
  console.log(`  ${l.item.qty} × ${money(l.unit)} = ${money(l.total)}${l.discount ? ` (${Math.round(l.discount * 100)}% qty break)` : ''}${l.sale ? ` (sale ${Math.round(l.sale.off * 100)}% off)` : ''}${l.sheetUse ? ` · charged ${l.sheetUse === 'sheet' ? 'a full sheet' : 'the full sheet width'}` : ''} · ${l.lead === 'order' ? 'material ordered in' : 'from stock'}`);
  console.log(`  per piece: material ${money(l.parts.material)}, cutting ${money(l.parts.cutting)} (${l.minutes.total} min), cleanup ${money(l.parts.cleanup)}, edge ${money(l.parts.edge)}, handling ${money(l.parts.handling)}, setup ${money(l.parts.setup)} · ${l.weightLb} lb total`);
}
for (const e of cart.errors) console.log(`NOT ORDERABLE ONLINE: ${e}`);
for (const f of forced) console.log(`  same formula anyway, part ${f.part}: ${f.text}: ${f.item.qty} × ${money(f.unit)} = ${money(f.total)}${f.sheetUse ? ` · charged ${f.sheetUse === 'sheet' ? 'a full sheet' : 'the full width'}` : ''}`);
if (cart.lines.length) {
  console.log('');
  console.log(`Parts ${money(cart.partsTotal)}${cart.drawingFee ? ` + drawing fee ${money(cart.drawingFee)}` : ''}${cart.setupFee ? ` + setup ${money(cart.setupFee)} (${P.setupWords(cart)})` : ''}${cart.minimumCharge ? ` + small-order minimum ${money(cart.minimumCharge)}` : ''} = ${money(cart.subtotal)} before tax`);
  console.log(`Lead time ${cart.lead.days.join('–')} days · weight ${cart.weightLb} lb`);
  console.log(`Shipping: ${cart.shipping.map((s) => `${s.label} ${s.quoted ? `(emailed after the order: $${P.SHIPPING.freight.perPallet} per pallet plus the carrier’s charge)` : s.liveOnly ? 'at UPS’s live price only, plus packing' : s.amount ? money(s.amount) : 'free'}${s.boxes ? ` [${s.boxes.map((b, i) => `box ${s.boxes.length > 1 ? `${i + 1}: ` : ''}${b.l}×${b.w}×${b.h}, ${b.packedLb} lb packed`).join('; ')}${s.liveOnly ? '' : '; flat price, the site quotes live UPS/USPS by ZIP'}]` : ''}`).join(' · ')}${cart.upsEnabled && cart.shipping.length < 2 ? ' (too big or heavy for the online boxes)' : ''}`);
}
