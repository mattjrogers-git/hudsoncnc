// A shipping label as a one-page 4 x 6 inch PDF for the FlashLabel printer (Matt, 2026-12-28).
//
// EasyPost gives UPS labels as 4 x 7 PNGs: a 4 x 6 label with a blank inch at the bottom, which printed on two sheets.
// It only makes UPS PNGs at 4 x 6 if its support turns that on, and its own PDFs put the label on a letter page. So the
// PNG is kept as the label and the PDF is made here. Only blank rows are ever cut; anything else is shrunk to fit.
const PAGE = { w: 288, h: 432 };   // 4 x 6 in, in points
const DOT = 72 / 203;              // one dot of a 203 dpi label printer
const te = new TextEncoder();
const pipe = async (bytes, stream) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());

// A PNG as 8-bit gray on white: { w, h, px }. Throws on anything that isn't a plain PNG.
export async function readPng(b) {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (b.length < 45 || v.getUint32(0) !== 0x89504e47) throw new Error('not a PNG');
  const w = v.getUint32(16), h = v.getUint32(20), depth = b[24], type = b[25];
  const ch = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[type];
  if (!ch || b[28] || depth > 8 || !w || !h || w * h > 12e6) throw new Error('unusual PNG');
  let pal = null, trns = null; const idat = [];
  for (let p = 8; p + 12 <= b.length;) {
    const n = v.getUint32(p), t = String.fromCharCode(...b.subarray(p + 4, p + 8)), d = b.subarray(p + 8, p + 8 + n);
    if (t === 'PLTE') pal = d; else if (t === 'tRNS') trns = d; else if (t === 'IDAT') idat.push(d); else if (t === 'IEND') break;
    p += 12 + n;
  }
  const raw = await pipe(await new Blob(idat).arrayBuffer(), new DecompressionStream('deflate'));
  const bpp = Math.max(1, (ch * depth) >> 3), row = Math.ceil((w * ch * depth) / 8);
  if (raw.length < h * (row + 1)) throw new Error('cut-off PNG');
  const px = new Uint8Array(w * h), max = (1 << depth) - 1;
  let up = new Uint8Array(row);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (row + 1)], r = raw.subarray(y * (row + 1) + 1, (y + 1) * (row + 1));
    if (f > 4) throw new Error('bad PNG');
    if (f) for (let i = 0; i < row; i++) {
      const a = i >= bpp ? r[i - bpp] : 0, u = up[i], c = i >= bpp ? up[i - bpp] : 0;
      let add = f === 1 ? a : f === 2 ? u : (a + u) >> 1;
      if (f === 4) { const q = a + u - c, pa = Math.abs(q - a), pb = Math.abs(q - u), pc = Math.abs(q - c); add = pa <= pb && pa <= pc ? a : pb <= pc ? u : c; }
      r[i] = r[i] + add;
    }
    up = r;
    for (let x = 0; x < w; x++) {
      let g, al = 255;
      if (ch === 1) {
        const s = depth === 8 ? r[x] : (r[(x * depth) >> 3] >> (8 - depth - ((x * depth) & 7))) & max;
        if (type === 3) { g = 0.299 * pal[s * 3] + 0.587 * pal[s * 3 + 1] + 0.114 * pal[s * 3 + 2]; if (trns && s < trns.length) al = trns[s]; }
        else g = (s * 255) / max;
      } else {
        const i = x * ch;
        g = ch === 2 ? r[i] : 0.299 * r[i] + 0.587 * r[i + 1] + 0.114 * r[i + 2];
        if (ch === 2) al = r[i + 1]; else if (ch === 4) al = r[i + 3];
      }
      px[y * w + x] = Math.round(255 + ((g - 255) * al) / 255);
    }
  }
  return { w, h, px };
}

export async function labelPdf(png, title = 'Shipping label') {
  const { w, h: full, px } = await readPng(png);
  let h = full;
  // Taller than 4 x 6: drop the blank rows at the bottom, then print dot for dot if that fits, or shrink to fit.
  const tall = full / w > 1.5;
  if (tall) while (h > 1 && px.subarray((h - 1) * w, h * w).every((g) => g > 250)) h--;
  const fit = Math.min(PAGE.w / w, PAGE.h / h);
  const k = tall && w > 700 && DOT < fit ? DOT : fit;
  const W = w * k, H = h * k, n = (x) => x.toFixed(3);
  const img = await pipe(px.subarray(0, w * h), new CompressionStream('deflate'));
  const draw = te.encode(`q ${n(W)} 0 0 ${n(H)} ${n((PAGE.w - W) / 2)} ${n((PAGE.h - H) / 2)} cm /L Do Q`);
  const safe = String(title).replace(/[^\x20-\x7e]/g, '').replace(/[\\()]/g, '');
  const objs = [
    ['<</Type/Catalog/Pages 2 0 R/ViewerPreferences<</PrintScaling/None>>>>'],
    ['<</Type/Pages/Kids[3 0 R]/Count 1>>'],
    [`<</Type/Page/Parent 2 0 R/MediaBox[0 0 ${PAGE.w} ${PAGE.h}]/Resources<</XObject<</L 4 0 R>>>>/Contents 5 0 R>>`],
    [`<</Type/XObject/Subtype/Image/Width ${w}/Height ${h}/ColorSpace/DeviceGray/BitsPerComponent 8/Filter/FlateDecode/Length ${img.length}>>`, img],
    [`<</Length ${draw.length}>>`, draw],
    [`<</Title(${safe})>>`],
  ];
  const parts = [], at = []; let len = 0;
  const put = (x) => { const c = typeof x === 'string' ? te.encode(x) : x; parts.push(c); len += c.length; };
  put('%PDF-1.6\n');
  objs.forEach(([d, s], i) => { at.push(len); put(`${i + 1} 0 obj\n${d}\n`); if (s) { put('stream\n'); put(s); put('\nendstream\n'); } put('endobj\n'); });
  const x = len;
  put(`xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${at.map((a) => `${String(a).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<</Size ${objs.length + 1}/Root 1 0 R/Info 6 0 R>>\nstartxref\n${x}\n%%EOF\n`);
  const out = new Uint8Array(len); let p = 0;
  for (const c of parts) { out.set(c, p); p += c.length; }
  return out;
}
