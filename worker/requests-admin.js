// The shop's pages for project requests (worker/requests.js has the storage and the email).
//   /admin/requests                     every open request (?all=1 for closed ones and possible spam too)
//   /admin/request/<ref>                one request: answers, files, status, notes, delete
//   /admin/request/<ref>/file/<id>      one of its files (?show=1 for a picture on the page)
import { sourceDetail } from './source.js';
import { FIELDS, shownValue, sizeText, isPicture, getRequest, saveRequest, listRequests, listFiles, deleteRequest, sendFile, startLink } from './requests.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const REQUEST_STATUS = { new: 'New', replied: 'Replied', quoted: 'Quoted', won: 'Job won', closed: 'Closed', spam: 'Possible spam' };
const COLOR = { new: 's-new', replied: 's-hold', quoted: 's-hold', won: 's-cut', closed: 's-done', spam: 's-cancelled' };
const OPEN = ['new', 'replied', 'quoted'];
const pill = (s) => `<span class="pill ${COLOR[s] || ''}">${esc(REQUEST_STATUS[s] || s)}</span>`;
const when = (iso) => new Date(iso).toLocaleString('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });

async function listPage(env, all) {
  const every = await listRequests(env), rows = every.filter((r) => all || OPEN.includes(r.status)), spam = every.filter((r) => r.status === 'spam').length;
  const used = (await listFiles(env)).reduce((n, o) => n + o.size, 0);
  return `<style>.rq{display:grid;gap:10px}.rq a.card{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:4px 14px;margin:0;color:inherit;text-decoration:none}.rq a.card:hover{border-color:#1d4fd0}.rq .about{grid-column:1/-1;color:#545c63;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}</style>
    <h1>${all ? 'All requests' : 'Open requests'}</h1><p class="sub">${rows.length} request${rows.length === 1 ? '' : 's'} from the contact page. Newest first. ${all ? '<a href="/admin/requests">Show open ones only</a>' : '<a href="/admin/requests?all=1">Show all</a>'}${!all && spam ? ` (${spam} possible spam, not emailed)` : ''}</p>
    <div class="rq">${rows.map((r) => `<a class="card" href="/admin/request/${r.ref}"><span><b>${esc(r.name)}</b>${r.company ? `, ${esc(r.company)}` : ''}</span><span>${pill(r.status)}</span>
      <span>${esc(r.project)}${r.files ? ` · ${r.files} file${r.files === 1 ? '' : 's'}` : ''}</span><span class="muted">${esc(when(r.created))}</span><span class="about">${esc(r.about)}</span></a>`).join('') || '<div class="card">No requests here yet.</div>'}</div>
    <p class="muted" style="margin-top:18px">Request files use ${sizeText(used)} of storage. The free amount is 10 GB, shared with orders. Delete old requests to free up space.</p>`;
}

function requestPage(r, msg) {
  const f = r.fields, first = f.first || f.name;
  const mail = `mailto:${encodeURIComponent(f.email)}?subject=${encodeURIComponent(`Your project request ${r.number}`)}&body=${encodeURIComponent(`Hi ${first},\n\nThanks for sending your project.\n\n\n\nMatt Rogers\nHudson Valley CNC\n845-384-2994`)}`;
  const link = (x) => `/admin/request/${r.ref}/file/${x.id}`;
  return `<style>.fl{display:grid;gap:10px;list-style:none;margin:0;padding:0}.fl li{display:flex;gap:12px;align-items:center;flex-wrap:wrap}.fl span{flex:1;min-width:160px;overflow-wrap:anywhere}.fl img{width:120px;height:90px;object-fit:cover;border-radius:8px;background:#eceeea}.desc{white-space:pre-wrap;overflow-wrap:anywhere;margin:0}.kv dd{overflow-wrap:anywhere}</style>
    ${msg ? `<div class="card" style="background:#e3f5e8;border-color:#bfe3c9">${esc(msg)}</div>` : ''}
    <h1>${esc(f.name)}</h1><p class="sub">${esc(r.number)} · ${esc(when(r.created))} · ${pill(r.status)}</p>
    ${r.unchecked ? '<div class="card" style="background:#fff7e0;border-color:#f0dca8">This one didn’t pass the bot check, so it may be spam. Some real customers’ browsers block the check.</div>' : ''}
    <div class="row noprint" style="margin-bottom:16px"><a class="btn" href="${startLink(r)}" target="_blank" rel="noopener">Start job in Claude</a><a class="btn light" href="${esc(mail)}">Email ${esc(first)}</a>${f.phone ? `<a class="btn light" href="tel:${esc(f.phone.replace(/[^\d+]/g, ''))}">Call</a>` : ''}${r.files.some((x) => /\.(dxf|svg)$/i.test(x.name)) ? `<a class="btn light" href="/admin?request=${r.ref}#add-job">Add its drawings to the weekly batch</a>` : ''}<button class="light" onclick="print()">Print</button></div>
    <div class="card"><h2 style="margin-top:0">Project</h2><p class="desc">${esc(f.description)}</p></div>
    <div class="card"><h2 style="margin-top:0">Details</h2><dl class="kv">${FIELDS.filter(([k]) => k !== 'description' && f[k]).map(([k, label]) => `<dt>${esc(label)}</dt><dd>${esc(shownValue(k, f))}</dd>`).join('')}${r.thanked ? `<dt>We got it email</dt><dd>${r.thanked.state === 'sent' ? `Sent ${esc(when(r.thanked.at))}` : r.thanked.state === 'capped' ? 'Not sent: too many today' : `<b style="color:#8a2b1d">Could not be sent</b> (${esc(r.thanked.error || '')})`}</dd>` : ''}<dt>Came from</dt><dd>${esc(sourceDetail(r.source))}</dd></dl></div>
    <div class="card"><h2 style="margin-top:0">Files</h2>${r.files.length ? `<ul class="fl">${r.files.map((x) => `<li>${isPicture(x.name) ? `<a href="${link(x)}?show=1"><img src="${link(x)}?show=1" alt="" loading="lazy"></a>` : ''}<span><b>${esc(x.name)}</b><br><span class="muted">${sizeText(x.size)}</span></span><a class="btn light" href="${link(x)}">Download</a></li>`).join('')}</ul>` : '<p class="muted" style="margin:0">No files.</p>'}</div>
    <form method="post" class="card"><h2 style="margin-top:0">Update</h2><div class="grid"><label>Status<select name="status">${Object.entries(REQUEST_STATUS).map(([k, v]) => `<option value="${k}"${k === r.status ? ' selected' : ''}>${v}</option>`).join('')}</select></label>
      <label style="grid-column:1/-1">Shop notes (only you see these)<textarea name="shopnote">${esc(r.shopnote || '')}</textarea></label></div><div class="row" style="margin-top:12px"><button>Save</button></div></form>
    <form method="post" class="noprint" onsubmit="return confirm('Delete this request and its ${r.files.length} file${r.files.length === 1 ? '' : 's'}? This can’t be undone.')"><input type="hidden" name="delete" value="1"><button class="light" style="color:#8a2b1d;border-color:#e3b9b2">Delete request</button></form>`;
}

// Answers { html }, { to } for a redirect, a Response for a file, or null when it's not a request page.
export async function requestsAdmin(request, env, url, p) {
  if (p === '/admin/requests') return { title: 'Requests', html: await listPage(env, url.searchParams.has('all')) + (url.searchParams.has('deleted') ? '<p class="muted">Request deleted.</p>' : '') };
  const m = p.match(/^\/admin\/request\/([a-f0-9-]{36})(?:\/file\/([a-f0-9-]{36}))?$/);
  if (!m) return null;
  if (m[2]) return sendFile(env, m[1], m[2], url.searchParams.has('show'));
  const r = await getRequest(env, m[1]);
  if (!r) return { title: 'Not found', html: '<div class="card">No request with that number.</div>', status: 404 };
  if (request.method === 'POST') {
    const form = await request.formData();
    if (form.get('delete')) { await deleteRequest(env, r.ref); return { to: '/admin/requests?deleted=1' }; }
    const status = String(form.get('status') || '');
    if (REQUEST_STATUS[status]) r.status = status;
    r.shopnote = String(form.get('shopnote') || '').slice(0, 5000);
    await saveRequest(env, r);
    return { to: `/admin/request/${r.ref}?saved=1` };
  }
  return { title: r.number, html: requestPage(r, url.searchParams.has('saved') ? 'Saved.' : '') };
}
