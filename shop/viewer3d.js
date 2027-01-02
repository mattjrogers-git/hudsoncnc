// The 3D view: draws a part from solid.js that people can spin, and plays the bit cutting it out. Loaded only when there's a drawing to
// show, so the page itself stays light. Nothing here knows about prices or the page around it, so other builders can use it too.
//
//   const v = createViewer(host, { reduced, onPick, onPlay })   puts a canvas in host; throws where the browser has no 3D
//   v.show(model, look, { lift })     draw a model (from solid.js) in a material (from lookOf)
//   v.mark(runs, warnRuns)            outline some shapes in blue, and others in amber
//   v.play() / v.pause() / v.seek(0..1) / v.stop()    Play the cut
//   v.reset(), v.zoom(f), v.big(on), v.dispose()
import * as T from './vendor/three.js';
import { buildSolid, buildPaths, groupAt } from './solid.js';

// ---------- materials ----------
const NAMED = { black: '#1d1f22', white: '#f3f3ef', blue: '#1f4f9e', red: '#c0272d', green: '#1f6a45', brown: '#5b3c29', tan: '#cfb78f', yellow: '#f0c02e', orange: '#e56b22' };
const hex = (n) => NAMED[String(n).trim().toLowerCase()] || null;
const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const mix = (a, b, f) => { const x = rgb(a), y = rgb(b); return '#' + x.map((v, i) => Math.round(v + (y[i] - v) * f).toString(16).padStart(2, '0')).join(''); };
// What a material looks like: mat is one of MATERIALS in pricing.js, key its name there, t the sheet's real thickness in inches.
export function lookOf(mat, { key = '', t = 0.25, color = '', laser = false } = {}) {
  const [a, b] = mat.tones, wood = mat.group === 'Wood', mm = t * 25.4;
  const look = { face: a, edge: b, kind: 'plain', rough: 0.75, clear: false, plies: 0, cap: 0, core: '', line: wood ? '#4a2c14' : '#5c6469' };
  if (/birch/.test(key)) Object.assign(look, { kind: 'ply', plies: Math.max(3, Math.round(mm / 1.4) | 1) });
  else if (/poplar|acx|ply/.test(key) && wood) Object.assign(look, { kind: 'ply', plies: /acx/.test(key) ? 7 : Math.max(3, Math.round(mm / 1.8) | 1) });
  else if (/melamine/.test(key)) Object.assign(look, { edge: '#c2a27a', rough: 0.4 }); // white faces, raw core on the cut edge
  else if (wood && mat.grain) look.kind = 'solid';
  else if (key === 'acrylic-clear') Object.assign(look, { clear: true, rough: 0.06, line: '#ffffff' });
  else if (mat.group === 'Acrylic') Object.assign(look, { rough: 0.12, line: /black/.test(key) ? '#c9ced2' : '#7b848a' });
  else if (mat.sign) {
    const [f, c] = String(color).split('/'), fc = hex(f) || a, cc = hex(c) || '';
    Object.assign(look, { face: fc, edge: mix(fc, '#000000', 0.12), rough: 0.6, line: cc || mix(fc, '#000000', 0.45) });
    if (cc) Object.assign(look, { core: cc, cap: Math.min(0.05 / t, 0.3) });
  }
  if (laser && wood) look.burnt = '#3d2617';
  return look;
}
const canvas = (w, h, draw) => { const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h); return c; };
let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
function texture(c, srgb = true) { const x = new T.CanvasTexture(c); if (srgb) x.colorSpace = T.SRGBColorSpace; x.wrapS = x.wrapT = T.RepeatWrapping; x.flipY = false; x.anisotropy = 4; return x; }
// The color at each depth, top to bottom: the layers of plywood, or a sign board's core.
function layers(look) {
  const at = (v) => {
    if (look.burnt) return look.burnt;
    if (look.core) return v < look.cap || v > 1 - look.cap ? look.face : look.core;
    if (look.kind === 'ply') return Math.floor(v * look.plies) % 2 ? mix(look.edge, '#6b4522', 0.34) : mix(look.face, look.edge, 0.35);
    return mix(look.face, look.edge, look.kind === 'solid' ? 0.6 : 0.75);
  };
  return at;
}
function edgeTexture(look) {
  const at = layers(look);
  seed = 11;
  return texture(canvas(128, 256, (g, w, h) => {
    for (let y = 0; y < h; y++) { g.fillStyle = at((y + 0.5) / h); g.fillRect(0, y, w, 1); }
    if (look.kind === 'ply' && !look.burnt) for (let i = 1; i < look.plies; i++) { g.fillStyle = 'rgba(70,40,16,.45)'; g.fillRect(0, Math.round((i / look.plies) * h) - 1, w, 2); }
    if (look.kind !== 'plain' || look.burnt) for (let i = 0; i < 260; i++) { g.fillStyle = `rgba(60,34,12,${rnd() * 0.12})`; g.fillRect(rnd() * w, rnd() * h, 2 + rnd() * 16, 1); }
  }));
}
function grainTexture(look, base) {
  seed = 23;
  return texture(canvas(512, 512, (g, w, h) => {
    g.fillStyle = base; g.fillRect(0, 0, w, h);
    if (look.kind === 'plain') return;
    const n = look.kind === 'solid' ? 90 : 150;
    for (let i = 0; i < n; i++) {
      const x = rnd() * w, a = rnd() * (look.kind === 'solid' ? 0.2 : 0.11), amp = 3 + rnd() * 9, ph = rnd() * 6.28, k = 1 + Math.floor(rnd() * 2);
      g.strokeStyle = rnd() < 0.72 ? `rgba(128,82,36,${a})` : `rgba(255,246,226,${a * 1.6})`; g.lineWidth = 0.6 + rnd() * 3.4;
      for (const off of [-w, 0, w]) { g.beginPath(); for (let y = 0; y <= h; y += 16) g.lineTo(x + off + Math.sin((y / h) * 6.2832 * k + ph) * amp, y); g.stroke(); }
    }
  }));
}
function materials(look) {
  const edge = edgeTexture(look), at = layers(look), list = [edge], std = (o) => { const m = new T.MeshStandardMaterial({ roughness: look.rough, metalness: 0, ...o }); list.push(m); return m; };
  const grain = grainTexture(look, look.face); list.push(grain);
  if (look.clear) {
    const c = (o) => std({ color: '#cfeaf0', transparent: true, depthWrite: false, side: T.DoubleSide, envMapIntensity: 1.3, ...o });
    const face = c({ opacity: 0.2 }), frost = std({ color: '#eef6f8', roughness: 0.8, transparent: true, opacity: 0.82 });
    return { face, under: face, wall: c({ color: '#7fc4cf', opacity: 0.42 }), slope: frost, floor: () => frost, waste: c({ opacity: 0.16 }), wasteWall: c({ color: '#7fc4cf', opacity: 0.25 }), cover: std({ color: '#d9eef2', transparent: true, opacity: 0.55 }), dispose: () => list.forEach((x) => x.dispose()) };
  }
  const face = std({ map: grain }), wall = std({ map: edge, roughness: Math.max(look.rough, 0.5), side: T.DoubleSide });
  const floor = (depth, t) => {
    const v = depth / t, cross = look.kind === 'ply' && Math.floor(v * look.plies) % 2 === 1;
    const c = look.core ? at(v) : look.kind === 'plain' ? mix(look.face, look.edge, 0.7) : mix(look.burnt ? look.edge : at(v), look.edge, 0.3);
    const tx = grainTexture(look, c); list.push(tx); if (cross) tx.rotation = Math.PI / 2;
    return std({ map: tx, roughness: Math.max(look.rough, 0.7) });
  };
  const slope = std({ map: edge, roughness: 0.8, side: T.DoubleSide });
  return { face, under: face, wall, slope, floor, waste: std({ map: grain, transparent: true }), wasteWall: std({ map: edge, transparent: true, side: T.DoubleSide }), cover: std({ map: grain }), dispose: () => list.forEach((x) => x.dispose()) };
}

