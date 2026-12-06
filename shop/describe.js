// Turns a plain-English request like "I need 10 rectangles that are 3" x 6" in 1/4 birch with 4 corner holes"
// into the fields of the Simple shape form. No server and no AI: just patterns, so it is instant and free.
// parseRequest(text, MATERIALS) -> { found: {...}, said: ['10 pieces', '3″ × 6″ rectangle', ...], missing: [...] }

const WORDS = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, fifteen: 15, twenty: 20, thirty: 30, forty: 40, fifty: 50, hundred: 100, dozen: 12, pair: 2, couple: 2 };
const NUM = String.raw`(?:\d+\s+\d+\/\d+|\d+\/\d+|\d*\.\d+|\d+)`;
// "in" counts as inches unless it reads as the word "in" ("3 in white acrylic").
const UNIT = String.raw`(?:\s*(?:"|″|''|in\b\.?(?!\s+(?:clear|black|white|cast|acrylic|plexi\w*|baltic|birch|plywood|ply|mdf|pvc|colou?r|hdpe|king|the|a|an|my|our)\b)|inch(?:es)?\b|'|′|ft\b|feet\b|foot\b|mm\b|cm\b))?`;
const SHAPE_WORDS = String.raw`rect(?:angle)?s?|squares?|circles?|discs?|disks?|rounds?|panels?|pieces?|pcs|parts?|blanks?|boards?|sheets?|signs?|plates?|tiles?|coasters?|tags?|letters?|shapes?|cutouts?|cut-outs?`;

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
const measureRe = new RegExp(`(${NUM})(${UNIT})`, 'gi');

