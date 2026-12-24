// Where a customer came from (Matt, 2026-12-23: to see which ads and sites bring in orders before spending on ads).
//
// site.js keeps the first and the latest outside site, ad link, or AI tool in the visitor's browser and sends them with an
// order, an emailed quote, or a project request:  { first: visit, last: visit }
//   visit = { at, page, from (the site's name), source, medium, campaign, term, content (utm_ tags), click, id (ad click id) }
// It comes from the browser, so it is cleaned here and only ever shown in the admin and the shop's own emails.
const KEYS = { at: 10, page: 80, from: 80, source: 80, medium: 80, campaign: 80, term: 80, content: 80, click: 10, id: 200 };
const text = (v, max) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f<>]+/g, ' ').trim().slice(0, max) : '');
function visit(v) {
  if (!v || typeof v !== 'object') return null;
  const out = {};
  for (const [k, max] of Object.entries(KEYS)) { const t = text(v[k], max); if (t) out[k] = t; }
  return Object.keys(out).length ? out : null;
}
export function cleanSource(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const first = visit(raw.first), last = visit(raw.last);
  return first || last ? { ...(first ? { first } : {}), ...(last ? { last } : {}) } : null;
}

// The question on the Stripe page. Values are what Stripe keeps; labels are what customers see.
export const FOUND = { google: 'Google', ai: 'ChatGPT, Claude, or other AI', reddit: 'Reddit', youtube: 'YouTube', friend: 'A friend or colleague', before: 'I’ve ordered before', other: 'Somewhere else' };

const AI = [[/(^|\.)(chatgpt|openai)\.com$|^chatgpt$/, 'ChatGPT'], [/(^|\.)(claude\.ai|anthropic\.com)$|^claude$/, 'Claude'], [/(^|\.)perplexity\.ai$|^perplexity$/, 'Perplexity'], [/^(gemini|bard)\.google\.com$|^gemini$/, 'Gemini'], [/^copilot\.(microsoft|cloud\.microsoft)(\.com)?$|^copilot$/, 'Copilot']];
const SITES = [[/(^|\.)google\.[a-z.]+$|^google$/, 'Google'], [/(^|\.)bing\.com$|^bing$/, 'Bing'], [/(^|\.)duckduckgo\.com$/, 'DuckDuckGo'], [/(^|\.)yahoo\.com$/, 'Yahoo'], [/(^|\.)(reddit\.com|redd\.it)$|^reddit$|^com\.reddit/, 'Reddit'], [/(^|\.)(youtube\.com|youtu\.be)$|^youtube$/, 'YouTube'], [/(^|\.)github\.com$/, 'GitHub']];
const CLICK = { gclid: 'Google', gbraid: 'Google', wbraid: 'Google', msclkid: 'Bing', rdt_cid: 'Reddit', oppref: 'ChatGPT' };
const named = (list, s) => { const hit = list.find(([re]) => re.test(s)); return hit ? hit[1] : ''; };

// One visit in a few words, for grouping: "Google ad", "Google", "ChatGPT", "Reddit ad", a site's name, or "Direct or unknown".
export function visitName(v) {
  if (!v) return 'Direct or unknown';
  const from = (v.from || '').toLowerCase(), src = (v.source || '').toLowerCase();
  if (src === 'connector') return 'Claude or ChatGPT connector';
  const who = CLICK[v.click] || named(AI, src) || named(SITES, src) || named(AI, from) || named(SITES, from) || v.source || v.from || '';
  if (!who) return 'Direct or unknown';
  const paid = !!v.click || /^(cpc|ppc|paid|paidsearch|paid_social|paid-social|cpm|ad|ads|display)$/i.test(v.medium || '');
  return paid ? `${who} ad` : who;
}
// The latest outside visit is what counts; the first one is there when no other followed it.
export const sourceName = (s) => visitName(s && (s.last || s.first));
// The same with what else is known, for the order page and emails: "Google ad, campaign thick-sheet, search 3/4 mdf cut to size"
export function sourceDetail(s) {
  const v = s && (s.last || s.first);
  if (!v) return 'Direct or unknown';
  const bits = [visitName(v), v.campaign && `campaign ${v.campaign}`, v.term && `search “${v.term}”`, v.content && `ad ${v.content}`, v.page && v.page !== '/' && `landed on ${v.page}`].filter(Boolean);
  const first = s.last && s.first && visitName(s.first) !== visitName(s.last) ? `; first came from ${visitName(s.first)}${s.first.at ? ` on ${s.first.at}` : ''}` : '';
  return bits.join(', ') + first;
}
