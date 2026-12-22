// Reads an SVG or DXF drawing and measures it: overall size, total cut length, and how many
// separate cut paths (each one is a pierce). Plain JavaScript with no browser features, so the
// Custom Cut page and the checkout server run exactly the same measurement.
//
// parseDrawing(text, fileName) -> { kind, contours, unitsGuess, warnings }   (coordinates in file units)
// measure(drawing, units)       -> { width, height, cutLength, pierces, insideRadius, scale, units }  (inches)
//   insideRadius: the tightest inside corner or hole, in inches (0 = a sharp inside corner, null = none).
//   A router bit can't cut an inside corner tighter than its own radius, so this decides which bits a part needs.

export const UNIT_CHOICES = {
  auto: 'As saved',
  in: 'Inches',
  mm: 'Millimeters',
  cm: 'Centimeters',
  px96: 'Pixels (96 per inch)',
  pt72: 'Points (72 per inch)',
};
const IN_PER = { in: 1, mm: 1 / 25.4, cm: 1 / 2.54, px96: 1 / 96, pt72: 1 / 72, ft: 12, m: 1 / 0.0254, pc: 1 / 6 };

// ---------- geometry helpers ----------
const STEPS = 24;
function arcPoints(cx, cy, rx, ry, phi, t1, dt, steps) {
  const pts = [], cos = Math.cos(phi), sin = Math.sin(phi);
  const n = Math.max(4, Math.ceil(steps || (Math.abs(dt) / (Math.PI * 2)) * 64));
  for (let i = 0; i <= n; i++) {
    const t = t1 + (dt * i) / n, x = rx * Math.cos(t), y = ry * Math.sin(t);
    pts.push([cx + x * cos - y * sin, cy + x * sin + y * cos]);
  }
  return pts;
}
function cubic(p0, p1, p2, p3) {
  const out = [];
  for (let i = 1; i <= STEPS; i++) {
    const t = i / STEPS, u = 1 - t;
    out.push([u * u * u * p0[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t * t * t * p3[0],
      u * u * u * p0[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t * t * t * p3[1]]);
  }
  return out;
}
function quad(p0, p1, p2) {
  const out = [];
  for (let i = 1; i <= STEPS; i++) {
    const t = i / STEPS, u = 1 - t;
    out.push([u * u * p0[0] + 2 * u * t * p1[0] + t * t * p2[0], u * u * p0[1] + 2 * u * t * p1[1] + t * t * p2[1]]);
  }
  return out;
}
// SVG elliptical arc from p0 to p (endpoint parameterization), as points after p0.
function svgArc(p0, rx, ry, angle, large, sweep, p) {
  if (!rx || !ry) return [p];
  rx = Math.abs(rx); ry = Math.abs(ry);
  const phi = (angle * Math.PI) / 180, cos = Math.cos(phi), sin = Math.sin(phi);
  const dx = (p0[0] - p[0]) / 2, dy = (p0[1] - p[1]) / 2;
  const x1 = cos * dx + sin * dy, y1 = -sin * dx + cos * dy;
  let lam = (x1 * x1) / (rx * rx) + (y1 * y1) / (ry * ry);
  if (lam > 1) { rx *= Math.sqrt(lam); ry *= Math.sqrt(lam); }
  const num = rx * rx * ry * ry - rx * rx * y1 * y1 - ry * ry * x1 * x1;
  const den = rx * rx * y1 * y1 + ry * ry * x1 * x1;
  let co = Math.sqrt(Math.max(0, num / den)); if (large === sweep) co = -co;
  const cx1 = (co * rx * y1) / ry, cy1 = (-co * ry * x1) / rx;
  const cx = cos * cx1 - sin * cy1 + (p0[0] + p[0]) / 2, cy = sin * cx1 + cos * cy1 + (p0[1] + p[1]) / 2;
  const ang = (ux, uy, vx, vy) => { const a = Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy); return a; };
  const t1 = ang(1, 0, (x1 - cx1) / rx, (y1 - cy1) / ry);
  let dt = ang((x1 - cx1) / rx, (y1 - cy1) / ry, (-x1 - cx1) / rx, (-y1 - cy1) / ry);
  if (!sweep && dt > 0) dt -= 2 * Math.PI; else if (sweep && dt < 0) dt += 2 * Math.PI;
  const pts = arcPoints(cx, cy, rx, ry, phi, t1, dt);
  pts.shift(); pts[pts.length - 1] = p;
  return pts;
}

// ---------- SVG ----------
const mul = (a, b) => [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]];
const ID = [1, 0, 0, 1, 0, 0];
function parseTransform(s) {
  let m = ID;
  if (!s) return m;
  const re = /(matrix|translate|scale|rotate|skewX|skewY)\s*\(([^)]*)\)/g;
  let r;
  while ((r = re.exec(s))) {
    const a = (r[2].match(/-?[\d.]+(?:e-?\d+)?/gi) || []).map(Number);
    let t = ID;
    switch (r[1]) {
      case 'matrix': if (a.length === 6) t = a; break;
      case 'translate': t = [1, 0, 0, 1, a[0] || 0, a[1] || 0]; break;
      case 'scale': t = [a[0], 0, 0, a.length > 1 ? a[1] : a[0], 0, 0]; break;
      case 'rotate': {
        const q = ((a[0] || 0) * Math.PI) / 180, c = Math.cos(q), n = Math.sin(q);
        t = [c, n, -n, c, 0, 0];
        if (a.length === 3) t = mul(mul([1, 0, 0, 1, a[1], a[2]], t), [1, 0, 0, 1, -a[1], -a[2]]);
        break;
      }
      case 'skewX': t = [1, 0, Math.tan(((a[0] || 0) * Math.PI) / 180), 1, 0, 0]; break;
      case 'skewY': t = [1, Math.tan(((a[0] || 0) * Math.PI) / 180), 0, 1, 0, 0]; break;
    }
    m = mul(m, t);
  }
  return m;
}
const apply = (m, p) => [m[0] * p[0] + m[2] * p[1] + m[4], m[1] * p[0] + m[3] * p[1] + m[5]];
function attrs(s) {
  const o = {}, re = /([\w:-]+)\s*=\s*("([^"]*)"|'([^']*)')/g;
  let r;
  while ((r = re.exec(s))) o[r[1]] = r[3] !== undefined ? r[3] : r[4];
  // style="display:none" and similar
  if (o.style) for (const decl of o.style.split(';')) { const [k, v] = decl.split(':').map((x) => x && x.trim()); if (k && v && !(k in o)) o[k] = v; }
  return o;
}
const len = (s) => { const v = parseFloat(s); return isFinite(v) ? v : 0; };

