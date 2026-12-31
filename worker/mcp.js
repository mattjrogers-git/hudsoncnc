// The pricing connector: a Model Context Protocol server at POST /mcp, so a customer can ask Claude or ChatGPT what parts
// would cost. It gets the live hudsoncnc.com price and a link that opens the price page with the parts ready to add to the
// order. No payment, login, or customer data. Turned on by the MCP variable ("on"); anything else answers 404.
//
// Prices come only from shop/pricing.js, after index.js has called usePricing(env), and drawings are measured only with
// shop/drawing.js, the same way shop/custom-cut.js does it. Nothing about cost is ever sent: no breakdown, markup, sheet
// cost, machine rate, minutes, or stock count.
//
// Protocol: Streamable HTTP, one JSON answer per POST, no sessions and no streams.
//   2026-07-28 (current): no handshake; every request names its version in params._meta and in headers; server/discover.
//   2025-11-25 and older: initialize, notifications/*, ping.
import * as P from '../shop/pricing.js';
import { parseDrawing, measure, splitParts, piecesOf, partOps, withCarve, previewPath, autoUnitsLabel, readMark } from '../shop/drawing.js';
import { promptText } from '../shop/ai-rules.js';
import { putDrawing, safeName } from './uploads.js';
import { recordConnector } from './priced.js';
import { saveQuote, loadQuote, isQuoteId, MAX_ITEMS, MAX_AGE_DAYS } from './quotes.js';
import { preflight, checkShapes } from './drawing-guard.js';

const MODERN = ['2026-07-28'];
const LEGACY = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const SUPPORTED = [...MODERN, ...LEGACY];
const MAX_BODY = 1.5 * 1024 * 1024, MAX_DRAWING = 1024 * 1024;
const SERVER = { name: 'hudson-valley-cnc-pricing', title: 'Hudson Valley CNC pricing', version: '1.0.0' };
const INSTRUCTIONS = 'Prices CNC router and laser cut parts from Hudson Valley CNC (hudsoncnc.com, New Paltz, NY). Use list_materials for material and thickness keys. Always call get_drawing_rules before making or changing a cut file, including one from 3D Builds or another design tool, and follow it. price_drawing takes SVG or DXF text; price_simple_part takes the shape, size, and material of a plain part. Read the warnings in each answer to the customer. Give the customer the order_url: it opens the price page with these parts ready to add to their order, and they pay there. Prices are in US dollars, before tax and shipping.';
const DISCLAIMER = 'The price is confirmed at checkout. We check that files can be cut, not that a design is strong or safe.';
const CONTACT = 'https://hudsoncnc.com/contact';

export const mcpOn = (env) => env.MCP === 'on';

// ---------- HTTP ----------
const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'POST, OPTIONS',
  'access-control-allow-headers': 'content-type, accept, authorization, mcp-protocol-version, mcp-method, mcp-name, mcp-session-id, last-event-id',
  'access-control-max-age': '86400',
};
const reply = (body, status = 200, more = {}) => new Response(body === null ? null : JSON.stringify(body), { status, headers: { ...CORS, ...(body === null ? {} : { 'content-type': 'application/json' }), 'cache-control': 'no-store', ...more } });
const rpcError = (id, code, message, status = 200, data) => reply({ jsonrpc: '2.0', ...(id === undefined ? {} : { id }), error: { code, message, ...(data ? { data } : {}) } }, status);

// The body as text, or null when it's bigger than the cap (stops reading there).
async function readBody(request) {
  if (+request.headers.get('content-length') > MAX_BODY) return null;
  if (!request.body) return '';
  const chunks = [];
  let size = 0;
  for await (const chunk of request.body) {
    size += chunk.byteLength;
    if (size > MAX_BODY) return null;
    chunks.push(chunk);
  }
  const all = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) { all.set(c, at); at += c.byteLength; }
  return new TextDecoder().decode(all);
}

// A web page's Origin header has to be a real http(s) origin (the spec's check against DNS rebinding). The server is
// public and has no login or cookies, so any such origin may call it.
const goodOrigin = (o) => { if (o === null) return true; try { const u = new URL(o); return (u.protocol === 'https:' || u.protocol === 'http:') && u.origin === o; } catch { return false; } };

