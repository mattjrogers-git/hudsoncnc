// Jobs and parts the shop adds to the weekly batch itself (Matt, 2026-12-26), from "Add to the weekly batch" on the Open orders page:
// his own DXF and SVG files, or the drawings a customer attached to a project request.
//
// A job is saved like a paid order (R2 orders/paid/<ref>.json) with job: { name, request, requestNumber }, so the batch, the sheet stock,
// Mark all cut, recuts, and the 90-day cleanup treat its parts the same way. What's different:
//   - its lines have no price, and it's left out of the sales pages (worker/sales-admin.js, worker/priced.js)
//   - customers are emailed only when the job has an email address: In process, then Shipped or Ready for pickup. Order received and
//     "how did it turn out" only go out by hand, from its page.
//   - with no address it turns "Cut" after Mark all cut and stays on Open orders until it's closed
//
//   GET  /admin/job/requests         project requests with files, for the picker
//   POST /admin/job                  add a job, or parts to one: { ref, to, name, email, person, way, request, items } (shop/batch-job.js)
//   POST /admin/job/<ref>/close      Close on the Open orders page
//   POST /admin/job/<ref>/part       change a part's quantity, or take it out
import { MATERIALS, normalize, priceItem, describe, actualThickness, maxPocket, maxVcarve, maxSize, sizeText, SHOP } from '../shop/pricing.js';
import { parseDrawing, measure, splitParts, piecesOf, withCarve, UNIT_CHOICES } from '../shop/drawing.js';
import { preflight, checkShapes, UPLOAD_LIMITS } from './drawing-guard.js';
import { getRequest, listRequests, isEmail } from './requests.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ID = /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const line1 = (v, n) => String(v ?? '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, n);
export const MAX_PARTS = 25;   // drawings in one go, and in one job
export const isJob = (o) => !!(o && o.job);
export const jobEmail = (o) => String((o.paid && o.paid.customer && o.paid.customer.email) || '').trim();
// Whether the customer hears from the site by itself: every paid order, and a job with an address.
export const emailed = (o) => !isJob(o) || !!jobEmail(o);
// What to call the order's customer in the shop's lists.
export const whose = (o) => (isJob(o) ? o.job.name : (o.paid && o.paid.customer && o.paid.customer.name) || '');
export const JOB_STATUS = { new: 'Waiting to cut', hold: 'On hold', cut: 'Cut', ready: 'Ready for pickup', shipped: 'Shipped', done: 'Closed', cancelled: 'Cancelled' };

