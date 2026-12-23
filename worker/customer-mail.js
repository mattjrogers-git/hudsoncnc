// Emails the site sends to customers by itself (Matt, 2026-12-23):
//
//   received   when an order is paid (worker/index.js webhook): the order number, status link, parts, and dates
//   cutting    when a weekly batch cut file with their parts is first downloaded (worker/admin.js, ensureLock)
//
// Each goes out once per order, however many files or batches it is in; "Send again" on the order page is the only way to
// repeat one. What was sent is kept apart from the order, so a retry never overwrites a change made in the admin:
//   mail/log/<ref>/<kind>.json   { state: 'due' | 'sent' | 'failed', first, at, to, tries, error }
//   mail/due/<ref>.<kind>        there while it still has to go out; retried every 10 minutes for a day
//
// Sent by Cloudflare Email Sending through the CUSTOMER_MAILER binding (setup: worker/README.md). Orders paid in Stripe
// test mode are emailed to the shop instead of the address typed at checkout.
import { trackLink } from './track.js';

const RETRY_HOURS = 24;
export const KINDS = { received: 'Order received', cutting: 'In process' };
const logKey = (ref, kind) => `mail/log/${ref}/${kind}.json`, dueKey = (ref, kind) => `mail/due/${ref}.${kind}`;
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const day = (t) => new Date(t).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'America/New_York' });
const address = (env, o) => (o.livemode === false ? env.ORDER_TO : String((o.paid && o.paid.customer && o.paid.customer.email) || '').trim());

// Sends one, unless this order already had it. Never throws: an email problem must not stop a payment or a cut file.
export async function mailCustomer(env, o, kind, site, again = false) {
  try {
    if (!env.CUSTOMER_MAILER || !env.FILES || !env.ORDER_FROM || !KINDS[kind]) return null;
    const now = new Date().toISOString(), rec = { state: 'due', first: now, at: now, to: address(env, o), tries: 0 };
    // Made only if it isn't there yet, so two cut files downloaded together still send one email.
    const made = await env.FILES.put(logKey(o.ref, kind), JSON.stringify(rec), again ? {} : { onlyIf: new Headers({ 'if-none-match': '*' }) });
    if (!made) return null;
    await env.FILES.put(dueKey(o.ref, kind), '');
    return await deliver(env, o, kind, site, rec);
  } catch (e) { console.log('customer mail', kind, o && o.ref, e && e.message); return null; }
}
async function deliver(env, o, kind, site, rec) {
  const at = new Date().toISOString(), out = { ...rec, at, tries: rec.tries + 1 };
  delete out.error;
  try {
    if (!/^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/.test(rec.to || '')) throw Object.assign(new Error('No email address on this order'), { code: 'NO_ADDRESS' });
    const m = compose(o, kind, site);
    await env.CUSTOMER_MAILER.send({ from: { email: env.ORDER_FROM, name: 'Hudson Valley CNC' }, to: rec.to, replyTo: env.ORDER_TO, ...m });
    out.state = 'sent';
  } catch (e) {
    out.error = `${e && e.code ? `${e.code}: ` : ''}${(e && e.message) || e}`.slice(0, 300);
    const never = ['NO_ADDRESS', 'E_RECIPIENT_SUPPRESSED', 'E_VALIDATION_ERROR'].includes(e && e.code);
    out.state = never || Date.now() - Date.parse(rec.first) > RETRY_HOURS * 3600e3 ? 'failed' : 'due';
    console.log('customer mail', kind, o.ref, out.error);
  }
  await env.FILES.put(logKey(o.ref, kind), JSON.stringify(out));
  if (out.state !== 'due') await env.FILES.delete(dueKey(o.ref, kind));
  return out;
}
// Every 10 minutes (wrangler.jsonc, triggers): the ones that didn't go out.
export async function retryCustomerMail(env, now = Date.now()) {
  if (!env.CUSTOMER_MAILER || !env.FILES) return;
  const page = await env.FILES.list({ prefix: 'mail/due/', limit: 20 });
  for (const x of page.objects) {
    if (now - +new Date(x.uploaded) < 3 * 60000) continue;   // may be going out right now
    try {
      const [ref, kind] = x.key.slice('mail/due/'.length).split('.');
      const [f, g] = await Promise.all([env.FILES.get(`orders/paid/${ref}.json`), env.FILES.get(logKey(ref, kind))]);
      const o = f && await f.json(), rec = g && await g.json();
      // Sent already, or the order was cancelled meanwhile.
      if (!o || !rec || rec.state !== 'due' || o.status === 'cancelled') { await env.FILES.delete(x.key); if (rec && rec.state === 'due') await env.FILES.put(logKey(ref, kind), JSON.stringify({ ...rec, state: 'failed', error: 'Not sent: the order was cancelled' })); continue; }
      await deliver(env, o, kind, (env.SITE_URL || '').replace(/\/$/, ''), rec);
    } catch (e) { console.log('customer mail retry', x.key, e && e.message); }
  }
}

