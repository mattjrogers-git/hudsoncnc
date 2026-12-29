// Emails the site sends to customers by itself (Matt, 2026-12-23):
//
//   received   when an order is paid (worker/index.js webhook): the order number, status link, parts, and dates
//   cutting    when a weekly batch cut file with their parts is first downloaded (worker/admin.js, ensureLock)
//   shipped    WAIT_MIN minutes after the order turns Shipped, usually when its label is bought (worker/admin.js)
//   ready      WAIT_MIN minutes after a pickup order turns Ready for pickup
//   thanks     the morning after a package arrives (EasyPost) or an order is marked Picked up or delivered: asks how the
//              parts turned out, with the Google review link and a link to order them again
//
// The wait gives time to undo: if the label is voided or the status changes back first, nothing goes out, and the next time
// the order turns Shipped or Ready it's queued again.
//
// Each goes out once per order, however many files or batches it is in; "Send again" on the order page is the only way to
// repeat one. What was sent is kept apart from the order, so a retry never overwrites a change made in the admin:
//   mail/log/<ref>/<kind>.json   { state: 'due' | 'sent' | 'failed', first, after, at, to, tries, error }
//   mail/due/<ref>.<kind>        there while it still has to go out (custom metadata: after); tried every 10 minutes, for a day
//
// Sent by Cloudflare Email Sending through the CUSTOMER_MAILER binding (setup: worker/README.md). Orders paid in Stripe
// test mode are emailed to the shop instead of the address typed at checkout.
import { trackLink, packagesOf } from './track.js';
import { RUSH_PROMISE, rushDay } from '../shop/pricing.js';

const RETRY_HOURS = 24;
export const WAIT_MIN = 30;
export const REVIEW = 'https://g.page/r/CUB6UN1DRiqjEBM/review';
export const KINDS = { received: 'Order received', cutting: 'In process', shipped: 'Shipped', ready: 'Ready for pickup', thanks: 'How did it turn out?' };
// The ones that wait go out only while the order is still at one of these.
const NEEDS = { shipped: ['shipped', 'done'], ready: ['ready'], thanks: ['shipped', 'done'] };
const freight = (o) => !!(o.delivery && o.delivery.id === 'freight');
const ships = (o) => !!(o.delivery && o.delivery.id !== 'pickup');
const kindsFor = (o) => Object.keys(KINDS).filter((k) => k !== (ships(o) ? 'ready' : 'shipped'));
const logKey = (ref, kind) => `mail/log/${ref}/${kind}.json`, dueKey = (ref, kind) => `mail/due/${ref}.${kind}`;
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const day = (t) => new Date(t).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'America/New_York' });
const address = (env, o) => (o.livemode === false ? env.ORDER_TO : String((o.paid && o.paid.customer && o.paid.customer.email) || '').trim());

// Sends one, unless this order already had it. after (a date) queues it for then. Never throws: an email problem must not
// stop a payment or a cut file.
export async function mailCustomer(env, o, kind, site, again = false, after = null) {
  try {
    if (!env.CUSTOMER_MAILER || !env.FILES || !env.ORDER_FROM || !KINDS[kind]) return null;
    if (o.job && !address(env, o)) return null;   // a job the shop added with no email address (worker/jobs.js): nobody to tell
    const now = new Date().toISOString(), rec = { state: 'due', first: now, at: now, to: address(env, o), tries: 0, ...(after ? { after: after.toISOString() } : {}) };
    // Made only if it isn't there yet, so two cut files downloaded together still send one email.
    const made = await env.FILES.put(logKey(o.ref, kind), JSON.stringify(rec), again ? {} : { onlyIf: new Headers({ 'if-none-match': '*' }) });
    if (!made) return null;
    await env.FILES.put(dueKey(o.ref, kind), '', after ? { customMetadata: { after: rec.after } } : {});
    return after ? rec : await deliver(env, o, kind, site, rec);
  } catch (e) { console.log('customer mail', kind, o && o.ref, e && e.message); return null; }
}
// After the shop changes an order: "shipped" or "ready" is queued when the order has just turned that way.
export async function mailOnStatus(env, o, before, site) {
  if (o.status === before) return;
  const kind = o.status === 'shipped' && ships(o) ? 'shipped' : o.status === 'ready' && !ships(o) ? 'ready' : '';
  if (kind) await mailCustomer(env, o, kind, site, false, new Date(Date.now() + WAIT_MIN * 60000));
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
    out.state = never || Date.now() - Date.parse(rec.after || rec.first) > RETRY_HOURS * 3600e3 ? 'failed' : 'due';
    console.log('customer mail', kind, o.ref, out.error);
  }
  await env.FILES.put(logKey(o.ref, kind), JSON.stringify(out));
  if (out.state !== 'due') await env.FILES.delete(dueKey(o.ref, kind));
  return out;
}
// Every 10 minutes (wrangler.jsonc, triggers): the ones whose time has come, and the ones that didn't go out.
export async function retryCustomerMail(env, now = Date.now()) {
  if (!env.CUSTOMER_MAILER || !env.FILES) return;
  const page = await env.FILES.list({ prefix: 'mail/due/', limit: 500, include: ['customMetadata'] });
  let left = 20;
  for (const x of page.objects) {
    const after = x.customMetadata && x.customMetadata.after;
    if (after ? now < Date.parse(after) : now - +new Date(x.uploaded) < 3 * 60000) continue;   // not yet, or may be going out right now
    if (!left--) break;
    try {
      const [ref, kind] = x.key.slice('mail/due/'.length).split('.');
      const [f, g] = await Promise.all([env.FILES.get(`orders/paid/${ref}.json`), env.FILES.get(logKey(ref, kind))]);
      const o = f && await f.json(), rec = g && await g.json();
      // Sent already, or the order was cancelled meanwhile.
      if (!o || !rec || rec.state !== 'due' || o.status === 'cancelled') { await env.FILES.delete(x.key); if (rec && rec.state === 'due') await env.FILES.put(logKey(ref, kind), JSON.stringify({ ...rec, state: 'failed', error: 'Not sent: the order was cancelled' })); continue; }
      // The label was voided, or the status changed back: forget it, so it can be queued again next time.
      if (NEEDS[kind] && !NEEDS[kind].includes(o.status)) { await env.FILES.delete(x.key); await env.FILES.delete(logKey(ref, kind)); continue; }
      await deliver(env, o, kind, (env.SITE_URL || '').replace(/\/$/, ''), rec);
    } catch (e) { console.log('customer mail retry', x.key, e && e.message); }
  }
}