// ---------- the form ----------
const materials = () => Object.entries(MATERIALS).filter(([, m]) => !m.deleted && !m.sign).map(([key, m]) => ({ key, name: m.name, hidden: !!m.hidden, th: Object.entries(m.thicknesses).map(([k, t]) => {
  const real = actualThickness(key, k);
  return { key: k, label: t.label, hidden: !!t.hidden, laser: !!(t.laser || t.laserOnly), only: !!t.laserOnly, t: Math.round(real * 1000) / 1000, pocket: maxPocket(real), v: maxVcarve(real), size: sizeText(maxSize(m, t, 'router')) };
}) })).sort((a, b) => a.hidden - b.hidden);
export function jobForm(orders) {
  const jobs = orders.filter((o) => isJob(o) && ['new', 'hold'].includes(o.status)).map((o) => ({ ref: o.ref, name: o.job.name, number: o.number }));
  const data = JSON.stringify({ materials: materials(), jobs, max: MAX_PARTS, maxQty: SHOP.maxQty }).replace(/</g, '\\u003c');
  return `<section class="card jb" id="add-job"><script type="application/json" id="jb-data">${data}</script>
    <h2 style="margin:0">Add to the weekly batch</h2><p class="sub" style="margin:4px 0 12px">Your own jobs and parts. They nest on the same sheets as the paid orders.</p>
    <div class="jb-src"><label class="jb-drop" id="jb-drop"><input type="file" id="jb-files" accept=".dxf,.svg" multiple><b>Drop DXF or SVG files here</b><span>or choose files</span></label>
      <button type="button" class="light" id="jb-req-open">Use files from a project request</button></div>
    <div id="jb-req" class="jb-req" hidden></div>
    <p id="jb-bad" class="jb-err" role="alert" hidden></p>
    <form id="jb-form" hidden novalidate>
      <div id="jb-parts"></div>
      <div class="jb-job"><h3>Job</h3><div class="grid">
        ${jobs.length ? `<label>Add to<select id="jb-to"><option value="">A new job</option>${jobs.map((j) => `<option value="${esc(j.ref)}">${esc(j.name)} (${esc(j.number)})</option>`).join('')}</select></label>` : ''}
        <label class="jb-new">Job name<input type="text" id="jb-name" maxlength="80" autocomplete="off" placeholder="Shop jig, or the customer's name"></label>
        <label class="jb-new">Customer email (optional)<input type="text" inputmode="email" id="jb-email" maxlength="200" autocomplete="off" placeholder="Leave blank for no emails"><span id="jb-email-hint"></span></label>
        <label class="jb-new jb-cust" hidden>Customer name for emails<input type="text" id="jb-person" maxlength="80" autocomplete="off"></label>
        <label class="jb-new jb-cust" hidden>Getting it<select id="jb-way"><option value="pickup">Pickup</option><option value="ship">Shipping</option></select></label></div>
        <p class="muted jb-new jb-cust" hidden style="margin:10px 0 0">They’ll be emailed when their cut file is downloaded (In process), and when it’s shipped or ready for pickup.</p></div>
      <div class="row" style="margin-top:16px"><button id="jb-go">Add to the weekly batch</button><button type="button" class="light" id="jb-clear">Clear</button><span class="muted" id="jb-say" role="status"></span></div>
    </form>
    <script type="module" src="/shop/batch-job.js"></script></section><style>${CSS}</style>`;
}
const CSS = `.jb button,.jb select,.jb input{font-family:inherit}.jb select,.jb input{font-size:15px}.jb h3{margin:0 0 10px;font-size:16px}.jb-src{display:flex;gap:12px;align-items:stretch;flex-wrap:wrap}.jb-drop{flex:1 1 320px;display:flex;gap:8px;align-items:center;justify-content:center;flex-wrap:wrap;min-height:64px;padding:12px 16px;border:2px dashed #b5bbc0;border-radius:12px;background:#fafaf8;color:#0f1316;font-size:15px;cursor:pointer;text-align:center}
.jb-drop span{color:#1d4fd0;text-decoration:underline}.jb-drop input{position:absolute;opacity:0;width:1px;height:1px}.jb-drop.over,.jb-drop:hover{border-color:#1d4fd0;background:#f1f5ff}.jb-drop:focus-within{outline:3px solid #9db8ff;outline-offset:2px}.jb-src>button{flex:0 1 auto;border-radius:12px;padding:12px 18px;line-height:1.3}
.jb [hidden]{display:none!important}.jb-req{margin-top:12px;padding:14px;border:1px solid #e1e3df;border-radius:12px;background:#fafaf8;display:grid;gap:12px}.jb-req ul{list-style:none;margin:0;padding:0;display:grid;gap:8px}.jb-req li label{display:flex;gap:10px;align-items:baseline;color:#0f1316;font-size:15px;overflow-wrap:anywhere}.jb-req li.no label{color:#6b737a}
.jb-err{margin:12px 0 0;padding:10px 14px;border-radius:10px;background:#fdecea;border:1px solid #f5c6c0;color:#8a2b1d}.jb-warn{margin:10px 0 0;padding:10px 14px;border-radius:10px;background:#fff7e0;border:1px solid #f0dca8;font-size:14px}.jb-warn p{margin:0}.jb-warn p+p{margin-top:6px}
#jb-form{margin-top:16px}.jb-part{display:grid;grid-template-columns:240px minmax(0,1fr);gap:18px;padding:18px 0;border-top:1px solid #e1e3df}.jb-pic{display:flex;align-items:center;justify-content:center;min-height:120px;background:#fafaf8;border:1px solid #eceeea;border-radius:10px;padding:10px;align-self:start}.jb-pic svg{width:100%;height:auto;max-height:300px;overflow:visible}.jb-pic path{vector-effect:non-scaling-stroke;fill-rule:evenodd}.jb-pic .lit{stroke:#0f1316;stroke-width:3.5}
.jb-head{display:flex;gap:12px;justify-content:space-between;align-items:flex-start}.jb-head b{font-size:16px;overflow-wrap:anywhere}.jb-head button{padding:7px 12px;font-size:13px;flex:none}.jb-set{display:flex;flex-wrap:wrap;gap:12px;margin-top:12px}.jb-set label{flex:1 1 120px;align-content:start}.jb-set .mat{flex:3 1 220px}.jb-set .th{flex:2 1 210px}.jb-set .un{flex:1.5 1 170px}.jb-set .note{flex:1 1 100%}
.jb-ops{margin:14px 0 0;padding:0;list-style:none;border:1px solid #eceeea;border-radius:10px;max-height:280px;overflow:auto}.jb-ops li{display:grid;grid-template-columns:minmax(0,1fr) minmax(130px,170px) minmax(120px,160px);gap:10px;align-items:center;padding:8px 12px;border-bottom:1px solid #eceeea;font-size:14px}.jb-ops li:last-child{border:0}.jb-ops li:hover,.jb-ops li:focus-within{background:#f1f5ff}.jb-ops small{display:block;color:#6b737a;font-size:13px}.jb-ops select{padding:6px 8px;font-size:14px}
.jb-job label{align-content:start}.jb-job{padding:18px 0 0;border-top:1px solid #e1e3df}.jb input[aria-invalid=true],.jb select[aria-invalid=true]{border-color:#c0392b;box-shadow:0 0 0 2px #f5c6c0}.jb a.fill{font-size:13px}
@media(max-width:700px){.jb-part{grid-template-columns:1fr}.jb-pic svg{max-height:220px}.jb-ops li{grid-template-columns:1fr 1fr}.jb-ops li>span{grid-column:1/-1}.jb input,.jb select{font-size:16px}}`;

