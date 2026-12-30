// The Stripe customer some checkouts open with, because Stripe Tax goes by the customer:
//   pickup       New York taxes a sale where the customer gets the goods, so a pickup is taxed at the shop, wherever the buyer lives
//                (Matt, 2026-12-30). With no address asked for at checkout, Stripe Tax uses the customer's saved shipping address.
//   tax exempt   the customer is marked exempt, so the tax is $0 and the sale is reported as exempt (worker/exempt.js)
// Every other order has no customer: Stripe asks for the shipping address and taxes by that.
import { REASONS } from '../shop/exempt.js';
import { emailHash } from './codes.js';

export const SHOP_ADDRESS = { line1: '30 Crispell Lane', city: 'New Paltz', state: 'NY', postal_code: '12561', country: 'US' };

// Returns the customer's id, or null when Stripe said no.
export async function stripeCustomer(api, key, { exempt: x = null, email = '', pickup = false }) {
  const f = new URLSearchParams();
  if (x) { f.append('name', x.name); f.append('tax_exempt', 'exempt'); f.append('description', `Tax exempt: ${REASONS[x.reason].label}`); f.append('metadata[certificate]', x.file); }
  if (x || email) f.append('email', x ? x.email : email);
  if (pickup) { f.append('shipping[name]', 'Pickup at Hudson Valley CNC'); for (const [k, v] of Object.entries(SHOP_ADDRESS)) f.append(`shipping[address][${k}]`, v); }
  const body = f.toString();
  try {
    const res = await fetch(`${api}/v1/customers`, { method: 'POST', body, headers: { authorization: `Bearer ${key}`, 'content-type': 'application/x-www-form-urlencoded',
      // Pressing Check out again reuses an exempt customer. Not the others: Stripe fixes the first email typed on a customer.
      ...(x ? { 'idempotency-key': `exempt-${await emailHash(body)}` } : {}) } });
    const out = await res.json().catch(() => null);
    if (res.ok && out && out.id) return out.id;
    console.log('stripe customer error', res.status, out && out.error && out.error.message);
  } catch (e) { console.log('stripe customer error', e && e.message); }
  return null;
}
