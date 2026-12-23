// Checks the project request form's server (worker/requests.js) on a local copy: npx wrangler dev, then
//   node tools/test-requests.mjs http://localhost:8787 <ADMIN_PASSWORD from .dev.vars>
// It saves test requests and "sends" email, so it refuses to run against hudsoncnc.com.
import { createHash, randomBytes, randomUUID } from 'node:crypto';
const base = (process.argv[2] || 'http://localhost:8787').replace(/\/$/, ''), password = process.argv[3] || 'local-test';
if (!/\/\/(localhost|127\.0\.0\.1)/.test(base)) { console.log('Only for a local copy.'); process.exit(1); }
let bad = 0;
const check = (ok, what, more = '') => { if (!ok) bad++; console.log(ok ? 'ok  ' : 'FAIL', what, ok ? '' : more); };
const post = async (path, body) => { const r = await fetch(base + path, { method: 'POST', body: JSON.stringify(body) }); return { status: r.status, ...(await r.json()) }; };
const sha = (b) => createHash('sha256').update(b).digest('hex');
async function put(ref, name, data, { skipDone } = {}) {
  const s = await post('/api/request/upload', { ref, name, size: data.length });
  if (!s.token) return s;
  const etags = [];
  for (let i = 0; i * s.part < data.length; i++) { const r = await fetch(`${base}/api/request/upload?n=${i + 1}`, { method: 'PUT', headers: { 'x-upload': s.token }, body: data.subarray(i * s.part, (i + 1) * s.part) }); etags.push((await r.json()).etag); }
  if (!skipDone) { const d = await post('/api/request/upload/done', { token: s.token, etags }); check(d.ok, `${name} goes together`, JSON.stringify(d)); }
  return { token: s.token, etags };
}
const good = (ref, more = {}) => ({ ref, took: 60000, first: 'Test', last: 'Pérson', email: 'test@example.com', phone: '845 555 0100', project: 'Other', description: 'Line one\n<script>alert(1)</script>', needed: '2027-02-03', ...more });

const ref = randomUUID(), small = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>1</script></svg>'), big = randomBytes(23 * 1048576);
const a = await put(ref, 'a "quoted"\r\nnamé.svg', small), b = await put(ref, 'big.zip', big);
check((await post('/api/request/upload/done', { token: b.token, etags: b.etags })).ok, 'finishing twice is fine');
check((await post('/api/request/upload', { ref, name: 'x.exe', size: 5 })).status === 400, 'a program is refused');
check((await post('/api/request/upload', { ref, name: 'x.pdf', size: 201 * 1048576 })).status === 400, 'over 200 MB is refused');
check((await post('/api/request/upload', { ref, name: 'x.pdf', size: 0 })).status === 400, 'an empty file is refused');
check((await post('/api/request/upload', { ref: '../x', name: 'x.pdf', size: 5 })).status === 400, 'a made-up form id is refused');
const s = await post('/api/request/upload', { ref, name: 'x.pdf', size: 5 });
check((await fetch(`${base}/api/request/upload?n=1`, { method: 'PUT', headers: { 'x-upload': s.token }, body: 'more than five' })).status === 400, 'more bytes than promised are refused');
check((await fetch(`${base}/api/request/upload?n=1`, { method: 'PUT', headers: { 'x-upload': s.token.replace(/.$/, (c) => (c === '0' ? '1' : '0')) }, body: 'five!' })).status === 403, 'a changed upload token is refused');
let r = await post('/api/request', { ref, took: 9999 });
check(r.status === 400 && Object.keys(r.errors).sort().join() === 'description,email,first,last,project', 'missing answers are named', JSON.stringify(r));
for (const email of ['a@b', 'a b@c.com', 'a@b.com\r\nBcc: x@y.com', 'a@b.com>,<x@y.com']) check((await post('/api/request', good(ref, { email }))).errors?.email, `email refused: ${JSON.stringify(email)}`);
check((await post('/api/request', good(ref, { files: [s.token] }))).status === 400, 'an unfinished file is caught');
check((await post('/api/request', good(randomUUID(), { files: [a.token] }))).status === 400, 'a file from another form is refused');
r = await post('/api/request', good(ref, { files: [a.token, b.token] }));
check(r.ok && /^RQ-\d{6}-[0-9A-F]{4}$/.test(r.number), 'a full request is saved', JSON.stringify(r));
const twice = await post('/api/request', good(ref, { description: 'second' }));
check(twice.ok && twice.number === r.number, 'sending twice gives the same request');
const spam = randomUUID(); check((await post('/api/request', good(spam, { leave_blank: 'http://x' }))).ok, 'a bot is told ok');

const admin = (path, o = {}) => fetch(base + path, { redirect: 'manual', ...o, headers: { cookie, ...(o.headers || {}) } });
let cookie = '';
check((await admin(`/admin/request/${ref}`)).status === 401, 'the admin page needs the password');
check((await fetch(`${base}/api/request/file/${ref}/${ref}?exp=9999999999&sig=00`)).status === 403, 'a file link needs its signature');
cookie = (await fetch(`${base}/admin/login`, { method: 'POST', redirect: 'manual', body: new URLSearchParams({ password }) })).headers.get('set-cookie').split(';')[0];
const page = await (await admin(`/admin/request/${ref}`)).text();
check(page.includes('Test Pérson') && page.includes('&lt;script&gt;alert') && !page.includes('<script>alert'), 'the request page shows the answers safely');
check(page.includes(`https://claude.ai/new?q=start%20job%3A%20${r.number}`), 'the page has the Start job link');
const links = [...page.matchAll(new RegExp(`class="btn light" href="(/admin/request/${ref}/file/[^"]+)"`, 'g'))].map((m) => m[1]);
const got = await Promise.all(links.map(async (l) => { const f = await admin(l); return { type: f.headers.get('content-type'), how: f.headers.get('content-disposition'), sha: sha(Buffer.from(await f.arrayBuffer())) }; }));
check(got.length === 2 && got[0].sha === sha(small) && got[1].sha === sha(big), 'both files come back exactly as sent');
const svg = await admin(`${links[0]}?show=1`); check(svg.headers.get('content-type') === 'application/octet-stream' && /^attachment/.test(svg.headers.get('content-disposition')), 'an SVG only ever downloads');
const openList = await (await admin('/admin/requests')).text(), allList = await (await admin('/admin/requests?all=1')).text();
check(openList.includes(ref) && !openList.includes(spam) && allList.includes(spam), 'possible spam is kept apart');
await admin(`/admin/request/${ref}`, { method: 'POST', body: new URLSearchParams({ status: 'closed', shopnote: 'called' }) });
check(!(await (await admin('/admin/requests')).text()).includes(ref) && (await (await admin(`/admin/request/${ref}`)).text()).includes('called'), 'status and notes are saved');
await admin(`/admin/request/${spam}`, { method: 'POST', body: new URLSearchParams({ delete: '1' }) });
check((await admin(`/admin/request/${spam}`)).status === 404, 'a request can be deleted');
console.log(bad ? `${bad} FAILED` : 'all passed'); process.exit(bad ? 1 : 0);
