#!/usr/bin/env node
// End-to-end check of the pricing connector (worker/mcp.js) on a running copy of the site.
//
//   node tools/test-mcp.mjs http://localhost:8791 [more drawings.svg|dxf ...]
//   node tools/test-mcp.mjs http://localhost:8791 --expired <uuid of a stored quote older than 30 days>
//   node tools/test-mcp.mjs http://localhost:8791 --off          (the MCP variable is not "on": /mcp answers 404)
//
// It reads the site's own /api/pricing and checks every price against tools/quote.mjs (drawings) and priceCart (simple
// parts). It saves test drawings and quotes on the site it runs against, so point it at a local copy, not the live site.
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, dirname, resolve, basename } from 'node:path';
import { fileURLToPath } from 'node:url';

const argv = process.argv.slice(2);
const off = argv.includes('--off');
const expiredAt = argv.indexOf('--expired');
const expired = expiredAt >= 0 ? argv[expiredAt + 1] : '';
const rest = argv.filter((a, i) => a !== '--off' && a !== '--expired' && (expiredAt < 0 || i !== expiredAt + 1));
const BASE = (rest.shift() || '').replace(/\/$/, '');
if (!BASE) { console.error('usage: node tools/test-mcp.mjs <base url> [drawings...] [--expired id] [--off]'); process.exit(2); }
if (/hudsoncnc\.com/i.test(BASE)) { console.error('This saves test quotes: run it on a local copy, not the live site.'); process.exit(2); }

const here = dirname(fileURLToPath(import.meta.url));
const P = await import(resolve(here, '../shop/pricing.js'));

let passed = 0, failed = 0;
const check = (ok, name, detail) => { if (ok) passed++; else { failed++; console.log(`FAIL ${name}${detail !== undefined ? `\n     ${String(typeof detail === 'string' ? detail : JSON.stringify(detail)).slice(0, 600)}` : ''}`); } };
const section = (n) => console.log(`-- ${n}`);
const seen = [];   // every connector and quote response, to scan for leaks and 500s at the end

async function http(path, { method = 'POST', headers = {}, body } = {}) {
  const res = await fetch(BASE + path, { method, headers, body });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not JSON */ }
  seen.push({ path, method, status: res.status, text });
  return { status: res.status, headers: res.headers, text, json };
}
const post = (body, headers = {}) => http('/mcp', { headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) });
let nextId = 1;
const rpc = (method, params, headers) => post({ jsonrpc: '2.0', id: nextId++, method, ...(params === undefined ? {} : { params }) }, headers);
const call = async (name, args) => {
  const r = await rpc('tools/call', { name, arguments: args }, { 'mcp-protocol-version': '2025-11-25' });
  const res = r.json && r.json.result;
  return { status: r.status, error: r.json && r.json.error, isError: !!(res && res.isError), say: res && res.content && res.content[0].text, out: res && res.structuredContent };
};
const good = async (name, args, label) => { const r = await call(name, args); check(r.status === 200 && !r.isError && !r.error, label, r.say || r.error); return r; };
const bad = async (name, args, label, re) => { const r = await call(name, args); check(r.status === 200 && r.isError && (!re || re.test(r.say)), label, `${r.status} isError=${r.isError} ${r.say || JSON.stringify(r.error)}`); return r; };

