// Tax-exempt orders (Matt, 2026-12-30). The reasons and forms are in shop/exempt.js.
//
//   POST /api/exempt/upload            the customer's certificate, a PDF or photo -> { id, name }
//   POST /admin/order/<ref>/exempt     the shop's answer on the order page: fine, fine and keep it on file, not right, or a new file
//   GET  /admin/cert/<id>              opens a certificate, signed in only
//
// R2 keys:
//   certs/<id>                    a certificate, as sent. Gone after 90 days unless an order or a customer on file uses it (worker/cleanup.js)
//   exempt/<hash of the email>.json   a customer whose blanket certificate the shop keeps on file: { reason, name, file, fileName, ref, at }
//
// On the order: exempt: { reason, name, email, file, fileName, at, onFile?, status: 'check' | 'ok' | 'bad', past?: [older file ids] }
// Stripe is told through a customer marked tax exempt, so its tax report lists the sale as exempt, not as missing tax.
import { REASONS, ON_FILE, SELLER, CERT } from '../shop/exempt.js';
import { safeName } from './uploads.js';
import { cleanEmail, emailHash } from './codes.js';

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = (n) => '$' + (+n || 0).toFixed(2);
const isId = (s) => typeof s === 'string' && /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(s);
const certKey = (id) => `certs/${id}`, fileKey = async (email) => `exempt/${await emailHash(email)}.json`;
const COUNTY = 0.08;   // Ulster County's rate, for the estimate when a certificate turns out wrong

// What the file really is, from its first bytes, so nothing else can be stored or opened as a page.
function typeOf(buf) {
  const b = new Uint8Array(buf, 0, Math.min(1024, buf.byteLength)), text = String.fromCharCode(...b);
  if (text.includes('%PDF-')) return ['pdf', 'application/pdf'];
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return ['jpg', 'image/jpeg'];
  if (text.startsWith('\x89PNG\r\n')) return ['png', 'image/png'];
  if (/^....ftyp(heic|heix|hevc|mif1|msf1)/s.test(text)) return ['heic', 'image/heic'];
  return null;
}
async function store(env, buf, given) {
  if (!buf.byteLength) return { error: 'That file is empty.' };
  if (buf.byteLength > CERT.max) return { error: 'Files up to 10 MB, please.', status: 413 };
  const t = typeOf(buf);
  if (!t) return { error: 'Add a PDF or a photo (JPG, PNG, or HEIC) of your form.' };
  const id = crypto.randomUUID(), name = `${safeName(String(given || 'certificate').replace(/\.[a-z0-9]{1,5}$/i, ''), 70) || 'certificate'}.${t[0]}`;
  await env.FILES.put(certKey(id), buf, { httpMetadata: { contentType: t[1] }, customMetadata: { name, uploaded: new Date().toISOString() } });
  return { id, name };
}
export async function certUpload(request, env) {
  if (!env.FILES) return json({ error: 'not_configured' }, 503);
  if (+request.headers.get('content-length') > CERT.max) return json({ error: 'Files up to 10 MB, please.' }, 413);
  let name = request.headers.get('x-file-name') || '';
  try { name = decodeURIComponent(name); } catch { /* a stray % sign: use it as sent */ }
  const { status, ...out } = await store(env, await request.arrayBuffer(), name);
  return json(out, out.error ? status || 400 : 200);
}

// What the cart sent, checked: { exempt } to keep with the order, or { error }.
export async function readExempt(env, given) {
  const g = given && typeof given === 'object' ? given : {}, email = cleanEmail(g.email);
  if (!email) return { error: 'Enter your email address in the tax-exempt box.' };
  if (!env.FILES) return { error: 'We can’t take tax-exempt orders online just now. Call 845-384-2994.' };
  if (g.reason === ON_FILE) {
    const o = await env.FILES.get(await fileKey(email)), f = o && await o.json();
    if (!f) return { error: 'We don’t have a certificate on file for that email address. Pick your reason and add your form, or call 845-384-2994.' };
    return { exempt: { reason: f.reason, name: f.name, email, file: f.file, fileName: f.fileName, at: new Date().toISOString(), onFile: f.ref, status: 'ok' } };
  }
  const reason = Object.hasOwn(REASONS, g.reason) ? g.reason : '', name = String(g.name || '').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, 120);
  if (!reason) return { error: 'Pick the reason your order is tax exempt.' };
  if (!name) return { error: 'Enter the name on your exemption form.' };
  const file = isId(g.file) ? await env.FILES.head(certKey(g.file)) : null;
  if (!file) return { error: 'Add your exemption form again: we don’t have the file.' };
  return { exempt: { reason, name, email, file: g.file, fileName: (file.customMetadata && file.customMetadata.name) || 'certificate', at: new Date().toISOString(), status: 'check' } };
}
// The Stripe customer for this order, marked tax exempt. Pressing Check out again reuses it (the idempotency key). null: Stripe said no.
export async function exemptCustomer(api, key, x) {
  const body = new URLSearchParams({ name: x.name, email: x.email, tax_exempt: 'exempt', description: `Tax exempt: ${REASONS[x.reason].label}`, 'metadata[certificate]': x.file }).toString();
  const res = await fetch(`${api}/v1/customers`, { method: 'POST', headers: { authorization: `Bearer ${key}`, 'content-type': 'application/x-www-form-urlencoded', 'idempotency-key': `exempt-${await emailHash(body)}` }, body });
  const out = await res.json().catch(() => null);
  if (!res.ok || !out || !out.id) { console.log('stripe customer error', res.status, out && out.error && out.error.message); return null; }
  return out.id;
}

