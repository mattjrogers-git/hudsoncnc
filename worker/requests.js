// Project requests from the form on the contact page (Matt, 2026-12-23: replaces the Jotform "Request a Quote" form,
// same questions). The page's script is request.js.
//
//   GET  /api/request                    limits, and the Turnstile site key when there is one
//   POST /api/request/upload             start a file: { ref, name, size } -> { token, part }
//   PUT  /api/request/upload?n=1         one piece of it (x-upload: token) -> { etag }
//   POST /api/request/upload/done        put the pieces together: { token, etags }
//   POST /api/request                    send the request: saved first, then emailed
//   GET  /api/request/file/<ref>/<id>    a signed download link, for the email
//
// R2 keys:
//   requests/all/<ref>.json      the request; a summary for the list is kept in its custom metadata
//   requests/files/<ref>/<id>    its files, as sent. <ref> is made by the page, so files can go up while the form is filled in
//   requests/unsent/<ref>        exists until the email has gone out; a timer retries every 10 minutes (wrangler.jsonc, triggers)
//   requests/thanks/<YYYY-MM-DD>/<hash of the address>-<ref>   one per confirmation sent, for the daily caps; gone after 90 days
//
// Nobody is turned away by the spam checks. A request without a passed Turnstile check is emailed with "may be spam" in the
// subject. Only one that fills in the hidden field, or is sent within 3 seconds, is saved without an email.
import { EmailMessage } from 'cloudflare:email';
import { mime, MAX_ATTACH } from './mail.js';
import { cleanSource, sourceName, sourceDetail } from './source.js';
import { letter } from './customer-mail.js';

const MB = 1024 * 1024;
export const LIMITS = { file: 200 * MB, files: 20, total: 500 * MB, part: 10 * MB };
const TYPES = ['dxf', 'dwg', 'svg', 'ai', 'pdf', 'eps', 'stl', 'obj', '3mf', 'step', 'stp', 'iges', 'igs', '3dm', 'skp', 'f3d', 'f3z', 'sldprt', 'sldasm', 'ipt', 'iam', 'crv', 'crv3d', 'lbrn', 'lbrn2', 'cdr', 'psd',
  'jpg', 'jpeg', 'png', 'heic', 'heif', 'webp', 'gif', 'tif', 'tiff', 'bmp', 'mp4', 'mov', 'zip', 'doc', 'docx', 'xls', 'xlsx', 'csv', 'txt', 'rtf', 'pages', 'numbers'];
