// Writes shop/sign-fonts.js: the sign designer's fonts, each with its own name drawn in it, so the menu shows every face without downloading 22 fonts.
//   node tools/build-sign-fonts.mjs      (after adding a WOFF to fonts/signs/, its license to LICENSES.txt, and a line here)
import { readFileSync, writeFileSync } from 'node:fs';
import { readFont } from '../shop/letters.js';
const LIST = [
  ['Bold', 'alfa-slab-one Alfa Slab', 'anton Anton', 'bebas-neue Bebas Neue', 'fredoka Fredoka', 'montserrat Montserrat', 'oswald Oswald', 'big-shoulders-display Big Shoulders', 'saira-stencil-one Stencil'],
  ['Classic', 'cinzel Cinzel', 'libre-baskerville Baskerville', 'playfair-display Playfair', 'abril-fatface Abril Fatface'],
  ['Script', 'lobster Lobster', 'pacifico Pacifico', 'yellowtail Yellowtail', 'kaushan-script Kaushan', 'dancing-script Dancing', 'great-vibes Great Vibes'],
  ['Rustic', 'rye Rye', 'permanent-marker Marker', 'special-elite Typewriter', 'pirata-one Pirata'],
];
const rows = LIST.flatMap(([kind, ...fonts]) => fonts.map((x) => {
  const id = x.split(' ')[0], name = x.slice(id.length + 1), b = readFileSync(new URL(`../fonts/signs/${id}.woff`, import.meta.url)), { font } = readFont(b.buffer.slice(b.byteOffset, b.byteOffset + b.length));
  const p = font.getPath(name, 0, 0, 100, { kerning: true }), q = p.getBoundingBox(), box = [q.x1 - 2, q.y1 - 2, q.x2 - q.x1 + 4, q.y2 - q.y1 + 4].map(Math.round);
  return `  { id: '${id}', name: '${name}', kind: '${kind}', box: '${box.join(' ')}', art: '${p.toPathData(0)}' },`;
}));
writeFileSync(new URL('../shop/sign-fonts.js', import.meta.url), `// Made by tools/build-sign-fonts.mjs; change the list there. The sign designer's fonts (files and licenses in fonts/signs/). WOFF, because the page
// reads the outlines itself. art: the font's own name drawn in it, for the menu.
export const FONTS = [
${rows.join('\n')}
];
export const fontUrl = (id) => \`fonts/signs/\${id}.woff\`;
`);
console.log(`${rows.length} fonts`);
