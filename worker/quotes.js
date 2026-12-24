// Saved quotes: parts priced by the connector (worker/mcp.js) or emailed from the cart (worker/quote-mail.js), kept so the
// price page can add them to the order.
// R2 key quotes/<uuid>.json, schema "hvcnc-quote/1": { schema, created, source: 'mcp' | 'email', items: [normalized item + fileId + preview] }.
// A quote never changes: adding parts writes a new one under a new id. Only the parts are kept, never a price: the page and
// checkout price them again with the current settings. No customer data.
//
//   GET /api/quote/<uuid>  ->  200 { created, items } | 404 { error } | 410 { error: 'expired' }
export const SCHEMA = 'hvcnc-quote/1';
export const MAX_ITEMS = 25;
export const MAX_AGE_DAYS = 30;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export const isQuoteId = (id) => typeof id === 'string' && UUID.test(id);

export async function saveQuote(env, items, source = 'mcp') {
  const id = crypto.randomUUID();
  const quote = { schema: SCHEMA, created: new Date().toISOString(), source, items };
  await env.FILES.put(`quotes/${id}.json`, JSON.stringify(quote), { httpMetadata: { contentType: 'application/json' } });
  return { id, quote };
}

// -> { status: 200, quote } | { status: 404 } | { status: 410 }
export async function loadQuote(env, id) {
  if (!env.FILES || !isQuoteId(id)) return { status: 404 };
  const o = await env.FILES.get(`quotes/${id}.json`);
  if (!o) return { status: 404 };
  let quote = null;
  try { quote = await o.json(); } catch { quote = null; }
  if (!quote || quote.schema !== SCHEMA || !Array.isArray(quote.items)) return { status: 404 };
  const age = Date.now() - Date.parse(quote.created);
  if (!(age <= MAX_AGE_DAYS * 86400000)) return { status: 410 };
  return { status: 200, quote };
}

export async function getQuote(env, id) {
  const json = (body, status) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
  const r = await loadQuote(env, id);
  if (r.status === 410) return json({ error: 'expired' }, 410);
  if (r.status !== 200) return json({ error: 'We could not find that quote.' }, 404);
  return json({ created: r.quote.created, items: r.quote.items }, 200);
}