// ---------- geometry ----------
const GRAIN = 1 / 18;     // the grain picture covers 18 inches
function geometry(m, scale) {
  const g = new T.BufferGeometry(), uv = scale ? m.uv.map((v) => v * GRAIN) : m.uv.map((v, i) => (i % 2 ? v : v * 0.25));
  g.setAttribute('position', new T.BufferAttribute(m.position, 3)); g.setAttribute('normal', new T.BufferAttribute(m.normal, 3)); g.setAttribute('uv', new T.BufferAttribute(uv, 2));
  return g;
}
const DISC = 14;
// A flat band w wide along each run of points, with round ends and corners. steps[i]: how many indices are used once segment i is drawn.
function band(runs, y) {
  const pos = [], idx = [], steps = [];
  for (const { pts, w } of runs) {
    const r = w / 2, st = [];
    const dot = ([x, z]) => { const b = pos.length / 3; pos.push(x, y, z); for (let k = 0; k < DISC; k++) { const a = (k / DISC) * 2 * Math.PI; pos.push(x + r * Math.cos(a), y, z + r * Math.sin(a)); idx.push(b, b + 1 + ((k + 1) % DISC), b + 1 + k); } };
    dot(pts[0]); st.push(idx.length);
    let turn = 0;
    for (let i = 1; i < pts.length; i++) {
      const [ax, az] = pts[i - 1], [bx, bz] = pts[i], L = Math.hypot(bx - ax, bz - az) || 1, nx = (-(bz - az) / L) * r, nz = ((bx - ax) / L) * r, b = pos.length / 3;
      pos.push(ax + nx, y, az + nz, ax - nx, y, az - nz, bx + nx, y, bz + nz, bx - nx, y, bz - nz);
      idx.push(b, b + 2, b + 1, b + 1, b + 2, b + 3);
      const c = pts[i + 1]; let bend = Math.PI;
      if (c) { const cx = c[0] - bx, cz = c[1] - bz; bend = Math.abs(Math.atan2((bx - ax) * cz - (bz - az) * cx, (bx - ax) * cx + (bz - az) * cz)); }
      turn += bend; if (turn > 0.12) { dot(pts[i]); turn = 0; }
      st.push(idx.length);
    }
    steps.push(st);
  }
  const g = new T.BufferGeometry(); g.setAttribute('position', new T.BufferAttribute(new Float32Array(pos), 3)); g.setIndex(new T.BufferAttribute(new Uint32Array(idx), 1));
  return { g, steps };
}
// An end mill: a shank over a twisted, fluted body, or a cone for a V bit.
function bitGeometry(kind) {
  const N = 28, H = 40, pos = [], idx = [];
  for (let j = 0; j <= H; j++) for (let i = 0; i <= N; i++) {
    const y = j / H, a = (i / N) * 2 * Math.PI, flute = y < 0.62;
    let r = 1;
    if (kind === 'v') r = Math.min(1, y * 5); else if (flute) r = 1 - 0.3 * Math.pow(Math.max(0, Math.cos(2 * (a - y * 11))), 1.6);
    pos.push(r * Math.cos(a), y, r * Math.sin(a));
  }
  for (let j = 0; j < H; j++) for (let i = 0; i < N; i++) { const a = j * (N + 1) + i, b = a + N + 1; idx.push(a, b, a + 1, a + 1, b, b + 1); }
  const g = new T.BufferGeometry(); g.setAttribute('position', new T.BufferAttribute(new Float32Array(pos), 3)); g.setIndex(idx); g.computeVertexNormals();
  return g;
}