function pathToContours(d) {
  const out = [];
  const toks = d.match(/[a-zA-Z]|-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi) || [];
  let i = 0, cmd = '', cur = [0, 0], start = [0, 0], pts = null, lastCtrl = null, lastCmd = '';
  const n = () => parseFloat(toks[i++]);
  const isNum = () => i < toks.length && !/^[a-zA-Z]$/.test(toks[i]);
  const flush = (closed) => { if (pts && pts.length > 1) out.push({ pts, closed }); pts = null; };
  while (i < toks.length) {
    if (/^[a-zA-Z]$/.test(toks[i])) cmd = toks[i++];
    else if (!cmd) { i++; continue; }
    const rel = cmd === cmd.toLowerCase(), C = cmd.toUpperCase();
    const P = (x, y) => (rel ? [cur[0] + x, cur[1] + y] : [x, y]);
    if (C === 'Z') { if (pts) { pts.push(start.slice()); flush(true); } cur = start.slice(); lastCtrl = null; lastCmd = 'Z'; continue; }
    if (!isNum()) { continue; }
    switch (C) {
      case 'M': { flush(false); const p = P(n(), n()); cur = p; start = p.slice(); pts = [p]; cmd = rel ? 'l' : 'L'; lastCtrl = null; break; }
      case 'L': { const p = P(n(), n()); (pts || (pts = [cur])).push(p); cur = p; lastCtrl = null; break; }
      case 'H': { const x = n(); const p = [rel ? cur[0] + x : x, cur[1]]; (pts || (pts = [cur])).push(p); cur = p; lastCtrl = null; break; }
      case 'V': { const y = n(); const p = [cur[0], rel ? cur[1] + y : y]; (pts || (pts = [cur])).push(p); cur = p; lastCtrl = null; break; }
      case 'C': { const c1 = P(n(), n()), c2 = P(n(), n()), p = P(n(), n()); (pts || (pts = [cur])).push(...cubic(cur, c1, c2, p)); lastCtrl = c2; cur = p; break; }
      case 'S': { const c1 = lastCtrl && /[CS]/i.test(lastCmd) ? [2 * cur[0] - lastCtrl[0], 2 * cur[1] - lastCtrl[1]] : cur; const c2 = P(n(), n()), p = P(n(), n()); (pts || (pts = [cur])).push(...cubic(cur, c1, c2, p)); lastCtrl = c2; cur = p; break; }
      case 'Q': { const c = P(n(), n()), p = P(n(), n()); (pts || (pts = [cur])).push(...quad(cur, c, p)); lastCtrl = c; cur = p; break; }
      case 'T': { const c = lastCtrl && /[QT]/i.test(lastCmd) ? [2 * cur[0] - lastCtrl[0], 2 * cur[1] - lastCtrl[1]] : cur; const p = P(n(), n()); (pts || (pts = [cur])).push(...quad(cur, c, p)); lastCtrl = c; cur = p; break; }
      case 'A': { const rx = n(), ry = n(), ang = n(), la = n(), sw = n(), p = P(n(), n()); (pts || (pts = [cur])).push(...svgArc(cur, rx, ry, ang, !!la, !!sw, p)); cur = p; lastCtrl = null; break; }
      default: i++;
    }
    lastCmd = cmd;
  }
  flush(false);
  return out;
}