// ---------- project requests with drawings ----------
export async function requestChoices(env) {
  const list = (await listRequests(env)).filter((r) => r.files && r.status !== 'spam').slice(0, 60), out = [];
  for (let i = 0; i < list.length; i += 10) out.push(...await Promise.all(list.slice(i, i + 10).map((r) => getRequest(env, r.ref).catch(() => null))));
  return out.filter(Boolean).map((r) => ({ ref: r.ref, number: r.number, name: r.fields.name, company: r.fields.company || '', project: r.fields.project || '', email: r.fields.email || '', created: r.created, files: (r.files || []).map((f) => ({ id: f.id, name: f.name, size: f.size })) }));
}

// ---------- adding ----------
// One drawing from the form, measured again from the stored file. Returns { line } or { error }.
async function readPart(env, raw) {
  const id = String((raw && raw.fileId) || ''), f = ID.test(id) ? await env.FILES.get(`uploads/${id}`) : null;
  if (!f) return { error: 'The file didn’t upload. Remove it and add it again.' };
  const name = (f.customMetadata && f.customMetadata.name) || line1(raw.fileName, 80) || 'drawing.dxf', text = await f.text();
  const mat = MATERIALS[raw.material], th = mat && !mat.sign && mat.thicknesses[raw.thickness];
  if (!th) return { error: 'Pick a material and thickness.' };
  const qty = Number(raw.qty);
  if (!(Number.isInteger(qty) && qty >= 1 && qty <= SHOP.maxQty)) return { error: `Quantity has to be a whole number from 1 to ${SHOP.maxQty}.` };
  let m, split;
  try {
    const kind = /\.svg$/i.test(name) || /^\s*(<\?xml|<svg|<!DOCTYPE svg)/i.test(text) ? 'svg' : 'dxf';
    if (preflight(text, kind, UPLOAD_LIMITS)) return { error: 'This drawing has too much detail to read here. Simplify it, or add it in VCarve.' };
    const d = parseDrawing(text, name);
    if (checkShapes(d, false, UPLOAD_LIMITS)) return { error: 'This drawing has too much detail to read here. Simplify it, or add it in VCarve.' };
    const units = UNIT_CHOICES[raw.units] ? raw.units : 'auto';
    m = measure(d, units, { rev: 2 }); split = splitParts(d, units, m);
    raw = { ...raw, units };
  } catch { return { error: 'We could not read this drawing.' }; }
  if (!m.contours.length) return { error: 'There are no cut lines in this drawing.' };
  if (!m.role.includes('outline')) return { error: 'This drawing has no closed outline, so there’s no part to cut.' };
  if (m.tooMany) return { error: 'This drawing has more than 150 different pockets and engraved shapes. Split it into smaller files.' };
  const ops = Array.isArray(raw.ops) ? raw.ops : [];
  if (ops.length !== m.groups.length) return { error: 'The cut settings don’t match the drawing. Remove it and add it again.' };
  const n = normalize({ kind: 'file', rev: 2, fileId: id, fileName: name, units: raw.units, material: raw.material, thickness: raw.thickness, process: raw.process === 'laser' ? 'laser' : 'router', qty, note: line1(raw.note, 200),
    width: m.width, height: m.height, cutLength: m.cutLength, pierces: m.pierces, insideRadius: m.insideRadius, groups: withCarve(m, ops), ops, pieces: piecesOf(split) }, { shop: true });
  if (!n.ok) return { error: [...new Set(n.errors)].map((e) => e.replace(/ online( \([^)]*\))?\. .*$/, '.').replace(/ online\b/, '')).join(' ') };
  const p = priceItem(n.item);   // for the bits, passes, and weight: jobs aren't priced
  return { line: { item: n.item, text: describe(n.item), plan: p.plan, weightLb: p.weightLb, unit: 0, total: 0, lead: mat.lead } };
}
const paidKey = (ref) => `orders/paid/${ref}.json`;
const load = async (env, ref) => { const f = ID.test(ref) ? await env.FILES.get(paidKey(ref)) : null; return f ? f.json() : null; };

