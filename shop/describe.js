// Turns a plain-English request like "I need 10 rectangles that are 3" x 6" in 1/4 birch with 4 corner holes"
// into the fields of the Simple shape form. No server and no AI: just patterns, so it is instant and free.
import { figureAspect } from './pricing.js';
// parseRequest(text, MATERIALS) -> { found: {...}, said: ['10 pieces', '3″ × 6″ rectangle', ...], missing: [...] }

const WORDS = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, fifteen: 15, twenty: 20, thirty: 30, forty: 40, fifty: 50, hundred: 100, dozen: 12, pair: 2, couple: 2 };
const NUM = String.raw`(?:\d+\s+\d+\/\d+|\d+\/\d+|\d*\.\d+|\d+)`;
// "in" counts as inches unless it reads as the word "in" ("3 in white acrylic").
const UNIT = String.raw`(?:\s*(?:"|″|''|in\b\.?(?!\s+(?:clear|black|white|cast|acrylic|plexi\w*|baltic|birch|plywood|ply|mdf|pine|pvc|colou?r|hdpe|king|the|a|an|my|our)\b)|inch(?:es)?\b|'|′|ft\b|feet\b|foot\b|mm\b|cm\b))?`;
const SHAPE_WORDS = String.raw`rect(?:angle)?s?|squares?|circles?|discs?|disks?|rounds?|ovals?|ellipses?|stars?|hearts?|triangles?|diamonds?|pentagons?|hexagons?|heptagons?|octagons?|nonagons?|decagons?|dodecagons?|polygons?|panels?|pieces?|pcs|parts?|blanks?|boards?|sheets?|signs?|plates?|tiles?|coasters?|tags?|letters?|shapes?|cutouts?|cut-outs?|strips?|rails?|stiles?|slats?|shelves|shelf|spacers?|blocks?|brackets?|cleats?|battens?|blanks?|labels?|ornaments?|rings?|washers?|discs?|feet|legs?|pads?|trays?|bases?|backers?|backs?|tops?|dividers?|fillers?|shims?|templates?|stencils?|plaques?|nameplates?|keychains?|magnets?|hangers?|tiles?`;

