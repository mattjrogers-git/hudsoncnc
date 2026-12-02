// Hudson Valley CNC scroll hero.
// The shop badge (badge.svg) is turned into real toolpaths: six raster pocketing passes that step the
// ridge layers down, a V-carve pass for the ring lettering, and a profile cut that frees the plaque.
// The router is our own machine (router.glb: gantry, carriage, z_axis, spindle, and tool are separate parts,
// in meters, origin on the floor under the front-left table corner). If it fails to load, a stand-in built
// from boxes takes its place.
import * as THREE from 'three';
import { SVGLoader } from 'three/addons/loaders/SVGLoader.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

const IN = 0.0254;
const R_SVG = 360, ART_SVG = 282, HOLE_SVG = 376;
const R = 12 * IN;                 // 24" plaque
const S = R / R_SVG;               // meters per badge unit
const T = 2.0 * IN;                // HDU / hardwood blank thickness
const STEP = 0.27 * IN;            // depth per pocket pass
const LEVELS = 6;
const TXT_DEPTH = 0.15 * IN;
const TOOL_R = 0.25 * IN;          // 1/2" end mill
const ROWS = 48;                   // 1/2" stepover across 24"

// cut timeline, tau 0..1 inside chapter 3
const S0 = 0.02, PD = 0.105;       // six pocket passes
const TX0 = 0.665, TXD = 0.12;     // lettering
const PR0 = 0.80, PRD = 0.16;      // profile
// scroll chapters
// 01 the machine running, 02 drawing in, 03 toolpaths, 04 the cut, 05 the finished part
export const CHAPTERS = [0, 0.16, 0.30, 0.42, 0.84];
const CUT_A = 0.42, CUT_B = 0.84;

const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const lerp = (a, b, t) => a + (b - a) * t;
const clamp01 = (x) => Math.min(1, Math.max(0, x));

// badge (sx, sy) <-> world (x, z). Badge top sits at -x, the far end of the bed.
const toWorld = (sx, sy) => [(sy - 400) * S, -(sx - 400) * S];
const toSvg = (x, z) => [400 - z / S, 400 + x / S];

const PALETTE = [
  { hex: 0x16191c, k: 'dark' },
  { hex: 0xf4f5f2, k: 'light' },
  { hex: 0xf7f3ea, k: 'cliff' },
  { hex: 0xe2cfa5, L: 5 },
  { hex: 0xd4b680, L: 4 },
  { hex: 0xc49d5f, L: 3 },
  { hex: 0xa87f45, L: 2 },
  { hex: 0x7d5c31, L: 1 },
  { hex: 0xc9a46c, k: 'gold' },
].map(p => ({ ...p, r: (p.hex >> 16) & 255, g: (p.hex >> 8) & 255, b: p.hex & 255 }));

async function loadBadge(url) {
  const text = await (await fetch(url)).text();
  const img = new Image();
  img.src = URL.createObjectURL(new Blob([text], { type: 'image/svg+xml' }));
  await img.decode();
  const c = document.createElement('canvas'); c.width = c.height = 800;
  const g = c.getContext('2d'); g.drawImage(img, 0, 0, 800, 800);
  const px = g.getImageData(0, 0, 800, 800).data;
  // per-pixel: level (-1 outside, 0 rim, 1..6 pocket depth, 9 lettering) and paint color
  const level = new Int8Array(800 * 800).fill(-1);
  const paint = new Uint8Array(800 * 800 * 3);
  for (let y = 0; y < 800; y++) for (let x = 0; x < 800; x++) {
    const i = y * 800 + x, r = Math.hypot(x + 0.5 - 400, y + 0.5 - 400);
    if (r > R_SVG + 0.5) continue;
    const pr = px[i * 4], pg = px[i * 4 + 1], pb = px[i * 4 + 2];
    let best = PALETTE[0], bd = 1e9;
    for (const p of PALETTE) { const d = (p.r - pr) ** 2 + (p.g - pg) ** 2 + (p.b - pb) ** 2; if (d < bd) { bd = d; best = p; } }
    let L = 0;
    if (r > ART_SVG + 3) L = best.k === 'dark' ? 0 : 9;            // ring: lettering is engraved
    else if (best.k === 'dark') L = 0;                                // keyline stays proud
    else if (best.k === 'light') L = 6;                               // sky, deepest
    else if (best.k === 'cliff') L = 5;
    else if (best.L) L = best.L;
    else L = 3;
    level[i] = L;
    paint.set([best.r, best.g, best.b], i * 3);
  }
  return { text, level, paint, img };
}

function woodTexture(seed = 1, tint = [204, 166, 118]) {
  const c = document.createElement('canvas'); c.width = 1024; c.height = 1024;
  const g = c.getContext('2d');
  g.fillStyle = `rgb(${tint})`; g.fillRect(0, 0, 1024, 1024);
  let s = seed; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 260; i++) {
    const y0 = rnd() * 1024, amp = 6 + rnd() * 26, f = 0.002 + rnd() * 0.006, ph = rnd() * 6.28;
    g.strokeStyle = `rgba(${90 + rnd() * 40},${60 + rnd() * 25},${30},${0.05 + rnd() * 0.12})`;
    g.lineWidth = 0.6 + rnd() * 2.4; g.beginPath();
    for (let x = 0; x <= 1024; x += 8) { const y = y0 + Math.sin(x * f + ph) * amp + Math.sin(x * f * 3.1) * amp * 0.25; x ? g.lineTo(x, y) : g.moveTo(x, y); }
    g.stroke();
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  t.wrapS = t.wrapT = THREE.RepeatWrapping; return t;
}