// Returns { errors: { form?, parts?: { index: words } } } or { order, added, fresh }.
export async function addJob(env, body) {
  const b = body && typeof body === 'object' ? body : {}, items = Array.isArray(b.items) ? b.items : [], errors = {}, now = new Date().toISOString();
  if (!items.length) return { errors: { form: 'Add at least one drawing.' } };
  if (items.length > MAX_PARTS) return { errors: { form: `Up to ${MAX_PARTS} drawings at a time.` } };
  const ref = String(b.ref || ''), to = String(b.to || '');
  if (!ID.test(ref)) return { errors: { form: 'Refresh the page and try again.' } };
  let old = null;
  if (to) {
    old = await load(env, to);
    if (!isJob(old)) return { errors: { form: 'That job wasn’t found. Refresh the page and pick again.' } };
    if ((old.added || []).includes(ref)) return { order: old, added: 0 };   // sent twice
    if (!['new', 'hold'].includes(old.status || 'new')) return { errors: { form: `${old.job.name} is already cut or closed. Add these as a new job.` } };
    if (old.lines.length + items.length > MAX_PARTS) return { errors: { form: `A job holds up to ${MAX_PARTS} drawings. Add these as a new job.` } };
  } else {
    const same = await load(env, ref);
    if (same) return isJob(same) ? { order: same, added: 0 } : { errors: { form: 'Refresh the page and try again.' } };
  }
  const name = line1(b.name, 80), email = line1(b.email, 200);
  if (!to && !name) errors.name = 'Give the job a name.';
  if (!to && email && !isEmail(email)) errors.email = 'That email address doesn’t look right.';
  const read = await Promise.all(items.map((x) => readPart(env, x))), bad = read.map((r, i) => [i, r.error]).filter(([, e]) => e);
  if (bad.length) errors.parts = Object.fromEntries(bad);
  if (Object.keys(errors).length) return { errors };
  const lines = read.map((r) => r.line), what = `${lines.length} drawing${lines.length > 1 ? 's' : ''}`;
  let o;
  if (old) {
    o = old;
    o.lines.push(...lines); o.added = [...(o.added || []), ref].slice(-20);
    o.log = [...(o.log || []), { at: now, text: `${what} added by hand` }];
  } else {
    const req = ID.test(String(b.request || '')) ? await getRequest(env, b.request) : null;
    o = { ref, number: `HV-${now.slice(2, 10).replace(/-/g, '')}-${ref.slice(0, 4).toUpperCase()}`, created: now, status: 'new',
      job: { name, ...(req ? { request: req.ref, requestNumber: req.number } : {}) },
      delivery: email && b.way === 'ship' ? { id: 'ups', label: 'Shipping' } : { id: 'pickup', label: 'Pickup' },
      paid: { amount: 0, customer: email ? { name: line1(b.person, 80), email } : null },
      subtotal: 0, lines, log: [{ at: now, text: `Job added by hand, ${what}` }] };
  }
  o.weightLb = Math.round(o.lines.reduce((t, l) => t + (l.weightLb || 0), 0) * 100) / 100;
  await env.FILES.put(paidKey(o.ref), JSON.stringify(o));
  return { order: o, added: lines.length, fresh: !old };
}