function parseSvg(text) {
  const warnings = new Set();
  const contours = [];
  const stack = [ID];
  let skipDepth = 0, rootInPerUnit = null, unitsGuess = 'px96';
  if (/Adobe Illustrator/i.test(text)) unitsGuess = 'pt72';
  const clean = text.replace(/<!--[\s\S]*?-->/g, '').replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, '');
  const re = /<(\/?)([a-zA-Z][\w:.-]*)([^>]*?)(\/?)>/g;
  const SKIP = /^(defs|clipPath|mask|symbol|style|script|title|desc|metadata|marker|pattern|linearGradient|radialGradient|filter|sodipodi:namedview)$/i;
  let r, seenRoot = false;
  while ((r = re.exec(clean))) {
    const [, close, tag, rest, selfClose] = r;
    const name = tag.replace(/^svg:/, '');
    if (close) { if (skipDepth) { if (SKIP.test(name) || skipDepth > 1) skipDepth--; if (SKIP.test(name)) continue; continue; } if (/^(g|svg|a|switch)$/i.test(name)) stack.pop(); continue; }
    if (skipDepth) { if (!selfClose) skipDepth++; continue; }
    if (SKIP.test(name)) { if (!selfClose) skipDepth = 1; continue; }
    const a = attrs(rest);
    if (a.display === 'none' || a.visibility === 'hidden') { if (!selfClose && /^(g|svg|a)$/i.test(name)) skipDepth = 1; continue; }
    let m = mul(stack[stack.length - 1], parseTransform(a.transform));
    if (/^svg$/i.test(name)) {
      if (!seenRoot) {
        seenRoot = true;
        const vb = (a.viewBox || '').split(/[\s,]+/).map(Number);
        const wm = /^([\d.]+)\s*(mm|cm|in|pt|pc|px)?$/i.exec((a.width || '').trim());
        if (wm && wm[2] && !/px/i.test(wm[2])) {
          const wIn = parseFloat(wm[1]) * IN_PER[wm[2].toLowerCase()];
          rootInPerUnit = vb.length === 4 && vb[2] > 0 ? wIn / vb[2] : IN_PER[wm[2].toLowerCase()];
        }
        if (vb.length === 4) m = mul(m, [1, 0, 0, 1, -vb[0], -vb[1]]);
      }
      if (!selfClose) stack.push(m);
      continue;
    }
    if (/^(g|a|switch)$/i.test(name)) { if (!selfClose) stack.push(m); continue; }
    if (/^(text|tspan|textPath)$/i.test(name)) { warnings.add('text'); if (!selfClose) skipDepth = 1; continue; }
    if (/^image$/i.test(name)) { warnings.add('image'); continue; }
    if (/^use$/i.test(name)) { warnings.add('use'); continue; }
    let cs = [];
    switch (name.toLowerCase()) {
      case 'path': cs = pathToContours(a.d || ''); break;
      case 'rect': {
        const x = len(a.x), y = len(a.y), w = len(a.width), h = len(a.height);
        let rx = len(a.rx || a.ry), ry = len(a.ry || a.rx);
        rx = Math.min(rx, w / 2); ry = Math.min(ry, h / 2);
        if (w > 0 && h > 0) {
          if (rx > 0 && ry > 0) cs = pathToContours(`M${x + rx},${y} H${x + w - rx} A${rx},${ry} 0 0 1 ${x + w},${y + ry} V${y + h - ry} A${rx},${ry} 0 0 1 ${x + w - rx},${y + h} H${x + rx} A${rx},${ry} 0 0 1 ${x},${y + h - ry} V${y + ry} A${rx},${ry} 0 0 1 ${x + rx},${y} Z`);
          else cs = [{ pts: [[x, y], [x + w, y], [x + w, y + h], [x, y + h], [x, y]], closed: true }];
        }
        break;
      }
      case 'circle': { const r0 = len(a.r); if (r0 > 0) cs = [{ pts: arcPoints(len(a.cx), len(a.cy), r0, r0, 0, 0, Math.PI * 2), closed: true }]; break; }
      case 'ellipse': { const rx = len(a.rx), ry = len(a.ry); if (rx > 0 && ry > 0) cs = [{ pts: arcPoints(len(a.cx), len(a.cy), rx, ry, 0, 0, Math.PI * 2), closed: true }]; break; }
      case 'line': cs = [{ pts: [[len(a.x1), len(a.y1)], [len(a.x2), len(a.y2)]], closed: false }]; break;
      case 'polyline': case 'polygon': {
        const v = (a.points || '').match(/-?[\d.]+(?:e-?\d+)?/gi) || [];
        const pts = []; for (let k = 0; k + 1 < v.length; k += 2) pts.push([+v[k], +v[k + 1]]);
        if (pts.length > 1) { if (name.toLowerCase() === 'polygon') pts.push(pts[0].slice()); cs = [{ pts, closed: name.toLowerCase() === 'polygon' }]; }
        break;
      }
    }
    for (const c of cs) contours.push({ pts: c.pts.map((p) => apply(m, p)), closed: c.closed });
  }
  return { kind: 'svg', contours, unitsGuess: rootInPerUnit ? { custom: rootInPerUnit } : unitsGuess, warnings: [...warnings] };
}

