// Checks a drawing sent to the connector before shop/drawing.js reads it. Anyone can call the connector, and some files make
// the parser or the measuring run for a very long time: a number after Z in an SVG path and a huge DXF arc angle never
// finish, and unclosed tags and very long names take time that grows with the square of their length.
// preflight(text, kind) runs on the raw text; checkShapes(drawing) runs on the parsed drawing, before any measuring.
// Both return '' when the drawing is fine, else a sentence for the customer.
export const LIMITS = { shapes: 5000, points: 200000, carvePoints: 60000, estimate: 300000, work: 3e8 };
// The upload on the price page is for people with bigger files, so it allows more.
export const UPLOAD_LIMITS = { shapes: 20000, points: 1000000, carvePoints: 1000000, estimate: 1500000, work: 2e9 };
const CONTACT = 'https://hudsoncnc.com/contact';
const TOO_BIG = `This drawing has too much detail to price online. Simplify it, or send it to the shop for a quote at ${CONTACT}.`;
const UNREADABLE = 'We could not read this file. Save it as a plain SVG or DXF and try again.';

export function preflight(text, kind, limits = LIMITS) {
  return kind === 'svg' ? preflightSvg(text, limits) : preflightDxf(text, limits);
}

const count = (s, re) => (s.match(re) || []).length;
// How many points each number in a path can turn into (drawing.js: 24 per curve, up to 64 per arc).
const PER_NUMBER = { c: 4, s: 6, q: 6, t: 12, a: 10 };

function preflightSvg(text, limits) {
  // Unclosed comments and CDATA blocks: each one is searched to the end of the file.
  for (const [open, close] of [['<!--', '-->'], ['<![CDATA[', ']]>']]) {
    const last = text.lastIndexOf(close);
    let at = last < 0 ? 0 : last, n = 0;
    while ((at = text.indexOf(open, at)) >= 0) { if (++n > 5) return UNREADABLE; at += open.length; }
  }
  const clean = text.replace(/<!--[\s\S]*?-->/g, '').replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, '');
  if (clean.length - clean.lastIndexOf('>') > 500) return UNREADABLE;   // a tag that never ends
  const tags = /<(\/?)([a-zA-Z][\w:.-]*)([^>]*?)(\/?)>/g;
  let r, n = 0, points = 0;
  while ((r = tags.exec(clean))) {
    if (++n > limits.shapes * 6) return TOO_BIG;
    const rest = r[3];
    if (/[\w:-]{300}/.test(rest.replace(/"[^"]*"|'[^']*'/g, '""'))) return UNREADABLE;
    const a = {}, re = /([\w:-]+)\s*=\s*("([^"]*)"|'([^']*)')/g;
    let m;
    while ((m = re.exec(rest))) a[m[1]] = m[3] !== undefined ? m[3] : m[4];
    if (a.style) for (const decl of a.style.split(';')) { const [k, v] = decl.split(':').map((x) => x && x.trim()); if (k && v && !(k in a)) a[k] = v; }
    for (const k of ['id', 'inkscape:label', 'data-name']) if (a[k] && a[k].length > 300) return UNREADABLE;
    if (a.transform && a.transform.length > 2000) return UNREADABLE;
    const name = r[2].replace(/^svg:/, '').toLowerCase();
    if (name === 'circle' || name === 'ellipse') points += 65;
    else if (name === 'rect') points += a.rx || a.ry ? 80 : 5;
    if (a.d) {
      const toks = a.d.match(/[a-zA-Z]|-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi) || [];
      let per = 1, z = false;
      for (const t of toks) {
        if (/^[a-zA-Z]$/.test(t)) { z = t === 'z' || t === 'Z'; per = PER_NUMBER[t.toLowerCase()] || 1; }
        else { if (z) return UNREADABLE; points += per; }   // a number after Z never finishes in the parser
        if (points > limits.estimate) return TOO_BIG;
      }
    }
    if (a.points) points += count(a.points, /-?[\d.]+(?:e-?\d+)?/gi) / 2;
    if (points > limits.estimate) return TOO_BIG;
  }
  return '';
}

function preflightDxf(text, limits) {
  const lines = text.split(/\r?\n/);
  let points = 0, type = '';
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const code = parseInt(lines[i], 10), v = lines[i + 1].trim();
    if (code === 0) { type = v; if (v === 'CIRCLE' || v === 'ARC' || v === 'ELLIPSE') points += 65; else if (v === 'LINE') points += 2; }
    else if (code === 8 && v.length > 255) return UNREADABLE;   // a layer name
    else if (code === 10) points += type === 'SPLINE' ? 8 : 1;
    else if (code === 11 && type === 'SPLINE') points += 1;
    else if (code === 42 && type !== 'ELLIPSE' && parseFloat(v)) points += 64;   // a curved polyline segment
    // Arc angles (degrees) and ellipse start and end (radians): a huge one asks for billions of points.
    if ((type === 'ARC' && (code === 50 || code === 51)) || (type === 'ELLIPSE' && (code === 41 || code === 42))) { if (Math.abs(parseFloat(v)) > 100000) return UNREADABLE; }
    if (points > limits.estimate) return TOO_BIG;
  }
  return '';
}

export function checkShapes(drawing, carving, limits = LIMITS) {
  if (drawing.contours.length > limits.shapes) return TOO_BIG;
  let points = 0;
  for (const c of drawing.contours) {
    points += c.pts.length;
    if (points > limits.points) return TOO_BIG;
    for (const [x, y] of c.pts) if (!(Math.abs(x) < 1e7 && Math.abs(y) < 1e7)) return UNREADABLE;
  }
  // Working out which shape sits inside which takes about closed shapes × points.
  if (drawing.contours.filter((c) => c.closed).length * points > limits.work) return TOO_BIG;
  if (carving && points > limits.carvePoints) return `This drawing has too much detail to price V-carving here. Simplify it, or send it to the shop for a quote at ${CONTACT}.`;
  return '';
}