if (off) {
  for (const method of ['POST', 'GET', 'OPTIONS', 'DELETE']) check((await http('/mcp', { method, body: method === 'POST' ? '{}' : undefined })).status === 404, `${method} /mcp is 404 when off`);
  console.log(`${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}

// ---------- settings ----------
const settings = await (await fetch(`${BASE}/api/pricing`)).json();
P.applySettings(settings);
const dir = mkdtempSync(join(tmpdir(), 'mcp-test-'));
const settingsFile = join(dir, 'live.json');
writeFileSync(settingsFile, JSON.stringify(settings));
console.log(`prices: ${settings.schema}, saved ${settings.updated || 'never'}`);

// ---------- drawings ----------
const svg = (body, w = 48, h = 48) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}in" height="${h}in" viewBox="0 0 ${w} ${h}">${body}</svg>`;
const rect = (x, y, w, h, extra = '') => `<rect x="${x}" y="${y}" width="${w}" height="${h}" ${extra}/>`;
const one = svg(rect(0, 0, 12, 8) + '<circle cx="2" cy="2" r="0.25"/><circle cx="10" cy="2" r="0.25"/>', 12, 8);
const set = svg(`<g id="CUT">${rect(0, 0, 10, 6)}${rect(11, 0, 10, 6)}${rect(0, 7, 5, 3)}${rect(22, 0, 14, 9)}</g><g id="POCKET_0.250in">${rect(2, 2, 4, 1)}${rect(13, 2, 4, 1)}</g><g id="ENGRAVE"><line x1="23" y1="2" x2="30" y2="2"/></g>`);
const carved = svg(`${rect(0, 0, 12, 6)}<g id="VCARVE_0.125in">${rect(2, 2, 8, 2)}</g>`, 12, 6);
const dxfPoly = (layer, pts) => `0\nLWPOLYLINE\n8\n${layer}\n90\n${pts.length}\n70\n1\n${pts.map(([x, y]) => `10\n${x}\n20\n${y}\n`).join('')}`;
const dxfOf = (body) => `0\nSECTION\n2\nHEADER\n9\n$INSUNITS\n70\n1\n0\nENDSEC\n0\nSECTION\n2\nENTITIES\n${body}0\nENDSEC\n0\nEOF\n`;
const sq = (x, y, w, h) => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
const dxf = dxfOf(dxfPoly('CUT', sq(0, 0, 8, 8)) + dxfPoly('CUT', sq(10, 0, 8, 8)) + dxfPoly('POCKET_0.125', sq(2, 2, 3, 3)));
const drawings = { 'one.svg': one, 'set.svg': set, 'set.dxf': dxf, 'carved.svg': carved };
for (const f of rest) drawings[basename(f)] = readFileSync(f, 'utf8');
for (const [n, t] of Object.entries(drawings)) writeFileSync(join(dir, n), t);

const quoteTool = (file, args, more = []) => JSON.parse(execFileSync(process.execPath, [resolve(here, 'quote.mjs'), '--settings', settingsFile, '--file', join(dir, file), '--material', args.material, '--thickness', args.thickness, '--qty', String(args.quantity || 1), ...(args.machine ? ['--process', args.machine] : []), ...more, '--json'], { encoding: 'utf8' })).cart;

// ---------- protocol ----------
section('protocol: initialization-based versions');
for (const v of ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05', '1999-01-01', '2026-07-28']) {
  const r = await rpc('initialize', { protocolVersion: v, capabilities: {}, clientInfo: { name: 't', version: '1' } });
  const want = v < '2026' && v > '2000' ? v : '2025-11-25';
  check(r.status === 200 && r.json.result.protocolVersion === want && r.json.result.capabilities.tools && !r.headers.get('mcp-session-id'), `initialize ${v} -> ${want}`, r.text);
}
for (const m of ['notifications/initialized', 'notifications/cancelled']) { const r = await post({ jsonrpc: '2.0', method: m }); check(r.status === 202 && r.text === '', `${m} -> 202 empty`, r.status); }
{ const r = await rpc('ping'); check(r.status === 200 && JSON.stringify(r.json.result) === '{}', 'ping', r.text); }
{
  const r = await rpc('tools/list');
  const tools = r.json.result.tools;
  check(tools.map((t) => t.name).join() === 'get_drawing_rules,list_materials,price_drawing,price_simple_part', 'tools/list names', r.text);
  check(tools.every((t) => t.title && t.description && t.inputSchema.type === 'object' && typeof t.annotations.readOnlyHint === 'boolean' && t.annotations.destructiveHint === false && typeof t.annotations.openWorldHint === 'boolean'), 'tools have titles, schemas, annotations');
  check(tools.filter((t) => t.annotations.readOnlyHint).map((t) => t.name).join() === 'get_drawing_rules,list_materials', 'only the two reading tools are read-only');
}
for (const method of ['GET', 'DELETE', 'PUT']) { const r = await http('/mcp', { method }); check(r.status === 405 && /POST/.test(r.headers.get('allow') || ''), `${method} -> 405 with Allow`, r.status); }
{ const r = await http('/mcp', { method: 'OPTIONS', headers: { origin: 'https://claude.ai' } }); check(r.status === 204 && r.headers.get('access-control-allow-origin') === '*' && /mcp-protocol-version/.test(r.headers.get('access-control-allow-headers')), 'OPTIONS + CORS', r.status); }
{ const r = await rpc('ping', undefined, { origin: 'null' }); check(r.status === 403, 'bad Origin -> 403', r.status); }
{ const r = await rpc('ping', undefined, { origin: 'https://chatgpt.com' }); check(r.status === 200 && r.headers.get('access-control-allow-origin') === '*', 'good Origin', r.status); }
{ const r = await post('{nope'); check(r.status === 400 && r.json.error.code === -32700, 'bad JSON -> -32700', r.text); }
{ const r = await post(''); check(r.status === 400 && r.json.error.code === -32700, 'empty body', r.text); }
for (const b of ['5', 'null', '"x"', '{}', '{"jsonrpc":"1.0","id":1,"method":"ping"}', '{"jsonrpc":"2.0","id":{},"method":"ping"}', '[]']) { const r = await post(b); check(r.status === 400 && r.json.error.code === -32600, `invalid request ${b}`, r.text); }
{ const r = await post('['.repeat(200000) + ']'.repeat(200000)); check(r.status < 500 && r.json && (Array.isArray(r.json) ? r.json[0].error : r.json.error), 'deeply nested JSON', `${r.status} ${r.text.slice(0, 100)}`); }
{ const r = await post('x'.repeat(1600 * 1024)); check(r.status === 413 && r.json.error, 'body over 1.5 MB -> 413', r.status); }
{
  const stream = new ReadableStream({ start(c) { const chunk = new Uint8Array(256 * 1024).fill(32); for (let i = 0; i < 12; i++) c.enqueue(chunk); c.close(); } });
  const res = await fetch(`${BASE}/mcp`, { method: 'POST', body: stream, duplex: 'half' }).catch((e) => ({ status: 0, e }));
  check(res.status === 413, 'chunked body over the cap -> 413', res.status);
}
{ const r = await rpc('resources/list'); check(r.json.error.code === -32601, 'unknown method -> -32601', r.text); }
{ const r = await rpc('tools/call', { name: 'delete_everything', arguments: {} }); check(r.json.error.code === -32602, 'unknown tool -> JSON-RPC error', r.text); }
for (const name of ['constructor', '__proto__', 'toString']) { const r = await rpc('tools/call', { name }); check(r.json.error && r.json.error.code === -32602, `tool named ${name}`, r.text); }
{ const r = await rpc('tools/call', { name: 'list_materials', arguments: 'x' }); check(r.json.error.code === -32602, 'arguments not an object', r.text); }
{ const r = await rpc('ping', undefined, { 'mcp-protocol-version': '1999-01-01' }); check(r.status === 400, 'unsupported version header -> 400', r.text); }
{ const r = await post([{ jsonrpc: '2.0', id: 1, method: 'ping' }, { jsonrpc: '2.0', method: 'notifications/initialized' }, { jsonrpc: '2.0', id: 2, method: 'tools/list' }]); check(r.status === 200 && Array.isArray(r.json) && r.json.length === 2, '2025-03-26 batch', r.text.slice(0, 200)); }
{ const r = await post(Array(11).fill({ jsonrpc: '2.0', id: 1, method: 'ping' })); check(r.status === 400, 'batch too long', r.status); }

section('protocol: 2026-07-28');
const META = 'io.modelcontextprotocol/';
const modern = (method, params = {}, over = {}, metaOver = {}) => {
  const h = { 'mcp-protocol-version': '2026-07-28', 'mcp-method': method, ...(params.name ? { 'mcp-name': params.name } : {}), ...over };
  for (const k of Object.keys(h)) if (h[k] === null) delete h[k];
  return post({ jsonrpc: '2.0', id: nextId++, method, params: { ...params, _meta: { [`${META}protocolVersion`]: '2026-07-28', [`${META}clientInfo`]: { name: 't', version: '1' }, [`${META}clientCapabilities`]: {}, ...metaOver } } }, h);
};
{ const r = await modern('server/discover'); const x = r.json.result; check(r.status === 200 && x.resultType === 'complete' && x.supportedVersions.includes('2026-07-28') && x.capabilities.tools && x.ttlMs >= 0 && x.cacheScope === 'public' && x._meta[`${META}serverInfo`].name, 'server/discover', r.text); }
{ const r = await modern('tools/list'); check(r.status === 200 && r.json.result.resultType === 'complete' && r.json.result.tools.length === 4 && r.json.result.ttlMs >= 0, 'tools/list', r.text.slice(0, 200)); }
{ const r = await modern('tools/call', { name: 'get_drawing_rules', arguments: {} }); check(r.status === 200 && r.json.result.resultType === 'complete' && r.json.result.content[0].text.includes('SLOTS'), 'tools/call', r.text.slice(0, 200)); }
{ const r = await modern('tools/call', { name: 'list_materials' }, { 'mcp-name': `=?base64?${btoa('list_materials')}?=` }); check(r.status === 200 && r.json.result, 'base64 Mcp-Name', r.text.slice(0, 200)); }
for (const [label, over, name] of [['no version header', { 'mcp-protocol-version': null }], ['wrong version header', { 'mcp-protocol-version': '2025-11-25' }], ['no Mcp-Method', { 'mcp-method': null }], ['wrong Mcp-Method', { 'mcp-method': 'ping' }], ['no Mcp-Name', { 'mcp-name': null }, 'list_materials'], ['wrong Mcp-Name', { 'mcp-name': 'x' }, 'list_materials']]) {
  const r = await (name ? modern('tools/call', { name }, over) : modern('tools/list', {}, over));
  check(r.status === 400 && r.json.error.code === -32020, `${label} -> -32020`, r.text);
}
{ const r = await modern('tools/list', {}, { 'mcp-protocol-version': '2030-01-01' }, { [`${META}protocolVersion`]: '2030-01-01' }); check(r.status === 400 && r.json.error.code === -32022 && r.json.error.data.supported.includes('2026-07-28') && r.json.error.data.requested === '2030-01-01', 'unsupported version -> -32022', r.text); }
{ const r = await modern('tools/list', {}, {}, { [`${META}clientCapabilities`]: undefined }); check(r.status === 400 && r.json.error.code === -32602, 'missing clientCapabilities', r.text); }
for (const m of ['ping', 'prompts/list']) { const r = await modern(m); check(r.status === 404 && r.json.error.code === -32601, `${m} -> 404 -32601`, r.text); }

// ---------- reading tools ----------
section('get_drawing_rules, list_materials');
{ const r = await good('get_drawing_rules', {}, 'rules'); check(/0\.010 inch/.test(r.say) && /THICKNESS/.test(r.say), 'rules text', r.say.slice(0, 200)); }
let materials;
{
  const r = await good('list_materials', {}, 'materials');
  materials = r.out.materials;
  const want = Object.entries(P.MATERIALS).filter(([, m]) => P.shown(m)).map(([k]) => k);
  check(materials.map((m) => m.key).join() === want.join(), 'same materials as the page', materials.map((m) => m.key));
  check(materials.every((m) => m.thicknesses.every((t) => t.key && t.label && typeof t.in_stock === 'boolean' && t.max_part_in.length === 2 && typeof t.on_sale === 'boolean')), 'thickness fields');
  check(materials.filter((m) => m.ordered_on_site_only).every((m) => /ordered on the site/.test(m.notes)), 'signs noted');
}

// ---------- drawings ----------
section('price_drawing against tools/quote.mjs');
const same = (out, cart, label) => {
  const a = out.parts.map((p) => [p.quantity, p.unit_price, p.total]), b = cart.lines.map((l) => [l.item.qty, l.unit, l.total]);
  check(JSON.stringify(a) === JSON.stringify(b) && out.parts_total === cart.partsTotal && out.setup_fee === cart.setupFee && out.drawing_fee === cart.drawingFee && out.small_order_minimum === cart.minimumCharge && out.subtotal_before_tax_and_shipping === cart.subtotal && out.lead_time === cart.lead.text,
    label, { connector: [a, out.parts_total, out.subtotal_before_tax_and_shipping], tool: [b, cart.partsTotal, cart.subtotal] });
};
let compared = 0, refused = 0;
const quotes = [];
const cases = [
  { material: 'baltic-birch', thickness: '0.709', quantity: 1 }, { material: 'baltic-birch', thickness: '0.472', quantity: 7 },
  { material: 'mdf', thickness: '0.75', quantity: 30 }, { material: 'baltic-birch', thickness: '0.25', quantity: 2, machine: P.laserPaused() ? 'router' : 'laser' },
  { material: 'acrylic-clear', thickness: '0.217', quantity: 3, machine: 'router' },
];
for (const file of Object.keys(drawings)) for (const c of cases) for (const [layout, flag] of [['auto', []], ['separate', ['--split']], ['together', ['--whole']]]) {
  const cart = quoteTool(file, c, flag);
  const r = await call('price_drawing', { drawing: drawings[file], file_name: file, ...c, layout });
  const label = `${file} ${c.material} ${c.thickness} x${c.quantity} ${c.machine || ''} ${layout}`;
  if (cart.errors.length) { refused++; check(r.isError, `${label}: refused like the tool`, r.say || r.error); continue; }
  check(!r.isError && !r.error, label, r.say || r.error);
  if (!r.out) continue;
  compared++; same(r.out, cart, `${label}: same price`);
  quotes.push({ out: r.out, file, ...c });
}
console.log(`   ${compared} prices compared, ${refused} refused by both`);
check(compared > 20, 'enough prices compared', compared);
{
  // Acrylic the laser can cut starts on the laser, as on the page.
  const r = await good('price_drawing', { drawing: one, file_name: 'one.svg', material: 'acrylic-clear', thickness: '0.118' }, 'acrylic default');
  check((P.laserPaused() ? /router-cut/ : /laser-cut/).test(r.out.parts[0].description), 'acrylic starts on the laser, or the router while it is paused', r.out.parts[0].description);
  same(r.out, quoteTool('one.svg', { material: 'acrylic-clear', thickness: '0.118', machine: P.laserPaused() ? 'router' : 'laser' }), 'acrylic default price');
}
for (const [t, key] of [['3/4', '0.709'], ['3/4"', '0.709'], ['18mm', '0.709'], ['18 mm', '0.709'], ['1/4 in', '0.25'], ['6 mm', '0.236'], [P.MATERIALS['baltic-birch'].thicknesses['0.472'].label, '0.472']]) {
  const r = await call('price_drawing', { drawing: one, material: 'baltic-birch', thickness: t });
  check(r.out && r.out.parts[0].thickness_label === P.MATERIALS['baltic-birch'].thicknesses[key].label, `thickness "${t}" -> ${key}`, r.say);
}

// ---------- the saved quote and shipping ----------
section('saved quote, /api/ship-rate, quote_id');
const fetchQuote = async (url) => { const id = new URL(url).searchParams.get('quote'); const r = await http(`/api/quote/${id}`, { method: 'GET' }); return { id, r }; };
for (const file of Object.keys(drawings)) {
  const q = quotes.find((x) => x.file === file && x.out.parts.length > 1) || quotes.find((x) => x.file === file);
  if (!q) continue;
  check(/\/custom-cut\?quote=[0-9a-f-]{36}$/.test(q.out.order_url) && q.out.order_url.endsWith(q.out.quote_id), `${file}: order_url`, q.out.order_url);
  const { r } = await fetchQuote(q.out.order_url);
  check(r.status === 200 && r.json.created && r.json.items.length === q.out.parts.length, `${file}: GET quote`, r.text.slice(0, 200));
  const items = r.json.items;
  check(items.every((it) => P.normalize(it).ok && it.fileId && it.preview), `${file}: items pass normalize, with fileId and preview`);
  const cart = P.priceCart(items);
  check(cart.subtotal === q.out.subtotal_before_tax_and_shipping, `${file}: the page would show the same total`, [cart.subtotal, q.out.subtotal_before_tax_and_shipping]);
  // As the page sends the cart: without the previews. The server re-measures each stored drawing.
  const ship = await http('/api/ship-rate', { headers: { 'content-type': 'application/json' }, body: JSON.stringify({ items: items.map(({ preview, ...x }) => x), zip: '12561' }) });
  const ups = cart.shipping.find((s) => s.id === 'ups');
  check(ship.status === 200 && (ups ? ship.json.ok || (ship.json.fallback && ship.json.amount === ups.amount) : ship.json.ok === false), `${file}: /api/ship-rate takes the items (same box price)`, [ship.status, ship.text, ups && ups.amount]);
  const gone = await http('/api/ship-rate', { headers: { 'content-type': 'application/json' }, body: JSON.stringify({ items: [{ ...items[0], fileId: '00000000-0000-4000-8000-000000000000' }], zip: '12561' }) });
  check(gone.status === 400, `${file}: ship-rate does read the stored drawing`, gone.text);
}

section('price_simple_part against priceCart');
const th = (mk, k) => ({ kind: 'shape', material: mk, thickness: k, edge: 'cut', holes: 'none', holeSize: '0.1875', radius: 0.5, sides: 6, process: 'router' });
const simple = [
  [{ quantity: 10, shape: 'rect', width: 3, height: 6, material: 'baltic-birch', thickness: '1/4', holes: 'top2', hole_size: 0.1875 }, { ...th('baltic-birch', '0.25'), shape: 'rect', width: 3, height: 6, qty: 10, holes: 'top2' }],
  [{ shape: 'circle', width: 12, material: 'mdf', thickness: '3/4' }, { ...th('mdf', '0.75'), shape: 'circle', width: 12, height: 12, qty: 1 }],
  [{ quantity: 4, shape: 'rect', width: 8, height: 8, material: 'acrylic-clear', thickness: '1/8' }, { ...th('acrylic-clear', '0.118'), shape: 'rect', width: 8, height: 8, qty: 4, process: P.laserPaused() ? 'router' : 'laser' }],
  [{ quantity: 25, shape: 'rect', width: 2, height: 2, material: 'baltic-birch', thickness: '1/2' }, { ...th('baltic-birch', '0.472'), shape: 'rect', width: 2, height: 2, qty: 25 }],
  [{ quantity: 2, shape: 'star', sides: 5, width: 10, height: 9.51, material: 'baltic-birch', thickness: '6 mm' }, { ...th('baltic-birch', '0.236'), shape: 'star', sides: 5, width: 10, height: 9.51, qty: 2 }],
];
for (const [ask, item] of simple) {
  const request = JSON.stringify(ask), r = await good('price_simple_part', ask, request);
  if (!r.out) continue;
  same(r.out, P.priceCart([item]), `${request}: same price`);
  const { r: q } = await fetchQuote(r.out.order_url);
  check(q.status === 200 && P.priceCart(q.json.items).subtotal === r.out.subtotal_before_tax_and_shipping, `${request}: quote`, q.text.slice(0, 200));
}
const plain = { shape: 'rect', width: 4, height: 9, material: 'baltic-birch', thickness: '0.25' };
{
  const a = await good('price_simple_part', { ...plain, quantity: 2 }, 'first');
  const b = await good('price_drawing', { drawing: one, material: 'mdf', thickness: '0.5', quote_id: a.out.quote_id }, 'add a drawing to it');
  check(b.out.quote_id !== a.out.quote_id && b.out.parts.length === 2, 'quote_id copies under a new id', b.out.parts.length);
  const { r: old } = await fetchQuote(a.out.order_url);
  check(old.json.items.length === 1, 'the earlier quote is unchanged', old.text.slice(0, 100));
  let last = b;
  for (let i = 2; i < 25; i++) last = await call('price_simple_part', { ...plain, width: 3 + i / 4, quote_id: last.out.quote_id });
  check(last.out && last.out.parts.length === 25, '25 parts fit', last.say);
  await bad('price_simple_part', { ...plain, quote_id: last.out.quote_id }, '26th part refused', /25/);
}

// ---------- warnings and orders that don't match their file ----------
section('warnings and tampered orders');
{
  const box = (layer, x, w, h) => `0\nLWPOLYLINE\n8\n${layer}\n90\n4\n70\n1\n10\n${x}\n20\n0\n10\n${x + w}\n20\n0\n10\n${x + w}\n20\n${h}\n10\n${x}\n20\n${h}\n`;
  const dxf = (...b) => `0\nSECTION\n2\nENTITIES\n${b.join('')}0\nENDSEC\n0\nEOF\n`;
  const ask = (drawing, over) => ({ drawing, file_name: 'a.dxf', material: 'baltic-birch', thickness: '0.25', ...over });
  const says = (r, re) => r.out && r.out.warnings.some((w) => re.test(w));
  let r = await good('price_drawing', ask(dxf(box('0', 0, 9, 4))), 'no units');
  check(says(r, /size is a guess/), 'a drawing with no units says its size is a guess', r.out && r.out.warnings);
  r = await good('price_drawing', ask(dxf(box('0', 0, 9, 4)), { units: 'in' }), 'units given');
  check(r.out && /get_drawing_rules/.test(r.out.check_first) && /0\.25/.test(r.out.check_first), 'a priced drawing comes with the reminder', r.out && r.out.check_first);
  const simpleOne = await good('price_simple_part', { shape: 'rect', width: 4, height: 9, material: 'baltic-birch', thickness: '0.25' }, 'plain'); check(simpleOne.out && !simpleOne.out.check_first, 'a plain shape does not', '');
  check(!says(r, /guess/), 'no guess warning when units are given', r.out && r.out.warnings);
  r = await good('price_drawing', ask(dxf(box('POCKET_0.125', 0, 9, 4)), { units: 'in' }), 'all pocket');
  check(says(r, /Every shape is on a pocket/), 'all shapes on a pocket layer is said', r.out && r.out.warnings);
  r = await good('price_drawing', ask(dxf(box('0', 0, 9, 4), box('MILL_0.125', 2, 2, 2)), { units: 'in' }), 'unread layer');
  check(says(r, /not in a way we read/), 'a depth we can’t read is said', r.out && r.out.warnings);
  r = await good('price_drawing', ask(dxf(box('0', 0, 4, 4), box('0', 10, 30, 20)), { units: 'in', layout: 'separate' }), 'two parts');
  const { r: q } = await fetchQuote(r.out.order_url), it = q.json.items[0];
  const send = (items) => http('/api/ship-rate', { headers: { 'content-type': 'application/json' }, body: JSON.stringify({ items, zip: '12561' }) });
  check((await send([it])).status === 200, 'an honest part is accepted', '');
  for (const [label, over] of [['parts removed', { parts: undefined }], ['parts changed', { parts: 3 }], ['part past the end', { part: 7 }], ['part as text', { part: '0' }]]) { const x = await send([{ ...it, ...over }]); check(x.status === 400, `${label} -> 400`, x.text); }
  const x = await send(Array(26).fill(it)); check(x.status === 400 && /25/.test(x.text), '26 items -> 400', x.text);
  const y = await send([{ ...it, material: 'constructor' }]); check(y.status < 500, 'material constructor is not a 500', `${y.status} ${y.text}`);
}

if (P.laserPaused()) {
  section('laser paused');
  await bad('price_simple_part', { ...plain, machine: 'laser' }, 'laser refused', /paused until February 1/);
  await bad('price_simple_part', { ...plain, thickness: '0.118' }, 'laser-only thickness refused', /paused until February 1/);
  const r = await http('/api/checkout', { headers: { 'content-type': 'application/json' }, body: JSON.stringify({ delivery: 'pickup', items: [{ ...th('acrylic-clear', '0.118'), shape: 'rect', width: 8, height: 8, qty: 4, process: 'laser' }] }) });
  check([400, 503].includes(r.status), 'checkout refuses a laser part', `${r.status} ${r.text}`);
}

// ---------- errors ----------
section('tool errors');
const ok = { drawing: one, material: 'baltic-birch', thickness: '0.25' };
for (const [label, over, re] of [
  ['no drawing', { drawing: undefined }], ['drawing not text', { drawing: 5 }], ['not a drawing', { drawing: 'hello there' }], ['empty svg', { drawing: '<svg></svg>' }],
  ['unknown material', { material: 'walnut' }, /list|keys/], ['material constructor', { material: 'constructor' }], ['material __proto__', { material: '__proto__' }], ['material is a number', { material: 7 }],
  ['sign material', { material: 'colorcore' }, /site/], ['unknown thickness', { thickness: '2 in' }], ['thickness constructor', { thickness: 'constructor' }], ['no thickness', { thickness: undefined }],
  ['quantity 0', { quantity: 0 }, /whole number/], ['quantity -3', { quantity: -3 }], ['quantity 2.5', { quantity: 2.5 }], ['quantity 1e12', { quantity: 1e12 }, /quote/], ['quantity words', { quantity: 'many' }], ['quantity object', { quantity: {} }],
  ['bad units', { units: 'feet' }], ['bad machine', { machine: 'waterjet' }], ['laser on 3/4', { thickness: '0.709', machine: 'laser' }, /laser/], ['bad edge', { edge: 'gold' }], ['color on birch', { color: 'red' }], ['bad layout', { layout: 'x' }],
  ['huge part', { drawing: svg(rect(0, 0, 300, 300), 300, 300) }], ['long note', { note: 'x'.repeat(5000) }], ['bad quote id', { quote_id: '../../settings/pricing' }], ['unknown quote id', { quote_id: '00000000-0000-4000-8000-000000000000' }],
  ['drawing over 1 MB', { drawing: svg(`<!--${'x'.repeat(1100 * 1024)}-->`) }, /1 MB/],
]) await bad('price_drawing', { ...ok, ...over }, label, re);
for (const [label, over, re] of [
  ['old sentence form', { request: '10 rectangles 3 x 6 oak' }, /doesn't take request/], ['a misspelled argument', { qty: 50 }, /doesn't take qty/], ['no width', { width: undefined }, /width/], ['no height', { height: undefined }, /height/],
  ['no material', { material: undefined }, /material/], ['oak', { material: 'oak plywood' }, /keys/], ['no thickness', { thickness: undefined }, /thickness/], ['5/16 birch', { thickness: '5/16' }, /doesn't come in/],
  ['quantity 0', { quantity: 0 }, /quantity/], ['quantity words', { quantity: 'two dozen' }], ['huge quantity', { quantity: 100000 }, /quote/], ['too big', { width: 500, height: 500 }], ['negative width', { width: -4 }], ['no shape', { shape: undefined }, /shape/],
  ['unknown shape', { shape: 'triangle' }], ['3 holes', { holes: 'top3', hole_size: 0.25 }], ['holes with no size', { holes: 'corners' }, /hole_size/], ['hole size with no place', { hole_size: 0.25 }, /where/], ['rounded with no radius', { shape: 'rounded' }, /corner_radius/],
  ['radius on a rectangle', { corner_radius: 1 }], ['polygon with no sides', { shape: 'polygon' }, /sides/], ['star with 30 points', { shape: 'star', sides: 30 }], ['color on birch', { color: 'red' }], ['bad edge', { edge: 'gilded' }], ['laser on 3/4', { thickness: '3/4', machine: 'laser' }, /laser/],
]) await bad('price_simple_part', { ...plain, ...over }, `simple: ${label}`, re);
for (const id of ['abc', '00000000-0000-4000-8000-000000000000', '..%2F..%2Fsettings%2Fpricing.json', '00000000-0000-4000-8000-00000000000Z', 'ABCDEF00-0000-4000-8000-000000000000', '']) {
  const r = await http(`/api/quote/${id}`, { method: 'GET' });
  check(r.status === 404 && r.json && r.json.error, `GET /api/quote/${id} -> 404`, `${r.status} ${r.text.slice(0, 100)}`);
}
if (expired) {
  const r = await http(`/api/quote/${expired}`, { method: 'GET' });
  check(r.status === 410 && r.json.error === 'expired', 'expired quote -> 410', `${r.status} ${r.text}`);
  await bad('price_simple_part', { ...plain, quote_id: expired }, 'adding to an expired quote', /30 days/);
}

section('hostile drawings');
const circles = (n) => svg(Array.from({ length: n }, (_, i) => `<circle cx="${(i % 80) / 2}" cy="${Math.floor(i / 80) / 2}" r="0.1"/>`).join(''));
const hostile = {
  'entity expansion': '<?xml version="1.0"?><!DOCTYPE svg [<!ENTITY a "aaaaaaaaaa"><!ENTITY b "&a;&a;&a;&a;&a;&a;&a;&a;&a;&a;"><!ENTITY c "&b;&b;&b;&b;&b;&b;&b;&b;&b;&b;">]><svg xmlns="http://www.w3.org/2000/svg">&c;</svg>',
  'external entity': '<?xml version="1.0"?><!DOCTYPE svg [<!ENTITY x SYSTEM "file:///etc/passwd">]><svg><text>&x;</text></svg>',
  'only a script': '<svg><script>fetch("/admin")</script></svg>',
  '6000 shapes': circles(6000),
  '40000 shapes': svg('<circle r="1"/>'.repeat(40000)),
  'too many points': svg(`<path d="M0 0 ${'C1 1 2 2 3 3 '.repeat(20000)}"/>`),
  'number after Z (parser loop)': svg('<path d="M0 0 L5 5 Z 5"/>'),
  'huge DXF arc angle': dxfOf('0\nARC\n10\n0\n20\n0\n40\n1\n50\n-1e12\n51\n0\n'),
  'huge DXF ellipse': dxfOf('0\nELLIPSE\n10\n0\n20\n0\n11\n5\n21\n0\n40\n0.5\n41\n0\n42\n1e12\n'),
  'unclosed tag': `<svg><${'a'.repeat(900000)}`,
  'many unclosed tags': '<svg>' + '<a'.repeat(400000),
  'many unclosed comments': '<svg>' + '<!--'.repeat(200000),
  'long attribute name': `<svg><rect ${'a'.repeat(900000)}></svg>`,
  'long id': svg(`<g id="${'1'.repeat(900000)}">${rect(0, 0, 2, 2)}</g>`),
  'long transform': svg(`<g transform="${'matrix('.repeat(100000)}">${rect(0, 0, 2, 2)}</g>`),
  'long DXF layer': dxfOf(dxfPoly('1'.repeat(900000), sq(0, 0, 2, 2))),
  'huge coordinates': svg(rect(0, 0, '1e300', '1e300')),
  'infinite coordinates': svg('<path d="M0 0 L1e999 0 L0 1e999 Z"/>'),
  'deep groups': svg('<g>'.repeat(20000) + rect(0, 0, 2, 2) + '</g>'.repeat(20000)),
  'binary': '\u0000\u0001\u0002'.repeat(1000),
};
for (const [label, drawing] of Object.entries(hostile)) {
  const t = Date.now();
  const r = await call('price_drawing', { ...ok, drawing });
  const ms = Date.now() - t;
  check(r.status === 200 && (r.isError || label === 'deep groups') && ms < 5000, `${label}: clean answer`, `${r.status} ${ms} ms ${r.say || JSON.stringify(r.error)}`);
  check(!r.say || !/Something went wrong/.test(r.say), `${label}: not a crash`, r.say);
}
{
  const r = await good('price_drawing', { ...ok, file_name: '../../<img src=x onerror=alert(1)>.svg', drawing: svg(`<g id="POCKET_0.125 secret-layer-name"><rect x="1" y="1" width="1" height="1"/></g>${rect(0, 0, 4, 4)}<script>alert("script-body")</script>`) }, 'script and odd names');
  check(!/<|secret-layer-name|script-body|onerror=|\.\.\//.test(JSON.stringify(r.out) + r.say), 'no raw text or layer names echoed', r.say);
}
// Close to the limits: the slowest drawings that still get measured.
const many = (n, f) => svg(Array.from({ length: n }, (_, i) => f(i)).join(''));
const zig = Array.from({ length: 29000 }, (_, i) => `L${1 + (i / 29000) * 40} ${i % 2 ? 1 : 40}`).join(' ');
for (const [label, drawing] of [
  ['4990 nested squares', many(4990, (i) => rect(i / 300, i / 300, 40 - i / 150, 40 - i / 150))],
  ['3000 concentric circles', many(3000, (i) => `<circle cx="20" cy="20" r="${(i + 1) / 160}"/>`)],
  ['3000 holes in a panel', svg(rect(-1, -1, 45, 40) + Array.from({ length: 3000 }, (_, i) => `<circle cx="${(i % 80) / 2}" cy="${Math.floor(i / 80) / 2}" r="0.1"/>`).join(''))],
  ['4990 open lines', many(4990, (i) => `<polyline points="${Array.from({ length: 14 }, (_, j) => `${j},${i / 200}`).join(' ')}"/>`)],
  ['V-carved zigzag', svg(`${rect(0, 0, 44, 44)}<g id="VCARVE_0.125in"><path d="M1 1 ${zig} Z"/></g>`)],
  ['400 parts, a few different', many(399, (i) => rect((i % 20) * 2, Math.floor(i / 20) * 2, 1 + (i % 3) / 4, 1))],
]) {
  const t = Date.now();
  const r = await call('price_drawing', { ...ok, drawing });
  console.log(`   ${label}: ${Date.now() - t} ms, ${r.isError ? r.say.slice(0, 90) : 'priced'}`);
  check(r.status === 200 && !r.error && !/Something went wrong/.test(r.say || ''), `${label}: answers`, r.say || r.error);
}

// ---------- nothing about cost, and never a 500 ----------
section(`leak and status scan of ${seen.length} responses`);
const keys = /\\?"(cost|laserCost|sheetCost|markup|markupTaper|machineRate|minutes|cutting|cleanup|handling|setup|material_cost|listUnit|sheetUse|laserSheet|free|reserved|offcuts|stock|priceFactor|pf|sqftRate|plan|weightLb)\\?"\s*:/;
const words = /markup|machine rate|per sq ft|\/hr\b|sheets? (free|left|on hand)|\d+ in stock/i;
check(!seen.some((x) => x.status >= 500), 'no 500s', seen.filter((x) => x.status >= 500).map((x) => [x.path, x.status, x.text.slice(0, 100)]));
const leaks = seen.filter((x) => x.status === 200 && x.path !== '/api/ship-rate' && (keys.test(x.text) || words.test(x.text)));
check(!leaks.length, 'no cost, markup, or stock count in any response', leaks.slice(0, 3).map((x) => (x.text.match(keys) || x.text.match(words))[0]));

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