// ---------- DXF ----------
function parseDxf(text) {
  const lines = text.split(/\r?\n/);
  const pairs = [];
  for (let i = 0; i + 1 < lines.length; i += 2) pairs.push([parseInt(lines[i], 10), lines[i + 1].trim()]);
  const warnings = new Set();
  let insunits = 0;
  for (let i = 0; i < pairs.length; i++) if (pairs[i][0] === 9 && pairs[i][1] === '$INSUNITS') { const nx = pairs[i + 1]; if (nx && nx[0] === 70) insunits = parseInt(nx[1], 10); break; }
  // find ENTITIES section
  let i = 0;
  for (; i < pairs.length - 1; i++) if (pairs[i][0] === 0 && pairs[i][1] === 'SECTION' && pairs[i + 1][0] === 2 && pairs[i + 1][1] === 'ENTITIES') { i += 2; break; }
  const ents = [];
  let curE = null;
  for (; i < pairs.length; i++) {
    const [c, v] = pairs[i];
    if (c === 0) { if (curE) ents.push(curE); if (v === 'ENDSEC') { curE = null; break; } curE = { type: v, g: [] }; continue; }
    if (curE) curE.g.push([c, v]);
  }
  if (curE) ents.push(curE);
  const segs = [];
  const get = (e, c, d = 0) => { const f = e.g.find((x) => x[0] === c); return f ? parseFloat(f[1]) : d; };
  const bulgeSeg = (p0, p1, b) => {
    if (!b) return [p1];
    const th = 4 * Math.atan(b), dx = p1[0] - p0[0], dy = p1[1] - p0[1], chord = Math.hypot(dx, dy);
    if (!chord) return [p1];
    const r = chord / (2 * Math.sin(th / 2)), mx = (p0[0] + p1[0]) / 2, my = (p0[1] + p1[1]) / 2;
    const h = r * Math.cos(th / 2), nx = -dy / chord, ny = dx / chord;
    const cx = mx + nx * h, cy = my + ny * h;
    const a0 = Math.atan2(p0[1] - cy, p0[0] - cx);
    const pts = arcPoints(cx, cy, Math.abs(r), Math.abs(r), 0, a0, th); pts.shift(); pts[pts.length - 1] = p1;
    return pts;
  };
  for (let k = 0; k < ents.length; k++) {
    const e = ents[k];
    switch (e.type) {
      case 'LINE': segs.push({ pts: [[get(e, 10), get(e, 20)], [get(e, 11), get(e, 21)]], closed: false }); break;
      case 'CIRCLE': { const r = get(e, 40); if (r > 0) segs.push({ pts: arcPoints(get(e, 10), get(e, 20), r, r, 0, 0, Math.PI * 2), closed: true }); break; }
      case 'ARC': {
        const r = get(e, 40), a0 = (get(e, 50) * Math.PI) / 180; let a1 = (get(e, 51) * Math.PI) / 180;
        if (a1 <= a0) a1 += Math.PI * 2;
        if (r > 0) segs.push({ pts: arcPoints(get(e, 10), get(e, 20), r, r, 0, a0, a1 - a0), closed: false });
        break;
      }
      case 'ELLIPSE': {
        const cx = get(e, 10), cy = get(e, 20), mx = get(e, 11), my = get(e, 21), ratio = get(e, 40, 1);
        let t0 = get(e, 41, 0), t1 = get(e, 42, Math.PI * 2); if (t1 <= t0) t1 += Math.PI * 2;
        const rx = Math.hypot(mx, my);
        segs.push({ pts: arcPoints(cx, cy, rx, rx * ratio, Math.atan2(my, mx), t0, t1 - t0), closed: Math.abs(t1 - t0 - Math.PI * 2) < 1e-6 });
        break;
      }
      case 'LWPOLYLINE': {
        const flags = get(e, 70); const verts = []; let v = null;
        for (const [c, val] of e.g) { if (c === 10) { v = [parseFloat(val), 0, 0]; verts.push(v); } else if (c === 20 && v) v[1] = parseFloat(val); else if (c === 42 && v) v[2] = parseFloat(val); }
        if (verts.length > 1) {
          const closed = !!(flags & 1), pts = [[verts[0][0], verts[0][1]]];
          const last = closed ? verts.length : verts.length - 1;
          for (let j = 0; j < last; j++) { const a = verts[j], b = verts[(j + 1) % verts.length]; pts.push(...bulgeSeg([a[0], a[1]], [b[0], b[1]], a[2])); }
          segs.push({ pts, closed });
        }
        break;
      }
      case 'POLYLINE': {
        const flags = get(e, 70); const verts = [];
        while (ents[k + 1] && ents[k + 1].type === 'VERTEX') { k++; const ve = ents[k]; verts.push([get(ve, 10), get(ve, 20), get(ve, 42)]); }
        if (ents[k + 1] && ents[k + 1].type === 'SEQEND') k++;
        if (verts.length > 1) {
          const closed = !!(flags & 1), pts = [[verts[0][0], verts[0][1]]];
          const last = closed ? verts.length : verts.length - 1;
          for (let j = 0; j < last; j++) { const a = verts[j], b = verts[(j + 1) % verts.length]; pts.push(...bulgeSeg([a[0], a[1]], [b[0], b[1]], a[2])); }
          segs.push({ pts, closed });
        }
        break;
      }
      case 'SPLINE': {
        const fit = [], ctrl = []; let p = null, q = null;
        for (const [c, val] of e.g) {
          if (c === 10) { p = [parseFloat(val), 0]; ctrl.push(p); } else if (c === 20 && p) p[1] = parseFloat(val);
          if (c === 11) { q = [parseFloat(val), 0]; fit.push(q); } else if (c === 21 && q) q[1] = parseFloat(val);
        }
        let pts = fit.length > 1 ? fit : ctrl;
        if (pts === ctrl) for (let s = 0; s < 3 && pts.length > 2; s++) { // Chaikin smoothing toward the curve
          const nx = [pts[0]]; for (let j = 0; j < pts.length - 1; j++) { const a = pts[j], b = pts[j + 1]; nx.push([0.75 * a[0] + 0.25 * b[0], 0.75 * a[1] + 0.25 * b[1]], [0.25 * a[0] + 0.75 * b[0], 0.25 * a[1] + 0.75 * b[1]]); } nx.push(pts[pts.length - 1]); pts = nx;
        }
        if (pts.length > 1) segs.push({ pts, closed: !!(get(e, 70) & 1) });
        break;
      }
      case 'INSERT': warnings.add('block'); break;
      case 'TEXT': case 'MTEXT': warnings.add('text'); break;
      case 'DIMENSION': case 'HATCH': case 'POINT': case 'SEQEND': case 'VERTEX': case 'ATTRIB': break;
      default: break;
    }
  }
  // DXF is y-up; flip so drawings show the right way up.
  for (const s of segs) s.pts = s.pts.map(([x, y]) => [x, -y]);
  const U = { 1: 'in', 2: 'ft', 4: 'mm', 5: 'cm', 6: 'm' }[insunits];
  return { kind: 'dxf', contours: segs, unitsGuess: U || 'unitless', warnings: [...warnings] };
}

