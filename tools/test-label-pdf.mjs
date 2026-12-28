// Checks the 4 x 6 label PDF (worker/label-pdf.js, worker/labels.js): node tools/test-label-pdf.mjs
import { deflateSync, inflateSync } from 'node:zlib';
import { labelPdf, readPng } from '../worker/label-pdf.js';
import { printPdf } from '../worker/labels.js';
let bad = 0;
const check = (ok, what, more) => { if (!ok) bad++; console.log(ok ? 'ok  ' : 'FAIL', what, ok ? '' : JSON.stringify(more)); };
const chunk = (t, d) => { const b = Buffer.alloc(12 + d.length); b.writeUInt32BE(d.length); b.write(t, 4); d.copy(b, 8); return b; };
// A gray PNG with ink down to row `ink`, using every row filter in turn.
const png = (w, h, ink) => {
  const g = (x, y) => (x < 0 || y < 0 ? 0 : y < ink && (x * 7 + y * 3) % 11 < 5 ? 0 : 255), raw = Buffer.alloc(h * (w + 1));
  for (let y = 0; y < h; y++) { const f = y % 5; raw[y * (w + 1)] = f; for (let x = 0; x < w; x++) { const a = g(x - 1, y), u = g(x, y - 1), c = g(x - 1, y - 1), q = a + u - c, d = [Math.abs(q - a), Math.abs(q - u), Math.abs(q - c)];
    raw[y * (w + 1) + 1 + x] = g(x, y) - [0, a, u, (a + u) >> 1, d[0] <= d[1] && d[0] <= d[2] ? a : d[1] <= d[2] ? u : c][f]; } }
  const hd = Buffer.alloc(13); hd.writeUInt32BE(w); hd.writeUInt32BE(h, 4); hd[8] = 8;
  return { file: new Uint8Array(Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', hd), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])), g };
};
const look = (pdf) => { const s = Buffer.from(pdf).toString('latin1'), m = s.match(/Width (\d+)\/Height (\d+).*?Length (\d+)>>\nstream\n/), at = m.index + m[0].length;
  return { s, w: +m[1], h: +m[2], px: inflateSync(Buffer.from(pdf).subarray(at, at + +m[3])), cm: s.match(/q (\S+) 0 0 (\S+) (\S+) (\S+) cm/).slice(1).map(Number) }; };
const ups = png(800, 1400, 1202), r = await readPng(ups.file);
let same = true; for (let y = 0; y < 1400; y += 1) for (let x = 0; x < 800; x += 3) if (r.px[y * 800 + x] !== ups.g(x, y)) same = false;
check(same, 'every PNG row filter reads back right');
for (const [name, w, h, ink, rows] of [['UPS 4x7', 800, 1400, 1202, 1202], ['UPS 4x8', 800, 1600, 1202, 1202], ['USPS 4x6', 1200, 1800, 1700, 1800], ['4x7 with ink to the bottom', 800, 1400, 1400, 1400]]) {
  const p = look(await labelPdf(png(w, h, ink).file)), [W, H, X, Y] = p.cm;
  check(/MediaBox\[0 0 288 432\]/.test(p.s) && /Count 1>>/.test(p.s), `${name}: one 4x6 page`);
  check(p.h === rows && p.px.length === w * rows, `${name}: only blank rows are cut`, p.h);
  check(X >= 0 && Y >= 0 && X + W <= 288.01 && Y + H <= 432.01 && Math.abs(W / H - w / rows) < 0.001, `${name}: all of it is on the page, not stretched`, p.cm);
}
check(Math.abs(look(await labelPdf(ups.file)).cm[0] / 800 - 72 / 203) < 1e-4, 'UPS prints dot for dot at 203 dpi');
let ask = '', reply = () => new Response(ups.file); globalThis.fetch = async (u) => { ask = u; return reply(); };
const L = (n) => ({ label: { labelUrl: `https://x/${n}.png` } }), one = { number: 'HV-261227-8964', delivery: {}, ...L(1) };
let res = await printPdf(one);
check(res.headers.get('content-type') === 'application/pdf' && res.headers.get('content-disposition') === 'inline; filename="Label HV-261227-8964.pdf"', 'order: a named PDF', [...res.headers]);
const two = { number: 'HV-1', log: [], delivery: { boxes: [{}, {}] }, boxLabels: [L(1), L(2)] };
res = await printPdf(two, '1'); check(ask === 'https://x/2.png' && /box 2 of 2/.test(res.headers.get('content-disposition')), 'two boxes: the right one', ask);
check(await printPdf(two, '5') === null && await printPdf({ delivery: {} }) === null, 'no label: nothing to print');
reply = () => new Response('gone', { status: 404 }); check(/404/.test((await printPdf(one)).error), 'image missing: says so');
reply = () => new Response('not a png'); check(!!(await printPdf(one)).error, 'not a PNG: says so');
console.log(bad ? `${bad} FAILED` : 'All passed'); process.exit(bad ? 1 : 0);