// Once a day: queue "thanks" for the next morning (10 am in New York, 11 in summer) for orders that have been in the
// customer's hands for a day. Only the last 14 days, so an old order marked delivered late doesn't get one.
const FRESH_DAYS = 14;
export async function followUps(env, now = Date.now()) {
  if (!env.CUSTOMER_MAILER || !env.FILES) return 0;
  const keys = [];
  let cursor, sent = 0;
  do { const page = await env.FILES.list({ prefix: 'orders/paid/', cursor, limit: 1000 }); keys.push(...page.objects.map((x) => x.key)); cursor = page.truncated ? page.cursor : undefined; } while (cursor);
  const at = new Date(now); at.setUTCHours(15, 0, 0, 0); if (+at < now) at.setUTCDate(at.getUTCDate() + 1);
  for (const key of keys) {
    try {
      const f = await env.FILES.get(key), o = f && await f.json();
      if (!o || o.job || !NEEDS.thanks.includes(o.status) || now - Date.parse(o.created) > 90 * 864e5) continue;
      if (await env.FILES.get(logKey(o.ref, 'thanks'))) continue;
      const got = await arrived(env, o);
      if (!got || now - got < 864e5 || now - got > FRESH_DAYS * 864e5) continue;
      await mailCustomer(env, o, 'thanks', '', false, at); sent++;
    } catch (e) { console.log('follow-up', key, e && e.message); }
  }
  return sent;
}
// When the customer got it: marked by the shop, or every package's delivery scan. 0 when not yet, or not known.
export async function arrived(env, o) {
  if (o.status === 'done' && o.delivered) return Date.parse(o.delivered);   // worker/delivery.js
  if (o.status === 'done') { const x = (o.log || []).filter((l) => /^Status: Picked up/.test(l.text)).pop(); return x ? Date.parse(x.at) : 0; }
  const boxes = (o.delivery && Array.isArray(o.delivery.boxes) && o.delivery.boxes.length) || 1;
  const ps = await packagesOf(env, new URL(env.SITE_URL || 'https://hudsoncnc.com'), o);
  return ps.length >= boxes && ps.every((p) => p.status === 'delivered' && p.arrived) ? Math.max(...ps.map((p) => Date.parse(p.arrived))) : 0;
}

