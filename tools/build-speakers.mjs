// Turns the "Speaker list" sheet (Drive: 02 Hudson Valley CNC / ... / Speaker library) into shop/speakers.js, the menu in the speaker cabinet builder.
//   node tools/build-speakers.mjs "Speaker list.csv" [--layouts "Whole layouts.csv"] [--write]
// Every row is checked first. A row with a size that can't be right, or that only a shop or a disagreeing source gives, is left out and listed.
// --layouts adds the box each speaker's own maker suggests (sealed, plain boxes only). Plans by designers and by Celestion stay out: Celestion's
// site allows personal use only, and the others don't say (Speaker library, Dec 26, 2026).
// The builder adds its own room to the published sizes (ROOM), because some makers give the basket itself as the hole (Dayton RS180: both 146 mm).
import { readFileSync, writeFileSync } from 'node:fs';
import { design } from '../shop/speaker-box.js';
const args = process.argv.slice(2), after = (k) => (args.includes(k) ? args[args.indexOf(k) + 1] : ''), file = args.find((a, i) => !a.startsWith('--') && args[i - 1] !== '--layouts'), write = args.includes('--write');

export function parseCsv(text) {
  const rows = [[]]; let cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
    else if (c === '"') q = true;
    else if (c === ',') { rows.at(-1).push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; rows.at(-1).push(cell); cell = ''; rows.push([]); }
    else cell += c;
  }
  rows.at(-1).push(cell);
  const [head, ...body] = rows.filter((r) => r.some((c) => c.trim()));
  return body.map((r) => Object.fromEntries(head.map((h, i) => [h.trim(), (r[i] || '').trim()])));
}
const num = (s) => { const n = parseFloat(String(s || '').replace(/[, ]/g, '')); return Number.isFinite(n) ? n : 0; };
const r3 = (n) => Math.round(n * 1000) / 1000;

