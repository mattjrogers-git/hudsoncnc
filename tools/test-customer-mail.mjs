// Checks worker/customer-mail.js against stand-ins for R2 and Cloudflare email: node tools/test-customer-mail.mjs
import { mailCustomer, retryCustomerMail, compose } from '../worker/customer-mail.js';
let bad = 0;
const check = (ok, what, more) => { if (!ok) bad++; console.log(ok ? 'ok  ' : 'FAIL', what, ok ? '' : JSON.stringify(more)); };
const ref = 'b4f10000-0000-4000-8000-000000000001', site = 'https://hudsoncnc.com';
const order = (more) => ({ ref, number: 'HV-261223-B4F1', created: new Date().toISOString(), livemode: true, status: 'new', delivery: { id: 'ups', days: [9, 15] }, lines: [{ text: '<b>1/4″ birch</b>', item: { qty: 2 }, total: 41.23 }], shopnote: 'SECRETNOTE',
  paid: { amount: 99, customer: { name: 'Pat <i>Example', email: 'pat@example.com' } }, shipTo: { street1: '1 SECRETSTREET' }, ...more });
function setup(o, fail) {
  const m = new Map([[`orders/paid/${ref}.json`, { body: JSON.stringify(o) }]]), sent = [];
  return { m, sent, fail, env: { SITE_URL: site, ORDER_FROM: 'orders@hudsoncnc.com', ORDER_TO: 'shop@example.com',
    CUSTOMER_MAILER: { send: async (x) => { if (box.fail) throw Object.assign(new Error('no'), { code: box.fail }); sent.push(x); return { messageId: '1' }; } },
    FILES: { get: async (k) => (m.has(k) ? { json: async () => JSON.parse(m.get(k).body) } : null), delete: async (k) => void m.delete(k),
      put: async (k, body, opt) => { if (opt && opt.onlyIf && m.has(k)) return null; m.set(k, { body, uploaded: new Date() }); return {}; },
      list: async ({ prefix }) => ({ objects: [...m].filter(([k]) => k.startsWith(prefix)).map(([key, v]) => ({ key, uploaded: v.uploaded })) }) } } };
}
let box;
const log = (kind) => JSON.parse(box.m.get(`mail/log/${ref}/${kind}.json`).body), due = () => [...box.m.keys()].filter((k) => k.startsWith('mail/due/')).length, later = (h) => Date.now() + h * 3600e3;
let o = order(); box = setup(o);
await Promise.all([mailCustomer(box.env, o, 'cutting', site), mailCustomer(box.env, o, 'cutting', site)]); await mailCustomer(box.env, o, 'cutting', site);
check(box.sent.length === 1 && !due(), 'two downloads at once, and one later: one email', box.sent.length);
check(box.sent[0].to === 'pat@example.com' && box.sent[0].replyTo === 'shop@example.com', 'to the customer, replies to the shop');
await mailCustomer(box.env, o, 'cutting', site, true); check(box.sent.length === 2, 'send again sends again');
await mailCustomer(box.env, o, 'received', site); check(box.sent.length === 3, 'the other email is its own');
box = setup(o); box.fail = 'E_SENDER_DOMAIN_NOT_CONFIGURED';
let r = await mailCustomer(box.env, o, 'received', site); check(r.state === 'due' && due() === 1, 'one that fails waits', r);
await retryCustomerMail(box.env); check(log('received').tries === 1, 'not tried again right away');
box.fail = ''; await retryCustomerMail(box.env, later(1)); check(box.sent.length === 1 && log('received').state === 'sent' && !due(), 'then goes out');
await retryCustomerMail(box.env, later(2)); check(box.sent.length === 1, 'and only once');
box = setup(o, 0); box.fail = 'E_RECIPIENT_SUPPRESSED'; r = await mailCustomer(box.env, o, 'received', site); check(r.state === 'failed' && !due(), 'an address that can’t get mail isn’t retried', r);
box = setup(o); box.fail = 'x'; await mailCustomer(box.env, o, 'received', site); { const k = `mail/log/${ref}/received.json`, x = log('received'); x.first = new Date(Date.now() - 25 * 3600e3).toISOString(); box.m.set(k, { body: JSON.stringify(x) }); }
await retryCustomerMail(box.env, later(1)); check(log('received').state === 'failed' && !due(), 'given up after a day');
box = setup(order({ status: 'cancelled' })); box.fail = 'x'; await mailCustomer(box.env, o, 'cutting', site); box.fail = ''; await retryCustomerMail(box.env, later(1)); check(!box.sent.length && !due(), 'a cancelled order isn’t emailed late');
o = order({ livemode: false }); box = setup(o); await mailCustomer(box.env, o, 'received', site); check(box.sent[0].to === 'shop@example.com', 'a test order goes to the shop');
for (const email of ['', 'a@b', 'a@b.com, c@d.com']) { o = order({ paid: { customer: { email } } }); box = setup(o); r = await mailCustomer(box.env, o, 'received', site); check(r.state === 'failed' && !box.sent.length, `bad address: "${email}"`, r); }
check(await mailCustomer({ FILES: box.env.FILES }, o, 'received', site) === null, 'not set up: nothing happens');
for (const kind of ['received', 'cutting']) for (const id of ['ups', 'pickup']) {
  const m = compose(order({ delivery: { id, days: [7, 10] } }), kind, site), all = m.subject + m.text + m.html;
  check(all.includes(`${site}/track#${ref}`) && m.text.includes('HV-261223-B4F1') && !/SECRET|\$|41\.23|undefined|null|Invalid/.test(all) && !m.html.includes('<i>') && !m.html.includes('<b>1/4'), `${kind}, ${id}: link and number, nothing private or unescaped`, m.text);
}
check(!/Expected/.test(compose(order({ created: '2026-01-02T15:00:00Z' }), 'cutting', site).text), 'a promised date that has passed is left out');
console.log(bad ? `${bad} FAILED` : 'all passed'); process.exit(bad ? 1 : 0);