// Join open pieces that meet end to end, so a shape drawn as separate lines counts as one cut path.
function chain(contours, tol) {
  const closed = contours.filter((c) => c.closed), open = contours.filter((c) => !c.closed).map((c) => c.pts.slice());
  const near = (a, b) => Math.abs(a[0] - b[0]) <= tol && Math.abs(a[1] - b[1]) <= tol;
  const out = [];
  while (open.length) {
    let cur = open.pop(), grew = true;
    while (grew) {
      grew = false;
      for (let j = 0; j < open.length; j++) {
        const o = open[j], h = cur[0], t = cur[cur.length - 1];
        if (near(t, o[0])) cur = cur.concat(o.slice(1));
        else if (near(t, o[o.length - 1])) cur = cur.concat(o.slice(0, -1).reverse());
        else if (near(h, o[o.length - 1])) cur = o.concat(cur.slice(1));
        else if (near(h, o[0])) cur = o.slice().reverse().concat(cur.slice(1));
        else continue;
        open.splice(j, 1); grew = true; break;
      }
    }
    out.push({ pts: cur, closed: near(cur[0], cur[cur.length - 1]) });
  }
  return closed.concat(out);
}

export function parseDrawing(text, fileName = '') {
  const ext = (fileName.split('.').pop() || '').toLowerCase();
  if (ext === 'svg' || /^\s*(<\?xml|<svg|<!DOCTYPE svg)/i.test(text)) return parseSvg(text);
  if (ext === 'dxf' || /^\s*0\s*\r?\n\s*SECTION/.test(text)) return parseDxf(text);
  throw new Error('unsupported');
}