// room: pixels kept clear along the top and bottom for the page's own buttons.
export function createViewer(host, { reduced = false, onPick = null, onPlay = null, room: room3 = { top: 0, bottom: 0 } } = {}) {
  const gl = new T.WebGLRenderer({ antialias: true, alpha: true, stencil: true, powerPreference: 'low-power' });
  const el = gl.domElement;
  gl.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  gl.toneMapping = T.NeutralToneMapping; gl.toneMappingExposure = 1.02;
  gl.shadowMap.enabled = true; gl.shadowMap.type = T.PCFShadowMap; gl.shadowMap.autoUpdate = false;
  el.className = 'v3-canvas'; el.tabIndex = 0; el.setAttribute('role', 'img');
  Object.assign(el.style, { position: 'absolute', inset: '0', width: '100%', height: '100%', touchAction: 'pan-y', cursor: 'grab', outlineOffset: '-3px' });
  host.appendChild(el);
  const scene = new T.Scene(), cam = new T.PerspectiveCamera(28, 1, 0.1, 1000);
  const pm = new T.PMREMGenerator(gl), room = new T.RoomEnvironment(); scene.environment = pm.fromScene(room, 0.04).texture; scene.environmentIntensity = 0.55; pm.dispose();
  const sun = new T.DirectionalLight('#fff6ea', 2.1); sun.castShadow = true; sun.shadow.mapSize.set(1024, 1024); sun.shadow.bias = -0.0006; sun.shadow.normalBias = 0.01;
  scene.add(sun, sun.target, new T.HemisphereLight('#ffffff', '#cfc7ba', 0.75));
  const ground = new T.Mesh(new T.PlaneGeometry(1, 1), new T.ShadowMaterial({ opacity: 0.2 })); ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true; scene.add(ground);
  const stage = new T.Group(), part = new T.Group(), marks = new T.Group(), job = new T.Group(); stage.add(part, marks, job); scene.add(stage);

  let model = null, mats = null, solid = null, cut = null, frame = 0, disposed = false, laser = false;
  const HOME = { az: -0.5, po: 0.86 };
  const view = { az: HOME.az, po: HOME.po, zoom: 1, dx: 0, dz: 0, lift: 1 };
  let anim = null;            // the move from flat to 3D
  const draw = () => { if (!frame && !disposed) frame = requestAnimationFrame(tick); };

  function place() {
    if (!model) return;
    const w = host.clientWidth || 1, h = host.clientHeight || 1, pad = cut && cut.on ? cut.sheet.w - model.w : 0;
    const W = model.w + pad, H = model.h + pad, hi = model.t + (cut && cut.on ? Math.max(W, H) * 0.12 : 0);
    const cp = Math.cos(view.po), sp = Math.sin(view.po), ca = Math.cos(view.az), sa = Math.sin(view.az);
    const back = new T.Vector3(sp * sa, cp, sp * ca), upv = new T.Vector3(-cp * sa, sp, -cp * ca), right = new T.Vector3(ca, 0, -sa);
    cam.aspect = w / h;
    const tv = Math.tan((cam.fov * Math.PI) / 360), th = tv * cam.aspect;
    // Room for the buttons along the top and bottom: fit the part between them, and look a little below its middle.
    const top = Math.min(room3.top, h * 0.2), low = Math.min(room3.bottom, h * 0.24), use = (h - top - low) / h;
    let d = 0; const p = new T.Vector3();
    for (const x of [-W / 2, W / 2]) for (const y of [-model.t / 2, hi - model.t / 2]) for (const z of [-H / 2, H / 2]) { p.set(x, y, z); d = Math.max(d, Math.abs(p.dot(right)) / th + p.dot(back), Math.abs(p.dot(upv)) / (tv * use) + p.dot(back)); }
    d = (d * 1.08) / view.zoom;
    const at = new T.Vector3(model.w / 2 + view.dx, model.t / 2, model.h / 2 + view.dz);
    cam.position.copy(at).addScaledVector(back, d); cam.up.copy(upv); cam.lookAt(at); cam.setViewOffset(w, h, 0, (low - top) / 2, w, h);
    const big = Math.hypot(W, H); cam.near = Math.max(0.02, d - big * 1.2); cam.far = d + big * 1.6; cam.updateProjectionMatrix();
    ground.visible = view.po < 1.55;
  }
  function size() { const w = host.clientWidth, h = host.clientHeight; if (!w || !h) return; gl.setSize(w, h, false); draw(); }
  const ro = new ResizeObserver(size); ro.observe(host);

  let last = 0;
  function tick(now) {
    frame = 0; if (disposed || !model) return;
    const dt = Math.min(0.05, last ? (now - last) / 1000 : 0.016); last = now;
    let more = false;
    if (anim) {
      const k = Math.min(1, Math.max(0, (now - anim.t0) / anim.ms)), e = 1 - Math.pow(1 - k, 3), up = Math.min(1, k * 1.6), eu = 1 - Math.pow(1 - up, 3);
      view.az = anim.az * e; view.po = 0.0001 + (anim.po - 0.0001) * e; stage.scale.y = Math.max(0.002, eu);
      if (k < 1) more = true; else { anim = null; stage.scale.y = 1; }
      gl.shadowMap.needsUpdate = true;
    }
    if (cut && cut.on) more = step(dt) || more;
    place(); gl.render(scene, cam); if (tags.length) tagPlace();
    if (more) draw(); else last = 0;
  }
  // Small numbered tags that follow the part, drawn as page elements so they stay sharp.
  let tags = []; const tagBox = document.createElement('div'); tagBox.className = 'v3-tags'; host.appendChild(tagBox);
  function labels(list) { tagBox.textContent = ''; tags = list.map((t) => { const e = document.createElement('i'); e.textContent = t.t; tagBox.appendChild(e); return { ...t, e }; }); draw(); }
  function tagPlace() {
    const w = host.clientWidth, h = host.clientHeight, off = !!anim || !!(cut && cut.on) || view.po > 1.5; tagBox.style.visibility = off ? 'hidden' : ''; if (off) return;
    const p = new T.Vector3(); for (const t of tags) { p.set(t.x, model.t, t.y).project(cam); t.e.style.transform = `translate(${((p.x + 1) / 2) * w}px, ${((1 - p.y) / 2) * h}px) translate(-50%, -50%)`; }
  }
  const clear = (g) => { g.traverse((o) => { if (o !== g && o.geometry) o.geometry.dispose(); }); g.clear(); };

  // ---------- the part ----------
  function show(md, look, { lift = false } = {}) {
    stop(true); clear(part); clear(marks); if (mats) mats.dispose();
    model = md; laser = md.laser; solid = buildSolid(md); mats = materials(look); cut = null; ready = null;
    const put = (m, mat, scale) => { if (!m.count) return null; const o = new T.Mesh(geometry(m, scale), mat); o.castShadow = !look.clear; o.receiveShadow = !look.clear; part.add(o); return o; };
    put(solid.under, mats.under, true); put(solid.wall, mats.wall); put(solid.slope, mats.slope);
    for (const f of solid.floors) put(f, mats.floor(f.depth, md.t), true);
    put(solid.face, mats.face, true);
    const rim = new T.LineSegments(new T.BufferGeometry(), new T.LineBasicMaterial({ color: '#20160c', transparent: true, opacity: look.clear ? 0.45 : 0.32 })); rim.geometry.setAttribute('position', new T.BufferAttribute(solid.rims, 3)); part.add(rim);
    if (solid.lines.length) {
      const L = solid.lines, p = new Float32Array((L.length / 4) * 6); for (let i = 0, j = 0; i < L.length; i += 4) { p.set([L[i], md.t + 0.002, L[i + 1], L[i + 2], md.t + 0.002, L[i + 3]], j); j += 6; }
      const o = new T.LineSegments(new T.BufferGeometry(), new T.LineBasicMaterial({ color: look.line })); o.geometry.setAttribute('position', new T.BufferAttribute(p, 3)); part.add(o);
    }
    const R = Math.hypot(md.w, md.h) || 1;
    sun.target.position.set(md.w / 2, 0, md.h / 2); sun.position.set(md.w / 2 - R * 0.55, R * 1.15, md.h / 2 - R * 0.35);
    const sc = sun.shadow.camera; sc.left = sc.bottom = -R * 0.75; sc.right = sc.top = R * 0.75; sc.near = R * 0.2; sc.far = R * 2.6; sc.updateProjectionMatrix();
    ground.scale.set(R * 6, R * 6, 1); ground.position.set(md.w / 2, -0.004 * R, md.h / 2);
    gl.shadowMap.needsUpdate = true; view.dx = view.dz = 0; view.zoom = 1;
    if (lift) { const go = !reduced; view.az = HOME.az; view.po = HOME.po; stage.scale.y = 1; anim = go ? { t0: performance.now(), ms: 1100, az: HOME.az, po: HOME.po } : null; if (go) { view.az = 0; view.po = 0.0001; stage.scale.y = 0.002; } }
    size(); draw();
    return solid;
  }
  function mark(runs = [], warns = []) {
    clear(marks); if (!model) return;
    const w = Math.max(model.w, model.h) * 0.006;
    for (const [list, color] of [[warns, '#e08a00'], [runs, '#1d4fd0']]) {
      const l = list.filter((r) => r.length > 1); if (!l.length) continue;
      const o = new T.Mesh(band(l.map((pts) => ({ pts, w })), model.t + 0.004).g, new T.MeshBasicMaterial({ color, side: T.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, toneMapped: false })); marks.add(o);
    }
    draw();
  }

  // ---------- Play the cut ----------
  // The sheet starts whole. The finished part and the scrap already sit under its top face, and the bit's track opens a window in that face,
  // so what shows in the track is the real pocket floor or the real cut, not a picture of one.
  let ready = null, opts = {};
  function prepare() {
    if (ready) return ready;
    const p = buildPaths(model, opts), y = model.t, s = p.sheet;
    const { g, steps } = band(p.paths.map((q) => ({ pts: q.pts, w: q.bit })), y);
    const open = new T.MeshBasicMaterial({ colorWrite: false, depthWrite: false, side: T.DoubleSide, stencilWrite: true, stencilRef: 1, stencilFunc: T.AlwaysStencilFunc, stencilZPass: T.ReplaceStencilOp });
    const track = new T.Mesh(g, open), seg = new T.Mesh(new T.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), open), dot = new T.Mesh(new T.CircleGeometry(0.5, 24).rotateX(-Math.PI / 2), open);
    for (const o of [track, seg, dot]) { o.renderOrder = -3; o.frustumCulled = false; }
    const cm = mats.cover; Object.assign(cm, { stencilWrite: true, stencilRef: 1, stencilFunc: T.NotEqualStencilFunc, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
    const cg = new T.PlaneGeometry(s.w, s.h).rotateX(-Math.PI / 2); { const u = cg.attributes.uv, q = cg.attributes.position; for (let i = 0; i < u.count; i++) u.setXY(i, (q.getX(i) + s.x + s.w / 2) * GRAIN, (q.getZ(i) + s.y + s.h / 2) * GRAIN); }
    const cover = new T.Mesh(cg, cm); cover.position.set(s.x + s.w / 2, y, s.y + s.h / 2); cover.renderOrder = -2; cover.receiveShadow = true;
    const scrap = new T.Mesh(geometry(p.waste.face, true), mats.waste), side = new T.Mesh(geometry(p.waste.wall), mats.wasteWall); scrap.receiveShadow = side.receiveShadow = true; scrap.castShadow = side.castShadow = true;
    const steel = new T.MeshStandardMaterial({ color: '#c9ced3', metalness: 0.9, roughness: 0.28 }), nut = new T.MeshStandardMaterial({ color: '#3a4046', metalness: 0.6, roughness: 0.45 });
    const tool = new T.Group(), mill = new T.Mesh(bitGeometry('mill'), steel), vee = new T.Mesh(bitGeometry('v'), steel), collet = new T.Mesh(new T.CylinderGeometry(1, 0.8, 1, 6), nut);
    const beam = new T.Mesh(new T.CylinderGeometry(1, 0.35, 1, 12), new T.MeshBasicMaterial({ color: '#ff3b1f', transparent: true, opacity: 0.8 }));
    tool.add(mill, vee, collet, beam); for (const o of [mill, vee, collet]) o.castShadow = true;
    // Long jobs play faster, so any drawing takes 6 to 24 seconds.
    const run = Math.max(5, Math.min(20, 3 + Math.sqrt(p.total) * 0.75)), hop = Math.min(0.22, (run * 0.35) / Math.max(1, p.paths.length));
    const times = []; let t = 0;
    for (const q of p.paths) { const cum = [0]; for (let i = 1; i < q.pts.length; i++) cum.push(cum[i - 1] + Math.hypot(q.pts[i][0] - q.pts[i - 1][0], q.pts[i][1] - q.pts[i - 1][1])); const at = t + hop, end = at + (run * q.len) / Math.max(p.total, 1e-6); times.push({ from: t, at, end, cum }); t = end; }
    ready = { ...p, times, steps, track, seg, dot, cover, scrap, side, tool, mill, vee, collet, beam, end: t, total: t + 1.6, all: [track, seg, dot, cover, scrap, side, tool] };
    return ready;
  }
  const lift = () => Math.max(model.t * 0.6, Math.max(model.w, model.h) * 0.02);
  function pose(now) {       // the job at a moment, in seconds
    const c = cut, n = c.paths.length; let i = 0;
    { let lo = 0, hi = n; while (lo < hi) { const mid = (lo + hi) >> 1; if (c.times[mid].end <= now) lo = mid + 1; else hi = mid; } i = lo; }
    const y = model.t, busy = i < n, q = busy ? c.paths[i] : c.paths[n - 1], tm = busy ? c.times[i] : null;
    let x, z, depth = 0, high = 0, idx = i ? c.steps[i - 1][c.steps[i - 1].length - 1] : 0;
    c.seg.visible = c.dot.visible = false;
    if (busy && now >= tm.at) {
      const f = q.len * Math.min(1, (now - tm.at) / Math.max(1e-6, tm.end - tm.at)); let s = 1; { let lo = 1, hi = tm.cum.length - 1; while (lo < hi) { const mid = (lo + hi) >> 1; if (tm.cum[mid] < f) lo = mid + 1; else hi = mid; } s = lo; }
      const a = q.pts[s - 1], b = q.pts[s], L = tm.cum[s] - tm.cum[s - 1], k = L ? Math.max(0, Math.min(1, (f - tm.cum[s - 1]) / L)) : 1;
      x = a[0] + (b[0] - a[0]) * k; z = a[1] + (b[1] - a[1]) * k; depth = q.depth; idx = c.steps[i][s - 1];
      c.dot.visible = true; c.dot.position.set(x, y, z); c.dot.scale.set(q.bit, 1, q.bit);
      const len = Math.hypot(x - a[0], z - a[1]); if (len > 1e-5) { c.seg.visible = true; c.seg.position.set((x + a[0]) / 2, y, (z + a[1]) / 2); c.seg.scale.set(len, 1, q.bit); c.seg.rotation.y = -Math.atan2(z - a[1], x - a[0]); }
    } else if (busy) {
      const from = i ? c.paths[i - 1].pts[c.paths[i - 1].pts.length - 1] : [q.pts[0][0], q.pts[0][1]], k = (now - tm.from) / Math.max(1e-6, tm.at - tm.from), e = k * k * (3 - 2 * k);
      x = from[0] + (q.pts[0][0] - from[0]) * e; z = from[1] + (q.pts[0][1] - from[1]) * e; high = Math.sin(Math.PI * Math.min(1, Math.max(i ? k : 0.5 + k / 2, 0))) * lift();
    } else { const e = q.pts[q.pts.length - 1]; x = e[0]; z = e[1]; }
    c.track.geometry.setDrawRange(0, idx);
    const out = busy ? 0 : Math.min(1, (now - c.end) / 1.4), eo = 1 - Math.pow(1 - out, 3);
    c.cover.visible = busy;
    for (const o of [c.scrap, c.side]) { o.visible = out < 1; o.material.transparent = out > 0 || !!c.see; o.material.opacity = (c.see || 1) * (1 - eo); o.castShadow = out < 0.4 && !c.see; }
    part.position.y = Math.sin(Math.PI * eo) * lift() * 0.8;
    const r = q.tool / 2, span = Math.max(model.w, model.h, 6), len = Math.max(span * 0.09, model.t * 1.6, r * 6), wide = laser ? span * 0.008 : r, isV = q.kind === 'vcarve' && q.tool > q.depth || q.kind === 'bevel' || q.kind === 'engrave';
    c.mill.visible = !laser && !isV; c.vee.visible = !laser && isV; c.beam.visible = laser; c.collet.visible = true;
    c.tool.visible = out < 1; for (const o of [c.mill, c.vee, c.collet]) o.castShadow = busy; c.tool.position.set(x, y - (laser ? 0 : depth) + high + eo * span * 0.5, z);
    c.mill.scale.set(wide, len, wide); { const vr = Math.min(Math.max(depth, r, 0.1), len / 5); c.vee.scale.set(vr, len, vr); }
    c.beam.scale.set(wide * 0.5, len, wide * 0.5); c.beam.position.y = len / 2; c.beam.visible = laser && busy && !high;
    const cr = Math.max(wide * 2.2, span * 0.018); c.collet.scale.set(cr, cr * 1.6, cr); c.collet.position.y = len + cr * 0.8;
  }
  function step(dt) {
    const c = cut; if (c.playing) { c.now = Math.min(c.total, c.now + dt); c.mill.rotation.y -= dt * 22; c.vee.rotation.y -= dt * 22; }
    pose(c.now); gl.shadowMap.needsUpdate = true;
    const done = c.now >= c.total; if (done && c.playing) { c.playing = false; }
    if (onPlay) onPlay({ on: true, playing: c.playing, at: c.now / c.total, done, kind: c.now < c.end ? c.paths[Math.max(0, c.times.findIndex((q) => q.end > c.now))].kind : 'done' });
    if (done) { stop(false); return false; }
    return c.playing;
  }
  function open() {
    if (cut && cut.on) return; anim = null; stage.scale.y = 1;
    cut = prepare(); if (!cut.paths.length) { cut = null; return; }
    cut.see = mats.waste.opacity < 1 && cut.see === undefined ? mats.waste.opacity : cut.see || 0; cut.on = true; cut.now = 0; job.add(...cut.all); marks.visible = false;
  }
  function play() { if (!model) return; open(); if (!cut) return; cut.playing = true; last = 0; draw(); }
  function pause() { if (cut && cut.on) { cut.playing = false; draw(); } }
  function seek(f) { if (!model) return; open(); if (!cut) return; cut.playing = false; cut.now = Math.max(0, Math.min(0.999, f)) * cut.total; draw(); }
  function stop(quiet) {
    if (cut) { cut.on = cut.playing = false; for (const o of cut.all) job.remove(o); }
    part.position.y = 0; marks.visible = true; gl.shadowMap.needsUpdate = true;
    if (!quiet) { if (onPlay) onPlay({ on: false, playing: false, at: 1, done: true }); draw(); }
    if (quiet && ready) { for (const o of ready.all) if (o.geometry) o.geometry.dispose(); ready = null; }
  }

  // ---------- moving it: one finger or the mouse spins it, two fingers or the right button move and zoom ----------
  const pts = new Map(); let moved = 0, gap = 0, mid = null, wheelOn = false;
  const turn = (dx, dy) => { anim = null; stage.scale.y = 1; view.az -= dx * 0.008; view.po = Math.max(0.001, Math.min(2.7, view.po - dy * 0.008)); draw(); };
  const zoom = (f) => { view.zoom = Math.max(0.6, Math.min(24, view.zoom * f)); if (view.zoom <= 1) view.dx = view.dz = 0; draw(); };
  const pan = (dx, dy) => {
    const per = (2 * cam.position.distanceTo(new T.Vector3(model.w / 2 + view.dx, model.t / 2, model.h / 2 + view.dz)) * Math.tan((cam.fov * Math.PI) / 360)) / host.clientHeight, ca = Math.cos(view.az), sa = Math.sin(view.az), f = view.po > Math.PI / 2 ? -1 : 1, k = 1 / Math.max(0.35, Math.abs(Math.cos(view.po)));
    view.dx = Math.max(-model.w / 2, Math.min(model.w / 2, view.dx - dx * per * ca - dy * per * sa * f * k)); view.dz = Math.max(-model.h / 2, Math.min(model.h / 2, view.dz + dx * per * sa - dy * per * ca * f * k)); draw();
  };
  const two = () => { const [a, b] = [...pts.values()]; return { d: Math.hypot(a.x - b.x, a.y - b.y), x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }; };
  el.addEventListener('pointerdown', (e) => { pts.set(e.pointerId, { x: e.clientX, y: e.clientY }); if (pts.size === 1) moved = 0; if (pts.size === 2) { const t = two(); gap = t.d; mid = t; moved = 99; } try { el.setPointerCapture(e.pointerId); } catch { /* already gone */ } el.style.cursor = 'grabbing'; });
  el.addEventListener('pointermove', (e) => {
    const p = pts.get(e.pointerId); if (!p || !model) return;
    const dx = e.clientX - p.x, dy = e.clientY - p.y; p.x = e.clientX; p.y = e.clientY;
    if (pts.size === 2) { const t = two(); if (gap > 0) zoom(t.d / gap); pan(t.x - mid.x, t.y - mid.y); gap = t.d; mid = t; return; }
    moved += Math.abs(dx) + Math.abs(dy);
    if (e.buttons & 2 || e.shiftKey) pan(dx, dy); else if (moved > 3) turn(dx, dy);
  });
  function ray(e) {
    const r = el.getBoundingClientRect(), rc = new T.Raycaster(); rc.setFromCamera(new T.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, 1 - ((e.clientY - r.top) / r.height) * 2), cam);
    const hit = rc.ray.intersectPlane(new T.Plane(new T.Vector3(0, 1, 0), -model.t), new T.Vector3()); return hit ? [hit.x, hit.z] : null;
  }
  const lift1 = (e) => {
    const was = pts.delete(e.pointerId); if (!pts.size) el.style.cursor = 'grab';
    if (was && e.type === 'pointerup' && moved < 5 && model && onPick && !(cut && cut.on) && e.button === 0) { const at = ray(e); if (at) onPick(groupAt(model, at[0], at[1], Math.max(model.w, model.h) * 0.012)); }
  };
  el.addEventListener('pointerup', lift1); el.addEventListener('pointercancel', lift1);
  el.addEventListener('contextmenu', (e) => e.preventDefault());
  // Double-click or double-tap a part to look at it closely; again to see everything.
  el.addEventListener('dblclick', (e) => {
    if (!model) return; if (view.zoom > 1.05) return reset(false);
    const at = ray(e); if (!at) return; const b = solid.boxes.find((q) => at[0] >= q.x && at[0] <= q.x + q.w && at[1] >= q.y && at[1] <= q.y + q.h);
    if (b && solid.boxes.length > 1) { view.dx = b.x + b.w / 2 - model.w / 2; view.dz = b.y + b.h / 2 - model.h / 2; view.zoom = Math.max(1.6, Math.min(10, 0.8 * Math.min(model.w / b.w, model.h / b.h))); } else { view.dx = Math.max(-model.w / 2, Math.min(model.w / 2, at[0] - model.w / 2)); view.dz = Math.max(-model.h / 2, Math.min(model.h / 2, at[1] - model.h / 2)); view.zoom = 2.5; }
    draw();
  });
  // The wheel scrolls the page unless the view is full screen; Ctrl and the wheel (or a pinch on a trackpad) zooms either way.
  el.addEventListener('wheel', (e) => { if (!wheelOn && !e.ctrlKey && !e.metaKey) return; e.preventDefault(); zoom(Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015))); }, { passive: false });
  el.addEventListener('keydown', (e) => { const k = { ArrowLeft: [-24, 0], ArrowRight: [24, 0], ArrowUp: [0, -24], ArrowDown: [0, 24] }[e.key]; if (k) { e.preventDefault(); turn(...k); } else if (e.key === '+' || e.key === '=') zoom(1.2); else if (e.key === '-') zoom(1 / 1.2); else if (e.key === '0') reset(); });
  el.addEventListener('webglcontextrestored', () => { gl.shadowMap.needsUpdate = true; draw(); });
  function reset(turnToo = true) { if (turnToo) { view.az = HOME.az; view.po = HOME.po; } view.zoom = 1; view.dx = view.dz = 0; draw(); }
  return {
    el, show, mark, labels, play, pause, seek, stop: () => stop(false), reset, zoom, view, draw,
    paths(o) { opts = o || {}; if (ready && !(cut && cut.on)) { for (const x of ready.all) if (x.geometry) x.geometry.dispose(); ready = null; } },
    big(on) { wheelOn = on; el.style.touchAction = on ? 'none' : 'pan-y'; size(); },
    label(text) { el.setAttribute('aria-label', text); },
    get playing() { return !!(cut && cut.on && cut.playing); }, get cutting() { return !!(cut && cut.on); },
    dispose() { disposed = true; ro.disconnect(); if (frame) cancelAnimationFrame(frame); gl.dispose(); el.remove(); tagBox.remove(); },
  };
}