export const PROJECTS = ['Wall / 3D panels', 'Acoustic panels', 'Flexible panels', 'Decorative screens', 'Signage / 3D letters', 'Architectural details', 'Contractor / construction', 'Artist / art fabrication', 'Displays / fixtures', 'Production run', 'Other'];
// [key, label, longest answer]
export const FIELDS = [['name', 'Name', 120], ['email', 'Email', 200], ['phone', 'Phone', 40], ['company', 'Company', 160], ['project', 'Project type', 60], ['design', 'Catalog design code', 40], ['material', 'Material', 300],
  ['quantity', 'Quantity', 200], ['size', 'Approximate size', 300], ['needed', 'Needed by', 40], ['description', 'Project description', 10000], ['heard', 'How they heard about us', 300]];

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
const isId = (s) => typeof s === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(s);
const reqKey = (ref) => `requests/all/${ref}.json`, fileKey = (ref, id) => `requests/files/${ref}/${id}`, unsentKey = (ref) => `requests/unsent/${ref}`;
export const sizeText = (n) => (n >= MB ? `${(n / MB).toFixed(n >= 10 * MB ? 0 : 1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
// Names are kept readable but plain (they go in headers), and a long one is shortened before its extension.
const extOf = (name) => (/\.([a-z0-9]{1,7})$/i.exec(name) || ['', ''])[1].toLowerCase();
function plainName(given) {
  const s = String(given || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^\w.() -]+/g, '_').trim(), ext = extOf(s);
  return `${(ext ? s.slice(0, -ext.length - 1) : s).slice(0, 90) || 'file'}${ext ? `.${ext}` : ''}`;
}

// ---------- signing ----------
async function sign(env, msg) {
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(env.FILE_LINK_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return [...new Uint8Array(await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(msg)))].map((b) => b.toString(16).padStart(2, '0')).join('');
}
function same(a, b) { if (a.length !== b.length) return false; let r = 0; for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i); return r === 0; }
const seal = async (env, data) => { const p = btoa(JSON.stringify(data)); return `${p}.${await sign(env, `request-upload.${p}`)}`; };
async function unseal(env, token) {
  const [p, sig] = String(token || '').split('.');
  if (!p || !sig || !same(sig, await sign(env, `request-upload.${p}`))) return null;
  const t = JSON.parse(atob(p));
  return t.x > Date.now() ? t : null;
}
async function fileLink(env, site, ref, id) {
  const exp = Math.floor(Date.now() / 1000) + 90 * 86400;
  return `${site}/api/request/file/${ref}/${id}?exp=${exp}&sig=${await sign(env, `request-file.${ref}.${id}.${exp}`)}`;
}

// ---------- the public routes ----------
export async function requestApi(request, env, ctx, url, site) {
  const p = url.pathname, m = request.method;
  // Pull request previews have no storage or email. This lets the form be tried there: everything is thrown away.
  if (env.REQUEST_PRACTICE === 'on') return practice(request, url);
  if (p === '/api/request' && m === 'GET') return json({ ...LIMITS, types: TYPES, check: (env.TURNSTILE_SECRET && env.TURNSTILE_SITE_KEY) || '' });
  if (!env.FILES || !env.FILE_LINK_SECRET) return json({ error: 'not_configured' }, 503);
  if (p === '/api/request/upload' && m === 'POST') return startFile(await body(request), env);
  if (p === '/api/request/upload' && m === 'PUT') return putPart(request, env, url);
  if (p === '/api/request/upload/done' && m === 'POST') return finishFile(await body(request), env);
  if (p === '/api/request' && m === 'POST') return send(request, await body(request), env, ctx, site);
  const f = p.match(/^\/api\/request\/file\/([a-f0-9-]{36})\/([a-f0-9-]{36})$/);
  if (f && m === 'GET') {
    const exp = +url.searchParams.get('exp');
    if (!(exp > Date.now() / 1000) || !same(url.searchParams.get('sig') || '', await sign(env, `request-file.${f[1]}.${f[2]}.${exp}`))) return new Response('This link has expired. Open the request in the shop admin to get the file.', { status: 403 });
    return sendFile(env, f[1], f[2]);
  }
  return json({ error: 'Not found.' }, 404);
}
async function body(request) {
  if (+request.headers.get('content-length') > 200000) return {};
  try { const b = await request.json(); return b && typeof b === 'object' ? b : {}; } catch { return {}; }
}

function checkFile(b) {
  const name = plainName(b.name), size = b.size;
  if (!TYPES.includes(extOf(name))) return { error: 'We can’t take that kind of file. Put it in a ZIP, or save it as a PDF.' };
  if (!Number.isInteger(size) || size < 1) return { error: 'That file is empty.' };
  if (size > LIMITS.file) return { error: `That file is over ${sizeText(LIMITS.file)}. Send us a link to it in the description instead.` };
  return { name, size };
}
async function startFile(b, env) {
  if (!isId(b.ref)) return json({ error: 'Reload the page and try again.' }, 400);
  const f = checkFile(b);
  if (f.error) return json(f, 400);
  const id = crypto.randomUUID();
  const up = await env.FILES.createMultipartUpload(fileKey(b.ref, id), { httpMetadata: { contentType: 'application/octet-stream' }, customMetadata: { name: f.name } });
  return json({ token: await seal(env, { r: b.ref, i: id, u: up.uploadId, n: f.name, s: f.size, x: Date.now() + 24 * 3600000 }), part: LIMITS.part });
}
const partsOf = (size) => Math.ceil(size / LIMITS.part);
async function putPart(request, env, url) {
  const t = await unseal(env, request.headers.get('x-upload')), n = +url.searchParams.get('n');
  if (!t) return json({ error: 'expired' }, 403);
  const parts = partsOf(t.s), want = n === parts ? t.s - (parts - 1) * LIMITS.part : LIMITS.part;
  if (!Number.isInteger(n) || n < 1 || n > parts || +request.headers.get('content-length') !== want || !request.body) return json({ error: 'bad piece' }, 400);
  const part = await env.FILES.resumeMultipartUpload(fileKey(t.r, t.i), t.u).uploadPart(n, request.body);
  return json({ etag: part.etag });
}
async function finishFile(b, env) {
  const t = await unseal(env, b.token);
  if (!t) return json({ error: 'expired' }, 403);
  const etags = Array.isArray(b.etags) ? b.etags.map(String) : [];
  if (etags.length !== partsOf(t.s)) return json({ error: 'missing pieces' }, 400);
  const key = fileKey(t.r, t.i);
  try { await env.FILES.resumeMultipartUpload(key, t.u).complete(etags.map((etag, i) => ({ partNumber: i + 1, etag }))); }
  catch (e) { if (!(await env.FILES.head(key))) throw e; }   // asked twice: it's already together
  return json({ ok: true });
}

const clean = (v, max, lines) => { const s = String(v ?? '').replace(/\r\n?/g, '\n').replace(lines ? /[\u0000-\u0009\u000b-\u001f\u007f]/g : /[\u0000-\u001f\u007f]+/g, ' ').trim(); return s.slice(0, max); };
export const isEmail = (s) => /^[^\s@<>()[\]\\,;:"]+@[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(s) && !/[^\x21-\x7e]/.test(s);
export function readFields(b) {
  const f = {}, errors = {};
  for (const [k, , max] of FIELDS) f[k] = clean(b[k], max, k === 'description');
  f.first = clean(b.first, 60); f.last = clean(b.last, 60);
  f.name = `${f.first} ${f.last}`.trim();
  if (!f.first) errors.first = 'Enter your first name.';
  if (!f.last) errors.last = 'Enter your last name.';
  if (!isEmail(f.email)) errors.email = f.email ? 'Check this email address.' : 'Enter your email so we can reply.';
  if (!PROJECTS.includes(f.project)) errors.project = 'Pick the closest project type.';
  if (!f.description) errors.description = 'Tell us a little about the project.';
  if (f.needed && !/^\d{4}-\d{2}-\d{2}$/.test(f.needed)) f.needed = '';
  return { fields: f, errors };
}

async function send(request, b, env, ctx, site) {
  if (!isId(b.ref)) return json({ error: 'Reload the page and try again.' }, 400);
  // Sent twice (a double tap, or a retry after a lost answer): the first one counts.
  const prior = await env.FILES.head(reqKey(b.ref));
  if (prior) return json({ ok: true, number: (prior.customMetadata && prior.customMetadata.number) || '' });
  const { fields, errors } = readFields(b);
  if (Object.keys(errors).length) return json({ error: 'fields', errors }, 400);
  const tokens = Array.isArray(b.files) ? b.files : [], files = [];
  if (tokens.length > LIMITS.files) return json({ error: `Up to ${LIMITS.files} files, please. Put the rest in a ZIP.` }, 400);
  for (const token of tokens) {
    const t = await unseal(env, token), o = t && t.r === b.ref ? await env.FILES.head(fileKey(t.r, t.i)) : null;
    if (!o || o.size !== t.s) return json({ error: 'One of your files didn’t finish uploading. Remove it and add it again.' }, 400);
    if (!files.some((f) => f.id === t.i)) files.push({ id: t.i, name: t.n, size: t.s });
  }
  if (files.reduce((n, f) => n + f.size, 0) > LIMITS.total) return json({ error: `Up to ${sizeText(LIMITS.total)} of files in one request, please.` }, 400);
  const now = new Date(), day = now.toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
  const bot = !!b.leave_blank || !(+b.took >= 3000);
  const r = { schema: 'hvcnc-request/1', ref: b.ref, number: `RQ-${day.slice(2).replace(/-/g, '')}-${b.ref.slice(0, 4).toUpperCase()}`, created: now.toISOString(), status: bot ? 'spam' : 'new',
    fields, files, source: cleanSource(b.source), unchecked: !(await human(request, b.check, env)), log: [] };
  if (!bot) await env.FILES.put(unsentKey(r.ref), r.created);
  await saveRequest(env, r);
  // The customer is told "sent" as soon as it's saved. The email follows, and the timer sends it if this doesn't finish.
  if (!bot) ctx.waitUntil(emailRequest(env, r, site, true).catch((e) => console.log('request email', r.ref, e && e.message)).then(() => confirmRequest(env, r)));
  return json({ ok: true, number: r.number });
}

// Cloudflare Turnstile. Without its keys there is no check. If Turnstile itself can't be reached, the request counts as checked.
async function human(request, token, env) {
  if (!env.TURNSTILE_SECRET || !env.TURNSTILE_SITE_KEY) return true;
  if (!token) return false;
  try {
    const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ secret: env.TURNSTILE_SECRET, response: String(token).slice(0, 2048), remoteip: request.headers.get('cf-connecting-ip') || undefined }) });
    return res.ok ? !!(await res.json()).success : true;
  } catch { return true; }
}

// ---------- the email ----------
// Opens a new Claude chat with the start-job words filled in (Matt, 2026-12-23). Only the number goes in it, never anything
// the customer typed, because the chat reads it as Matt's own words.
export const startLink = (r) => `https://claude.ai/new?q=${encodeURIComponent(`start job: ${r.number}`)}`;
export const niceDay = (d) => (d ? new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) : '');
export const shownValue = (k, f) => (k === 'needed' ? niceDay(f.needed) : f[k]);
async function emailRequest(env, r, site, attach) {
  if (!env.MAILER || !env.ORDER_TO || !env.ORDER_FROM) return;
  const f = r.fields, attached = [];
  let room = attach ? MAX_ATTACH : 0;
  for (const x of r.files.slice().sort((a, b) => a.size - b.size)) {   // smallest first, so as many as possible are attached
    if (x.size > room) continue;
    const o = await env.FILES.get(fileKey(r.ref, x.id));
    if (o) { attached.push({ id: x.id, name: x.name, type: 'application/octet-stream', data: await o.arrayBuffer() }); room -= x.size; }
  }
  const files = [];
  for (const x of r.files) files.push(`- ${x.name} (${sizeText(x.size)}${attached.some((a) => a.id === x.id) ? ', attached' : ', too big to attach'})\n  ${await fileLink(env, site, r.ref, x.id)}`);
  const text = [
    `New project request ${r.number}`, `Request page: ${site}/admin/request/${r.ref}`, `Start the job in Claude: ${startLink(r)}`, 'Reply to this email to answer the customer.',
    r.unchecked ? '\nCHECK: this one didn’t pass the bot check, so it may be spam. Some real customers’ browsers block the check.' : null, '',
    ...FIELDS.filter(([k]) => k !== 'description' && f[k]).map(([k, label]) => `${label}: ${shownValue(k, f)}`), `Came from: ${sourceDetail(r.source)}`, '',
    'Project description:', f.description, '',
    files.length ? `Files (links work for 90 days; the request page always has them):\n${files.join('\n')}` : 'No files.',
  ].filter((x) => x !== null).join('\n');
  const mail = mime(env.ORDER_FROM, env.ORDER_TO, `${r.unchecked ? '[May be spam] ' : ''}Project request ${r.number}: ${f.name}, ${f.project}`, text, attached, f.email, 'Hudson Valley CNC website');
  try { await env.MAILER.send(new EmailMessage(env.ORDER_FROM, env.ORDER_TO, mail)); }
  catch (e) { if (attached.length) return emailRequest(env, r, site, false); throw e; }
  await env.FILES.delete(unsentKey(r.ref));
}
// "We got your project request", to the customer (Matt, 2026-12-27). The form takes any address, so like the quote email it carries
// nothing the sender typed except a first name that's only letters, and it's capped: CAP.address a day to one address, CAP.day in
// all. Not sent when the bot check failed. What happened is kept on the request (thanked) and shown on its admin page.
const CAP = { address: 3, day: 80 };
export function confirmation(r) {
  const first = String(r.fields.first || '').trim(), hi = /^\p{L}[\p{L}\p{M}'’ -]{0,24}$/u.test(first) ? first : '', n = r.files.length;
  return { subject: `We got your project request, ${r.number}`, ...letter({ head: 'We got your project request', hi,
    intro: [`We got your project request${n ? ` and your ${n === 1 ? 'file' : `${n} files`}` : ''}. We usually reply within 24 hours.`, 'If anything changes, reply here or call 845-384-2994.'],
    facts: [['Request number', r.number]], foot: 'Matt, Hudson Valley CNC', end: 'You got this because someone typed this address on our request form. If it wasn’t you, you can ignore it.' }) };
}
async function confirmRequest(env, r) {
  if (!env.CUSTOMER_MAILER || !env.ORDER_FROM || r.unchecked) return;
  let state = 'sent', error = '';
  try {
    const day = new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
    const who = [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(r.fields.email.toLowerCase())))].slice(0, 12).map((b) => b.toString(16).padStart(2, '0')).join('');
    const today = (await env.FILES.list({ prefix: `requests/thanks/${day}/`, limit: 1000 })).objects;
    if (today.length >= CAP.day || today.filter((x) => x.key.startsWith(`requests/thanks/${day}/${who}-`)).length >= CAP.address) state = 'capped';
    else {
      await env.FILES.put(`requests/thanks/${day}/${who}-${r.ref}`, '');
      await env.CUSTOMER_MAILER.send({ from: { email: env.ORDER_FROM, name: 'Hudson Valley CNC' }, to: r.fields.email, replyTo: env.ORDER_TO, ...confirmation(r) });
    }
  } catch (e) { state = 'failed'; error = `${(e && e.code) || ''} ${(e && e.message) || e}`.trim().slice(0, 200); console.log('request confirmation', r.ref, error); }
  try { const now = await getRequest(env, r.ref); if (now) await saveRequest(env, { ...now, thanked: { state, at: new Date().toISOString(), ...(error ? { error } : {}) } }); } catch (e) { console.log('request confirmation', r.ref, e && e.message); }
}
// Every 10 minutes: requests whose email hasn't gone out go again, with links instead of attachments.
export async function retryEmails(env, now = Date.now()) {
  if (!env.FILES || !env.FILE_LINK_SECRET) return;
  const page = await env.FILES.list({ prefix: 'requests/unsent/', limit: 10 });
  for (const o of page.objects) {
    if (now - +new Date(o.uploaded) < 3 * 60000) continue;
    const r = await getRequest(env, o.key.slice('requests/unsent/'.length));
    if (r) await emailRequest(env, r, (env.SITE_URL || '').replace(/\/$/, ''), false).catch((e) => console.log('request email retry', r.ref, e && e.message));
    else await env.FILES.delete(o.key);
  }
}

