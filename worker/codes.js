// Who can use a discount code. There are two, both 10% off everything but rush, shipping, and tax, once per email address:
//   the second-order code (shop/codes.js)   printed on the card in each box; needs a paid order
//   the sent code (Matt, 2026-12-31)        Matt sends it to a customer who is close to ordering; no past order needed. This repo is
//                                           public, so only its hash is here. To change it, see worker/README.md.
// customers/<hash of an email address> is written when that address pays:
//   { last: the latest order, count: how many, codes: { a code: the order it was used on } }
import { CODE, isCode } from '../shop/codes.js';

const SENT_HASH = '04b954cfe62f5da82ac26639c6d9be04838e295f1082c1bffe426ac637bfdc75';

const hex = async (secret, msg) => {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return [...new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(msg)))].map((b) => b.toString(16).padStart(2, '0')).join('');
};
export const cleanEmail = (v) => { const e = typeof v === 'string' ? v.trim().toLowerCase() : ''; return e.length <= 200 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) ? e : ''; };
export const emailHash = async (email) => (await hex('hudsoncnc-customers', email)).slice(0, 32);
const keyOf = async (email) => `customers/${await emailHash(email)}`;
const read = async (env, key) => { const o = await env.FILES.get(key); return o ? await o.json() : null; };

// The code typed, by its proper name: { name, sent }, or null. env.SENT_CODE_HASH is for the tests.
export async function findCode(env, v) {
  if (isCode(v)) return { name: CODE.name, sent: false };
  const name = typeof v === 'string' ? v.replace(/\s+/g, '').toUpperCase() : '';
  return name && name.length <= 40 && await hex('hudsoncnc-codes', name) === (env.SENT_CODE_HASH || SENT_HASH) ? { name, sent: true } : null;
}

// null when the code can be used, or what to tell the customer. One answer for "no order" and "already used", so the form
// doesn't say who has ordered here.
export async function codeProblem(env, code, rawEmail) {
  const found = await findCode(env, code);
  if (!found) return 'We don’t know that code. Check the spelling and try again.';
  const email = cleanEmail(rawEmail);
  if (!email) return found.sent ? 'Enter your email address.' : 'Enter the email address from your first order.';
  const c = env.FILES && await read(env, await keyOf(email));
  const used = !!(c && c.codes && c.codes[found.name]);
  if (found.sent) return used ? 'This code has already been used with that email address. It works once. Questions? Call 845-384-2994.' : null;
  if (!c || !(c.count > 0) || used) return 'This code can’t be used with that email address. It works once, with the email from your first order. Questions? Call 845-384-2994.';
  return null;
}

// Count a paid order for this address. Returns { repeat, again }: they had ordered before, and they had used this code before.
// usedCode is the code's name, when the order had one.
// A payment that Stripe reports twice is counted once.
export async function countCustomer(env, rawEmail, ref, usedCode) {
  const email = cleanEmail(rawEmail);
  if (!email || !env.FILES) return { repeat: false, again: false };
  const key = await keyOf(email), prior = await read(env, key);
  if (prior && prior.last === ref) return { repeat: prior.count > 1, again: false };
  const codes = { ...(prior && prior.codes) }, again = !!(usedCode && codes[usedCode]);
  if (usedCode && !again) codes[usedCode] = ref;
  await env.FILES.put(key, JSON.stringify({ last: ref, count: ((prior && prior.count) || 0) + 1, ...(Object.keys(codes).length ? { codes } : {}) }));
  return { repeat: !!prior, again };
}