function toNum(s) {
  s = s.trim();
  if (/^\d+\s+\d+\/\d+$/.test(s)) { const [w, f] = s.split(/\s+/); const [a, b] = f.split('/'); return +w + a / b; }
  if (/^\d+\/\d+$/.test(s)) { const [a, b] = s.split('/'); return b > 0 ? a / b : NaN; }
  return parseFloat(s);
}
function unitOf(u) {
  u = (u || '').trim().toLowerCase();
  if (/^(mm)/.test(u)) return 1 / 25.4;
  if (/^(cm)/.test(u)) return 1 / 2.54;
  if (/^('|′|ft|feet|foot)/.test(u) && u !== "''") return 12;
  return 1;
}
// A fraction straight after the second number of a size ("6x24 1/2", "6 by 24 1/2"), for the thickness rules. Not when the
// first number has a fraction too ("8 1/2 x 11 1/4"): then both are sizes.
const SIZE_FRAC = String.raw`(?<=(?:x|by|\*)\s*\d+(?:\.\d+)?\s)(?<!\d\/\d+\s*(?:"|''|in\b\.?|inch(?:es)?)?\s*(?:x|by|\*)\s*\d+(?:\.\d+)?\s)(\d+\/\d+)`;
const measureRe = new RegExp(`(${NUM})(${UNIT})`, 'gi');

// Materials people ask for that aren't in the price tool's list. Plain "maple"/"walnut" and so on also covers their plywood.
const OTHER = /\b(?:(?:red|blue|green|yellow|orange|pink|purple|gold|silver|bronze|mirror(?:ed)?|frosted|tinted|smoked?|gr[ae]y|colou?red|fluorescent|neon)\s+(?:\w+\s+)?(?:acrylic|plexi\w*)|(?:white |red |rift )?oak|walnut|maple|cherry|mahogany|sapele|ash|hickory|teak|cedar|bamboo|hardwood|melamine|particle ?board|hardboard|osb|alumin(?:i)?um|steel|brass|copper|acm|dibond|polycarbonate|lexan|delrin|nylon|corian|phenolic|gatorfoam|foam ?board|foam|leather|cardboard)\b/;
// "two dozen" -> 24, "twenty-five" -> 25, "1,000" -> 1000, before the other rules see them.
function plainNumbers(s) {
  const tens = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 }, ones = Object.keys(WORDS).filter((k) => WORDS[k] < 10 && k.length > 2);
  return s.replace(/(\d),(\d{3})\b/g, '$1$2')
    .replace(new RegExp(`\\b(${Object.keys(tens).join('|')})[\\s-]+(${ones.join('|')})\\b`, 'g'), (_, a, b) => tens[a] + WORDS[b])
    .replace(/\b(sixty|seventy|eighty|ninety)\b/g, (a) => tens[a])
    .replace(new RegExp(`\\b(\\d+|${Object.keys(WORDS).filter((k) => k.length > 2 && !['hundred', 'dozen', 'pair', 'couple'].includes(k)).join('|')}|a couple|a)\\s+(dozen|hundred)\\b(?:\\s+of\\b)?`, 'g'), (_, a, b) => (a === 'a' ? 1 : a === 'a couple' ? 2 : WORDS[a] || +a) * WORDS[b]);
}

export function parseRequest(text, MATERIALS) {
  const said = [], found = {};
  let t = ' ' + plainNumbers(String(text || '').toLowerCase())
    .replace(/[“”″]/g, '"').replace(/[‘’′]/g, "'").replace(/×/g, ' x ')
    .replace(/(\d)\s*-\s*(?=(?:inch|in\b|mm\b|cm\b|ft\b|foot\b|feet\b))/g, '$1 ')   // "12-inch" -> "12 inch"
    .replace(/\s+/g, ' ') + ' ';
  const take = (re, ok) => { const m = t.match(re); if (m && (!ok || ok(m))) { t = t.slice(0, m.index) + ' ' + t.slice(m.index + m[0].length); return m; } return null; };
  const thin = (m) => { const v = toNum(m[1]) * unitOf(m[2]); return v > 0 && v <= 1.5; };

  // Machine
  if (/\blaser/.test(t)) found.process = 'laser';
  else if (/\b(router|cnc|routed)\b/.test(t)) found.process = 'router';

  // Material
  let mat = null;
  // Materials added or renamed on the admin page, by their full or short name ("hard maple plywood", "maple ply").
  const own = Object.entries(MATERIALS).filter(([, m]) => (m.custom || m.renamed) && !m.hidden)
    .flatMap(([k, m]) => [m.name, m.short].filter(Boolean).map((n) => [k, n.toLowerCase()])).sort((a, b) => b[1].length - a[1].length)
    .find(([, n]) => t.includes(' ' + n + ' ') || t.includes(' ' + n.replace(/s$/, '') + ' '));
  // Something we don't stock: say so, or it would be priced as the material already picked ("oak plywood" as birch).
  // Prefinished birch and maple and white melamine are stocked; other maple, other prefinished woods, and other melamine colors aren't.
  const pre = /\bpre-?\s?finished\b/.test(t) && (/\bmaple\b/.test(t) ? 'maple-ply-prefinished' : /baltic|birch|plywood|\bply\b/.test(t) && !OTHER.test(t) ? 'baltic-birch-prefinished' : null)
    || (/\bmelamine\b/.test(t) && !/\b(?:black|gr[ae]y|almond|maple|oak|walnut|cherry|woodgrain|colou?red)\b/.test(t) ? 'melamine-white' : null);
  const stocked = !own && pre && MATERIALS[pre] && !MATERIALS[pre].hidden ? pre : null;
  const other = !own && !stocked && t.match(OTHER);
  if (own) mat = own[0];
  else if (stocked) mat = stocked;
  else if (other) found.special = other[0].trim();
  else if (/acrylic|plexi|perspex|lucite/.test(t)) mat = /black/.test(t) ? 'acrylic-black' : /white/.test(t) ? 'acrylic-white' : 'acrylic-clear';
  else if (/\bacx\b|cabinet[- ]grade/.test(t)) mat = 'acx';
  else if (/poplar/.test(t)) mat = 'poplar-ply';
  else if (/\bpine\b/.test(t)) mat = 'white-pine';
  else if (/utility/.test(t) && /baltic|birch|plywood|\bply\b/.test(t)) mat = 'baltic-birch-utility';
  else if (/baltic|birch|plywood|\bply\b/.test(t)) mat = 'baltic-birch';
  else if (/\bmdf\b/.test(t)) mat = 'mdf';
  else if (/colou?r ?board|solid[- ]colou?r hdpe/.test(t)) mat = 'colorboard';
  else if (/colou?r ?core|two[- ]colou?r|hdpe|king ?color/.test(t)) mat = 'colorcore';
  else if (/\bpvc\b|palight|sintra|komatex/.test(t)) mat = 'pvc';
  if (mat && MATERIALS[mat]) found.material = mat;

  // Hole distance from the edge: "1/2" from the edge", "1 inch in from the edges", "inset 3/4"", "3/4" inset"
  const ins = take(new RegExp(`(${NUM})(${UNIT})\\s*(?:in\\s+)?(?:from|off)\\s+(?:the\\s+)?(?:edges?|sides?|corners?)|\\binset\\s*(?:of\\s*)?(${NUM})(${UNIT})|(${NUM})(${UNIT})\\s*inset`, 'i'));
  if (ins) { const v = ins[1] ? toNum(ins[1]) * unitOf(ins[2]) : ins[3] ? toNum(ins[3]) * unitOf(ins[4]) : toNum(ins[5]) * unitOf(ins[6]); if (v > 0 && v < 12) found.holeInset = Math.round(v * 64) / 64; }

  // Figures: "5 pointed star", "six-point star", "star with 8 points", "hexagon", "7-sided polygon", "heart"
  const count = `(\\d+|${Object.keys(WORDS).join('|')})`;
  const cnt = (v) => WORDS[v] || parseInt(v, 10);
  const POLY = { triangle: 3, diamond: 4, pentagon: 5, hexagon: 6, heptagon: 7, octagon: 8, nonagon: 9, decagon: 10, dodecagon: 12 };
  // swap: replace a phrase like "five-point stars" with just "stars", so the size and quantity rules still see the shape word
  const swap = (re, keep) => { const m = t.match(re); if (m) t = t.replace(m[0], ' ' + keep(m) + ' '); return m; };
  let fig;
  if ((fig = swap(new RegExp(`\\b${count}\\s*-?\\s*(?:point(?:ed)?|pt\\.?)\\s*(stars?)`, 'i'), (m) => m[2]))) { found.shape = 'star'; found.sides = cnt(fig[1]); }
  else if ((fig = swap(new RegExp(`\\b(stars?)\\s*(?:with|of)\\s*${count}\\s*points?`, 'i'), (m) => m[1]))) { found.shape = 'star'; found.sides = cnt(fig[2]); }
  else if (/\bstars?\b/.test(t)) { found.shape = 'star'; found.sides = 5; }
  else if ((fig = swap(new RegExp(`\\b${count}\\s*-?\\s*sided\\s*(polygons?|shapes?)?|\\b(polygons?)\\s*(?:with|of)\\s*${count}\\s*sides`, 'i'), (m) => m[2] || m[3] || 'polygon'))) { found.shape = 'polygon'; found.sides = cnt(fig[1] || fig[4]); }
  else if ((fig = t.match(/\b(triangle|diamond|pentagon|hexagon|heptagon|octagon|nonagon|decagon|dodecagon)s?\b/))) { found.shape = 'polygon'; found.sides = POLY[fig[1]]; }
  else if (/\bhearts?\b/.test(t)) found.shape = 'heart';
  const figure = ['star', 'polygon', 'heart'].includes(found.shape);

  // Thickness: "1/4 thick", "1/4" birch", "6mm acrylic", "thickness 1/2"
  const matWord = String.raw`(?:clear |black |white |cast |utility |clear face |pre-?\s?finished )*(?:acrylic|plexi\w*|baltic|birch|plywood|ply|mdf|acx|cabinet|poplar|pine|pvc|palight|sintra|colou?r ?core|hdpe|colou?r ?board|melamine|pre-?\s?finished (?:\w+ )?maple${Object.values(MATERIALS).filter((m) => m.custom).flatMap((m) => [m.name, m.short]).filter(Boolean).map((n) => '|' + n.toLowerCase().split(' ')[0].replace(/[^a-z0-9]/g, '')).filter((x) => x.length > 2).join('')})`;
  let th = take(new RegExp(`(${NUM})(${UNIT})\\s*(?:-\\s*)?(?:thick(?:ness)?\\b)`, 'i'), thin)
    || take(new RegExp(`thick(?:ness)?(?: of| is|:)?\\s*(${NUM})(${UNIT})`, 'i'), thin)
    || take(new RegExp(`(${NUM})(${UNIT})\\s*(?:-\\s*)?(?=${matWord})`, 'i'), thin)
    // "6x24 1/2" pine": after the second size, a whole number and a fraction run together, and "24 1/2" is too thick to be
    // the thickness. Then the fraction is the thickness and the whole number the size: always before "thick", and before a
    // material only when that material comes in that thickness ("3 x 5 1/2 white acrylic" stays 5 1/2″ long).
    || take(new RegExp(`${SIZE_FRAC}(${UNIT})\\s*(?:-\\s*)?(?:thick(?:ness)?\\b)`, 'i'), thin)
    || take(new RegExp(`${SIZE_FRAC}(${UNIT})\\s*(?:-\\s*)?(?=${matWord})`, 'i'), (m) => {
      const v = toNum(m[1]) * unitOf(m[2]), mm = MATERIALS[found.material || mat || ''];
      return thin(m) && !!mm && Object.entries(mm.thicknesses).some(([k, x]) => !x.hidden && Math.abs(k - v) < 0.06);
    });
  if (th) {
    const v = toNum(th[1]) * unitOf(th[2]);
    const m = MATERIALS[found.material || mat || ''];
    if (m && v > 0 && v <= 1.5) {
      let best = null;
      for (const k of Object.keys(m.thicknesses).filter((x) => !m.thicknesses[x].hidden)) if (!best || Math.abs(k - v) < Math.abs(best - v)) best = k;
      if (best && Math.abs(best - v) < 0.06) found.thickness = best;
      else found.thicknessAsked = v;
    } else if (v > 0 && v <= 1.5) found.thicknessAsked = v;
  }

  // Holes: "4 holes", "2 1/4" holes at the top", "a hole in the center", "holes in the corners"
  const hole = take(new RegExp(`(?<!(?:x|by|\\*)\\s*)(\\d+|${Object.keys(WORDS).join('|')})?\\s*(?:(${NUM})(${UNIT})\\s*(?:diameter |dia\\.? |round |wide |across )?)?(?:corner |mounting |screw |drilled |round |through |thru )?holes?\\b(?:\\s*(?:of|at|that are|that is|that's|which is|,)?\\s*(${NUM})(${UNIT}))?([^.,;]*)`, 'i'));
  if (hole && !/no holes?|without holes?/.test(hole[0])) {
    let n = hole[1] ? (WORDS[hole[1]] || parseInt(hole[1], 10)) : null;
    // "4 holes": a bare whole number before "holes" is a count, not a size.
    if (hole[2] && !hole[3].trim() && /^\d+$/.test(hole[2].trim())) { if (!n) n = parseInt(hole[2], 10); hole[2] = null; }
    // "2 3/16" holes": with a plural, the whole number is a count and the fraction is the size.
    const mixed = hole[2] && /holes\b/.test(hole[0]) && !n && hole[2].trim().match(/^(\d+)\s+(\d+\/\d+)$/);
    if (mixed) { n = parseInt(mixed[1], 10); hole[2] = mixed[2]; }
    const where = (hole[6] || '') + ' ' + hole[0];
    let layout = null;
    if (/corner/.test(where) || n === 4) layout = 'corners';
    else if (/top|upper|hang/.test(where) && n === 1) layout = 'top1';
    else if (/top|upper|hang/.test(where) || n === 2) layout = 'top2';
    else if (/cent(er|re)|middle/.test(where) || n === 1) layout = 'center';
    if (layout) found.holes = layout;
    let hs = hole[2] ? toNum(hole[2]) * unitOf(hole[3]) : hole[4] ? toNum(hole[4]) * unitOf(hole[5]) : null;
    // "hole in the center, 2 inches across" / "hole in the middle with a diameter of 1/2"
    if (!hs) {
      const m = where.match(new RegExp(`(${NUM})(${UNIT})\\s*(?:in\\s+)?(?:diameter|dia\\.?|across|wide|round)|(?:diameter|dia\\.?)(?: of| is|:)?\\s*(${NUM})(${UNIT})`, 'i'));
      if (m) hs = m[1] ? toNum(m[1]) * unitOf(m[2]) : toNum(m[3]) * unitOf(m[4]);
    }
    if (hs > 0) found.holeSize = String(Math.abs(hs * 64 - Math.round(hs * 64)) < 0.15 ? Math.round(hs * 64) / 64 : Math.round(hs * 1000) / 1000);
    if (!layout) found.holesUnclear = true;
  }

  // Corner radius: "1/2" rounded corners", "rounded corners", "radius 1"
  const rc = take(new RegExp(`(?:(${NUM})(${UNIT})\\s*(?:radius\\s*)?(?:rounded |round |radius )corners?|(?:rounded|round|radius) corners?(?:\\s*(?:of)?\\s*(${NUM})(${UNIT}))?|corner radius(?: of)?\\s*(${NUM})(${UNIT}))`, 'i'));
  if (rc) {
    found.shape = 'rounded';
    const v = rc[1] ? toNum(rc[1]) * unitOf(rc[2]) : rc[3] ? toNum(rc[3]) * unitOf(rc[4]) : rc[5] ? toNum(rc[5]) * unitOf(rc[6]) : null;
    if (v) found.radius = Math.round(v * 1000) / 1000;
  }

  // Shape
  const isOval = /\b(ovals?|ellipses?|elliptical|oval-shaped)\b/.test(t);
  const isCircle = !isOval && /\b(circles?|circular|discs?|disks?|rounds?|round)\b/.test(t);
  if (!found.shape) found.shape = isOval ? 'oval' : isCircle ? 'circle' : 'rect';

  // Size, named: "4" tall by 12" wide", "12 wide x 4 high", "width 12, height 4", "36 long by 11 wide"
  const dim = (after, before) => {
    const m = take(new RegExp(`(${NUM})(${UNIT})\\s*(?:${after})\\b`, 'i')) || take(new RegExp(`\\b(?:${before})\\s*(?:of|is|:|=)?\\s*(${NUM})(${UNIT})`, 'i'));
    return m ? toNum(m[1]) * unitOf(m[2]) : null;
  };
  const W = dim('wide|in width|across', 'width|wide');
  const H = dim('tall|high|in height', 'height|tall|high');
  const L = dim('long|in length', 'length|long');
  const named = [W, H, L].filter((v) => v > 0).length;
  if (named >= 2) {
    found.width = W || L; found.height = H || L;
    if (found.shape === 'circle') found.shape = Math.abs(found.width - found.height) < 1e-6 ? 'circle' : 'oval';
  } else if (named === 1 && found.shape === 'circle') {
    found.width = W || H || L;
  } else if (named === 1 && figure) {
    // One size for a figure: draw it regular. A height sets the height; any other size sets the width.
    const a = figureAspect(found.shape, found.sides);
    if (H && !W && !L) { found.height = H; found.width = round(H / a); } else { found.width = W || L; found.height = round(found.width * a); }
  } else if (named === 1) {
    if (W || L) found.width = W || L; else found.height = H;
    if (/\bsquares?\b/.test(t) && found.width) found.height = found.width;
  }

  // Size: "3 x 6", "3" by 6"", "12 inch diameter", "4" circle", "radius 2"
  const pair = named ? null : take(new RegExp(`(${NUM})(${UNIT})\\s*(?:x|by|\\*)\\s*(${NUM})(${UNIT})`, 'i'));
  if (pair) {
    let a = toNum(pair[1]), b = toNum(pair[3]);
    const ua = pair[2].trim() ? unitOf(pair[2]) : pair[4].trim() ? unitOf(pair[4]) : 1, ub = pair[4].trim() ? unitOf(pair[4]) : ua;
    a *= ua; b *= ub;
    if (found.shape === 'circle') found.shape = 'rect';
    found.width = a; found.height = b;
  } else if (!named) {
    const dia = take(new RegExp(`(?:(${NUM})(${UNIT})\\s*(?:diameter|dia\\.?)|(?:diameter|dia\\.?)(?: of)?\\s*(${NUM})(${UNIT})|radius(?: of)?\\s*(${NUM})(${UNIT}))`, 'i'));
    if (dia) {
      const v = dia[1] ? toNum(dia[1]) * unitOf(dia[2]) : dia[3] ? toNum(dia[3]) * unitOf(dia[4]) : toNum(dia[5]) * unitOf(dia[6]) * 2;
      found.shape = found.shape === 'rect' && !/square/.test(t) ? 'circle' : found.shape;
      found.width = v; if (found.shape !== 'circle' && found.shape !== 'oval') found.height = v;
    } else {
      const before = (unitReq) => new RegExp(`(${NUM})(${unitReq ? UNIT.replace(/\)\?$/, ')') : UNIT})\\s*(?:-\\s*)?(?=(?:\\w+\\s){0,2}(?:squares?|circles?|discs?|disks?|rounds?|coasters?|tiles?|stars?|hearts?|triangles?|diamonds?|pentagons?|hexagons?|heptagons?|octagons?|nonagons?|decagons?|dodecagons?|polygons?))`, 'i');
      const one = take(new RegExp(`(?<=(?:squares?|circles?|discs?|disks?|coasters?|tiles?|stars?|hearts?|triangles?|diamonds?|pentagons?|hexagons?|heptagons?|octagons?|nonagons?|decagons?|dodecagons?|polygons?)(?:\\s+(?:signs?|plaques?|coasters?|tags?|blanks?|panels?|cutouts?|ornaments?|pieces?))?\\s*(?:that are|of|at|,)?\\s*)(${NUM})(${UNIT.replace(/\)\?$/, ')')})`, 'i'))
        || take(before(true));
      if (one) {
        const v = toNum(one[1]) * unitOf(one[2]);
        const a = figure ? figureAspect(found.shape, found.sides) : 1;   // a figure's one size is its bigger side
        found.width = a > 1 ? round(v / a) : v; found.height = a > 1 ? v : round(v * a);
        if (!isCircle && !figure && found.shape !== 'rounded') found.shape = 'rect';
      }
    }
  }

  // Quantity: "10 rectangles", "qty 25", "25 pcs", "a dozen", "x10", "10 of them"
  const q = take(new RegExp(`(?:qty|quantity|count)\\s*(?:of|:)?\\s*(\\d+)|\\b(\\d+|${Object.keys(WORDS).join('|')})\\s*(?:x\\s+)?(?:(?:clear|black|white|small|large|big|identical|matching|same|more|of|the|these|those|them|\\w+ inch|\\w+")\\s+){0,3}(?:${SHAPE_WORDS})\\b|\\bx\\s*(\\d+)\\b|\\b(\\d+)\\s*(?:of them|copies|times|each)\\b`, 'i'));
  if (q) {
    const v = q[1] || q[2] || q[3] || q[4];
    const n = WORDS[v] || parseInt(v, 10);
    if (n > 0) found.qty = n;
  } else if (/\b(a|one|an)\s+(?:${SHAPE_WORDS})\b/i.test(text)) found.qty = 1;

  // What we understood, in words.
  const M = MATERIALS[found.material];
  const f = (n) => fmt(n);
  if (found.qty) said.push(`${found.qty} piece${found.qty > 1 ? 's' : ''}`);
  if (found.width && (found.height || found.shape === 'circle'))
    said.push(found.shape === 'circle' ? `${f(found.width)} circle` : `${f(found.width)} × ${f(found.height ?? found.width)} ${figureName(found) || (found.shape === 'oval' ? 'oval' : found.shape === 'rounded' ? 'with rounded corners' : 'rectangle')}`);
  if (M) said.push(`${found.thickness ? M.thicknesses[found.thickness].label.split(' ')[0] + ' ' : ''}${M.short}`);
  if (found.holes) said.push({ corners: '4 holes in the corners', top2: '2 holes at the top', top1: '1 hole at the top', center: '1 hole in the center' }[found.holes] + (found.holeSize ? `, ${f(+found.holeSize)}` : '') + (found.holeInset ? `, ${f(found.holeInset)} from the edge` : ''));
  if (found.process) said.push(found.process === 'laser' ? 'on the laser' : 'on the router');
  const missing = [];
  if (!found.width && !found.height) missing.push('a size, like 3 x 6 or a 4" circle');
  else if (!found.width) missing.push('the width');
  else if (found.shape === 'oval' && !found.height) missing.push('the oval\'s height, like 12" wide by 4" tall');
  else if (found.shape !== 'circle' && !found.height) missing.push('the height, like 12" wide by 4" tall');
  if (found.thicknessAsked && M) missing.push(`${f(found.thicknessAsked)} isn't a thickness we stock in ${M.short}; pick one below`);
  if (found.special) missing.push(`a different material: ${found.special} is special order, so ask us for a quote`);
  if (found.holesUnclear) missing.push('where the holes go (center, top, or corners)');
  return { found, said, missing };
}

function round(v) { return Math.round(v * 100) / 100; }

function figureName(f) {
  const P = { 3: 'triangle', 4: 'diamond', 5: 'pentagon', 6: 'hexagon', 7: 'heptagon', 8: 'octagon', 9: 'nonagon', 10: 'decagon', 12: 'dodecagon' };
  if (f.shape === 'star') return `${f.sides}-point star`;
  if (f.shape === 'polygon') return P[f.sides] || `${f.sides}-sided polygon`;
  if (f.shape === 'heart') return 'heart';
  return '';
}

function fmt(n) {
  const t = Math.round(n * 64);
  if (Math.abs(t / 64 - n) > 1e-4) return (Math.round(n * 100) / 100) + '″';
  const whole = Math.floor(t / 64); let num = t % 64, den = 64;
  while (num && num % 2 === 0) { num /= 2; den /= 2; }
  return (whole ? whole + (num ? ' ' : '') : '') + (num ? `${num}/${den}` : '') + '″';
}