export async function mcp(request, env, site) {
  if (!mcpOn(env)) return new Response(JSON.stringify({ error: 'Not found.' }), { status: 404, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
  if (!goodOrigin(request.headers.get('origin'))) return rpcError(undefined, -32600, 'This Origin is not allowed.', 403);
  if (request.method === 'OPTIONS') return reply(null, 204);
  if (request.method !== 'POST') return reply({ jsonrpc: '2.0', error: { code: -32000, message: 'Use POST. This server has no event stream and no sessions.' } }, 405, { allow: 'POST, OPTIONS' });
  try {
    const text = await readBody(request);
    if (text === null) return rpcError(undefined, -32600, 'Request too large: the limit is 1.5 MB.', 413);
    let msg;
    try { msg = JSON.parse(text); } catch { return rpcError(null, -32700, 'Parse error: the body is not valid JSON.', 400); }
    if (Array.isArray(msg)) return await batch(msg, request, env, site);
    return await one(msg, request.headers, env, site);
  } catch (e) {
    console.log('mcp error', e && e.stack || e);
    return rpcError(null, -32603, 'Something went wrong. Please try again.', 200);
  }
}

// Batches were part of 2025-03-26 only.
async function batch(list, request, env, site) {
  const v = request.headers.get('mcp-protocol-version');
  if (v && v !== '2025-03-26') return rpcError(null, -32600, 'Send one JSON-RPC message per request.', 400);
  if (!list.length || list.length > 10 || list.filter((m) => m && m.method === 'tools/call').length > 3) return rpcError(null, -32600, 'A batch holds 1 to 10 messages, with at most 3 tool calls.', 400);
  const out = [];
  for (const m of list) {
    const res = await one(m, request.headers, env, site);
    if (res.status !== 202) out.push(await res.json());
  }
  return out.length ? reply(out) : reply(null, 202);
}

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const META = 'io.modelcontextprotocol/';

// Mcp-Name may arrive as =?base64?...?= (2026-07-28).
function decodeHeader(v) {
  const m = /^=\?base64\?(.*)\?=$/.exec(v || '');
  if (!m) return v;
  try { return new TextDecoder().decode(Uint8Array.from(atob(m[1]), (c) => c.charCodeAt(0))); } catch { return null; }
}

async function one(msg, headers, env, site) {
  if (!isObj(msg) || msg.jsonrpc !== '2.0') return rpcError(null, -32600, 'Invalid request: send a JSON-RPC 2.0 message.', 400);
  const hasId = Object.prototype.hasOwnProperty.call(msg, 'id');
  if (typeof msg.method !== 'string') {
    if (hasId && (Object.hasOwn(msg, 'result') || Object.hasOwn(msg, 'error'))) return reply(null, 202);   // a response: nothing to do
    return rpcError(null, -32600, 'Invalid request: no method.', 400);
  }
  if (!hasId) return reply(null, 202);   // notifications/*
  const id = msg.id;
  if (typeof id !== 'string' && typeof id !== 'number') return rpcError(null, -32600, 'Invalid request: the id must be a string or a number.', 400);
  const params = msg.params === undefined ? {} : msg.params;
  if (!isObj(params)) return rpcError(id, -32602, 'Invalid params: params must be an object.');
  const meta = isObj(params._meta) ? params._meta : {};
  const header = headers.get('mcp-protocol-version');
  const claimed = meta[META + 'protocolVersion'];
  const modern = msg.method !== 'initialize' && (claimed !== undefined || msg.method === 'server/discover' || MODERN.includes(header));

  if (modern) {
    if (typeof claimed !== 'string') return rpcError(id, -32602, `Invalid params: params._meta["${META}protocolVersion"] is required.`, 400);
    if (header !== claimed) return rpcError(id, -32020, 'Header mismatch: the MCP-Protocol-Version header is missing or differs from the request body.', 400);
    if (!MODERN.includes(claimed)) return rpcError(id, -32022, 'Unsupported protocol version', 400, { supported: SUPPORTED, requested: claimed.slice(0, 40) });
    if (headers.get('mcp-method') !== msg.method) return rpcError(id, -32020, 'Header mismatch: the Mcp-Method header is missing or differs from the request body.', 400);
    if (msg.method === 'tools/call' && (typeof params.name !== 'string' || decodeHeader(headers.get('mcp-name')) !== params.name)) return rpcError(id, -32020, 'Header mismatch: the Mcp-Name header is missing or differs from the request body.', 400);
    if (!isObj(meta[META + 'clientCapabilities'])) return rpcError(id, -32602, `Invalid params: params._meta["${META}clientCapabilities"] is required.`, 400);
  } else if (msg.method !== 'initialize' && header && !LEGACY.includes(header)) {
    return rpcError(id, -32022, 'Unsupported protocol version', 400, { supported: SUPPORTED, requested: header.slice(0, 40) });
  }

  const ok = (result) => reply({ jsonrpc: '2.0', id, result: modern ? { resultType: 'complete', ...result, _meta: { [META + 'serverInfo']: SERVER } } : result });
  const cache = modern ? { ttlMs: 300000, cacheScope: 'public' } : {};

  switch (msg.method) {
    case 'initialize': {
      const want = params.protocolVersion;
      return ok({ protocolVersion: LEGACY.includes(want) ? want : LEGACY[0], capabilities: { tools: {} }, serverInfo: SERVER, instructions: INSTRUCTIONS });
    }
    case 'server/discover':
      if (!modern) break;
      return ok({ supportedVersions: SUPPORTED, capabilities: { tools: {} }, instructions: INSTRUCTIONS, ...cache });
    case 'ping':
      if (modern) break;
      return ok({});
    case 'tools/list':
      return ok({ tools: TOOLS, ...cache });
    case 'tools/call': {
      const name = params.name;
      if (typeof name !== 'string' || !Object.hasOwn(RUN, name)) return rpcError(id, -32602, `Unknown tool: ${String(name).slice(0, 60)}`);
      const args = params.arguments === undefined || params.arguments === null ? {} : params.arguments;
      if (!isObj(args)) return rpcError(id, -32602, 'Invalid params: arguments must be an object.');
      const odd = Object.keys(args).filter((k) => !Object.hasOwn(TOOLS.find((t) => t.name === name).inputSchema.properties, k));
      try {
        if (odd.length) fail(`${name} doesn't take ${odd.slice(0, 5).map((k) => k.slice(0, 30)).join(', ')}. Its arguments are listed in tools/list. Ask the shop about anything it can't price: ${CONTACT}`);
        return ok(await RUN[name](args, env, site));
      } catch (e) {
        if (!(e instanceof Problem)) console.log('mcp tool', name, e && e.stack || e);
        const say = e instanceof Problem ? e.message : `Something went wrong while pricing this. Please try again, or ask the shop at ${CONTACT}.`;
        return ok({ content: [{ type: 'text', text: say }], isError: true });
      }
    }
  }
  return rpcError(id, -32601, `Method not found: ${msg.method.slice(0, 60)}`, modern ? 404 : 200);
}

// ---------- tools ----------
// A problem the customer can act on: the tool answers with isError and this sentence.
class Problem extends Error {}
const fail = (m) => { throw new Problem(m); };

const str = (description, more = {}) => ({ type: 'string', description, ...more });
const tool = (name, title, description, properties, required, readOnly) => ({
  name, title, description,
  inputSchema: { type: 'object', properties, ...(required.length ? { required } : {}), additionalProperties: false },
  annotations: { title, readOnlyHint: readOnly, destructiveHint: false, openWorldHint: false },
});
const QUOTE_ID = str('A quote_id from an earlier price, to add these parts to that quote. The answer then covers all of its parts, under a new quote_id.');
const TOOLS = [
  tool('get_drawing_rules', 'Drawing rules', 'The rules for making an SVG or DXF cut file Hudson Valley CNC can price and cut. Read these before drawing parts for a customer.', {}, [], true),
  tool('list_materials', 'Materials and thicknesses', 'The materials, thicknesses, edges, colors, part size limits, and lead times offered for online orders, with the keys the pricing tools take.', {}, [], true),
  tool('price_drawing', 'Price a drawing',
    'Price parts from the text of an SVG or DXF drawing, the same way the price page on hudsoncnc.com does. If you are making the drawing, call get_drawing_rules first. Saves the drawing and a quote on hudsoncnc.com and returns an order link. Nothing is ordered or paid.', {
      drawing: str('The SVG or DXF file as text, up to 1 MB.'),
      file_name: str('The file name, like bracket.svg or parts.dxf.'),
      material: str('A material key from list_materials.'),
      thickness: str('A thickness key from list_materials, or a label or nominal size such as "3/4" or "6 mm".'),
      quantity: { type: 'integer', minimum: 1, description: 'How many sets of everything in the file. Default 1.' },
      units: str('The drawing units. Default auto: what the file says.', { enum: ['auto', 'in', 'mm'] }),
      machine: str('Default: the laser for acrylic it can cut, else the router.', { enum: ['router', 'laser'] }),
      edge: str('An edge finish from list_materials. Default cut.'),
      edge_profile: str('A roundover or chamfer, at extra cost: a key from edge_profiles in list_materials for this thickness, like r0.25x1 (1/4 inch roundover on one side) or c0.125x2 (1/8 inch chamfer on both sides). Default none. Router parts only.'),
      profile_cutouts: { type: 'boolean', description: 'With edge_profile: do the cutouts too, not just the outside edge. Default false.' },
      color: str('A color from list_materials, where a material has them.'),
      layout: str('For a file with several parts: price them separately, or together as one layout. Default auto: whichever costs less.', { enum: ['auto', 'separate', 'together'] }),
      note: str('A note for the shop, up to 200 characters.'),
      quote_id: QUOTE_ID,
    }, ['drawing', 'material', 'thickness'], false),
  tool('price_simple_part', 'Price a simple part',
    'Price one plain shape, cut through, with up to 4 round holes in set places. For anything else (other hole patterns, slots, pockets, engraving, text, odd shapes), make a drawing and use price_drawing. For several different parts, call once per part and pass the quote_id along. Saves a quote on hudsoncnc.com and returns an order link. Nothing is ordered or paid.', {
      shape: str('The shape.', { enum: Object.keys(P.SHAPES) }),
      width: { type: 'number', description: 'Width in inches. For a circle, the diameter.' },
      height: { type: 'number', description: 'Height in inches. Not needed for a circle.' },
      quantity: { type: 'integer', minimum: 1, description: 'How many. Default 1.' },
      material: str('A material key from list_materials.'),
      thickness: str('A thickness key from list_materials, or a label or nominal size such as "3/4" or "6 mm".'),
      color: str('A color from list_materials, where a material has them.'),
      edge: str('An edge finish from list_materials. Default cut.'),
      edge_profile: str('A roundover or chamfer, at extra cost: a key from edge_profiles in list_materials for this thickness, like r0.25x1 (1/4 inch roundover on one side) or c0.125x2 (1/8 inch chamfer on both sides). Default none. Router parts only.'),
      profile_cutouts: { type: 'boolean', description: 'With edge_profile: do the cutouts too, not just the outside edge. Default false.' },
      machine: str('Default: the laser for acrylic it can cut, else the router.', { enum: ['router', 'laser'] }),
      corner_radius: { type: 'number', description: 'Corner radius in inches, for the shape rounded.' },
      sides: { type: 'integer', description: 'Sides of a polygon (3 to 12) or points of a star (4 to 12).' },
      holes: str('Where the holes go: one in the center, one or two at the top, or four in the corners. Default none.', { enum: Object.keys(P.HOLE_LAYOUTS) }),
      hole_size: { type: 'number', description: 'Hole diameter in inches.' },
      hole_inset: { type: 'number', description: 'Distance in inches from the edges to the center of top or corner holes in a rectangle.' },
      note: str('A note for the shop, up to 200 characters. Notes do not change the price.'),
      quote_id: QUOTE_ID,
    }, ['shape', 'width', 'material', 'thickness'], false),
];

const RUN = { get_drawing_rules: drawingRules, list_materials: listMaterials, price_drawing: priceDrawing, price_simple_part: priceSimple };

function drawingRules() {
  return { content: [{ type: 'text', text: `${promptText(P)}${P.laserPaused() ? `\n\nLASER\n- ${laserNote()} Design everything for the router for now.` : ''}` }] };
}

const offered = () => Object.entries(P.MATERIALS).filter(([, m]) => P.shown(m));

const laserNote = () => `Laser cutting is paused until ${P.LASER_BACK.day}. The CNC router is running as usual.`;

function listMaterials() {
  const materials = offered().map(([key, m]) => ({
    key, name: m.name,
    thicknesses: P.shownThicknesses(m).map(([k, t]) => {
      const max = P.maxSize(m, t, t.laserOnly ? 'laser' : 'router'), laser = !!t.laser && !m.sign && !P.laserPaused();
      const bed = laser && !t.laserOnly ? P.maxSize(m, t, 'laser') : null;
      return { key: k, label: t.label, in_stock: !P.thicknessOut(t), laser, router: !t.laserOnly, max_part_in: [max.w, max.l], ...(max.wide ? { max_square_part_in: [max.wide.w, max.wide.l] } : {}), ...(t.laserOnly && !laser ? { unavailable_until: P.LASER_BACK.day } : {}), ...(bed ? { max_laser_part_in: [bed.w, bed.l] } : {}), on_sale: !!P.activeSale(t), edge_profiles: P.profilesFor(key, k) };
    }),
    edges: m.edges.slice(), colors: (m.colors || []).slice(),
    lead_time: (m.lead === 'order' ? P.LEAD.order : P.LEAD.stock).text,
    notes: m.sign ? `${m.blurb} Signs are ordered on the site, at https://hudsoncnc.com/custom-cut` : m.blurb,
    ordered_on_site_only: !!m.sign,
  }));
  const text = materials.map((m) => [
    `${m.key}: ${m.name}${m.ordered_on_site_only ? ' (signs: ordered on the site, not priced here)' : ''}`,
    ...m.thicknesses.map((t) => `  ${t.key}: ${t.label}, ${[t.laser && 'laser', t.router && 'router'].filter(Boolean).join(' or ') || `laser only, not available until ${t.unavailable_until}`}, parts up to ${t.max_part_in.join(' x ')}${t.max_square_part_in ? ` or ${t.max_square_part_in.join(' x ')}` : ''} in${t.max_laser_part_in ? ` (laser ${t.max_laser_part_in.join(' x ')} in)` : ''}${t.in_stock ? '' : ', out of stock'}${t.on_sale ? ', on sale' : ''}${t.edge_profiles.length ? `; edge profiles ${t.edge_profiles.join(' ')}` : ''}`),
    `  Edges: ${m.edges.join(', ')}${m.colors.length ? `. Colors: ${m.colors.join(', ')}` : ''}`,
  ].join('\n')).join('\n');
  return { content: [{ type: 'text', text: `${P.laserPaused() ? `${laserNote()}\n` : ''}${text}\nIn stock: ${P.LEAD.stock.text} Out of stock or ordered in: ${P.LEAD.order.text}` }], structuredContent: { ...(P.laserPaused() ? { notice: laserNote() } : {}), materials } };
}

// ---------- arguments ----------
function text(args, key, max, required = false) {
  const v = args[key];
  if (v === undefined || v === null || v === '') { if (required) fail(`Give the ${key}.`); return ''; }
  if (typeof v !== 'string') fail(`The ${key} must be text.`);
  if (v.length > max) fail(`The ${key} is too long.`);
  return v;
}
function choice(args, key, options, def) {
  const v = text(args, key, 60);
  if (!v) return def;
  const hit = options.find((o) => o.toLowerCase() === v.trim().toLowerCase());
  if (hit === undefined) fail(options.length ? `For ${key}, use ${options.join(' or ')}.` : `This material has no ${key} choice. Leave it out.`);
  return hit;
}
function quantityOf(v) {
  if (v === undefined || v === null || v === '') return 1;
  const n = typeof v === 'number' ? v : typeof v === 'string' && /^\s*\d+\s*$/.test(v) ? Number(v) : NaN;
  if (!Number.isInteger(n) || n < 1) fail('The quantity must be a whole number, 1 or more.');
  if (n > P.SHOP.maxQty) fail(`For more than ${P.SHOP.maxQty} pieces, ask the shop for a quote at ${CONTACT}.`);
  return n;
}
function materialOf(v) {
  const want = v.trim().toLowerCase();
  const all = offered();
  const hit = all.find(([k]) => k === want) || all.find(([, m]) => m.name.toLowerCase() === want || m.short.toLowerCase() === want);
  if (!hit) fail(`We don't offer that material online. Use one of these keys: ${all.filter(([, m]) => !m.sign).map(([k]) => k).join(', ')}. For anything else, ask at ${CONTACT}.`);
  if (hit[1].sign) fail(`${hit[1].short} signs are ordered on the site, where you pick the blank: https://hudsoncnc.com/custom-cut`);
  return hit;
}

const plain = (s) => String(s).toLowerCase().replace(/\u00a0/g, ' ').replace(/[\u2033\u201d]|''/g, '"').replace(/\binch(es)?\b|\bin\b\.?/g, '"').replace(/\s*"/g, '"').replace(/\s+/g, ' ').trim();
const inchNumber = (s) => { const r = /^(?:(\d+)[ -])?(\d+)\/(\d+)$/.exec(s); return r ? (+r[1] || 0) + r[2] / r[3] : /^\d*\.?\d+$/.test(s) ? +s : NaN; };

// A thickness by its key, its label, or a size: "3/4", "3/4 in", "18mm".
function thicknessOf(mk, m, v) {
  const list = P.shownThicknesses(m);
  const byKey = list.find(([k]) => k === v.trim());
  if (byKey) return byKey[0];
  const want = plain(v);
  // 3 mm birch is named by its mm size only, so its inch name is matched here.
  if (mk === 'baltic-birch' && /^(1\/8|0?\.125)( ?("|in|inch))?$/.test(want) && list.some(([k]) => k === '0.118')) return '0.118';
  const none = () => fail(`${m.short} doesn't come in that thickness online. Choose one of: ${list.map(([k, t]) => `${k} (${t.label})`).join(', ')}.`);
  let hits = list.filter(([, t]) => plain(t.label) === want);
  if (!hits.length) {
    const mm = /^([\d.]+) ?mm$/.exec(want), bare = want.replace(/"$/, '');
    const n = mm ? +mm[1] : inchNumber(bare);
    if (!(n > 0)) none();
    if (mm || (n > 2 && !want.endsWith('"'))) {
      hits = list.filter(([, t]) => [...plain(t.label).matchAll(/([\d.]+) ?mm/g)].some((x) => +x[1] === n));
      if (!hits.length) hits = list.filter(([k]) => Math.abs(P.actualThickness(mk, k) * 25.4 - n) <= 0.25);
    } else {
      // The nominal size in the label comes first ("3/4″ (18 mm, 0.709″)"), so it wins over an actual thickness.
      hits = list.filter(([, t]) => { const r = /^((?:\d+[ -])?\d+\/\d+|\d*\.?\d+)"/.exec(plain(t.label)); return r && Math.abs(inchNumber(r[1]) - n) < 1e-6; });
      if (!hits.length) hits = list.filter(([k]) => Math.abs(parseFloat(k) - n) <= 0.002 || Math.abs(P.actualThickness(mk, k) - n) <= 0.002);
    }
  }
  if (!hits.length) none();
  if (hits.length > 1) fail(`More than one ${m.short} thickness fits that. Use a key: ${hits.map(([k, t]) => `${k} (${t.label})`).join(', ')}.`);
  return hits[0][0];
}

const defaultMachine = P.startMachine;   // the same start as the page
// Said when acrylic that would start on the laser is priced on the router instead.
const laserWarning = (m, th, machine) => (P.laserPaused() && machine === 'router' && m.group === 'Acrylic' && th.laser ? [`Laser cutting is paused until ${P.LASER_BACK.day}, so this is priced on the CNC router. The router leaves a matte edge and rounded inside corners.`] : []);

async function earlierItems(env, args) {
  const id = args.quote_id;
  if (id === undefined || id === null || id === '') return [];
  if (!isQuoteId(id)) fail('That quote_id is not one of ours. Use the quote_id from an earlier price, or leave it out.');
  const r = await loadQuote(env, id);
  if (r.status === 410) fail(`That quote is more than ${MAX_AGE_DAYS} days old. Price the parts again without a quote_id.`);
  if (r.status !== 200) fail('We could not find that quote. Price the parts again without a quote_id.');
  return r.quote.items;
}
const needFiles = (env) => { if (!env.FILES) fail(`Online quotes aren't set up on this copy of the site. Ask the shop at ${CONTACT}.`); };
const tooMany = () => fail(`A quote holds up to ${MAX_ITEMS} different parts. Start a new quote, or send the files to the shop at ${CONTACT}.`);

// Sent with every priced drawing: what pricing can't see, for the AI to check before it hands over the order link.
const checkFirst = (label) => `Before giving the customer the order link, check the drawing against get_drawing_rules, because pricing does not check these: (1) every slot, groove, and dado is 0.010 in wider than the actual thickness of the sheet that goes into it, and 0.010 in longer than the tab; (2) the design uses actual thicknesses, not nominal sizes (this sheet: ${label}); (3) on router parts, inside corners where a square tab has to seat have a dogbone or T-bone relief. If you made the drawing and something is off, fix it and price it again. If it is the customer's own file, tell them what you found and let them decide.`;

// ---------- price a drawing ----------
const blocked = (it) => P.STOCK.mode === 'block' && P.stockState(it) === 'out';
const FILE_WARNINGS = {
  text: 'This file has text that isn’t converted to outlines, so we left it out. Convert text to paths (outlines) and price it again if it should be cut.',
  image: 'This file has a picture in it, which we can’t cut. Only lines are priced.',
  use: 'This file uses linked copies (symbols or clones), which we skip. Unlink or expand them and price it again.',
  block: 'This DXF uses blocks, which we skip. Explode the blocks and price it again.',
};
const s = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// The same warnings the price page shows under an upload.
function drawingWarnings(drawing, m) {
  const warns = drawing.warnings.map((w) => FILE_WARNINGS[w]).filter(Boolean);
  if (m.openPaths) warns.push(`${m.openPaths} line${m.openPaths > 1 ? 's don’t' : ' doesn’t'} close into a shape. Gaps like this usually need fixing before we can cut. If they’re meant as engraving or guides, say so in the note.`);
  if (m.duplicates) warns.push(`${m.duplicates} shape${m.duplicates > 1 ? 's are' : ' is'} drawn twice, one on top of the other. We’d remove the copies before cutting.`);
  if (m.skipped) warns.push(`We left out ${s(m.skipped, 'line')} on layers named as notes, dimensions, or not to be cut.`);
  if (m.noDepth) warns.push('A pocket or V-carve layer in this file gives no depth. Name the layer with it, like POCKET_0.250.');
  const w = Math.min(m.width, m.height), h = Math.max(m.width, m.height), out = m.role.filter((r) => r === 'outline').length;
  if (out === 1 && m.contours.length > 2 && [[48, 96], [60, 60], [48, 48], [60, 120]].some(([a, b]) => Math.abs(w - a) < 0.2 && Math.abs(h - b) < 0.2)) warns.push('The outside rectangle is the size of a full sheet. If it’s only there to show the sheet, delete it (or put it on a layer named SHEET) and price it again, so the parts are priced instead of the sheet.');
  if (m.tiny) warns.push(`${s(m.tiny, 'tiny speck')} (under 1/32″) won’t be cut. Delete ${m.tiny > 1 ? 'them' : 'it'} if ${m.tiny > 1 ? 'they’re' : 'it’s'} stray points.`);
  if (warns.length) warns.push('You can still order: we’ll email you before cutting if the file needs fixing.');
  return warns;
}
// What the layer names said, without repeating them.
function layersSaid(m) {
  const n = new Map();
  m.fileOps.forEach((o, g) => {
    if (o === 't') return;
    const what = o === 'e' ? 'engraved' : P.bevelOf(o) ? `beveled ${P.bevelOf(o)} degrees` : P.vDepth(o) ? `V-carved up to ${P.fmtFrac(P.vDepth(o))} deep` : `pocketed ${P.fmtFrac(o)} deep`;
    n.set(what, (n.get(what) || 0) + m.groups[g].n);
  });
  const out = [...n].map(([what, k]) => `${s(k, 'shape')} ${what}`);
  if (m.skipped) out.push(`${s(m.skipped, 'line')} on note or no-cut layers left out`);
  if (m.marksDropped) return [...out, 'Every shape is on a pocket or engraving layer, with no outline to cut out, so all of it is priced as cut through.'];
  return out.length ? out : ['No layer asks for pockets, engraving, or V-carving, so everything is cut through.'];
}

// A file that doesn't say its units is read by guessing, so the size it came out at is said first.
function sizeWarning(drawing, units, whole) {
  const g = drawing.unitsGuess;
  if (units !== 'auto' || !['px96', 'pt72', 'unitless'].includes(g)) return [];
  return [`This file doesn’t say its units, so the size is a guess: ${P.fmtIn(whole.width)} × ${P.fmtIn(whole.height)} overall. Check that with the customer. If it’s wrong, price it again with units set to in or mm.`];
}
// Names that sound like a pocket but that readMark (shop/drawing.js) can't read, like MILL_0.25.
function depthNames(source, kind) {
  const names = new Set();
  if (kind === 'svg') for (const r of source.matchAll(/(?:\bid|inkscape:label|data-name)\s*=\s*["']([^"']{1,120})["']|<title[^>]*>([^<]{1,120})</gi)) names.add(r[1] || r[2]);
  else for (const r of source.matchAll(/(?:^|\n)[ \t]*8[ \t]*\r?\n([^\r\n]{1,120})/g)) names.add(r[1].trim());
  let n = 0;
  for (const s of names) { if (++n > 2000) break; if (/(pocket|mill|deep|depth|recess|groove|dado)/i.test(s) && /\d/.test(s) && !readMark(s)) return true; }
  return false;
}

// edge_profile and profile_cutouts, as the item holds them.
function profileArgs(args, mk, thickness, machine) {
  const list = P.profilesFor(mk, thickness), v = text(args, 'edge_profile', 60).trim().toLowerCase(), cut = args.profile_cutouts;
  if (cut !== undefined && cut !== null && typeof cut !== 'boolean') fail('profile_cutouts is true or false.');
  if (!v || v === 'none') { if (cut) fail('profile_cutouts goes with an edge_profile.'); return {}; }
  if (machine === 'laser') fail('Roundovers and chamfers are for parts cut on the router. Use the router.');
  if (!list.length) fail('This thickness is too thin for a roundover or chamfer. Leave edge_profile out.');
  if (!list.includes(v)) fail(`For edge_profile in this thickness, use ${list.join(' or ')}.`);
  return { profile: v, ...(cut ? { profileIn: true } : {}) };
}

async function priceDrawing(args, env, site) {
  needFiles(env);
  if (typeof args.drawing !== 'string' || !args.drawing.trim()) fail('Send the drawing as the text of an SVG or DXF file.');
  const source = args.drawing;
  if (source.length > MAX_DRAWING || new TextEncoder().encode(source).length > MAX_DRAWING) fail(`Drawings up to 1 MB can be priced here. Upload a bigger one (up to 5 MB) at https://hudsoncnc.com/custom-cut`);

  const [mk, m] = materialOf(text(args, 'material', 60, true));
  const thickness = thicknessOf(mk, m, typeof args.thickness === 'number' ? String(args.thickness) : text(args, 'thickness', 60, true));
  const th = m.thicknesses[thickness];
  const qty = quantityOf(args.quantity);
  const units = choice(args, 'units', ['auto', 'in', 'mm'], 'auto');
  const machine = choice(args, 'machine', ['router', 'laser'], defaultMachine(m, th));
  if (machine === 'laser' && !th.laser) fail(`The laser can't cut ${th.label} ${m.short}. Use the router.`);
  if (machine === 'router' && th.laserOnly) fail(`${th.label} ${m.short} is cut on the laser only.`);
  const edge = choice(args, 'edge', m.edges, m.edges[0]);
  const profile = profileArgs(args, mk, thickness, machine);
  const color = choice(args, 'color', m.colors || [], m.colors ? m.colors[0] : '');
  const layout = choice(args, 'layout', ['auto', 'separate', 'together'], 'auto');
  const note = text(args, 'note', 200).trim();
  const earlier = await earlierItems(env, args);

  // The file's kind, decided the way parseDrawing decides it, and a short safe name ending in that kind.
  let fileName = safeName(text(args, 'file_name', 200).split(/[\\/]/).pop() || 'drawing');
  const ext = (fileName.split('.').pop() || '').toLowerCase();
  const kind = ext === 'svg' || /^\s*(<\?xml|<svg|<!DOCTYPE svg)/i.test(source) ? 'svg' : 'dxf';
  if (ext !== kind) fileName = `${fileName.replace(/\.(svg|dxf)$/i, '')}.${kind}`;
  if (fileName.length > 60) fileName = `${fileName.slice(0, 56)}.${kind}`;

  const bad = preflight(source, kind);
  if (bad) fail(bad);
  let drawing, whole;
  try { drawing = parseDrawing(source, fileName); } catch { fail('We could not read this file. Save it as SVG or DXF and try again.'); }
  const big = checkShapes(drawing, drawing.contours.some((c) => c.mark && c.mark.k === 'v'));
  if (big) fail(big);
  try { whole = measure(drawing, units, { rev: 2 }); } catch { fail('We could not read this file. Save it as SVG or DXF and try again.'); }
  if (!whole.contours.length) fail('We couldn’t find any cut lines in this file. Make sure the shapes are lines or paths, not text or an image.');

  // From here on: the same steps as readSpec, partSpecs, and splitPrice in shop/custom-cut.js.
  const base = { kind: 'file', rev: 2, material: mk, thickness, process: machine, edge, color, qty, note, tight: false, fileName, units, ...profile };
  const spec = (x, ops, more) => ({ ...base, tooMany: !!x.tooMany, width: x.width, height: x.height, cutLength: x.cutLength, pierces: x.pierces, insideRadius: x.insideRadius, groups: withCarve(x, ops), ops, ...more });
  const ops = whole.fileOps.slice();
  const split = splitParts(drawing, units, whole);
  const one = P.normalize(spec(whole, ops, { pieces: piecesOf(split) }));
  const wholeOk = one.ok && !blocked(one.item);
  const extra = [];
  let apart = false, list = [];
  if (split && layout !== 'together') {
    list = split.map((p, i) => P.normalize(spec(p.m, partOps(whole, p, ops), { qty: p.n * qty, part: i, parts: split.length })));
    const ok = list.every((n) => n.ok && !blocked(n.item)) && list.length <= MAX_ITEMS;
    const total = (ns) => Math.round(ns.reduce((t, n) => t + P.priceItem(n.item).total, 0) * 100) / 100;
    apart = layout === 'separate' || (ok && (!wholeOk || total(list) <= total([one]))) || (!ok && !wholeOk);
  }
  if (!split && layout === 'separate') extra.push('This file is one part, so there was nothing to price separately.');
  const chosen = apart ? list : [one];
  if (apart && list.length > MAX_ITEMS) tooMany();
  const errors = [...new Set(chosen.flatMap((n, i) => (n.ok ? (blocked(n.item) ? [`${apart ? `Part ${i + 1} is` : 'This part is'} out of stock in this material and size. Pick another thickness or material.`] : []) : n.errors.map((e) => (apart ? `Part ${i + 1}: ${e}` : e)))))];
  if (errors.length) fail(`${errors.join(' ')} Questions: ${CONTACT}`);
  if (earlier.length + chosen.length > MAX_ITEMS) tooMany();
  if (split) {
    const pieces = split.reduce((t, p) => t + p.n, 0);
    extra.push(apart ? `This file has ${pieces} separate parts (${split.length} different). Each is priced on its own size.` : `This file has ${pieces} separate parts, priced together as one ${P.fmtIn(whole.width)} × ${P.fmtIn(whole.height)} layout with the spacing kept.`);
  }

  const fileId = await putDrawing(env, source, fileName, kind);
  const items = chosen.map((n, i) => ({ ...n.item, fileId, preview: previewPath(apart ? split[i].m : whole, 600) }));
  return quoteResult(env, site, earlier, items, {
    from: args.quote_id,
    check_first: checkFirst(th.label),
    read_from_file: [`Units: ${units === 'auto' ? autoUnitsLabel(drawing) : units === 'in' ? 'inches' : 'millimeters'}. Size of the whole drawing: ${P.fmtIn(whole.width)} × ${P.fmtIn(whole.height)}.`, ...layersSaid(whole)],
    warnings: [...laserWarning(m, th, machine), ...sizeWarning(drawing, units, whole), ...(depthNames(source, kind) ? ['A layer or shape name in this file looks like it asks for a pocket, but not in a way we read, so it is priced as cut through. Name it like POCKET_0.250 (inches) or POCKET_6mm and price it again.'] : []), ...(whole.marksDropped ? ['Every shape is on a pocket or engraving layer, so we priced them all as cut through. Put the part’s outline on a layer of its own and price it again.'] : []), ...extra, ...drawingWarnings(drawing, whole)],
  });
}

// ---------- price a simple part ----------
// Every choice is its own argument, so nothing in a sentence can be missed or misread: a value we can't use is an error.
function inches(args, key, required = false) {
  const v = args[key];
  if (v === undefined || v === null || v === '') { if (required) fail(`Give the ${key} in inches.`); return 0; }
  const n = typeof v === 'number' ? v : typeof v === 'string' ? inchNumber(plain(v).replace(/"$/, '')) : NaN;
  if (!(n > 0 && n < 1000)) fail(`The ${key} must be a size in inches, like 3.5.`);
  return Math.round(n * 1000) / 1000;
}
async function priceSimple(args, env, site) {
  needFiles(env);
  const [mk, m] = materialOf(text(args, 'material', 60, true));
  const thickness = thicknessOf(mk, m, typeof args.thickness === 'number' ? String(args.thickness) : text(args, 'thickness', 60, true));
  const th = m.thicknesses[thickness];
  if (!text(args, 'shape', 60)) fail(`Give the shape: ${Object.keys(P.SHAPES).join(', ')}. For any other shape, make a drawing and use price_drawing.`);
  const shape = choice(args, 'shape', Object.keys(P.SHAPES), '');
  const width = inches(args, 'width', true), height = inches(args, 'height', shape !== 'circle') || width;
  if (shape === 'circle' && Math.abs(height - width) > 0.001) fail('A circle has one size: give the diameter as the width. For a longer one, use the shape oval.');
  const machine = choice(args, 'machine', ['router', 'laser'], defaultMachine(m, th));
  if (machine === 'laser' && !th.laser) fail(`The laser can't cut ${th.label} ${m.short}. Use the router.`);
  if (machine === 'router' && th.laserOnly) fail(`${th.label} ${m.short} is cut on the laser only.`);
  const edge = choice(args, 'edge', m.edges, m.edges[0]);
  const profile = profileArgs(args, mk, thickness, machine);
  const color = choice(args, 'color', m.colors || [], m.colors ? m.colors[0] : '');
  const radius = inches(args, 'corner_radius'), holeSize = inches(args, 'hole_size'), holeInset = inches(args, 'hole_inset');
  const holes = choice(args, 'holes', Object.keys(P.HOLE_LAYOUTS), 'none');
  if (radius && shape !== 'rounded') fail('A corner radius goes with the shape rounded.');
  if (shape === 'rounded' && !radius) fail('Give the corner_radius in inches.');
  if (radius > Math.min(width, height) / 2 + 1e-6) fail('That corner radius is more than half the part. Use a smaller one, or the shape oval or circle.');
  if (holes === 'none' && (holeSize || holeInset)) fail(`Say where the holes go: ${Object.keys(P.HOLE_LAYOUTS).filter((k) => k !== 'none').join(', ')}.`);
  if (holes !== 'none' && !holeSize) fail('Give the hole_size (diameter) in inches.');
  if (holeInset && (!P.INSET_SHAPES.includes(shape) || holes === 'center')) fail('hole_inset is only for top or corner holes in a rectangle. Leave it out, or use price_drawing.');
  let sides = 0;
  if (P.SIDES[shape]) {
    const [a, b] = P.SIDES[shape];
    sides = typeof args.sides === 'number' ? args.sides : 0;
    if (!(Number.isInteger(sides) && sides >= a && sides <= b)) fail(`Give the number of ${shape === 'star' ? 'points' : 'sides'} as sides, ${a} to ${b}.`);
  } else if (args.sides) fail('sides is only for the shapes polygon and star.');
  const n = P.normalize({
    kind: 'shape', material: mk, thickness, process: machine, edge, color, qty: quantityOf(args.quantity), note: text(args, 'note', 200).trim(), tight: false, ...profile,
    shape, width, height, radius: radius || 0.5, sides: sides || 6, holes, holeSize: holeSize || 0.1875, holeInset,
  });
  if (!n.ok) fail(`${n.errors.join(' ')} Questions: ${CONTACT}`);
  if (blocked(n.item)) fail('That material and thickness is out of stock for parts this size. Pick another, or ask the shop for a quote.');
  const earlier = await earlierItems(env, args);
  if (earlier.length + 1 > MAX_ITEMS) tooMany();
  const warnings = laserWarning(m, th, machine);
  if (m.colors && m.colors.length > 1 && !args.color) warnings.push(`No color was given, so this is priced in ${color}. Others: ${m.colors.filter((c) => c !== color).join(', ')}.`);
  return quoteResult(env, site, earlier, [n.item], { from: args.quote_id, read_from_file: [], warnings });
}

// ---------- the answer ----------
function features(it) {
  if (it.kind !== 'file') return it.holes === 'none' ? 'No holes' : `${P.HOLE_LAYOUTS[it.holes].desc} (${P.fmtFrac(parseFloat(it.holeSize))})`;
  const n = new Map();
  (it.groups || []).forEach((g, i) => {
    const o = (it.ops || [])[i];
    const what = o === 'e' ? 'engraved' : P.bevelOf(o) ? `beveled ${P.bevelOf(o)} degrees` : P.vDepth(o) ? `V-carved up to ${P.fmtFrac(P.vDepth(o))} deep` : typeof o === 'number' ? `pocketed ${P.fmtFrac(o)} deep` : '';
    if (what) n.set(what, (n.get(what) || 0) + g.n);
  });
  return n.size ? [...n].map(([what, k]) => `${s(k, 'shape')} ${what}`).join(', ') : 'Cut through only';
}
const money = (n) => `$${n.toFixed(2)}`;

async function quoteResult(env, site, earlier, added, { read_from_file, warnings, check_first = '', from = '' }) {
  // Parts from an earlier quote that can't be ordered any more (a material taken off the page) are left out, and said so.
  const kept = earlier.filter((it) => { const n = P.normalize(it); return n.ok && !blocked(n.item); });
  if (kept.length < earlier.length) warnings.unshift(`${s(earlier.length - kept.length, 'part')} from the earlier quote can't be ordered online any more and ${earlier.length - kept.length === 1 ? 'was' : 'were'} left out.`);
  const items = [...kept, ...added];
  const cart = P.priceCart(items);
  if (cart.errors.length || cart.lines.length !== items.length) fail(cart.errors.join(' ') || 'These parts could not be priced together.');
  const ups = cart.shipping.find((x) => x.id === 'ups');
  const { id } = await saveQuote(env, items);
  await recordConnector(env, id, items, from);
  const parts = cart.lines.map((l) => {
    const it = l.item, m = P.MATERIALS[it.material];
    return {
      name: it.kind === 'file' ? `${it.fileName}${it.parts > 1 ? ` (part ${it.part + 1} of ${it.parts})` : ''}` : P.shapeName(it),
      description: l.text, size_in: [it.width, it.height], quantity: it.qty, unit_price: l.unit, total: l.total,
      features: features(it), thickness_label: m.thicknesses[it.thickness].label,
    };
  });
  if (cart.lines.some((l) => l.wideOut)) warnings.push('A part here is too wide for a 4 x 8 ft sheet, so it’s cut from a 5 x 5 ft one that’s ordered in: about 2–3 weeks.');
  if (cart.lines.some((l) => l.outOfStock)) warnings.push('A material here is out of stock, so it’s ordered in: about 2–3 weeks.');
  const out = {
    quote_id: id,
    order_url: `${site}/custom-cut?quote=${id}`,
    parts,
    parts_total: cart.partsTotal,
    setup_fee: cart.setupFee,
    drawing_fee: cart.drawingFee,
    small_order_minimum: cart.minimumCharge,
    subtotal_before_tax_and_shipping: cart.subtotal,
    lead_time: cart.lead.text,
    ships_or_pickup: ups ? `${P.SHIPPING.pickup.label} is free. Shipping is also offered${ups.boxes.length > 1 ? `, in ${ups.boxes.length} boxes` : ''}, priced to your ZIP code on the order page.` : `${P.SHIPPING.pickup.label} is free. ${cart.shipping.some((x) => x.id === 'freight') ? `These parts are over UPS’s limits, so the other choice is freight, which isn’t in this price: the shop emails that price after the order ($${P.SHIPPING.freight.perPallet} per pallet plus the carrier’s charge), and it’s paid before the parts ship.` : 'These parts are pickup only online.'}`,
    read_from_file,
    warnings,
    ...(check_first ? { check_first } : {}),
    disclaimer: DISCLAIMER,
  };
  const lines = [
    ...parts.map((p, i) => `${i + 1}. ${p.description}: ${p.quantity} × ${money(p.unit_price)} = ${money(p.total)}`),
    `Parts ${money(out.parts_total)}`,
    out.setup_fee ? `Setup (${P.setupWords(cart)}) ${money(out.setup_fee)}` : '',
    out.drawing_fee ? `Drawing setup ${money(out.drawing_fee)}` : '',
    out.small_order_minimum ? `Added to reach the ${money(P.SHOP.orderMinimum)} small-order minimum ${money(out.small_order_minimum)}` : '',
    `Subtotal before tax and shipping ${money(out.subtotal_before_tax_and_shipping)}`,
    out.lead_time,
    out.ships_or_pickup,
    read_from_file.length ? `Read from the file: ${read_from_file.join(' ')}` : '',
    ...warnings.map((w) => `Note: ${w}`),
    check_first ? `For the assistant: ${check_first}` : '',
    `Order link: ${out.order_url}`,
    `quote_id: ${id}`,
    DISCLAIMER,
  ];
  return { content: [{ type: 'text', text: lines.filter(Boolean).join('\n') }], structuredContent: out };
}