// Units: 'auto' uses what the file says (or a sensible guess); otherwise one of UNIT_CHOICES.
export function inchesPerUnit(drawing, units) {
  if (units && units !== 'auto' && IN_PER[units]) return IN_PER[units];
  const g = drawing.unitsGuess;
  if (g && typeof g === 'object') return g.custom;
  if (g && IN_PER[g]) return IN_PER[g];
  // Unitless DXF: inches if it fits on a sheet in inches, otherwise millimeters.
  const b = bounds(drawing.contours);
  return Math.max(b.w, b.h) > 98 ? IN_PER.mm : 1;
}
export function autoUnitsLabel(drawing) {
  const g = drawing.unitsGuess;
  if (g && typeof g === 'object') return 'size set in the file';
  return { in: 'inches', mm: 'millimeters', cm: 'centimeters', ft: 'feet', m: 'meters', px96: 'pixels, 96 per inch', pt72: 'points, 72 per inch (Illustrator)', unitless: 'no units saved, guessed from the size' }[g] || 'guessed';
}

function bounds(contours) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const c of contours) for (const [x, y] of c.pts) { if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y; }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}
function plen(pts) { let s = 0; for (let i = 1; i < pts.length; i++) s += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); return s; }

function area2(pts) { let a = 0; for (let i = 0, n = pts.length; i < n; i++) { const p = pts[i], q = pts[(i + 1) % n]; a += p[0] * q[1] - q[0] * p[1]; } return a; }
function inside(pt, pts) {
  let c = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i], [xj, yj] = pts[j];
    if ((yi > pt[1]) !== (yj > pt[1]) && pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}
// Which shapes are part outlines and which are holes, and the tightest inside corner.
// Each closed shape is either a part outline or a hole/cutout (inside another outline): depth counts how
// many shapes contain it (even = outline, odd = hole). parent is the smallest shape around it.
// On an outline, corners that bend inward are inside corners; on a hole, every corner is. A sharp corner
// (a bend of more than about 30 degrees at one point) counts as 0; a curve counts as its radius.
function structure(cs, tol) {
  const clean = cs.map((c) => {
    if (!c.closed) return null;
    const pts = [];
    for (const p of c.pts) if (!pts.length || Math.hypot(p[0] - pts[pts.length - 1][0], p[1] - pts[pts.length - 1][1]) > tol) pts.push(p);
    if (pts.length > 2 && Math.hypot(pts[0][0] - pts[pts.length - 1][0], pts[0][1] - pts[pts.length - 1][1]) <= tol) pts.pop();
    return pts.length > 2 ? pts : null;
  });
  const n = cs.length, limit = 4000;
  const boxes = cs.map((c) => bounds([c]));
  const area = clean.map((p) => (p ? Math.abs(area2(p)) / 2 : 0));
  const depth = new Array(n).fill(-1), parent = new Array(n).fill(-1);
  let best = null;
  const closedIdx = clean.map((p, i) => (p ? i : -1)).filter((i) => i >= 0).slice(0, limit);
  for (const i of closedIdx) {
    const pts = clean[i], bi = boxes[i];
    let d = 0, par = -1;
    const counted = new Set();   // a shape drawn twice on top of itself counts once
    for (const j of closedIdx) {
      if (j === i) continue;
      const bj = boxes[j];
      if (area[j] <= area[i] || bi.x < bj.x || bi.y < bj.y || bi.x + bi.w > bj.x + bj.w || bi.y + bi.h > bj.y + bj.h) continue;
      if (inside(pts[0], clean[j])) {
        const key = `${bj.x.toPrecision(6)},${bj.y.toPrecision(6)},${bj.w.toPrecision(6)},${bj.h.toPrecision(6)}`;
        if (counted.has(key)) continue;
        counted.add(key); d++; if (par < 0 || area[j] < area[par]) par = j;
      }
    }
    depth[i] = d; parent[i] = par;
    if (best === 0) continue;
    const dir = Math.sign(area2(pts)) * (d % 2 === 1 ? -1 : 1);
    const m = pts.length;
    for (let k = 0; k < m; k++) {
      const a = pts[(k - 1 + m) % m], b = pts[k], c = pts[(k + 1) % m];
      const ux = b[0] - a[0], uy = b[1] - a[1], vx = c[0] - b[0], vy = c[1] - b[1];
      const turn = Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
      if (turn * dir >= -0.01) continue;           // straight, or bending away from the material
      const r = Math.abs(turn) > 0.52 ? 0 : ((Math.hypot(ux, uy) + Math.hypot(vx, vy)) / 2) / Math.abs(turn);
      if (best === null || r < best) best = r;
      if (best === 0) break;
    }
  }
  return { best, depth, parent, area };
}