function spoilTexture() {
  const c = document.createElement('canvas'); c.width = 1024; c.height = 512;
  const g = c.getContext('2d');
  g.fillStyle = '#c6a77e'; g.fillRect(0, 0, 1024, 512);
  for (let i = 0; i < 4000; i++) { g.fillStyle = `rgba(90,60,30,${Math.random() * 0.06})`; g.fillRect(Math.random() * 1024, Math.random() * 512, 2, 2); }
  g.strokeStyle = 'rgba(60,40,20,0.18)'; g.lineWidth = 1;
  for (let i = 0; i < 30; i++) { const x = Math.random() * 1024; g.beginPath(); g.moveTo(x, 0); g.lineTo(x + 40, 512); g.stroke(); }
  g.strokeStyle = '#1b1d1f'; g.lineWidth = 7; g.strokeRect(14, 14, 996, 484);       // vacuum gasket
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

function patchCut(mat, U, depthOnly) {
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, U);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
attribute float aL; attribute float aText; attribute float aF; attribute float aFt;
uniform float uT; uniform float uS0; uniform float uPD; uniform float uTx0; uniform float uTxD;
uniform float uStep; uniform float uTxDepth; uniform float uPaint;`)
      .replace('#include <begin_vertex>', `vec3 transformed = vec3(position);
if (aText > 0.5) { if (uT > uTx0 + aFt * uTxD) transformed.y -= uTxDepth; }
else { float n = clamp(ceil((uT - uS0) / uPD - aF), 0.0, aL); transformed.y -= n * uStep; }`);
    if (!depthOnly) {
      sh.vertexShader = sh.vertexShader.replace('#include <color_vertex>', `#include <color_vertex>
#ifdef USE_COLOR
float nAO = aText > 0.5 ? (uT > uTx0 + aFt * uTxD ? 1.5 : 0.0) : clamp(ceil((uT - uS0) / uPD - aF), 0.0, aL);
vColor = mix(vec3(1.0), color.rgb, uPaint) * (1.0 - 0.11 * nAO * (1.0 - 0.7 * uPaint));
#endif`);
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform float uPaint;')
        .replace('#include <map_fragment>', `#ifdef USE_MAP
vec4 sampledDiffuseColor = texture2D( map, vMapUv );
diffuseColor *= mix(sampledDiffuseColor, vec4(1.0), uPaint * 0.7);
#endif`);
    }
  };
  mat.customProgramCacheKey = () => 'cut' + (depthOnly ? 'd' : 'c');
}

const _c = new THREE.Color();
function buildPlaque(badge, N, U, woodTex) {
  const { level, paint } = badge;
  const cell = (2 * R) / (N - 1);
  const pos = [], uv = [], aL = [], aText = [], aF = [], aFt = [], col = [];
  const idx = new Int32Array(N * N).fill(-1);
  const inside = (i, j) => Math.hypot(-R + i * cell, -R + j * cell) <= R + cell * 1.01;
  const chord = (x) => Math.sqrt(Math.max(1e-6, (ART_SVG * S + TOOL_R) ** 2 - x * x));
  let v = 0;
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    if (!inside(i, j)) continue;
    let x = -R + j * cell, z = -R + i * cell;
    const rr = Math.hypot(x, z); if (rr > R) { x *= R / rr; z *= R / rr; }
    const [sx, sy] = toSvg(x * 0.999, z * 0.999);
    const pi = Math.min(799, Math.max(0, Math.floor(sy))) * 800 + Math.min(799, Math.max(0, Math.floor(sx)));
    let L = level[pi]; if (L < 0) L = 0;
    pos.push(x, T, z); uv.push((x + R) / (2 * R), (z + R) / (2 * R));
    aText.push(L === 9 ? 1 : 0); aL.push(L === 9 ? 0 : L);
    // raster order: rows step along x, each row runs across its chord in z, zig-zag
    const row = Math.min(ROWS - 1, Math.floor((x + R) / (2 * R) * ROWS));
    const xr = -R + (row + 0.5) / ROWS * 2 * R, h = chord(xr);
    let u = clamp01((z + h) / (2 * h)); if (row % 2) u = 1 - u;
    aF.push((row + u) / ROWS);
    let th = Math.atan2(z, x); aFt.push(((th + Math.PI) / (2 * Math.PI)) % 1);
    _c.setRGB(paint[pi * 3] / 255, paint[pi * 3 + 1] / 255, paint[pi * 3 + 2] / 255, THREE.SRGBColorSpace); col.push(_c.r, _c.g, _c.b);
    idx[j * N + i] = v++;
  }
  const ind = [];
  for (let j = 0; j < N - 1; j++) for (let i = 0; i < N - 1; i++) {
    const a = idx[j * N + i], b = idx[j * N + i + 1], c = idx[(j + 1) * N + i], d = idx[(j + 1) * N + i + 1];
    if (a < 0 || b < 0 || c < 0 || d < 0) continue;
    ind.push(a, b, c, b, d, c);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('aL', new THREE.Float32BufferAttribute(aL, 1));
  g.setAttribute('aText', new THREE.Float32BufferAttribute(aText, 1));
  g.setAttribute('aF', new THREE.Float32BufferAttribute(aF, 1));
  g.setAttribute('aFt', new THREE.Float32BufferAttribute(aFt, 1));
  g.setIndex(ind);
  g.computeBoundingSphere();
  const m = new THREE.MeshStandardMaterial({ map: woodTex, vertexColors: true, flatShading: true, roughness: 0.7, metalness: 0 });
  patchCut(m, U, false);
  const mesh = new THREE.Mesh(g, m);
  const dm = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  patchCut(dm, U, true);
  mesh.customDepthMaterial = dm;
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  return mesh;
}

function levelAt(badge, x, z) {
  const [sx, sy] = toSvg(x, z);
  if (sx < 0 || sy < 0 || sx >= 800 || sy >= 800) return -1;
  return badge.level[Math.floor(sy) * 800 + Math.floor(sx)];
}

// Spindle tip for a given cut progress. Returns world tip position and whether the tool is in material.
function toolTip(badge, tau) {
  const chord = (x) => Math.sqrt(Math.max(1e-6, (ART_SVG * S + TOOL_R) ** 2 - x * x));
  const safe = T + 0.012;
  if (tau < S0) return { x: -R - 0.05, z: 0, y: safe + 0.05, cut: false, label: 'Ready', pass: 0 };
  if (tau < S0 + LEVELS * PD) {
    const k = Math.floor((tau - S0) / PD) + 1, f = ((tau - S0) / PD) % 1;
    const rf = f * ROWS, row = Math.min(ROWS - 1, Math.floor(rf)); let u = rf - row; if (row % 2) u = 1 - u;
    const x = -R + (row + 0.5) / ROWS * 2 * R, h = chord(x), z = -h + u * 2 * h;
    const L = levelAt(badge, x, z), cut = L >= k && L !== 9;
    return { x, z, y: cut ? T - k * STEP : T + 0.004, cut, label: `Pocket pass ${k} of ${LEVELS}`, pass: k };
  }
  if (tau < TX0) return { x: -R * 0.9, z: 0, y: safe, cut: false, label: 'Tool change: 60° V-bit', pass: 7 };
  if (tau < TX0 + TXD) {
    const f = (tau - TX0) / TXD, th = -Math.PI + f * 2 * Math.PI;
    const rr = (321 + 24 * Math.sin(f * 900)) * S, x = Math.cos(th) * rr, z = Math.sin(th) * rr;
    const cut = levelAt(badge, x, z) === 9;
    return { x, z, y: cut ? T - TXD_D : T + 0.003, cut, label: 'V-carve lettering', pass: 7 };
  }
  if (tau < PR0) return { x: -(HOLE_SVG - 8) * S, z: 0, y: safe, cut: false, label: 'Tool change: 1/2" compression', pass: 8 };
  const f = clamp01((tau - PR0) / PRD), th = -Math.PI + f * 2 * Math.PI, rr = (R_SVG + HOLE_SVG) / 2 * S;
  if (f >= 1) return { x: Math.cos(th) * rr, z: Math.sin(th) * rr, y: safe + 0.08, cut: false, label: 'Done', pass: 9, profile: 1 };
  return { x: Math.cos(th) * rr, z: Math.sin(th) * rr, y: -0.001, cut: true, label: 'Profile cut', pass: 8, profile: f };
}
const TXD_D = TXT_DEPTH;

