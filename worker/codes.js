// Who can use the second-order code (shop/codes.js). customers/<hash of an email address> is written when that address pays:
//   { last: the latest order, count: how many, codes: { THANKS10: the order it was used on } }
import { CODE, isCode } from '../shop/codes.js';

const hex = async (secret, msg) => {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return [...new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(msg)))].map((b) => b.toString(16).padStart(2, '0')).join('');
};
export const cleanEmail = (v) => { const e = typeof v === 'string' ? v.trim().toLowerCase() : ''; return e.length <= 200 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) ? e : ''; };
export const emailHash = async (email) => (await hex('hudsoncnc-customers', email)).slice(0, 32);
const keyOf = async (email) => `customers/${await emailHash(email)}`;
const read = async (env, key) => { const o = await env.FILES.get(key); return o ? await o.json() : null; };

// null when the code can be used, or what to tell the customer. One answer for "no order" and "already used", so the form
// doesn't say who has ordered here.
export async function codeProblem(env, code, rawEmail) {
  if (!isCode(code)) return 'We don’t know that code. Check the spelling and try again.';
  const email = cleanEmail(rawEmail);
  if (!email) return 'Enter the email address from your first order.';
  const c = env.FILES && await read(env, await keyOf(email));
  if (!c || !(c.count > 0) || (c.codes && c.codes[CODE.name])) return 'This code can’t be used with that email address. It works once, with the email from your first order. Questions? Call 845-384-2994.';
  return null;
}

// Count a paid order for this address. Returns { repeat, again }: they had ordered before, and they had used this code before.
// A payment that Stripe reports twice is counted once.
export async function countCustomer(env, rawEmail, ref, usedCode) {
  const email = cleanEmail(rawEmail);
  if (!email || !env.FILES) return { repeat: false, again: false };
  const key = await keyOf(email), prior = await read(env, key);
  if (prior && prior.last === ref) return { repeat: prior.count > 1, again: false };
  const codes = { ...(prior && prior.codes) }, again = !!(usedCode && codes[CODE.name]);
  if (usedCode && !again) codes[CODE.name] = ref;
  await env.FILES.put(key, JSON.stringify({ last: ref, count: ((prior && prior.count) || 0) + 1, ...(Object.keys(codes).length ? { codes } : {}) }));
  return { repeat: !!prior, again };
}