export function measure(drawing, units) {
  const k = inchesPerUnit(drawing, units);
  let cs = drawing.contours.filter((c) => c.pts.length > 1 && plen(c.pts) > 0);
  const b0 = bounds(cs);
  cs = chain(cs, Math.max(b0.w, b0.h) * 1e-5 + 1e-6);
  const b = bounds(cs);
  let L = 0; for (const c of cs) L += plen(c.pts);
  const st = structure(cs, Math.max(b.w, b.h) * 1e-6 + 1e-9);
  const tight = st.best;
  // Common file problems: the same shape drawn twice on top of itself, and specks too small to cut.
  const seen = new Set(); let duplicates = 0, tiny = 0;
  const r3 = (n) => Math.round(n * k * 200);
  for (const c of cs) {
    const cb = bounds([c]);
    if (Math.max(cb.w, cb.h) * k < 0.03) { tiny++; continue; }
    const key = [r3(cb.x), r3(cb.y), r3(cb.w), r3(cb.h), r3(plen(c.pts))].join(',');
    if (seen.has(key)) duplicates++; else seen.add(key);
  }
  return {
    width: Math.round(b.w * k * 1000) / 1000,
    height: Math.round(b.h * k * 1000) / 1000,
    cutLength: Math.round(L * k * 10) / 10,
    pierces: cs.length,
    openPaths: cs.filter((c) => !c.closed).length,
    duplicates, tiny,
    insideRadius: tight === null ? null : Math.round(tight * k * 1000) / 1000,
    ...featureGroups(cs, st, k),
    scale: k,
    bounds: b,
    contours: cs,
  };
}

// Features a customer can set: holes and cutouts (closed shapes inside an outline) and loose lines,
// grouped when they are the same size so twenty identical holes are set once.
// role per contour: 'outline' (always cut out), 'feature' (in groups), or 'island' (a shape inside a hole;
// cut out with the hole, or left standing if that hole is pocketed).
export const MAX_GROUPS = 150;
function featureGroups(cs, st, k) {
  const role = cs.map((c, i) => (!c.closed || st.depth[i] < 0 ? 'feature' : st.depth[i] % 2 === 1 ? 'feature' : st.depth[i] === 0 ? 'outline' : 'island'));
  const groups = [], byKey = new Map(), groupOf = new Array(cs.length).fill(-1);
  const q = (n, step) => Math.round((n * k) / step) * step;
  cs.forEach((c, i) => {
    if (role[i] !== 'feature') return;
    const b = bounds([c]);
    const w = q(Math.max(b.w, b.h), 0.01), h = q(Math.min(b.w, b.h), 0.01), len = q(plen(c.pts), 0.05);
    const key = `${c.closed ? 'c' : 'o'}:${w.toFixed(2)}:${h.toFixed(2)}:${len.toFixed(2)}`;
    let g = byKey.get(key);
    if (g === undefined) {
      if (groups.length >= MAX_GROUPS) { role[i] = 'outline'; return; }
      g = groups.length; byKey.set(key, g);
      groups.push({ closed: !!c.closed, w: +w.toFixed(3), h: +h.toFixed(3), len: +(plen(c.pts) * k).toFixed(2), area: +(st.area[i] * k * k).toFixed(3), n: 0 });
    }
    groups[g].n++; groupOf[i] = g;
  });
  // An island takes the group of the hole around it.
  cs.forEach((c, i) => { if (role[i] === 'island') { let p = st.parent[i]; while (p >= 0 && role[p] === 'island') p = st.parent[p]; groupOf[i] = p >= 0 ? groupOf[p] : -1; if (groupOf[i] < 0) role[i] = 'outline'; } });
  return { groups, role, groupOf, parent: st.parent };
}