function buildRouter() {
  const white = new THREE.MeshStandardMaterial({ color: 0xe9ecef, roughness: 0.42, metalness: 0.05 });
  const blue = new THREE.MeshStandardMaterial({ color: 0x1d4fd0, roughness: 0.3, metalness: 0.1 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x1d2125, roughness: 0.6 });
  const alu = new THREE.MeshStandardMaterial({ color: 0xb9c0c7, roughness: 0.3, metalness: 0.85 });
  const steel = new THREE.MeshStandardMaterial({ color: 0x5c636a, roughness: 0.25, metalness: 0.9 });
  const box = (w, h, d, m, x, y, z, parent, name) => { const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); b.position.set(x, y, z); b.castShadow = b.receiveShadow = true; if (name) b.name = name; parent.add(b); return b; };
  const cyl = (r, h, m, x, y, z, parent, seg = 32) => { const c = new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, seg), m); c.position.set(x, y, z); c.castShadow = true; parent.add(c); return c; };

  const router = new THREE.Group(); router.name = 'router';
  const frame = new THREE.Group(); frame.name = 'frame'; router.add(frame);
  box(3.35, 0.82, 1.9, white, 0.22, -0.44, 0, frame);
  box(3.36, 0.3, 0.01, blue, 0.22, -0.28, 0.955, frame);
  box(3.36, 0.3, 0.01, blue, 0.22, -0.28, -0.955, frame);
  box(0.01, 0.3, 1.6, blue, 1.905, -0.28, 0, frame);
  box(3.3, 0.05, 0.08, alu, 0.22, -0.01, 0.9, frame);
  box(3.3, 0.05, 0.08, alu, 0.22, -0.01, -0.9, frame);
  const bed = new THREE.Mesh(new THREE.BoxGeometry(3.05, 0.03, 1.52), [dark, dark, new THREE.MeshStandardMaterial({ map: spoilTexture(), roughness: 0.85 }), dark, dark, dark]);
  bed.name = 'bed'; bed.position.set(0.22, -0.015, 0); bed.receiveShadow = true; router.add(bed);

  const gantry = new THREE.Group(); gantry.name = 'gantry'; router.add(gantry);
  for (const s of [-1, 1]) { box(0.34, 1.0, 0.14, white, 0, 0.3, s * 0.95, gantry); box(0.345, 0.14, 0.145, blue, 0, 0.0, s * 0.95, gantry); }
  box(0.3, 0.3, 2.04, white, 0, 0.82, 0, gantry);
  box(0.006, 0.07, 1.6, blue, 0.153, 0.74, 0, gantry);
  box(0.04, 0.04, 2.0, alu, 0.16, 0.92, 0, gantry);
  // 12-tool linear rack on the back of the beam
  for (let i = 0; i < 12; i++) { const z = -0.66 + i * 0.12; box(0.06, 0.02, 0.07, alu, -0.2, 0.6, z, gantry); cyl(0.022, 0.07, steel, -0.2, 0.55, z, gantry); cyl(0.005, 0.05, steel, -0.2, 0.495, z, gantry, 12); }

  const carriage = new THREE.Group(); carriage.name = 'carriage'; gantry.add(carriage);
  box(0.05, 0.55, 0.32, white, 0.18, 0.78, 0, carriage);

  const zAxis = new THREE.Group(); zAxis.name = 'z_axis'; zAxis.position.x = 0.3; carriage.add(zAxis);
  box(0.24, 0.36, 0.26, white, 0, 0.56, 0, zAxis);
  box(0.004, 0.17, 0.11, new THREE.MeshStandardMaterial({ color: 0x1636a8, roughness: 0.15, metalness: 0.2 }), 0.122, 0.6, 0, zAxis);
  const spindle = new THREE.Group(); spindle.name = 'spindle'; zAxis.add(spindle);
  cyl(0.06, 0.3, alu, 0, 0.23, 0, spindle, 40);
  cyl(0.064, 0.03, dark, 0, 0.36, 0, spindle, 40);
  const nut = cyl(0.024, 0.026, steel, 0, 0.065, 0, spindle, 6);
  const tool = new THREE.Mesh(new THREE.CylinderGeometry(TOOL_R, TOOL_R, 0.052, 16), steel);
  tool.name = 'tool'; tool.position.y = 0.026; tool.castShadow = true; spindle.add(tool);
  // dust hose
  const hose = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0.74, 0), new THREE.Vector3(0, 1.05, 0), new THREE.Vector3(-0.25, 1.35, 0.05), new THREE.Vector3(-0.7, 1.45, 0.1)]), 40, 0.045, 14),
    new THREE.MeshStandardMaterial({ color: 0xd9d5c8, roughness: 0.55, transparent: true, opacity: 0.9 }));
  hose.castShadow = true; zAxis.add(hose);
  return { router, gantry, carriage, zAxis, spindle: nut, tool };
}

// Where the blank sits on the real machine (router.glb coordinates, meters).
const RT = { mdf: 0.8636, tipDrop: 0.0953, cx: 1.45, cz: -0.62, gantryHome: 0.0762, carriageHome: -1.1938, zHome: 1.0795 };

function decalTexture(badgeImg, family) {
  const c = document.createElement('canvas'); c.width = 1410; c.height = 400;
  const g = c.getContext('2d');
  g.fillStyle = '#f2f3f1'; g.fillRect(0, 0, c.width, c.height);
  g.drawImage(badgeImg, 34, 34, 332, 332);
  g.fillStyle = '#0f1316'; g.textBaseline = 'alphabetic';
  g.font = `600 118px ${family}`; g.fillText('HUDSON VALLEY', 410, 196);
  g.fillStyle = '#1d4fd0'; g.font = `600 118px ${family}`; g.fillText('CNC', 410, 318);
  g.fillStyle = '#8a9299'; g.font = '500 44px "IBM Plex Mono", ui-monospace, monospace';
  g.fillText('NEW PALTZ · NY', 680, 306);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.flipY = false; t.anisotropy = 8;
  return t;
}

