#!/usr/bin/env node
// Makes shop/boards.js, the machine menu on cnc-spoilboard.html, from the "Spoil board library" in Drive (spoil-board-library.json, in its
// "Data and source files" folder).
//   node tools/build-boards.mjs path/to/spoil-board-library.json
// A board gets in only when it is on the list below. Left out on purpose: boards whose hole positions aren't published or still need a check
// on a real machine (Nomad 4, X-Carve 1000, Genmitsu, FoxAlien, Snapmaker), and X-Carve Pro, whose drawing says it needs Inventables' permission.
import { readFileSync, writeFileSync } from 'node:fs';

// id: [maker shown, name shown, note for the customer, extras]
const USE = {
  'shapeoko-5-pro-4x4-slat': ['Carbide 3D', 'Shapeoko 5 Pro 4×4 slat', 'One slat. Set how many you need below.'],
  'shapeoko-5-pro-4x2-slat': ['Carbide 3D', 'Shapeoko 5 Pro 4×2 or 2×2 slat', 'One slat. Set how many you need below.'],
  'shapeoko-4-xxl-baseboard': ['Carbide 3D', 'Shapeoko 4 XXL baseboard', ''],
  'shapeoko-4-xl-baseboard': ['Carbide 3D', 'Shapeoko 4 XL baseboard', ''],
  'shapeoko-3-xxl-half': ['Carbide 3D', 'Shapeoko 3 XXL, two halves', 'It takes two of these. Turn the second one around so the edges with 3 holes meet in the middle.'],
  'shapeoko-xxl-addon': ['Carbide 3D', 'Shapeoko 3 or 4 XXL add-on board', 'Sits on top of the board you have.', { by: 'a design shared on Cut Rocket' }],
  'nomad-883-table': ['Carbide 3D', 'Nomad 883, 883 Pro, or 3', 'Bolts to the four corner threads, 7″ apart. The table edge can vary by 1/16″, so measure from hole to hole.', { only: 4, mount: { through: 6.6, bore: 11, deep: 8 } }],
  'avid-4824': ['Avid CNC', 'PRO or Standard, 4 × 2 ft', 'Matches Avid’s current drawing. Machines made before spring 2026 use an older one, so compare yours first.', { mount: { deep: 9.525 }, dowels: true }],
  'avid-4848': ['Avid CNC', 'PRO or Standard, 4 × 4 ft', 'Matches Avid’s current drawing. Machines made before spring 2026 use an older one, so compare yours first.', { mount: { deep: 9.525 }, dowels: true }],
  'altmill-mk2-2x4': ['Sienci Labs', 'AltMill MK2 2×4 base board', 'Screws on from underneath, so it needs no bolt holes.'],
  'altmill-mk2-4x4': ['Sienci Labs', 'AltMill MK2 4×4 base board', 'Screws on from underneath, so it needs no bolt holes.'],
  'onefinity-ww-jm-center': ['Onefinity', 'Woodworker or Journeyman main slat (QCW)', 'Screws on from underneath, so it needs no bolt holes. It takes five. Onefinity changed the Journeyman in 2026, so measure your frame first.'],
  'onefinity-ww-side': ['Onefinity', 'Woodworker side slat (QCW)', 'Screws on from underneath, so it needs no bolt holes. Measure your frame first.'],
  'onefinity-jm-side': ['Onefinity', 'Journeyman side slat (QCW)', 'Screws on from underneath, so it needs no bolt holes. Onefinity changed the Journeyman in 2026, so measure your frame first.'],
  'onefinity-foreman-center': ['Onefinity', 'Foreman middle slat (QCW)', 'Screws on from underneath, so it needs no bolt holes. It takes three. Measure your frame first.'],
  'onefinity-foreman-side': ['Onefinity', 'Foreman outside slat (QCW)', 'Screws on from underneath, so it needs no bolt holes. It takes two. Measure your frame first.'],
  'workbee-500x500': ['Ooznest', 'WorkBee Z1+ 500 × 500', ''], 'workbee-750x750': ['Ooznest', 'WorkBee Z1+ 750 × 750', ''], 'workbee-750x1000': ['Ooznest', 'WorkBee Z1+ 750 × 1000', ''],
  'workbee-1000x1000': ['Ooznest', 'WorkBee Z1+ 1000 × 1000', ''], 'workbee-1000x1500': ['Ooznest', 'WorkBee Z1+ 1000 × 1500', ''], 'workbee-1500x1500': ['Ooznest', 'WorkBee Z1+ 1500 × 1500', ''],
};
const IN = (mm) => Math.round((mm / 25.4) * 1e4) / 1e4;
const lib = JSON.parse(readFileSync(process.argv[2], 'utf8')), byId = new Map(lib.boards.map((b) => [b.id, b])), out = [], problems = [];
for (const [id, [maker, name, note, more = {}]] of Object.entries(USE)) {
  const b = byId.get(id);
  if (!b || !(b.width_x > 0 && b.depth_y > 0) || b.ready === 'No') { problems.push(id); continue; }
  const m = b.holes.find((h) => /^(Mounting|Table thread)/.test(h.purpose)), d = more.dowels && b.holes.find((h) => /^Dowel/.test(h.purpose));
  const at = m ? (more.only ? m.at.slice(0, more.only) : m.at) : [];
  if (at.some(([x, y]) => !(x > 0 && y > 0 && x < b.width_x && y < b.depth_y))) { problems.push(`${id}: a hole is off the board`); continue; }
  const cut = m && { ...(m.slot ? { slot: m.slot.map(IN) } : { through: IN(more.mount?.through || m.through) }), bore: IN(more.mount?.bore || m.counterbore), deep: IN(more.mount?.deep || m.counterbore_depth) };
  if (cut && !(cut.bore > 0 && cut.deep > 0)) { problems.push(`${id}: no counterbore`); continue; }
  const xs = d && [...new Set(d.at.map((p) => p[0]))].sort((p, q) => p - q), ys = d && [...new Set(d.at.map((p) => p[1]))].sort((p, q) => p - q);
  out.push({ id, maker, name, w: IN(b.width_x), h: IN(b.depth_y), ...(b.thickness ? { t: IN(b.thickness) } : {}), ...(b.corner_radius ? { r: IN(b.corner_radius) } : {}), n: b.pieces || 1,
    ...(cut ? { mount: { ...cut, at: at.map((p) => p.map(IN)) } } : {}), ...(d ? { dowel: { dia: IN(d.through), step: IN(xs[1] - xs[0]), x: IN(xs[0]), y: IN(ys[0]), n: d.at.length } } : {}), note, ...(more.by ? { by: more.by } : {}), src: b.source_url });
}
if (problems.length) { console.error('Not used:', problems.join('; ')); process.exit(1); }
writeFileSync(new URL('../shop/boards.js', import.meta.url), `// Made by tools/build-boards.mjs from the "Spoil board library" in Drive. Edit the library or the tool, not this file.\n// Inches, from the front left corner. t: the maker's board thickness. n: how many a machine takes. src: where the sizes come from.\nexport const BOARDS = [\n${out.map((b) => `  ${JSON.stringify(b)},`).join('\n')}\n];\n`);
console.log(`${out.length} boards`);
