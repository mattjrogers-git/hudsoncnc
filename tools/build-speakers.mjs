// Turns the "Speaker list" sheet (Drive: 02 Hudson Valley CNC / ... / Speaker library) into shop/speakers.js, the menu in the speaker cabinet builder.
//   node tools/build-speakers.mjs "Speaker list.csv" [--links links.json] [--write]
// Every row is checked first. A row with a size that can't be right, or that only a shop or a disagreeing source gives, is left out and listed.
// The builder adds its own room to the published sizes (ROOM), because some makers give the basket itself as the hole (Dayton RS180: both 146 mm).
import { readFileSync, writeFileSync } from 'node:fs';
const args = process.argv.slice(2), file = args.find((a) => !a.startsWith('--') && a !== args[args.indexOf('--links') + 1]) || args[0], write = args.includes('--write');
const links = args.includes('--links') ? JSON.parse(readFileSync(args[args.indexOf('--links') + 1], 'utf8')) : {};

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
  const round = /^round/i.test(row['Frame shape'] || 'Round'), src = row['Sizes come from'] || '';
  if (!row.Maker || !row.Model) problems.push('no maker or model');
  if (!cut) problems.push('no hole size'); if (!frame) problems.push('no frame size');
  if (cut && frame && cut >= frame - 0.15) problems.push('the hole is as big as the frame');
  if (listed && frame && (frame < listed - 0.8 || frame > listed + 2)) notes.push(`frame ${r3(frame)} in looks odd for a ${listed} in speaker`);
  if (circle && cut && circle - (hole || 0) / 2 <= cut) notes.push('the bolt circle runs into the hole, so no screw holes are offered');
  if (circle && frame && circle >= frame) problems.push('the bolt circle is outside the frame');
  if (thick > 0.75) problems.push(`frame thickness ${r3(thick)} in`);
  if (depth && depth < 0.3) problems.push(`depth ${r3(depth)} in`);
  if (/shop|disagree/i.test(src)) problems.push(`sizes come from: ${src}`); else if (!/maker/i.test(src)) problems.push('no source for the sizes');
  if (/not yet/i.test(row['Box builder can cut it now'] || '')) problems.push(`not a round hole the builder can cut: ${row['Why not, or a limit'] || 'no reason given'}`);
  const boltsOk = circle && bolts >= 3 && circle - 0.125 > cut + 1 / 32 + 0.08 && circle + 0.125 < frame + 1 / 32 - 0.02;
  if (circle && bolts && !boltsOk && !notes.length) notes.push('no room for screw holes between the hole and the edge of the frame');
  const id = (row['Short name for the website'] || `${row.Maker} ${row.Model}`).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const speaker = { id, use: row['Used in'], maker: row.Maker, model: row.Model, kind: row['Kind of speaker'], size: listed, cut: r3(cut), frame: r3(frame) };
  if (thick && round) speaker.thick = r3(thick); if (!round) { speaker.shape = row['Frame shape']; notes.push(`${row['Frame shape']} frame: offered on the surface only`); }
  if (depth) speaker.depth = r3(depth); if (boltsOk) Object.assign(speaker, { circle: r3(circle), bolts });
  for (const [k, c] of [['sealed', 'Sealed box (cu ft)'], ['ported', 'Box with port (cu ft)'], ['tune', 'Port tuning (Hz)']]) if (num(row[c])) speaker[k] = num(row[c]);
  if (speaker.sealed || speaker.ported) speaker.by = /parts express|shop|staff/i.test(row['Where the box size is from']) ? 'shop' : 'maker';
  if (/^no/i.test(row['Still sold'] || '')) speaker.old = true;
  if (links[id]) speaker.sheet = links[id];
  return { speaker, problems, notes };
}
// For someone who doesn't have a speaker yet: the middle size of the ones on the list, for each listed size with at least 4 round-hole woofers.
export function common(list) {
  const mid = (a) => { const s = [...a].sort((x, y) => x - y); return s[Math.floor((s.length - 1) / 2)]; }, by = new Map();
  for (const s of list) if (s.size && !/tweeter|horn|compression|full/i.test(s.kind || '')) { if (!by.has(s.size)) by.set(s.size, []); by.get(s.size).push(s); }
  return [...by].filter(([, a]) => a.length >= 4).sort((a, b) => a[0] - b[0]).map(([size, a]) => ({ size, cut: mid(a.map((s) => s.cut)), frame: mid(a.map((s) => s.frame)), of: a.length, from: Math.min(...a.map((s) => s.cut)), to: Math.max(...a.map((s) => s.cut)) }));
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop())) {
  const rows = parseCsv(readFileSync(file, 'utf8')), done = rows.map((r) => ({ row: r, ...check(r) })), ids = new Set(), keep = [];
  for (const d of done) { if (ids.has(d.speaker.id)) d.problems.push('listed twice'); ids.add(d.speaker.id); if (!d.problems.length) keep.push(d.speaker); }
  for (const d of done) { if (d.problems.length) console.log(`LEFT OUT  ${d.speaker.maker} ${d.speaker.model}: ${d.problems.join('; ')}`); if (d.notes.length && !d.problems.length) console.log(`check     ${d.speaker.maker} ${d.speaker.model}: ${d.notes.join('; ')}`); }
  const typical = common(keep);
  console.log(`${rows.length} rows, ${keep.length} in the menu, ${rows.length - keep.length} left out; common sizes: ${typical.map((t) => `${t.size}″ (${t.of})`).join(', ') || 'not enough speakers yet'}`);
  if (write) writeFileSync('shop/speakers.js', `// Made by tools/build-speakers.mjs from the "Speaker list" sheet in Drive. Change the sheet and run it again; don't edit this by hand.\n// Inches, as the makers publish them. circle and bolts: the screw circle. sealed, ported: box size in cubic feet, by its maker or a shop.\nexport const SPEAKERS = [\n${keep.map((s) => `  ${JSON.stringify(s)},`).join('\n')}\n];\n// The middle of the list for each size, for someone who hasn't picked a speaker. from, to: the smallest and largest hole among them.\nexport const COMMON = ${JSON.stringify(typical)};\n`);
}