// Returns the same small interface for the real model and for the stand-in.
function routerRig(gltf, badge, family) {
  if (!gltf) {
    const r = buildRouter();
    return {
      router: r.router, real: false,
      park: new THREE.Vector3(-1.05, T + 0.25, 0),
      setTip: (p) => { r.gantry.position.x = p.x - 0.3; r.carriage.position.z = p.z; r.zAxis.position.y = p.y; },
      spin: (a) => { r.tool.rotation.y += a; r.spindle.rotation.y += a; },
    };
  }
  const root = gltf.scene;
  root.position.set(-RT.cx, -RT.mdf, -RT.cz);
  const by = (n) => root.getObjectByName(n);
  const gantry = by('gantry'), carriage = by('carriage'), zAxis = by('z_axis'), tool = by('tool'), nut = by('spindle_collet_nut');
  const rot = by('rotary_4th_axis'); if (rot) rot.visible = false;        // lives off the table; keeps the frame clean
  const shoe = by('dust_shoe'); if (shoe) shoe.visible = false;          // brush skirt would hide the bit
  const bars = by('gantry_rubber_black'); if (bars) bars.visible = false; // low bars would run through a 2" blank
  if (tool) tool.scale.set(2.1, 1, 2.1);                                 // the model's 1/4" bit, shown as the 1/2" end mill
  const dTex = badge.img ? decalTexture(badge.img, family) : null;
  root.traverse((o) => {
    if (!o.isMesh) return;
    o.castShadow = o.receiveShadow = true;
    const m = o.material;
    if (m && m.metalness > 0.5) m.envMapIntensity = 2.4;
    if (dTex && /^decal_/.test(o.name)) { o.material = m.clone(); o.material.map = dTex; o.material.color.set(0xffffff); o.material.needsUpdate = true; }
  });
  return {
    router: root, real: true,
    park: new THREE.Vector3(RT.gantryHome - RT.cx, RT.zHome - RT.mdf - RT.tipDrop, RT.carriageHome - RT.cz),
    setTip: (p) => { gantry.position.x = p.x + RT.cx; carriage.position.z = p.z + RT.cz; zAxis.position.y = p.y + RT.mdf + RT.tipDrop; },
    spin: (a) => { if (tool) tool.rotation.y += a; if (nut) nut.rotation.y += a; },
  };
}

const RUN = { x0: -0.75, x1: 1.35, z0: 0.45, z1: -0.5, rows: 9, pass: 3.2, step: 0.55 };
const ease = (u) => 0.5 - 0.5 * Math.cos(Math.PI * clamp01(u));
function runTip(t, out) {
  const cyc = RUN.pass + RUN.step, n = RUN.rows * 2;
  const k = Math.floor(t / cyc) % n, f = t % cyc;
  const rowOf = (i) => { i %= n; return i < RUN.rows ? i : n - 1 - i; };
  const rz = (r) => lerp(RUN.z0, RUN.z1, r / (RUN.rows - 1));
  const fwd = k % 2 === 0;
  const x = f < RUN.pass ? lerp(fwd ? RUN.x0 : RUN.x1, fwd ? RUN.x1 : RUN.x0, ease(f / RUN.pass)) : (fwd ? RUN.x1 : RUN.x0);
  const z = f < RUN.pass ? rz(rowOf(k)) : lerp(rz(rowOf(k)), rz(rowOf(k + 1)), ease((f - RUN.pass) / RUN.step));
  return out.set(x, T + 0.012, z);
}

// floor grid in feet, so the machine reads at its real size as the camera comes in
const gridFrag = `uniform vec3 uLine; uniform float uO; uniform vec2 uOrg; uniform vec2 uC; varying vec3 vW;
float grid(vec2 p, float s, float w){ vec2 q = p / s; vec2 fw = fwidth(q); vec2 g = abs(fract(q - 0.5) - 0.5) / (fw * w);
 float lod = clamp(1.0 - max(fw.x, fw.y) * 1.6, 0.0, 1.0); return (1.0 - min(min(g.x, g.y), 1.0)) * lod; }
void main(){ vec2 p = vW.xz - uOrg; float d = length(vW.xz - uC);
 float a = max(grid(p, 0.3048, 1.0) * 0.13, grid(p, 1.524, 1.3) * 0.3) * (1.0 - smoothstep(3.0, 10.0, d)) * uO;
 if (a < 0.004) discard; gl_FragColor = vec4(uLine, a); }`;

function artLines(svgText) {
  const data = new SVGLoader().parse(svgText);
  const pts = [];
  for (const p of data.paths) {
    for (const sp of p.subPaths) {
      const a = sp.getPoints(sp.curves.length > 60 ? 1 : 10);
      for (let i = 0; i < a.length - 1; i++) {
        const r0 = Math.hypot(a[i].x - 400, a[i].y - 400), r1 = Math.hypot(a[i + 1].x - 400, a[i + 1].y - 400);
        if (r0 > R_SVG + 1 || r1 > R_SVG + 1) continue;
        const inArt0 = r0 <= ART_SVG + 1, inArt1 = r1 <= ART_SVG + 1;
        const fillHex = p.userData?.style?.fill || '';
        const isBand = /e2cfa5|d4b680|c49d5f|a87f45|7d5c31|f7f3ea/i.test(fillHex);
        if (isBand && !(inArt0 && inArt1)) continue;
        const [x0, z0] = toWorld(a[i].x, a[i].y), [x1, z1] = toWorld(a[i + 1].x, a[i + 1].y);
        pts.push(x0, 0, z0, x1, 0, z1);
      }
    }
  }
  for (const rs of [R_SVG, ART_SVG]) for (let i = 0; i < 180; i++) {
    const a0 = i / 180 * Math.PI * 2, a1 = (i + 1) / 180 * Math.PI * 2;
    pts.push(Math.cos(a0) * rs * S, 0, Math.sin(a0) * rs * S, Math.cos(a1) * rs * S, 0, Math.sin(a1) * rs * S);
  }
  return pts;
}