// One row -> { speaker, problems (left out), notes (kept, but worth a look) }
export function check(row) {
  const problems = [], notes = [], size = (name) => {   // the maker's own unit is the exact one
    const i = num(row[`${name} (in)`]), m = num(row[`${name} (mm)`]);
    if (i && m && Math.abs(i * 25.4 - m) > 0.6) problems.push(`${name}: ${i} in and ${m} mm don't match`);
    return m && !/^in/i.test(row["Maker's units"] || '') ? m / 25.4 : i || m / 25.4;
  };
  const listed = num(row['Listed size (in)']), cut = size('Hole to cut'), frame = size('Outside of frame'), thick = size('Frame thickness'), depth = size('Depth'), circle = size('Bolt circle'), hole = size('Bolt hole size'), bolts = num(row['Bolt holes']);
  const round = /^round$/i.test(row['Frame shape'] || 'Round'), src = row['Sizes come from'] || '';
  if (!row.Maker || !row.Model) problems.push('no maker or model');
  if (!cut) problems.push('no hole size'); if (!frame) problems.push('no frame size');
  if (cut && frame && cut >= frame - 0.15) problems.push('the hole is as big as the frame');
  if (listed && frame && (frame < listed - 0.8 || frame > listed + 2)) notes.push(`frame ${r3(frame)} in looks odd for a ${listed} in speaker`);
  if (circle && cut && circle - (hole || 0) / 2 <= cut) notes.push('the bolt circle runs into the hole, so no screw holes are offered');
  if (circle && frame && circle >= frame * (round ? 1 : 1.3)) problems.push('the bolt circle is outside the frame');   // a square frame has its screws in the corners
  if (thick > 1) problems.push(`frame thickness ${r3(thick)} in`);
  if (depth && depth < 0.3) problems.push(`depth ${r3(depth)} in`);
  if (/shop|disagree/i.test(src)) problems.push(`sizes come from: ${src}`); else if (!/maker/i.test(src)) problems.push('no source for the sizes');
  if (/not yet/i.test(row['Box builder can cut it now'] || '')) problems.push(`not a round hole the builder can cut: ${row['Why not, or a limit'] || 'no reason given'}`);
  const circleOk = circle && circle - 0.125 > cut + 1 / 32 + 0.08 && (!round || circle + 0.125 < frame + 1 / 32 - 0.02), uneven = /uneven/i.test(row['Bolt spacing'] || '');
  if (uneven) notes.push('uneven screw spacing, so no screw holes are offered');
  if (circle && !circleOk && !notes.length) notes.push('no room for screw holes between the hole and the edge of the frame');
  const id = (row['Short name for the website'] || `${row.Maker} ${row.Model}`).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const speaker = { id, use: row['Used in'], maker: row.Maker, model: row.Model, kind: row['Kind of speaker'], size: listed, cut: r3(cut), frame: r3(frame) };
  if (thick && round) speaker.thick = r3(thick); if (!round) { speaker.shape = row['Frame shape']; notes.push(`${row['Frame shape']} frame: offered on the surface only`); }
  // The builder's depth runs from the front of the frame. A depth the maker gives from behind the frame gets the frame added when it sits in a recess.
  if (depth) speaker.depth = r3(depth + (/behind the frame/i.test(row.Notes) && round && thick >= 1 / 16 && thick <= 3 / 8 ? thick : 0));
  if (circleOk && !uneven) { speaker.circle = r3(circle); if (bolts >= 3) speaker.bolts = bolts; }
  if (/notch/i.test(row.Notes)) speaker.notch = 1;
  for (const [k, c] of [['sealed', 'Sealed box (cu ft)'], ['ported', 'Box with port (cu ft)']]) if (num(row[c])) speaker[k] = row[c].replace(/(\.\d*?)0+(?=\s|$)/g, '$1').replace(/\.(?=\s|$)/g, '');   // "0.7 to 1"
  { const hz = (row['Port tuning (Hz)'] || '').split(/\s+to\s+/).map(num).filter(Boolean); if (hz.length) speaker.tune = Math.round(hz.reduce((n, v) => n + v, 0) / hz.length); }   // "34 to 36" is kept as 35
  if (speaker.sealed || speaker.ported) speaker.by = /parts express|shop|staff/i.test(row['Where the box size is from']) ? 'shop' : 'maker';
  if (/^no/i.test(row['Still sold'] || '')) speaker.old = true;
  return { speaker, problems, notes };
}
// For someone who doesn't have a speaker yet: a hole that fits the speakers of a size, and the screw pattern when several share one. Stage, bass, and
// guitar speakers go by standard patterns; subwoofers don't, so they get a hole and no screws. A size needs at least 4 speakers, a pattern 3, and a hole without a pattern has to fit 3 out of 4.
const KINDS = [['stage', 'guitar, bass, or stage speaker', /guitar|bass|stage/i], ['sub', 'subwoofer', /car|theater/i], ['home', 'home stereo woofer', /stereo/i]];
export function common(list) {
  const out = [], r = (n) => Math.round(n * 1000) / 1000;
  for (const [key, name, re] of KINDS) {
    const kind = list.filter((s) => re.test(s.use || '') && !/tweeter|horn|compression|full|coaxial/i.test(s.kind || '') && !s.shape && s.size);
    for (const size of [...new Set(kind.map((s) => s.size))].sort((a, b) => a - b)) {
      const all = kind.filter((s) => s.size === size); if (all.length < 4) continue;
      // Screw patterns shared by at least 3: the same count, on circles within 1/16" of the middle one.
      const sets = [];
      for (const n of new Set(all.map((s) => s.bolts).filter(Boolean))) { const same = all.filter((s) => s.bolts === n); let top = []; for (const s of same) { const near = same.filter((q) => Math.abs(q.circle - s.circle) <= 1 / 16 + 1e-9); if (near.length > top.length) top = near; } if (top.length >= 3) sets.push([n, top]); }
      const entry = (group, n) => {   // the smallest hole that the most of them drop into, with 1/8" of wood left inside their screws (a circle nobody published is taken as 0.6" inside the frame)
        const ok = (s, c) => s.cut <= c + 1e-9 && c + 1 / 32 <= (s.circle || s.frame - 0.6) - 0.205, cut = [...group].map((s) => s.cut).sort((a, b) => a - b).reduce((best, c) => (group.filter((s) => ok(s, c)).length > group.filter((s) => ok(s, best)).length ? c : best)), fits = group.filter((s) => ok(s, cut));
        const cs = fits.map((s) => s.circle || 0).sort((a, b) => a - b), circle = n ? cs[Math.floor((cs.length - 1) / 2)] : 0;
        return { id: `size-${size}-${key}${n ? `-${n}` : ''}`, name: `${size}\u2033 ${name}${n ? `, ${n} screws` : ''}`, size, cut: r(cut), frame: r(Math.max(...fits.map((s) => s.frame))), ...(n ? { circle: r(circle), bolts: n } : {}), fits: fits.length, of: all.length };
      };
      if (sets.length) for (const [n, group] of sets.sort((a, b) => a[0] - b[0])) out.push(entry(group, n)); else { const one = entry(all, 0); if (one.fits / one.of >= 0.75) out.push(one); }
    }
  }
  return out;
}
// The box a speaker's own maker suggests for it, from the "Whole layouts" sheet: sealed, published by the company that makes the speaker,
// and with room for it by the builder's own rules.
export function makerBoxes(rows, list) {
  const out = new Map();
  for (const r of rows) {
    if (!/^yes/i.test(r['Box builder can cut it now'] || '') || !/^none/i.test(r.Port || '')) continue;
    const s = list.find((q) => `${q.maker} ${q.model}` === r['Designed for'] && q.maker === r['Published by']), [h, w, d] = ['height', 'width', 'depth'].map((k) => num(r[`Outside ${k} (in)`]));
    if (s && h && w && d && !out.has(s.id) && design({ w, h, d, slope: 0, t: 0.75, terminal: 3, drivers: [{ name: s.model, cut: s.cut + 1 / 32, recess: s.frame + 1 / 32, deep: 0, depth: s.depth }] }).ok) out.set(s.id, { w, h, d });
  }
  return out;
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop())) {
  const rows = parseCsv(readFileSync(file, 'utf8').replace(/^\uFEFF/, '')), done = rows.map((r) => ({ row: r, ...check(r) })), ids = new Set(), keep = [];
  for (const d of done) { if (ids.has(d.speaker.id)) d.problems.push('listed twice'); ids.add(d.speaker.id); if (!d.problems.length) keep.push(d.speaker); }
  for (const d of done) { if (d.problems.length) console.log(`LEFT OUT  ${d.speaker.maker} ${d.speaker.model}: ${d.problems.join('; ')}`); if (d.notes.length && !d.problems.length) console.log(`check     ${d.speaker.maker} ${d.speaker.model}: ${d.notes.join('; ')}`); }
  const typical = common(keep), own = after('--layouts') ? makerBoxes(parseCsv(readFileSync(after('--layouts'), 'utf8').replace(/^\uFEFF/, '')), keep) : new Map();
  for (const s of keep) if (own.has(s.id)) s.box = own.get(s.id);
  console.log(`${rows.length} rows, ${keep.length} in the menu, ${rows.length - keep.length} left out; ${own.size} with their maker's own box`);
  for (const t of typical) console.log(`common    ${t.name}: ${t.cut} hole, ${t.frame} frame${t.circle ? `, screws on ${t.circle}` : ''}; fits ${t.fits} of ${t.of}`);
  if (write) writeFileSync('shop/speakers.js', `// Made by tools/build-speakers.mjs from the "Speaker list" sheet in Drive. Change the sheet and run it again; don't edit this by hand.
// Inches, as the makers publish them. circle and bolts: the screw circle. depth: from the front of the frame. sealed, ported: box size in cubic feet,
// by its maker or a shop. box: the outside size its maker suggests. notch: its wire terminals stick out past the hole.
export const SPEAKERS = [\n${keep.map((s) => `  ${JSON.stringify(s)},`).join('\n')}\n];
// Common sizes, for someone who hasn't picked a speaker: a hole that fits \`fits\` of the \`of\` speakers of that size on the list.
export const COMMON = [\n${typical.map((s) => `  ${JSON.stringify(s)},`).join('\n')}\n];\n`);
}