// ---------- the shop's side ----------
export const needsLook = (o) => !!(o.exempt && o.exempt.status === 'check' && !['cancelled'].includes(o.status));
export const exemptPill = (o) => (needsLook(o) ? '<span class="pill s-hold">Check tax form</span>' : '');
// For the order email: what to say, and the certificate to attach.
export async function exemptMail(env, o, site) {
  const x = o.exempt;
  if (!x) return null;
  const line = x.status === 'ok' ? `TAX EXEMPT, certificate on file: ${x.name} (${REASONS[x.reason].label}).`
    : `TAX EXEMPT: ${x.name} (${REASONS[x.reason].label}). CHECK the attached form before cutting, then answer on the order page: ${site}/admin/order/${o.ref}#exempt`;
  const f = x.status === 'ok' ? null : await env.FILES.get(certKey(x.file));
  return { line, file: f ? { name: `TAX-${x.fileName}`, type: (f.httpMetadata && f.httpMetadata.contentType) || 'application/octet-stream', data: await f.arrayBuffer() } : null };
}
const stateOf = (o) => ((o.shipTo && o.shipTo.state) || '').trim().toUpperCase();
export async function openCert(env, id) {
  const f = isId(id) ? await env.FILES.get(certKey(id)) : null;
  if (!f) return new Response('Not found', { status: 404 });
  const name = ((f.customMetadata && f.customMetadata.name) || 'certificate').replace(/"/g, '');
  return new Response(f.body, { headers: { 'content-type': (f.httpMetadata && f.httpMetadata.contentType) || 'application/octet-stream', 'content-disposition': `inline; filename="${name}"`, 'x-content-type-options': 'nosniff', 'cache-control': 'no-store' } });
}
export function exemptCard(o, onFile) {
  const x = o.exempt, act = `<form method="post" enctype="multipart/form-data" action="/admin/order/${o.ref}/exempt"`;
  const add = (label) => `${act} class="row noprint" style="margin-top:12px"><input type="hidden" name="do" value="file"><input type="file" name="cert" required accept="${CERT.accept}">${x ? '' : `<select name="reason" style="width:auto">${Object.entries(REASONS).map(([k, r]) => `<option value="${k}">${esc(r.label)}</option>`).join('')}</select>`}<button class="light">${label}</button></form>`;
  const days = Math.ceil((Date.parse(o.created) + 90 * 86400000 - Date.now()) / 86400000), left = days > 0 ? `New York gives you 90 days from the sale to have a good one: ${days} left.` : 'It’s past the 90 days New York gives you to have a good one.';
  if (!x) return `<details class="card noprint" id="exempt"><summary style="cursor:pointer;font-weight:600">Customer sent a tax exemption form after paying?</summary><p class="sub" style="margin-top:10px">Add it here to keep it with the order, then refund the tax in Stripe${o.tax ? `: ${money(o.tax)}` : ''}. ${left}</p>${add('Add the form')}</details>`;
  const r = REASONS[x.reason] || REASONS.other, inNY = !o.shipTo || !stateOf(o) || ['NY', 'NEW YORK'].includes(stateOf(o)), owed = o.tax ? 0 : (o.paid ? o.paid.amount : 0) * COUNTY;
  const say = { check: '<b style="color:#8a5a12">Look this over before you cut.</b>', ok: `<b style="color:#1f7a3d">You checked this form.</b>${x.onFile ? ' It was already on file.' : ''}`, bad: `<b style="color:#8a2b1d">This form isn’t right.</b> ${o.tax ? 'Sales tax was paid on this order, so nothing is owed.' : inNY ? `Get a corrected one, or bill the sales tax: about ${money(owed)} at Ulster County’s 8%. ${left}` : 'It shipped outside New York, so no New York tax was due.'}` }[x.status];
  return `<div class="card" id="exempt"${x.status === 'check' ? ' style="border:2px solid #e0a63a"' : ''}><h2 style="margin-top:0">Tax exempt</h2><p style="margin:0 0 10px">${say}</p>
    <dl class="kv"><dt>Name on form</dt><dd>${esc(x.name)}</dd><dt>Reason</dt><dd>${esc(r.label)}</dd><dt>Should be</dt><dd>${esc(r.form[0].toUpperCase() + r.form.slice(1))}</dd><dt>Form</dt><dd><a href="/admin/cert/${esc(x.file)}" target="_blank" rel="noopener"><b>Open ${esc(x.fileName)}</b></a></dd>${onFile ? '<dt>On file</dt><dd>Yes: their next orders with this email can skip the upload.</dd>' : ''}${o.tax && x.status !== 'bad' ? `<dt>Tax paid</dt><dd><b>${money(o.tax)}. Refund it in Stripe if you haven’t.</b></dd>` : ''}</dl>
    ${x.status === 'check' ? `<p class="muted" style="margin:12px 0 0">Check that every blank is filled in, it’s signed and dated, your business is named as the seller, and the reason fits what they bought. Forms from other states don’t count.</p>` : ''}
    <div class="row noprint" style="margin-top:12px">${x.status !== 'ok' ? `${act}><input type="hidden" name="do" value="ok"><button>Looks good</button></form>` : ''}${r.blanket && !onFile && x.status !== 'bad' ? `${act}><input type="hidden" name="do" value="keep"><button class="light">${x.status === 'ok' ? 'K' : 'Looks good, and k'}eep it on file (“blanket” box is marked)</button></form>` : ''}${onFile ? `${act}><input type="hidden" name="do" value="drop"><button class="light">Take it off file</button></form>` : ''}${x.status !== 'bad' ? `${act}><input type="hidden" name="do" value="bad"><button class="light" style="color:#8a2b1d;border-color:#e3b9b2">Not right</button></form>` : ''}</div>
    ${x.status === 'ok' ? '' : `<details class="noprint" style="margin-top:12px"${x.status === 'bad' ? ' open' : ''}><summary style="cursor:pointer">Add a corrected form</summary>${add('Replace the form')}</details>`}</div>`;
}
export async function isOnFile(env, o) {
  const f = o.exempt && await env.FILES.get(await fileKey(o.exempt.email));
  return !!f && (await f.json()).file === o.exempt.file;
}
// The words for the ready-written email about a form that isn't right.
export const fixWords = (o) => `Your order was placed as tax exempt, but there’s a problem with the exemption form you sent:\n\n(describe the problem)\n\nPlease reply with a corrected form. It should be ${(REASONS[o.exempt.reason] || REASONS.other).form}, filled in completely, signed, and dated, with this as the seller:\n${SELLER}\n\nIf you’d rather pay the sales tax, let us know and we’ll send a payment link.`;
// Changes the order (the caller saves it) and returns what to tell the shop.
export async function exemptPost(request, env, o) {
  const form = await request.formData(), what = String(form.get('do') || ''), at = new Date().toISOString(), log = (text) => o.log.push({ at, text });
  if (what === 'file') {
    const f = form.get('cert');
    if (!f || typeof f === 'string') return 'Pick a file first.';
    const up = await store(env, await f.arrayBuffer(), f.name);
    if (up.error) return up.error;
    const c = (o.paid && o.paid.customer) || {}, was = o.exempt, reason = String(form.get('reason') || '');
    if (was && await isOnFile(env, o)) await env.FILES.delete(await fileKey(was.email));
    o.exempt = { ...(was || { reason: Object.hasOwn(REASONS, reason) ? reason : 'other', name: c.name || '', email: cleanEmail(c.email) }), file: up.id, fileName: up.name, at, status: 'check', ...(was ? { past: [...(was.past || []), was.file] } : {}) };
    delete o.exempt.onFile;
    log(`Tax exemption form ${was ? 'replaced' : 'added'}: ${up.name}`);
    return 'Form added. Look it over below.';
  }
  const x = o.exempt;
  if (!x) return 'This order has no tax exemption form.';
  if (what === 'ok' || what === 'keep') {
    if (x.status !== 'ok') log('Tax exemption form checked: looks good');
    x.status = 'ok';
    if (what === 'ok') return 'Tax form marked as good.';
    if (!x.email) return 'Marked as good, but there’s no email address to keep it on file under.';
    await env.FILES.put(await fileKey(x.email), JSON.stringify({ reason: x.reason, name: x.name, file: x.file, fileName: x.fileName, ref: o.ref, at }));
    log('Tax exemption form kept on file for next orders');
    return 'Tax form marked as good and kept on file.';
  }
  if (what === 'bad' || what === 'drop') {
    if (await isOnFile(env, o)) { await env.FILES.delete(await fileKey(x.email)); log('Tax exemption form taken off file'); }
    if (what === 'drop') return 'Taken off file. Their next order will need a form.';
    x.status = 'bad'; log('Tax exemption form isn’t right');
    return 'Marked as not right. There’s a ready-written email under “Email the customer.”';
  }
  return 'Nothing changed.';
}