// How wide the V-carved shapes are. A 90 degree V bit goes as deep as the distance to the nearest edge, so the area more than
// D inches from every edge is the part that needs a flat bottom at depth D. withCarve() returns the groups of a measured
// drawing, and for each closed one set to V-carve adds:
//   wide: the area (sq in) more than i/64 inch from the edge, for i = 0, 1, 2... (trailing zeros left off)
//   inner: the length of the islands inside it (the hole in an O), which the V bit traces too
// The page, checkout, and tools/quote.mjs all call this before pricing. Worked out once per group, only when needed.
export const WIDE_STEP = 1 / 64;
export function withCarve(m, ops) {
  const memo = m.carveMemo || (m.carveMemo = new Map());
  return m.groups.map((g, i) => {
    if (!g.closed || !/^v/.test(String((ops || [])[i]))) return g;
    if (!memo.has(i)) memo.set(i, carveShape(m, i));
    return { ...g, ...memo.get(i) };
  });
}
function carveShape(m, g) {
  const k = m.scale, at = m.role.findIndex((r, i) => r === 'feature' && m.groupOf[i] === g);
  const isl = m.contours.filter((c, i) => m.role[i] === 'island' && m.parent[i] === at);
  const inner = isl.reduce((s, c) => s + plen(c.pts) * k, 0);
  const b = bounds([m.contours[at]]), W = b.w * k, H = b.h * k;
  const cell = Math.max(0.01, Math.sqrt((W * H) / 80000), Math.max(W, H) / 4000);
  const nx = Math.ceil(W / cell) + 2, ny = Math.ceil(H / cell) + 2, FAR = 1e12;
  const d2 = new Float64Array(nx * ny);   // 0 outside the shape; the squared distance (in cells) to the outside, inside it
  const rings = [m.contours[at], ...isl].map((c) => c.pts.map(([x, y]) => [((x - b.x) * k) / cell + 1, ((y - b.y) * k) / cell + 1]));
  const rows = Array.from({ length: ny }, () => []);
  for (const r of rings) for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [x0, y0] = r[j], [x1, y1] = r[i];
    if (y0 === y1) continue;
    const lo = Math.min(y0, y1), hi = Math.max(y0, y1);
    for (let y = Math.max(0, Math.ceil(lo - 0.5)); y < ny && y + 0.5 < hi; y++) rows[y].push(x0 + ((y + 0.5 - y0) * (x1 - x0)) / (y1 - y0));
  }
  rows.forEach((xs, y) => {
    xs.sort((p, q) => p - q);
    for (let i = 0; i + 1 < xs.length; i += 2) for (let x = Math.max(0, Math.ceil(xs[i] - 0.5)); x < nx && x + 0.5 < xs[i + 1]; x++) d2[y * nx + x] = FAR;
  });
  // Exact distance transform, one line at a time (Felzenszwalb and Huttenlocher).
  const n = Math.max(nx, ny), f = new Float64Array(n), v = new Int32Array(n), z = new Float64Array(n + 1);
  const line = (start, step, len) => {
    for (let i = 0; i < len; i++) f[i] = d2[start + i * step];
    let t = 0; v[0] = 0; z[0] = -Infinity; z[1] = Infinity;
    for (let q = 1; q < len; q++) {
      let s;
      do { const p = v[t]; s = (f[q] + q * q - f[p] - p * p) / (2 * q - 2 * p); } while (s <= z[t] && --t >= 0);
      t++; v[t] = q; z[t] = s; z[t + 1] = Infinity;
    }
    t = 0;
    for (let q = 0; q < len; q++) { while (z[t + 1] < q) t++; d2[start + q * step] = (q - v[t]) * (q - v[t]) + f[v[t]]; }
  };
  for (let x = 0; x < nx; x++) line(x, nx, ny);
  for (let y = 0; y < ny; y++) line(y * nx, 1, nx);
  const wide = [];
  for (const q of d2) {
    if (q <= 0) continue;
    const top = Math.min(Math.floor(((Math.sqrt(q) - 0.5) * cell) / WIDE_STEP), 64);   // the edge is half a cell short of the next cell's center
    wide[top] = (wide[top] || 0) + 1;
  }
  let sum = 0;
  for (let i = wide.length - 1; i >= 0; i--) { sum += (wide[i] || 0) * cell * cell; wide[i] = Math.round(sum * 1000) / 1000; }
  return { wide, inner: Math.round(inner * 100) / 100 };
}

// An SVG path string of the drawing, scaled to inches and moved to the origin, for previews.
export function previewPath(m, maxPoints = 40000) {
  const k = m.scale, b = m.bounds;
  let total = 0; for (const c of m.contours) total += c.pts.length;
  const stride = Math.max(1, Math.ceil(total / maxPoints));
  const f = (n) => (Math.round(n * 1000) / 1000).toString();
  return m.contours.map((c) => {
    const pts = c.pts.filter((_, i) => i % stride === 0 || i === c.pts.length - 1);
    return 'M' + pts.map(([x, y]) => `${f((x - b.x) * k)},${f((y - b.y) * k)}`).join('L') + (c.closed ? 'Z' : '');
  }).join('');
}

// One SVG path string per contour (same scale and origin as previewPath), for drawing features separately.
export function previewParts(m, maxPoints = 30000) {
  const k = m.scale, b = m.bounds;
  let total = 0; for (const c of m.contours) total += c.pts.length;
  const stride = Math.max(1, Math.ceil(total / maxPoints));
  const f = (n) => (Math.round(n * 1000) / 1000).toString();
  return m.contours.map((c) => {
    const pts = c.pts.filter((_, i) => i % stride === 0 || i === c.pts.length - 1);
    return 'M' + pts.map(([x, y]) => `${f((x - b.x) * k)},${f((y - b.y) * k)}`).join('L') + (c.closed ? 'Z' : '');
  });
}
