// The 90-day cleanup the privacy page promises (Matt, 2026-12-22). Runs once a day (wrangler.jsonc, triggers) and deletes,
// from R2, what is KEEP_DAYS old or more:
//   quotes/          saved quotes, from the connector or emailed from the cart (their links stop working after 30 days anyway)
//   quote-mail/      who a quote was emailed to (worker/quote-mail.js)
//   requests/thanks/ who was told we got their request (worker/requests.js)
//   priced/          prices people saw, for the weekly report (worker/priced.js), after 87 days
//   orders/pending/  orders that were started and never paid
//   uploads/         drawings that no paid order and no newer unpaid order uses
//   certs/           tax exemption forms that no paid order, newer unpaid order, or customer on file uses (worker/exempt.js)
// Files added to a project request that was never sent go after 2 days (worker/requests.js). Sent requests are never touched.
// Paid orders and their drawings are never touched. Nothing is guessed: if any order can't be read, no drawing is deleted
// that day. What it did is kept in cleanup/last.json and shown at the bottom of /admin.
export const KEEP_DAYS = 89;   // so everything is gone within 90 days
export const LAST = 'cleanup/last.json';

async function listAll(env, prefix) {
  const out = [];
  let cursor;
  do {
    const page = await env.FILES.list({ prefix, cursor, limit: 1000 });
    out.push(...page.objects);
    if (page.truncated && !page.cursor) throw new Error(`could not list all of ${prefix}`);
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return out;
}

// The drawings these orders use. Throws when an order is missing its parts or can't be read.
async function drawingsIn(env, keys, gone) {
  const ids = new Set();
  for (let i = 0; i < keys.length; i += 6) {
    await Promise.all(keys.slice(i, i + 6).map(async (key) => {
      const o = await env.FILES.get(key);
      if (!o) { if (gone) return gone.push(key); throw new Error(`${key} disappeared`); }
      const order = JSON.parse(await o.text());
      if (!order || !Array.isArray(order.lines)) throw new Error(`${key} has no parts list`);
      if (order.exempt) for (const id of [order.exempt.file, ...(order.exempt.past || [])]) ids.add(id);
      for (const { item: it } of order.lines.filter(Boolean)) if (it && it.fileId) ids.add(it.fileId);
    }));
  }
  return ids;
}

async function removeAll(env, keys) {
  for (let i = 0; i < keys.length; i += 500) await env.FILES.delete(keys.slice(i, i + 500));
  return keys.length;
}

// Files that went up for a project request that was never sent.
async function cleanRequests(env, now) {
  const old = (await listAll(env, 'requests/files/')).filter((o) => +new Date(o.uploaded) <= now - 2 * 86400000), sent = new Map(), gone = [];
  for (const { key } of old) {
    const ref = key.split('/')[2];
    if (!sent.has(ref)) sent.set(ref, !!(await env.FILES.get(`requests/all/${ref}.json`)));
    if (!sent.get(ref)) gone.push(key);
  }
  return removeAll(env, gone);
}

export async function cleanup(env, now = Date.now()) {
  if (!env.FILES) return null;
  const cutoff = now - KEEP_DAYS * 86400000;
  const old = (o) => { const t = +new Date(o.uploaded); return Number.isFinite(t) && t <= cutoff; };
  const done = { at: new Date(now).toISOString(), quotes: 0, unpaid: 0, drawings: 0, error: '' };
  try {
    done.quotes = await removeAll(env, (await listAll(env, 'quotes/')).filter(old).map((o) => o.key));
    await removeAll(env, (await listAll(env, 'quote-mail/')).filter(old).map((o) => o.key));
    await removeAll(env, (await listAll(env, 'requests/thanks/')).filter(old).map((o) => o.key));
    // Two days sooner, so a price is gone within 90 days of being seen, whenever in its visit it was last saved.
    done.priced = await removeAll(env, (await listAll(env, 'priced/')).filter((o) => o.key !== 'priced/report.json' && +new Date(o.uploaded) <= cutoff + 2 * 86400000).map((o) => o.key));
    done.unpaid = await removeAll(env, (await listAll(env, 'orders/pending/')).filter(old).map((o) => o.key));
    // Old drawings are listed first and orders read after, so an order placed meanwhile still counts.
    const drawings = (await listAll(env, 'uploads/')).filter(old).map((o) => o.key);
    const certs = (await listAll(env, 'certs/')).filter(old).map((o) => o.key);
    if (drawings.length || certs.length) {
      // An unpaid order moves to orders/paid/ when it's paid, so unpaid ones are read first and one that has gone is fine:
      // it's in the paid list, read after.
      const used = await drawingsIn(env, (await listAll(env, 'orders/pending/')).map((o) => o.key), []);
      for (const id of await drawingsIn(env, (await listAll(env, 'orders/paid/')).map((o) => o.key))) used.add(id);
      done.drawings = await removeAll(env, drawings.filter((key) => !used.has(key.slice('uploads/'.length))));
      if (certs.length) {
        for (const { key } of await listAll(env, 'exempt/')) { const o = await env.FILES.get(key); if (o) used.add(JSON.parse(await o.text()).file); }
        done.certs = await removeAll(env, certs.filter((key) => !used.has(key.slice('certs/'.length))));
      }
    }
  } catch (e) { done.error = String((e && e.message) || e).slice(0, 300); }
  try { done.requestFiles = await cleanRequests(env, now); } catch (e) { done.error = done.error || String((e && e.message) || e).slice(0, 300); }
  console.log('cleanup', JSON.stringify(done));
  await env.FILES.put(LAST, JSON.stringify(done), { httpMetadata: { contentType: 'application/json' } });
  return done;
}

export async function lastCleanup(env) {
  try { const o = await env.FILES.get(LAST); return o ? await o.json() : null; } catch { return null; }
}
