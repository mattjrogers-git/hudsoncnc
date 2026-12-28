// "Email me this price" on the price page (Matt, 2026-12-23): saves the cart as a quote (worker/quotes.js) and emails its link
// to the customer, so a cart that isn't ordered today isn't lost. The shop sees them at /admin/quotes.
//
// R2 key quote-mail/<YYYY-MM-DD>/<hash of the address>-<quote id>.json, schema "hvcnc-quote-mail/1":
//   { schema, id, number, at, email, total, parts: [text], qty, way, zip, source, state: 'sent' | 'failed', error }
// The quote itself holds no customer data. Both are deleted within 90 days (worker/cleanup.js).
//
// The form takes any address, so it could be misused to send mail to a stranger. The email therefore carries nothing the
// sender typed (no notes, and a file name only when it can't be read as a link), and is capped: CAP.address a day to one
// address, CAP.day in all, and QUOTE_LIMIT a minute per visitor (wrangler.jsonc).
import { saveQuote } from './quotes.js';
import { letter } from './customer-mail.js';
import { isEmail } from './requests.js';
import { describe, RUSH } from '../shop/pricing.js';

const CAP = { address: 4, day: 150 };
const money = (n) => '$' + n.toFixed(2);
const hash = async (s) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))].slice(0, 12).map((b) => b.toString(16).padStart(2, '0')).join('');
// A file name goes in the email only when it's short and has nothing a mail app would turn into a link.
const plainFile = (name) => { const n = String(name || ''); return n.length <= 60 && !/:|\/|@|www\b|\.(?!svg$|dxf$)/i.test(n) ? n : 'your drawing'; };
export const partText = (l) => `${l.item.qty} × ${l.item.kind === 'file' ? describe({ ...l.item, fileName: plainFile(l.item.fileName) }) : l.text}: ${money(l.total)}`;

export async function emailQuote(env, { email, trap, source, cart, way, zip, items, rush }, site) {
  const no = (error, status = 400) => ({ status, body: { error } });
  if (!env.FILES || !env.CUSTOMER_MAILER || !env.ORDER_FROM) return no('We can’t email prices right now. Your order is still saved in this browser.', 503);
  email = String(email || '').trim();
  if (email.length > 200 || !isEmail(email)) return no('Check this email address.');
  if (trap) return { status: 200, body: { ok: true, number: '' } };   // a bot filled in the hidden field: nothing is saved or sent
  const now = new Date(), day = now.toLocaleDateString('en-CA', { timeZone: 'America/New_York' }), who = await hash(email.toLowerCase());
  const today = (await env.FILES.list({ prefix: `quote-mail/${day}/`, limit: 1000 })).objects;
  if (today.filter((x) => x.key.startsWith(`quote-mail/${day}/${who}-`)).length >= CAP.address || today.length >= CAP.day) return no('That’s the most we can email today. Your order is still saved in this browser, or call 845-384-2994.', 429);

  const { id } = await saveQuote(env, items, 'email');
  const number = `Q-${day.slice(2).replace(/-/g, '')}-${id.slice(0, 4).toUpperCase()}`, link = `${site}/custom-cut?quote=${id}&utm_source=hvcnc`;
  const total = Math.round((cart.subtotal + (way ? way.amount : 0)) * 100) / 100, parts = cart.lines.map(partText);
  const fees = (cart.drawingFee || 0) + (cart.setupFee || 0) + (cart.minimumCharge || 0);
  const facts = [['Quote', number], ['Parts', money(cart.partsTotal)], ...(fees ? [['Setup and small-order charges', money(fees)]] : []), ...(way ? [[`${way.live ? way.live.label : 'Shipping'} to ${zip}`, money(way.amount)]] : []), [way ? 'Total before tax' : 'Total before tax and shipping', money(total)],
    ...(rush ? [[`To make it a rush order, ready in ${RUSH.days} business days, add`, money(cart.rush.fee)]] : [])];
  const mail = { subject: `Your price from Hudson Valley CNC: ${money(total)}`, ...letter({ head: `Your price: ${money(total)}`, hi: '',
    intro: ['Here’s the price you asked for on hudsoncnc.com. The button puts these parts back in your order, with your drawings.'], facts, go: { text: 'Open your quote', url: link }, parts,
    foot: 'The link works for 30 days and shows the price on the day you open it. Questions, or want a change? Reply to this email or call 845-384-2994.',
    end: 'You got this because someone typed this address on our price page. If it wasn’t you, you can ignore it.' }) };
  const rec = { schema: 'hvcnc-quote-mail/1', id, number, at: now.toISOString(), email, total, parts, way: way ? way.label : '', zip: way ? zip : '', source: source || null, state: 'sent' };
  try { await env.CUSTOMER_MAILER.send({ from: { email: env.ORDER_FROM, name: 'Hudson Valley CNC' }, to: email, replyTo: env.ORDER_TO, ...mail }); }
  catch (e) { rec.state = 'failed'; rec.error = `${(e && e.code) || ''} ${(e && e.message) || e}`.trim().slice(0, 300); console.log('quote mail', number, rec.error); }
  await env.FILES.put(`quote-mail/${day}/${who}-${id}.json`, JSON.stringify(rec), { httpMetadata: { contentType: 'application/json' } });
  return rec.state === 'sent' ? { status: 200, id, body: { ok: true, number } } : no('The email didn’t go out. Check the address and try again, or save this page: your order stays in this browser.', 502);
}

export async function listQuoteMail(env) {
  const keys = [];
  let cursor;
  do { const page = await env.FILES.list({ prefix: 'quote-mail/', cursor, limit: 1000 }); keys.push(...page.objects.map((o) => o.key)); cursor = page.truncated ? page.cursor : undefined; } while (cursor);
  const all = await Promise.all(keys.map(async (k) => { const f = await env.FILES.get(k); try { return f ? await f.json() : null; } catch { return null; } }));
  return all.filter(Boolean).sort((a, b) => (b.at || '').localeCompare(a.at || ''));
}