function toolpathLines(badge) {
  const out = []; // [x0,y,z0,x1,y,z1, pass]
  const chord = (x) => Math.sqrt(Math.max(1e-6, (ART_SVG * S + TOOL_R) ** 2 - x * x));
  for (let k = 1; k <= LEVELS; k++) {
    const y = T - k * STEP;
    for (let row = 0; row < ROWS; row++) {
      const x = -R + (row + 0.5) / ROWS * 2 * R, h = chord(x), n = 140;
      let run = null;
      for (let i = 0; i <= n; i++) {
        const z = -h + (i / n) * 2 * h, L = levelAt(badge, x, z), on = L >= k && L !== 9;
        if (on && run === null) run = z;
        if ((!on || i === n) && run !== null) { out.push([x, y, run, x, y, z, k]); run = null; }
      }
    }
  }
  const ring = (rr, y, pass, wob) => { for (let i = 0; i < 360; i++) { const a0 = i / 360 * 2 * Math.PI - Math.PI, a1 = (i + 1) / 360 * 2 * Math.PI - Math.PI; const r0 = rr + (wob ? 24 * Math.sin(i / 360 * 900) : 0), r1 = rr + (wob ? 24 * Math.sin((i + 1) / 360 * 900) : 0); out.push([Math.cos(a0) * r0 * S, y, Math.sin(a0) * r0 * S, Math.cos(a1) * r1 * S, y, Math.sin(a1) * r1 * S, pass]); } };
  ring((R_SVG + HOLE_SVG) / 2, 0.0005, 8, false);
  return out;
}

const bpVert = `varying vec3 vW; void main(){ vec4 w = modelMatrix * vec4(position,1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`;
const bpFrag = `uniform vec3 uBg; uniform vec3 uLine; uniform float uO; varying vec3 vW;
float grid(vec2 p, float s){ vec2 g = abs(fract(p/s - 0.5) - 0.5) / fwidth(p/s); return 1.0 - min(min(g.x,g.y),1.0); }
void main(){ vec2 p = vW.xz; float minor = grid(p, 0.0254) * 0.18; float major = grid(p, 0.1524) * 0.45;
 float d = length(p); float fade = 1.0 - smoothstep(0.7, 2.4, d);
 vec3 c = mix(uBg, uLine, max(minor, major) * fade); gl_FragColor = vec4(c, uO); }`;