// ---------- the words ----------
export function compose(o, kind, site) {
  const c = (o.paid && o.paid.customer) || {}, first = String(c.name || '').trim().split(/\s+/)[0], ship = ships(o), link = trackLink(site, o);
  const days = o.delivery && o.delivery.days, start = Date.parse(o.created), when = Array.isArray(days) && start && start + days[1] * 864e5 > Date.now() ? (days[0] === days[1] ? `by ${day(start + days[1] * 864e5)}` : `${day(start + days[0] * 864e5)} to ${day(start + days[1] * 864e5)}`) : '';
  const expected = when ? [[freight(o) ? 'Expected to be ready to ship' : ship ? 'Expected to arrive' : 'Expected to be ready', when]] : [], place = '30 Crispell Lane, New Paltz, NY, by appointment';
  const labels = Array.isArray(o.boxLabels) && o.boxLabels.some((b) => b && b.label) ? o.boxLabels.map((b) => b && b.label).filter(Boolean) : o.label ? [o.label] : [];
  const tracking = labels.length ? labels.map((l) => `${l.carrier} ${l.tracking}`) : String(o.tracking || '').split(/[,\n]/).map((s) => s.trim()).filter(Boolean);
  const track = { text: 'Track your order', url: link };
  const m = {
    received: { subject: `We have your order ${o.number}`, head: 'We have your order', go: track,
      intro: [`Thank you for your ${o.rush ? 'rush order' : 'order'}. We check every file before it’s cut, and we’ll email you if anything needs a second look.${o.rush ? ' Watch for our emails, so a question doesn’t hold up your parts.' : ''}`, ...(o.rush ? [`Your parts will be ready by ${rushDay(o.rush.by)}. ${RUSH_PROMISE}`] : []), ...(freight(o) ? ['You picked freight, which isn’t in what you’ve paid. We’ll email you the freight price, and it’s paid before your parts ship.'] : [])],
      facts: [...expected, ...(ship ? [] : [['Pickup', place]])], parts: true,
      ...(o.terms ? { more: { text: 'The terms and conditions for this order', url: `${site}/terms` } } : {}) },
    cutting: { subject: `Your order ${o.number} is in process`, head: 'Your order is in process', go: track,
      intro: ['Your order is in process: your parts are in our current cutting batch.', ship ? 'Tracking will be on your order page once it ships.' : 'Your order page will show when it’s ready for pickup.'], facts: expected },
    shipped: { subject: `Your order ${o.number} has shipped`, head: 'Your order is on its way', go: track,
      intro: [tracking.length > 1 ? `Your parts are packed in ${tracking.length} boxes.` : freight(o) ? 'Your parts are on their way by freight.' : 'Your parts are packed and on their way.', 'Tracking starts when the carrier first scans the package, so it can take a day to show up.'],
      facts: tracking.map((t, i) => [tracking.length > 1 ? `Tracking, box ${i + 1}` : 'Tracking', t]) },
    ready: { subject: `Your order ${o.number} is ready for pickup`, head: 'Your order is ready for pickup', go: track,
      intro: ['Your parts are cut and ready. Visits are by appointment, so reply with a day and time that works for you, or call 845-384-2994.'], facts: [['Pickup', '30 Crispell Lane, New Paltz, NY 12561']] },
    thanks: { subject: `How did your parts turn out? Order ${o.number}`, head: 'How did your parts turn out?', go: { text: 'Leave a Google review', url: REVIEW },
      intro: ['If anything isn’t right with your order, reply to this email and we’ll make it right.', 'We’re a small shop, and an honest Google review helps other people find us. It takes about a minute.'],
      facts: [], more: { text: 'Order these parts again', url: `${site}/custom-cut?utm_source=hvcnc#again=${o.ref}` }, end: 'This is the last email we’ll send about this order.' },
  }[kind];
  const facts = [['Order number', o.number], ...m.facts], parts = m.parts ? (o.lines || []).map((l) => `${l.item.qty} × ${l.text}`) : [];
  return { subject: m.subject, ...letter({ ...m, hi: first, facts, parts, foot: 'Questions? Reply to this email or call 845-384-2994.' }) };
}