// Change a part's quantity, or take it out of the job. locked: this job's lines that are in a downloaded cut file, by line number.
export async function changePart(o, form, locked) {
  const i = parseInt(form.get('i'), 10), l = isJob(o) && o.lines[i], at = new Date().toISOString();
  if (!l) return { msg: 'That part wasn’t found.' };
  if (l.cut) return { msg: `Part ${i + 1} is already cut.` };
  if (form.get('remove')) {
    // Taking a part out renumbers the ones after it, so nothing of this job may be in a cut file.
    if (locked.length) return { msg: 'This job is in a cut file that was already downloaded. Press Start over on the weekly batch first, if it isn’t cut yet.' };
    if (o.lines.length === 1) { o.status = 'cancelled'; o.log.push({ at, text: 'Status: Cancelled (its only part was taken out)' }); return { save: true, msg: 'That was the only part, so the job is cancelled.' }; }
    o.lines.splice(i, 1); o.log.push({ at, text: `Part ${i + 1} taken out: ${l.item.qty} × ${l.item.fileName}` });
    return { save: true, msg: `Part ${i + 1} is out of the job.` };
  }
  const qty = Number(form.get('qty'));
  if (!(Number.isInteger(qty) && qty >= 1 && qty <= SHOP.maxQty)) return { msg: `Quantity has to be a whole number from 1 to ${SHOP.maxQty}.` };
  if (locked.includes(i)) return { msg: `Part ${i + 1} is in a cut file that was already downloaded. Press Start over on the weekly batch first, if it isn’t cut yet.` };
  if (l.recut) return { msg: `Part ${i + 1} is waiting for a recut, so its quantity can’t change.` };
  if (qty === l.item.qty) return { msg: 'Nothing changed.' };
  o.log.push({ at, text: `Part ${i + 1}: quantity ${l.item.qty} to ${qty}` });
  l.weightLb = Math.round(((l.weightLb || 0) / l.item.qty) * qty * 100) / 100;
  l.item.qty = qty;
  return { save: true, msg: `Part ${i + 1} is now ${qty}.` };
}