// ---------- the words ----------
export function compose(o, kind, site) {
  const c = (o.paid && o.paid.customer) || {}, first = String(c.name || '').trim().split(/\s+/)[0], ship = !!(o.delivery && o.delivery.id !== 'pickup'), link = trackLink(site, o);
  const days = o.delivery && o.delivery.days, start = Date.parse(o.created), when = Array.isArray(days) && start && start + days[1] * 864e5 > Date.now() ? `${day(start + days[0] * 864e5)} to ${day(start + days[1] * 864e5)}` : '';
  const received = kind === 'received';
  const intro = received ? ['Thank you for your order. We check every file before it’s cut, and we’ll email you if anything needs a second look.']
    : ['Your order is in process: your parts are in our current cutting batch.', ship ? 'Tracking will be on your order page once it ships.' : 'Your order page will show when it’s ready for pickup.'];
  const facts = [['Order number', o.number], ...(when ? [[ship ? 'Expected to arrive' : 'Expected to be ready', when]] : []), ...(received && !ship ? [['Pickup', '30 Crispell Lane, New Paltz, NY, by appointment']] : [])];
  const parts = received ? (o.lines || []).map((l) => `${l.item.qty} × ${l.text}`) : [];
  const foot = 'Questions? Reply to this email or call 845-384-2994.';
  const text = [`Hi ${first || 'there'},`, '', ...intro.flatMap((x) => [x, '']), ...facts.map(([k, v]) => `${k}: ${v}`), '', `Track your order: ${link}`, '',
    ...(parts.length ? ['Your parts:', ...parts.map((x) => `- ${x}`), ''] : []), foot, '', 'Hudson Valley CNC', '30 Crispell Lane, New Paltz, NY 12561', 'hudsoncnc.com'].join('\n');
  const p = (s, more = '') => `<p style="margin:0 0 16px;${more}">${s}</p>`;
  const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0;padding:0;background:#f4f5f3">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f5f3"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border:1px solid #e1e4e2;border-radius:14px"><tr><td style="padding:30px 28px;font:16px/1.55 Arial,Helvetica,sans-serif;color:#0f1316">
<p style="margin:0 0 22px;font-weight:bold;font-size:15px">Hudson Valley CNC</p>
<h1 style="margin:0 0 18px;font-size:26px;line-height:1.2">${received ? 'We have your order' : 'Your order is in process'}</h1>
${p(`Hi ${esc(first || 'there')},`)}${intro.map((x) => p(esc(x))).join('')}
${p(facts.map(([k, v]) => `${esc(k)}: <b>${esc(v)}</b>`).join('<br>'))}
<p style="margin:24px 0"><a href="${esc(link)}" style="display:inline-block;background:#1d4fd0;color:#ffffff;text-decoration:none;font-weight:bold;padding:14px 26px;border-radius:999px">Track your order</a></p>
${parts.length ? `${p('<b>Your parts</b>', 'margin-bottom:6px;')}<ul style="margin:0 0 20px;padding-left:20px">${parts.map((x) => `<li style="margin:0 0 6px">${esc(x)}</li>`).join('')}</ul>` : ''}
${p(foot)}<p style="margin:24px 0 0;padding-top:18px;border-top:1px solid #e1e4e2;font-size:14px;color:#545c63">Hudson Valley CNC<br>30 Crispell Lane, New Paltz, NY 12561<br><a href="https://hudsoncnc.com" style="color:#545c63">hudsoncnc.com</a></p>
</td></tr></table></td></tr></table></body></html>`;
  return { subject: received ? `We have your order ${o.number}` : `Your order ${o.number} is in process`, text, html };
}

// ---------- the card on the order page ----------
export async function mailCard(env, o) {
  const row = async (kind) => {
    const f = await env.FILES.get(logKey(o.ref, kind)), r = f && await f.json(), t = r && `${esc(r.at.slice(0, 16).replace('T', ' '))} UTC`;
    const said = !r ? (kind === 'cutting' ? 'Not sent yet. Goes out when you first download a weekly batch cut file with their parts.' : 'Not sent.')
      : r.state === 'sent' ? `Sent ${t} to ${esc(r.to)}` : `<b style="color:#8a2b1d">${r.state === 'due' ? 'Didn’t go out yet, trying again every 10 minutes' : 'Could not be sent'}</b> (${esc(r.error || 'sending')})`;
    return `<div class="row" style="justify-content:space-between;padding:8px 0;border-top:1px solid #eceeea"><div><b>${KINDS[kind]}</b><div class="muted">${said}</div></div>
      <form method="post" action="/admin/order/${o.ref}/mail" onsubmit="return confirm('Email this to the customer now?')"><input type="hidden" name="kind" value="${kind}"><button class="light">${r && r.state === 'sent' ? 'Send again' : 'Send now'}</button></form></div>`;
  };
  return `<div class="card noprint" id="mail"><h2 style="margin-top:0">Automatic emails</h2>${env.CUSTOMER_MAILER ? `${o.livemode === false ? '<p class="sub">Test order: these go to the shop, not the customer.</p>' : ''}${(await Promise.all(Object.keys(KINDS).map(row))).join('')}` : '<p class="sub">Not set up here (worker/README.md).</p>'}</div>`;
}
export async function mailPost(request, env, o, site) {
  const kind = String((await request.formData()).get('kind') || '');
  if (!KINDS[kind]) return 'Unknown email.';
  const r = await mailCustomer(env, o, kind, site, true);
  return !r ? 'Emails to customers aren’t set up here.' : r.state === 'sent' ? `"${KINDS[kind]}" sent to ${r.to}.` : `"${KINDS[kind]}" didn’t go out: ${r.error}`;
}