export async function initHero(section, opts = {}) {
  const stage = section.querySelector('.h3-stage');
  const canvas = section.querySelector('canvas');
  const hud = section.querySelector('[data-hud]');
  const chapters = [...section.querySelectorAll('[data-ch]')];
  const bar = section.querySelector('[data-progress]');
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const small = Math.min(innerWidth, innerHeight) < 700;

  let renderer;
  try { renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' }); }
  catch (e) { section.classList.add('no-webgl'); return; }
  renderer.setPixelRatio(Math.min(devicePixelRatio, small ? 1.5 : 1.75));
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 0.86;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.localClippingEnabled = true;

  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(renderer), 0.04).texture;
  scene.environmentIntensity = 0.32;
  const camera = new THREE.PerspectiveCamera(32, 1, 0.02, 90);

  const key = new THREE.DirectionalLight(0xfff1dc, 2.7);
  key.position.set(-0.9, 1.0, 1.1); key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048); key.shadow.bias = -0.0003; key.shadow.normalBias = 0.0015;
  Object.assign(key.shadow.camera, { left: -0.75, right: 0.75, top: 0.75, bottom: -0.75, near: 0.1, far: 4 });
  scene.add(key, key.target);
  const rim = new THREE.DirectionalLight(0xcfe0ff, 0.9); rim.position.set(1.4, 0.8, -0.6); scene.add(rim);
  scene.add(new THREE.HemisphereLight(0xe8eefc, 0x3a3026, 0.22));

  const floor = new THREE.Mesh(new THREE.PlaneGeometry(160, 160), new THREE.MeshStandardMaterial({ color: 0x2a2c2e, roughness: 0.95 }));
  floor.rotation.x = -Math.PI / 2; floor.position.y = -RT.mdf; floor.receiveShadow = true; scene.add(floor);
  scene.fog = new THREE.Fog(0xffffff, 6, 20);

  const family = getComputedStyle(document.documentElement).getPropertyValue('--f-sans').trim() || 'Arial, sans-serif';
  const fontReady = document.fonts ? document.fonts.load(`600 100px ${family}`).catch(() => {}) : Promise.resolve();
  const [badge, gltf] = await Promise.all([
    loadBadge(opts.badgeUrl || 'badge.svg'),
    opts.routerUrl ? new GLTFLoader().loadAsync(opts.routerUrl).catch((e) => { console.warn('router model', e); return null; }) : null,
    fontReady,
  ]);
  const U = { uT: { value: 0 }, uS0: { value: S0 }, uPD: { value: PD }, uTx0: { value: TX0 }, uTxD: { value: TXD }, uStep: { value: STEP }, uTxDepth: { value: TXT_DEPTH }, uPaint: { value: 0 } };
  const maple = woodTexture(7);
  const sheetTex = woodTexture(11); sheetTex.repeat.set(1 / 0.9, 1 / 0.9);

  // stock sheet with the plaque inside it
  const sheetShape = new THREE.Shape(); const hw = 0.45;
  sheetShape.moveTo(-hw, -hw); sheetShape.lineTo(hw, -hw); sheetShape.lineTo(hw, hw); sheetShape.lineTo(-hw, hw); sheetShape.closePath();
  const hole = new THREE.Path(); hole.absarc(0, 0, HOLE_SVG * S, 0, Math.PI * 2, true); sheetShape.holes.push(hole);
  const sheetGeo = new THREE.ExtrudeGeometry(sheetShape, { depth: T, bevelEnabled: false, curveSegments: 120 }); sheetGeo.rotateX(-Math.PI / 2);
  const woodMat = new THREE.MeshStandardMaterial({ map: sheetTex, roughness: 0.7 });
  const sheet = new THREE.Mesh(sheetGeo, woodMat); sheet.castShadow = sheet.receiveShadow = true; scene.add(sheet);

  const plaqueGroup = new THREE.Group(); plaqueGroup.position.y = T / 2; scene.add(plaqueGroup);
  const plaque = buildPlaque(badge, small ? 300 : 500, U, maple); plaque.position.y = -T / 2; plaqueGroup.add(plaque);
  const edgeMat = new THREE.MeshStandardMaterial({ map: maple, roughness: 0.72, color: 0xe9dcc8 });
  const wall = new THREE.Mesh(new THREE.CylinderGeometry(R, R, T, 160, 1, true), edgeMat); wall.castShadow = true; plaqueGroup.add(wall);
  const under = new THREE.Mesh(new THREE.CircleGeometry(R, 96), edgeMat); under.rotation.x = Math.PI / 2; under.position.y = -T / 2; plaqueGroup.add(under);

  const fillerMat = new THREE.MeshStandardMaterial({ map: maple, roughness: 0.7 });
  const filler = new THREE.Mesh(new THREE.BufferGeometry(), fillerMat); filler.position.y = T; filler.receiveShadow = true; scene.add(filler);
  let lastFill = -1;
  const setFiller = (f) => {
    if (Math.abs(f - lastFill) < 0.002) return; lastFill = f;
    filler.geometry.dispose();
    if (f >= 1) { filler.visible = false; return; }
    filler.visible = true;
    const th0 = -Math.PI + f * 2 * Math.PI, th1 = Math.PI;
    const g = new THREE.RingGeometry(R - 0.0005, HOLE_SVG * S + 0.0005, Math.max(8, Math.ceil(160 * (1 - f))), 1, -th1, th1 - th0);
    g.rotateX(-Math.PI / 2); filler.geometry = g;
  };

  const rig = routerRig(gltf, badge, family); scene.add(rig.router);

  // chips
  const CH = 420; const chipMat = new THREE.MeshStandardMaterial({ color: 0xd8b98c, roughness: 0.8 });
  const chips = new THREE.InstancedMesh(new THREE.BoxGeometry(0.0045, 0.0012, 0.003), chipMat, CH); chips.frustumCulled = false; scene.add(chips);
  const cp = Array.from({ length: CH }, () => ({ p: new THREE.Vector3(), v: new THREE.Vector3(), life: 0, rot: new THREE.Euler() }));
  let chipHead = 0; const dummy = new THREE.Object3D();

  // blueprint layer
  const bpMat = new THREE.ShaderMaterial({ vertexShader: bpVert, fragmentShader: bpFrag, transparent: true, depthWrite: false, depthTest: false,
    uniforms: { uBg: { value: new THREE.Color() }, uLine: { value: new THREE.Color() }, uO: { value: 1 } } });
  const bp = new THREE.Mesh(new THREE.PlaneGeometry(40, 40), bpMat); bp.rotation.x = -Math.PI / 2; bp.position.y = T + 0.0015; bp.renderOrder = 5; scene.add(bp);

  const WT = [0.55, -0.3, -0.12];                       // middle of the machine, relative to the blank
  const gridMat = new THREE.ShaderMaterial({ vertexShader: bpVert, fragmentShader: gridFrag, transparent: true, depthWrite: false,
    uniforms: { uLine: { value: new THREE.Color() }, uO: { value: 1 }, uOrg: { value: new THREE.Vector2(rig.real ? -RT.cx : 0, rig.real ? -RT.cz : 0) }, uC: { value: new THREE.Vector2(WT[0], WT[2]) } } });
  const floorGrid = new THREE.Mesh(new THREE.PlaneGeometry(30, 30), gridMat);
  floorGrid.rotation.x = -Math.PI / 2; floorGrid.position.set(WT[0], -RT.mdf + 0.002, WT[2]); floorGrid.renderOrder = 1; scene.add(floorGrid);

  // 5' x 10' dimension lines around the vacuum table, drawn like a shop drawing
  const dimPts = [], dimLabels = [];
  if (rig.real) {
    const y = 0.01, M = (mx, mz) => [mx - RT.cx, mz - RT.cz];       // model x/z -> scene x/z
    const [xa] = M(1.55 - 1.524), [xb] = M(1.55 + 1.524), [, zf] = M(0, 0), [, zl] = M(0, 0.5);
    const [xe] = M(3.13, 0), [xl] = M(3.95, 0), [, za] = M(0, -0.8 - 0.762), [, zb] = M(0, -0.8 + 0.762);
    const seg = (x0, z0, x1, z1) => dimPts.push(x0, y, z0, x1, y, z1), t = 0.045;
    seg(xa, zl, xb, zl); seg(xa, zf + 0.04, xa, zl + 0.06); seg(xb, zf + 0.04, xb, zl + 0.06);
    seg(xa - t, zl + t, xa + t, zl - t); seg(xb - t, zl + t, xb + t, zl - t);
    seg(xl, za, xl, zb); seg(xe, za, xl + 0.06, za); seg(xe, zb, xl + 0.06, zb);
    seg(xl - t, za + t, xl + t, za - t); seg(xl - t, zb + t, xl + t, zb - t);
    dimLabels.push({ p: new THREE.Vector3((xa + xb) / 2, y, zl), t: '10′' }, { p: new THREE.Vector3(xl, y, (za + zb) / 2), t: '5′' });
    for (const d of dimLabels) { d.el = document.createElement('span'); d.el.className = 'h3-dim'; d.el.textContent = d.t; d.el.setAttribute('aria-hidden', 'true'); stage.appendChild(d.el); }
  }
  const dimGeo = new THREE.BufferGeometry(); dimGeo.setAttribute('position', new THREE.Float32BufferAttribute(dimPts, 3));
  const dimMat = new THREE.LineBasicMaterial({ transparent: true, opacity: 0 });
  const dims = new THREE.LineSegments(dimGeo, dimMat); dims.renderOrder = 4; scene.add(dims);
  const _p = new THREE.Vector3();

  const artPts = artLines(badge.text);
  const artGeo = new THREE.BufferGeometry(); artGeo.setAttribute('position', new THREE.Float32BufferAttribute(artPts, 3));
  const artMat = new THREE.LineBasicMaterial({ transparent: true, depthTest: false });
  const art = new THREE.LineSegments(artGeo, artMat); art.position.y = T + 0.002; art.renderOrder = 6; scene.add(art);
  const artCount = artPts.length / 3;

  const tp = toolpathLines(badge);
  const tpPos = [], tpCol = [];
  const tpGeo = new THREE.BufferGeometry();
  const tpMat = new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, depthTest: false });
  const tpLines = new THREE.LineSegments(tpGeo, tpMat); tpLines.renderOrder = 7; scene.add(tpLines);

  const theme = { bg: new THREE.Color(), bpBg: new THREE.Color(), line: new THREE.Color(), accent: new THREE.Color(), floor: new THREE.Color() };
  const readTheme = () => {
    const cs = getComputedStyle(section);
    const get = (n, d) => (cs.getPropertyValue(n).trim() || d);
    theme.bg.set(get('--h3-bg', '#0c0f12')); theme.bpBg.set(get('--h3-bp-bg', '#0b1a33'));
    theme.line.set(get('--h3-line', '#5b92ea')); theme.accent.set(get('--h3-accent', '#3b7bff')); theme.floor.set(get('--h3-floor', '#1a1d20'));
    floor.material.color.copy(theme.floor); scene.fog.color.copy(theme.bg);
    gridMat.uniforms.uLine.value.copy(theme.line); dimMat.color.copy(theme.accent);
    bpMat.uniforms.uBg.value.copy(theme.bpBg); bpMat.uniforms.uLine.value.copy(theme.line);
    artMat.color.copy(theme.line);
    tpPos.length = 0; tpCol.length = 0;
    const c = new THREE.Color();
    for (const s of tp) {
      tpPos.push(s[0], s[1], s[2], s[3], s[4], s[5]);
      if (s[6] <= LEVELS) c.copy(theme.line).lerp(theme.accent, (s[6] - 1) / (LEVELS - 1)); else c.copy(theme.accent);
      tpCol.push(c.r, c.g, c.b, c.r, c.g, c.b);
    }
    tpGeo.setAttribute('position', new THREE.Float32BufferAttribute(tpPos, 3));
    tpGeo.setAttribute('color', new THREE.Float32BufferAttribute(tpCol, 3));
    needs = true;
  };
  let needs = true;
  readTheme();
  addEventListener('hero-theme', readTheme);

  // camera keys: [P, pos, target, up]
  // opening: far across the shop floor with the router running, then in until the whole machine fills the frame
  const FAR = rig.real ? [[WT[0] + 6.5, WT[1] + 6.0, WT[2] + 17.0], WT] : [[4.5, 3.2, 7.5], [-0.2, -0.1, 0]];
  const WIDE = rig.real ? [[WT[0] + 5.2, WT[1] + 3.6, WT[2] + 4.4], WT] : [[1.9, 1.3, 1.2], [-0.2, -0.1, 0]];
  const HOLD = [WIDE[0].map((v, i) => WT[i] + (v - WT[i]) * 0.97), WIDE[1]];
  const Y = [0, 1, 0], DOWN = [-1, 0, 0];
  const K = [
    [0.000, FAR[0], FAR[1], Y],
    [0.100, WIDE[0], WIDE[1], Y],
    [0.135, HOLD[0], HOLD[1], Y],
    [0.215, [0.001, 1.45, 0], [0, 0, 0], DOWN],
    [0.300, [0.001, 1.32, 0], [0, 0, 0], DOWN],
    [0.370, [0.001, 1.24, 0], [0, 0, 0], DOWN],
    [0.460, [1.15, 0.74, 0.95], [0, -0.04, 0], Y],
    [0.600, [1.0, 0.78, 0.88], [-0.05, 0.0, 0.0], Y],
    [0.840, [1.08, 0.82, -0.8], [0, 0.0, 0], Y],
    [0.950, [1.5, 0.45, 0.05], [0, 0.33, 0], Y],
    [1.000, [1.38, 0.42, 0.18], [0, 0.33, 0], Y],
  ];
  const v3 = (a) => new THREE.Vector3(...a);
  const camAt = (P) => {
    let i = 0; while (i < K.length - 2 && P > K[i + 1][0]) i++;
    const a = K[i], b = K[i + 1], t = smooth(a[0], b[0], P);
    const pos = v3(a[1]).lerp(v3(b[1]), t), tgt = v3(a[2]).lerp(v3(b[2]), t);
    return { pos, tgt, up: v3(a[3]).lerp(v3(b[3]), t).normalize(), dist: pos.distanceTo(tgt) };
  };

  let W = 1, H = 1, layout = 'wide';
  const resize = () => {
    const r = stage.getBoundingClientRect(); W = Math.max(1, r.width); H = Math.max(1, r.height);
    renderer.setSize(W, H, false); camera.aspect = W / H;
    layout = W > 900 ? 'wide' : 'tall';
    if (layout === 'wide') camera.setViewOffset(W, H, -W * 0.17, 0, W, H);
    else camera.setViewOffset(W, H, 0, H * 0.12, W, H);
    camera.updateProjectionMatrix(); needs = true;
  };
  new ResizeObserver(resize).observe(stage); resize();

  let target = reduce ? 1 : 0, P = target, active = true, running = false, last = performance.now(), frame = 0;
  const start = () => { if (running) return; running = true; last = performance.now(); requestAnimationFrame(tick); };
  const readScroll = () => {
    if (reduce) return;
    const r = section.getBoundingClientRect(), span = r.height - innerHeight;
    target = span > 0 ? clamp01(-r.top / span) : 0;
  };
  addEventListener('scroll', readScroll, { passive: true }); readScroll(); P = target;
  new IntersectionObserver((e) => { active = e[e.length - 1].isIntersecting; if (active) start(); }).observe(section);
  addEventListener('hero-theme', () => { if (reduce) { running = false; start(); } });

  const tip = new THREE.Vector3(), tipS = rig.park.clone(), rt = new THREE.Vector3();
  const ld = new THREE.Vector3(); let lastExt = 0;
  const fmt = (m) => { const v = m / IN; return (v < 0 ? '−' : '+') + Math.abs(v).toFixed(3); };
  let chapterIdx = -1;

  function tick(now) {
    if (!active) { running = false; return; }
    const dt = Math.min(0.05, (now - last) / 1000); last = now; frame++;
    const prevP = P; P += (target - P) * (1 - Math.pow(0.0009, dt));
    if (Math.abs(target - P) < 1e-4) P = target;
    const moving = Math.abs(P - prevP) > 1e-6;

    // chapter + progress
    let ci = 0; for (let i = 0; i < CHAPTERS.length; i++) if (P >= CHAPTERS[i] - 1e-6) ci = i;
    if (ci !== chapterIdx) { chapterIdx = ci; chapters.forEach((c, i) => c.toggleAttribute('data-active', i === ci)); }
    if (bar) bar.style.setProperty('--p', P.toFixed(4));

    // blueprint, art, toolpaths
    // the machine dissolves into the drawing, then the drawing dissolves back into the machine for the cut
    const bpO = smooth(0.15, 0.2, P) * (1 - smooth(0.36, 0.44, P));
    bpMat.uniforms.uO.value = bpO; bp.visible = bpO > 0.001;
    const artDraw = smooth(0.17, 0.27, P);
    artGeo.setDrawRange(0, Math.floor(artCount * artDraw / 2) * 2);
    artMat.opacity = smooth(0.16, 0.19, P) * (1 - smooth(0.32, 0.40, P)); art.visible = artMat.opacity > 0.001 && artDraw > 0;
    const tpDraw = smooth(0.30, 0.38, P);
    tpGeo.setDrawRange(0, Math.floor((tpPos.length / 3) * tpDraw / 2) * 2);
    tpMat.opacity = 0.95 * (1 - smooth(0.44, 0.49, P)); tpLines.visible = tpMat.opacity > 0.001 && tpDraw > 0;
    const gO = 1 - smooth(0.12, 0.17, P);
    gridMat.uniforms.uO.value = gO; floorGrid.visible = gO > 0.001;
    const dO = smooth(0.06, 0.095, P) * (1 - smooth(0.125, 0.15, P));
    dimMat.opacity = dO; dims.visible = dO > 0.001;

    // cutting
    const tau = clamp01((P - CUT_A) / (CUT_B - CUT_A));
    U.uT.value = tau;
    const tt = toolTip(badge, tau);
    setFiller(P >= CUT_A ? (tt.profile ?? (tau >= PR0 ? 0 : 0)) : 0);
    const inCut = P > CUT_A - 0.02 && P < CUT_B + 0.01;
    // park the gantry before and after the cut
    const park = rig.park;
    const lift = smooth(CUT_B, CUT_B + 0.04, P), arrive = smooth(CUT_A - 0.06, CUT_A, P);
    tip.set(tt.x, tt.y, tt.z);
    tip.lerpVectors(park, tip, arrive * (1 - lift));
    // opening shot: the machine runs its own program until the drawing covers it
    const runW = 1 - smooth(0.15, 0.19, P);
    if (runW > 0) tip.lerp(runTip(now / 1000, rt), runW);
    const follow = 1 - Math.pow(0.000001, dt);
    if (inCut && tipS.distanceTo(tip) < 0.06) tipS.copy(tip); else tipS.lerp(tip, follow);
    rig.setTip(tipS);
    rig.spin(dt * 60);

    // chips
    if (inCut && tt.cut && moving) {
      for (let n = 0; n < 7; n++) {
        const c = cp[chipHead]; chipHead = (chipHead + 1) % CH;
        const a = Math.random() * Math.PI * 2, s = 0.25 + Math.random() * 0.55;
        c.p.copy(tipS).add(new THREE.Vector3(0, 0.004, 0)); c.v.set(Math.cos(a) * s, 0.4 + Math.random() * 0.7, Math.sin(a) * s);
        c.life = 0.9 + Math.random() * 0.6; c.rot.set(Math.random() * 6, Math.random() * 6, Math.random() * 6);
      }
    }
    for (let i = 0; i < CH; i++) {
      const c = cp[i];
      if (c.life > 0) {
        c.life -= dt; c.v.y -= 3.2 * dt; c.p.addScaledVector(c.v, dt);
        if (c.p.y < T + 0.001 && Math.abs(c.p.x) < 0.45 && Math.abs(c.p.z) < 0.45) { c.p.y = T + 0.001; c.v.multiplyScalar(0.3); c.v.y = Math.abs(c.v.y) * 0.2; }
        c.rot.x += dt * 9; c.rot.y += dt * 7;
      }
      dummy.position.copy(c.p); dummy.rotation.copy(c.rot); dummy.scale.setScalar(c.life > 0 ? 1 : 0);
      dummy.updateMatrix(); chips.setMatrixAt(i, dummy.matrix);
    }
    chips.instanceMatrix.needsUpdate = true;

    // lift + paint
    const up = smooth(0.855, 0.94, P);
    plaqueGroup.position.y = T / 2 + up * 0.33;
    plaqueGroup.rotation.z = -up * Math.PI * 0.44;
    plaqueGroup.rotation.y = up * 0.08;
    U.uPaint.value = smooth(0.89, 0.965, P);
    edgeMat.color.set(0xe9dcc8).lerp(new THREE.Color(0x16191c), U.uPaint.value);

    // camera
    const cam = camAt(P);
    const far = layout === 'tall' ? Math.pow(Math.max(1, 0.95 / camera.aspect), 0.85) * (1 + 0.32 * clamp01((cam.dist - 2.5) / 3)) : 1;
    camera.position.copy(cam.tgt).add(cam.pos.clone().sub(cam.tgt).multiplyScalar(far));
    camera.up.copy(cam.up); camera.lookAt(cam.tgt);
    const camD = camera.position.distanceTo(cam.tgt);
    scene.fog.near = camD + 2.5; scene.fog.far = camD + 14;
    // the key light's shadow box grows from the blank to the whole machine for the wide shot
    const wv = clamp01((cam.dist - 1.9) / 3.2);
    const ext = lerp(0.8, 3.3, wv);
    if (Math.abs(ext - lastExt) > 0.005) {
      lastExt = ext;
      Object.assign(key.shadow.camera, { left: -ext, right: ext, top: ext, bottom: -ext, far: lerp(4.5, 13, wv) });
      key.shadow.camera.updateProjectionMatrix();
    }
    key.target.position.set(lerp(0, WT[0], wv), up * 0.33, lerp(0, WT[2], wv));
    ld.set(lerp(-0.9, 0.7, up), lerp(1.0, 1.95, up), lerp(1.1, 0.45, up)).normalize().multiplyScalar(lerp(1.8, 6.5, wv));
    key.position.copy(key.target.position).add(ld);

    // dimension labels follow their lines on screen
    if (dimLabels.length) {
      camera.updateMatrixWorld();
      for (const d of dimLabels) {
        d.el.style.opacity = dO.toFixed(3);
        if (dO <= 0.001) continue;
        _p.copy(d.p).project(camera);
        d.el.style.transform = `translate(${((_p.x + 1) / 2 * W).toFixed(1)}px, ${((1 - _p.y) / 2 * H).toFixed(1)}px) translate(-50%, -50%)`;
      }
    }

    // scene ground color
    scene.background = theme.bg;

    // HUD
    if (hud && frame % 3 === 0) {
      const label = P < CHAPTERS[1] ? 'Spindle on' : P < CHAPTERS[2] ? 'Reading drawing' : P < CUT_A ? 'CAM: 6 pocket passes · V-carve · profile' : P < CUT_B ? tt.label : 'Part released';
      hud.textContent = `X ${fmt(tipS.x)}  Y ${fmt(tipS.z)}  Z ${fmt(tipS.y - T)}  ·  ${label}`;
    }

    renderer.render(scene, camera);
    if (!reduce) requestAnimationFrame(tick); else running = false;
  }
  start();
  const api = { setProgress: (p) => { target = p; P = p; start(); } };
  section.__hero = { renderer, U, plaque, ...api };
  return api;
}