// ---------- storage, for the admin pages (worker/requests-admin.js) ----------
export async function getRequest(env, ref) {
  if (!isId(ref)) return null;
  const o = await env.FILES.get(reqKey(ref));
  return o ? o.json() : null;
}
export async function saveRequest(env, r) {
  const e = (s, n) => encodeURIComponent(s.slice(0, n));
  await env.FILES.put(reqKey(r.ref), JSON.stringify(r), { httpMetadata: { contentType: 'application/json' },
    customMetadata: { number: r.number, created: r.created, status: r.status, name: e(r.fields.name, 60), company: e(r.fields.company, 60), project: e(r.fields.project, 60), about: e(r.fields.description.replace(/\s+/g, ' '), 100), files: String(r.files.length), from: e(sourceName(r.source), 60), unchecked: r.unchecked ? '1' : '' } });
}
export async function listRequests(env) {
  const out = [];
  let cursor;
  do {
    const page = await env.FILES.list({ prefix: 'requests/all/', cursor, limit: 1000, include: ['customMetadata'] });
    for (const o of page.objects) { const m = o.customMetadata || {}, d = (k) => decodeURIComponent(m[k] || ''); out.push({ ...m, ref: o.key.slice('requests/all/'.length, -5), name: d('name'), company: d('company'), project: d('project'), about: d('about'), from: d('from'), files: +m.files || 0 }); }
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return out.sort((a, b) => (b.created || '').localeCompare(a.created || ''));
}
export async function listFiles(env, prefix = 'requests/files/') {
  const out = [];
  let cursor;
  do {
    const page = await env.FILES.list({ prefix, cursor, limit: 1000 });
    out.push(...page.objects);
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return out;
}
export async function deleteRequest(env, ref) {
  const keys = (await listFiles(env, `requests/files/${ref}/`)).map((o) => o.key);
  if (keys.length) await env.FILES.delete(keys);
  await env.FILES.delete([unsentKey(ref), reqKey(ref)]);
}
// Pictures can be shown in the admin; everything else, SVG included, only downloads.
const PICTURES = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif' };
export const isPicture = (name) => !!PICTURES[extOf(name)];
export async function sendFile(env, ref, id, show = false) {
  const o = await env.FILES.get(fileKey(ref, id));
  if (!o) return new Response('This file is gone.', { status: 404 });
  const name = (o.customMetadata && o.customMetadata.name) || 'file', type = show && PICTURES[extOf(name)];
  return new Response(o.body, { headers: { 'content-type': type || 'application/octet-stream', 'content-length': String(o.size), 'content-disposition': `${type ? 'inline' : 'attachment'}; filename="${name}"`, 'x-content-type-options': 'nosniff', 'cache-control': 'private, no-store' } });
}

async function practice(request, url) {
  const p = url.pathname, m = request.method;
  if (p === '/api/request' && m === 'GET') return json({ ...LIMITS, types: TYPES, check: '' });
  if (p === '/api/request/upload' && m === 'PUT') { if (request.body) await request.body.pipeTo(new WritableStream()); return json({ etag: 'practice' }); }
  const b = await body(request);
  if (p === '/api/request/upload') { const f = checkFile(b); return f.error ? json(f, 400) : json({ token: 'practice', part: LIMITS.part }); }
  if (p === '/api/request/upload/done') return json({ ok: true });
  if (p !== '/api/request') return json({ error: 'Not found.' }, 404);
  const { errors } = readFields(b);
  return Object.keys(errors).length ? json({ error: 'fields', errors }, 400) : json({ ok: true, number: 'RQ-PRACTICE', practice: true });
}