export function parseRequest(text, MATERIALS) {
  const said = [], found = {};
  let t = ' ' + String(text || '').toLowerCase().replace(/[“”]/g, '"').replace(/[‘’]/g, "'").replace(/×/g, ' x ').replace(/\s+/g, ' ') + ' ';
  const take = (re, ok) => { const m = t.match(re); if (m && (!ok || ok(m))) { t = t.replace(m[0], ' '); return m; } return null; };
  const thin = (m) => { const v = toNum(m[1]) * unitOf(m[2]); return v > 0 && v <= 1.5; };

  // Machine
  if (/\blaser/.test(t)) found.process = 'laser';
  else if (/\b(router|cnc|routed)\b/.test(t)) found.process = 'router';

  // Material
  let mat = null;
  if (/acrylic|plexi|perspex|lucite/.test(t)) mat = /black/.test(t) ? 'acrylic-black' : /white/.test(t) ? 'acrylic-white' : 'acrylic-clear';
  else if (/\bacx\b|cabinet[- ]grade/.test(t)) mat = 'acx';
  else if (/poplar/.test(t)) mat = 'poplar-ply';
  else if (/baltic|birch|plywood|\bply\b/.test(t)) mat = 'baltic-birch';
  else if (/\bmdf\b/.test(t)) mat = 'mdf';
  else if (/colou?r ?core|hdpe|king ?color/.test(t)) found.special = 'ColorCore';
  else if (/\bpvc\b|palight|sintra|komatex/.test(t)) mat = 'pvc';
  if (mat && MATERIALS[mat]) found.material = mat;

  // Thickness: "1/4 thick", "1/4" birch", "6mm acrylic", "thickness 1/2"
  const matWord = String.raw`(?:clear |black |white |cast )?(?:acrylic|plexi\w*|baltic|birch|plywood|ply|mdf|acx|cabinet|poplar|pvc|palight|sintra|colou?r ?core|hdpe)`;
  let th = take(new RegExp(`(${NUM})(${UNIT})\\s*(?:-\\s*)?(?:thick(?:ness)?\\b)`, 'i'), thin)
    || take(new RegExp(`thick(?:ness)?(?: of| is|:)?\\s*(${NUM})(${UNIT})`, 'i'), thin)
    || take(new RegExp(`(${NUM})(${UNIT})\\s*(?:-\\s*)?(?=${matWord})`, 'i'), thin);
  if (th) {
    const v = toNum(th[1]) * unitOf(th[2]);
    const m = MATERIALS[found.material || mat || ''];
    if (m && v > 0 && v <= 1.5) {
      let best = null;
      for (const k of Object.keys(m.thicknesses)) if (!best || Math.abs(k - v) < Math.abs(best - v)) best = k;
      if (best && Math.abs(best - v) < 0.06) found.thickness = best;
      else found.thicknessAsked = v;
    } else if (v > 0 && v <= 1.5) found.thicknessAsked = v;
  }

  // Holes: "4 holes", "2 1/4" holes at the top", "a hole in the center", "holes in the corners"
  const hole = take(new RegExp(`(\\d+|${Object.keys(WORDS).join('|')})?\\s*(?:(${NUM})(${UNIT})\\s*(?:diameter |dia\\.? )?)?(?:mounting |screw |drilled )?holes?\\b(?:\\s*(?:of|at|that are)?\\s*(${NUM})(${UNIT}))?([^.,;]*)`, 'i'));
  if (hole && !/no holes?|without holes?/.test(hole[0])) {
    let n = hole[1] ? (WORDS[hole[1]] || parseInt(hole[1], 10)) : null;
    // "4 holes": a bare whole number before "holes" is a count, not a size.
    if (hole[2] && !hole[3].trim() && /^\d+$/.test(hole[2].trim())) { if (!n) n = parseInt(hole[2], 10); hole[2] = null; }
    const where = hole[6] || '';
    let layout = null;
    if (/corner/.test(where) || n === 4) layout = 'corners';
    else if (/top|upper|hang/.test(where) || n === 2) layout = 'top2';
    else if (/cent(er|re)|middle/.test(where) || n === 1) layout = 'center';
    if (layout) found.holes = layout;
    const hs = hole[2] ? toNum(hole[2]) * unitOf(hole[3]) : hole[4] ? toNum(hole[4]) * unitOf(hole[5]) : null;
    if (hs && hs < 1) {
      const sizes = [0.125, 0.1875, 0.25, 0.375];
      found.holeSize = String(sizes.reduce((a, b) => (Math.abs(b - hs) < Math.abs(a - hs) ? b : a)));
    }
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
  const isCircle = /\b(circles?|discs?|disks?|rounds?|round)\b/.test(t);
  if (!found.shape) found.shape = isCircle ? 'circle' : 'rect';

  // Size: "3 x 6", "3" by 6"", "12 inch diameter", "4" circle", "radius 2"
  const pair = take(new RegExp(`(${NUM})(${UNIT})\\s*(?:x|by|\\*)\\s*(${NUM})(${UNIT})`, 'i'));
  if (pair) {
    let a = toNum(pair[1]), b = toNum(pair[3]);
    const ua = pair[2].trim() ? unitOf(pair[2]) : pair[4].trim() ? unitOf(pair[4]) : 1, ub = pair[4].trim() ? unitOf(pair[4]) : ua;
    a *= ua; b *= ub;
    if (found.shape === 'circle') found.shape = 'rect';
    found.width = a; found.height = b;
  } else {
    const dia = take(new RegExp(`(?:(${NUM})(${UNIT})\\s*(?:diameter|dia\\.?|wide|across)|(?:diameter|dia\\.?)(?: of)?\\s*(${NUM})(${UNIT})|radius(?: of)?\\s*(${NUM})(${UNIT}))`, 'i'));
    if (dia) {
      const v = dia[1] ? toNum(dia[1]) * unitOf(dia[2]) : dia[3] ? toNum(dia[3]) * unitOf(dia[4]) : toNum(dia[5]) * unitOf(dia[6]) * 2;
      found.shape = found.shape === 'rect' && !/square/.test(t) ? 'circle' : found.shape;
      found.width = v; if (found.shape !== 'circle') found.height = v;
    } else {
      const before = (unitReq) => new RegExp(`(${NUM})(${unitReq ? UNIT.replace(/\)\?$/, ')') : UNIT})\\s*(?:-\\s*)?(?=(?:\\w+\\s){0,2}(?:squares?|circles?|discs?|disks?|rounds?|coasters?|tiles?))`, 'i');
      const one = take(new RegExp(`(?<=(?:squares?|circles?|discs?|disks?|coasters?|tiles?)\\s*(?:that are|of|at|,)?\\s*)(${NUM})(${UNIT.replace(/\)\?$/, ')')})`, 'i'))
        || take(before(true));
      if (one) {
        const v = toNum(one[1]) * unitOf(one[2]);
        found.width = v; found.height = v;
        if (!isCircle && found.shape !== 'rounded') found.shape = 'rect';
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
  if (found.width) said.push(found.shape === 'circle' ? `${f(found.width)} circle` : `${f(found.width)} × ${f(found.height ?? found.width)} ${found.shape === 'rounded' ? 'with rounded corners' : 'rectangle'}`);
  if (M) said.push(`${found.thickness ? M.thicknesses[found.thickness].label.split(' ')[0] + ' ' : ''}${M.short}`);
  if (found.holes) said.push({ corners: '4 holes in the corners', top2: '2 holes at the top', center: '1 hole in the center' }[found.holes] + (found.holeSize ? `, ${f(+found.holeSize)}` : ''));
  if (found.process) said.push(found.process === 'laser' ? 'on the laser' : 'on the router');
  const missing = [];
  if (!found.width) missing.push('a size, like 3 x 6 or a 4" circle');
  if (found.thicknessAsked && M) missing.push(`${f(found.thicknessAsked)} isn't a thickness we stock in ${M.short}; pick one below`);
  if (found.special) missing.push(`a different material: ${found.special} is special order, so ask us for a quote`);
  if (found.holesUnclear) missing.push('where the holes go (center, top, or corners)');
  return { found, said, missing };
}

function fmt(n) {
  const t = Math.round(n * 64);
  if (Math.abs(t / 64 - n) > 1e-4) return (Math.round(n * 100) / 100) + '″';
  const whole = Math.floor(t / 64); let num = t % 64, den = 64;
  while (num && num % 2 === 0) { num /= 2; den /= 2; }
  return (whole ? whole + (num ? ' ' : '') : '') + (num ? `${num}/${den}` : '') + '″';
}