// The look every email to a customer shares, as plain text and HTML. Also used for quotes (worker/quote-mail.js) and project
// requests (worker/requests.js). go, the button, can be left out.
//   { head, hi, intro: [], facts: [[label, value]], go: { text, url }, more: { text, url }, partsHead, parts: [], foot, end }
export function letter({ head, hi, intro, facts, go, more, partsHead = 'Your parts', parts = [], foot, end }) {
  const text = [`Hi ${hi || 'there'},`, '', ...intro.flatMap((x) => [x, '']), ...facts.map(([k, v]) => `${k}: ${v}`), '', ...(go ? [`${go.text}: ${go.url}`] : []), ...(more ? [`${more.text}: ${more.url}`] : []), '',
    ...(parts.length ? [`${partsHead}:`, ...parts.map((x) => `- ${x}`), ''] : []), foot, ...(end ? ['', end] : []), '', 'Hudson Valley CNC', '30 Crispell Lane, New Paltz, NY 12561', 'hudsoncnc.com'].join('\n');
  const p = (s, style = '') => `<p style="margin:0 0 16px;${style}">${s.replace(/845-384-2994/g, '<span style="white-space:nowrap">$&</span>')}</p>`;
  const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0;padding:0;background:#f4f5f3">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f5f3"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border:1px solid #e1e4e2;border-radius:14px"><tr><td style="padding:30px 28px;font:16px/1.55 Arial,Helvetica,sans-serif;color:#0f1316">
<p style="margin:0 0 22px;font-weight:bold;font-size:15px">Hudson Valley CNC</p>
<h1 style="margin:0 0 18px;font-size:26px;line-height:1.2">${esc(head)}</h1>
${p(`Hi ${esc(hi || 'there')},`)}${intro.map((x) => p(esc(x))).join('')}
${facts.length ? p(facts.map(([k, v]) => `${esc(k)}: <b>${esc(v)}</b>`).join('<br>')) : ''}
${go ? `<p style="margin:24px 0"><a href="${esc(go.url)}" style="display:inline-block;background:#1d4fd0;color:#ffffff;text-decoration:none;font-weight:bold;padding:14px 26px;border-radius:999px">${esc(go.text)}</a></p>` : ''}
${more ? p(`<a href="${esc(more.url)}" style="color:#1d4fd0">${esc(more.text)}</a>`) : ''}
${parts.length ? `${p(`<b>${esc(partsHead)}</b>`, 'margin-bottom:6px;')}<ul style="margin:0 0 20px;padding-left:20px">${parts.map((x) => `<li style="margin:0 0 6px">${esc(x)}</li>`).join('')}</ul>` : ''}
${p(esc(foot))}${end ? p(esc(end)) : ''}<p style="margin:24px 0 0;padding-top:18px;border-top:1px solid #e1e4e2;font-size:14px;color:#545c63">Hudson Valley CNC<br>30 Crispell Lane, New Paltz, NY 12561<br><a href="https://hudsoncnc.com" style="color:#545c63">hudsoncnc.com</a></p>
</td></tr></table></td></tr></table></body></html>`;
  return { text, html };
}

// ---------- the card on the order page ----------
const WHEN = {
  received: 'Not sent.', cutting: 'Not sent yet. Goes out when you first download a weekly batch cut file with their parts.',
  shipped: `Not sent yet. Goes out ${WAIT_MIN} minutes after you buy the label or set the status to Shipped.`, ready: `Not sent yet. Goes out ${WAIT_MIN} minutes after the status turns Ready for pickup.`,
  thanks: 'Not sent yet. Goes out the morning after it’s delivered or picked up, with your Google review link and a reorder link.',
};
export async function mailCard(env, o) {
  const row = async (kind) => {
    const f = await env.FILES.get(logKey(o.ref, kind)), r = f && await f.json(), t = r && `${esc(r.at.slice(0, 16).replace('T', ' '))} UTC`;
    const said = !r ? (o.job && ['received', 'thanks'].includes(kind) ? 'Not sent. For a job you added, this one only goes out if you send it.' : WHEN[kind])
      : r.state === 'due' && r.after && Date.parse(r.after) > Date.now() ? `Goes out ${esc(new Date(r.after).toLocaleString('en-US', { timeZone: 'America/New_York', weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }))}, unless the status changes back first.`
      : r.state === 'sent' ? `Sent ${t} to ${esc(r.to)}` : `<b style="color:#8a2b1d">${r.state === 'due' ? 'Didn’t go out yet, trying again every 10 minutes' : 'Could not be sent'}</b> (${esc(r.error || 'sending')})`;
    return `<div class="row" style="justify-content:space-between;padding:8px 0;border-top:1px solid #eceeea"><div><b>${KINDS[kind]}</b><div class="muted">${said}</div></div>
      <form method="post" action="/admin/order/${o.ref}/mail" onsubmit="return confirm('Email this to the customer now?')"><input type="hidden" name="kind" value="${kind}"><button class="light">${r && r.state === 'sent' ? 'Send again' : 'Send now'}</button></form></div>`;
  };
  return `<div class="card noprint" id="mail"><h2 style="margin-top:0">Automatic emails</h2>${env.CUSTOMER_MAILER ? `${o.livemode === false ? '<p class="sub">Test order: these go to the shop, not the customer.</p>' : ''}${(await Promise.all(kindsFor(o).map(row))).join('')}` : '<p class="sub">Not set up here (worker/README.md).</p>'}</div>`;
}
export async function mailPost(request, env, o, site) {
  const kind = String((await request.formData()).get('kind') || '');
  if (!KINDS[kind]) return 'Unknown email.';
  const r = await mailCustomer(env, o, kind, site, true);
  return !r ? 'Emails to customers aren’t set up here.' : r.state === 'sent' ? `"${KINDS[kind]}" sent to ${r.to}.` : `"${KINDS[kind]}" didn’t go out: ${r.error}`;
}
