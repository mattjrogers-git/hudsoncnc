// Checks that the 3D parts hold exactly the material they should: a watertight mesh's volume against arithmetic.
//   node --import ./tools/no-cloudflare.mjs tools/test-solid.mjs
import { parseDrawing, measure } from '../shop/drawing.js';
import { modelFromFile, buildSolid } from '../shop/solid.js';
const wrap=(b,w=10,h=6)=>`<svg xmlns="http://www.w3.org/2000/svg" width="${w}in" height="${h}in" viewBox="0 0 ${w} ${h}">${b}</svg>`;
const vol=(s)=>{let v=0;for(const q of [s.face,s.wall,s.slope,s.under,...s.floors]){const p=q.position;for(let i=0;i<p.length;i+=9){const[a,b,c,d,e,f,g,h,k]=p.slice(i,i+9);v+=(a*(e*k-f*h)-b*(d*k-f*g)+c*(d*h-e*g))/6}}return v};
let bad = 0;
const T=(n,b,want,r=0,t=.709)=>{const m=measure(parseDrawing(wrap(b),'a.svg'),'auto',{rev:2});const s=buildSolid(modelFromFile(m,m.fileOps,{t,radius:r}));const v = vol(s), ok = Math.abs(v - want) < 0.003;
  if (!ok) bad++;
  console.log(ok ? 'ok  ' : 'FAIL', n, v.toFixed(4), 'cubic inches, should be', want.toFixed(4)); };
T('plain','<rect width="10" height="6"/>',60*.709);
T('hole','<rect width="10" height="6"/><rect x="1" y="1" width="2" height="2"/>',56*.709);
T('pockets overlap+island+hole in floor','<g id="CUT"><rect width="10" height="6"/><circle cx="2" cy="2" r=".5"/></g><g id="POCKET_0.25in"><rect x="1" y="1" width="4" height="4"/><rect x="3.5" y="3.5" width="1" height="1"/></g><g id="POCKET_0.5in"><rect x="4" y="1" width="7" height="1"/></g>',60*.709-Math.PI*.25*.709-(16-1-1-Math.PI*.25)*.25-6*.5);
T('bevel','<g id="CUT"><rect width="10" height="6"/></g><g id="BEVEL_45"><path d="M10 0V6"/></g>',60*.709-.5*.709*.709*6);
T('bevel all','<g id="CUT"><rect width="10" height="6"/></g><g id="BEVEL_30"><path d="M0 0H10V6H0Z"/></g>',(()=>{const t=.709,a=Math.tan(Math.PI/6),f=z=>(10-2*z*a)*(6-2*z*a);return t/6*(f(0)+4*f(t/2)+f(t))})());
T('R','<path d="M0 0H10V6H6V5H5V6H0Z"/>',(59+2*0.2146*.157*.157)*.709,.157);

// A drawing with very many holes still builds quickly (it took a minute before holes were cleared one at a time).
{ let b = '<rect width="40" height="20"/>'; for (let i = 0; i < 400; i++) b += `<circle cx="${1 + (i % 40) * 0.95}" cy="${1 + Math.floor(i / 40) * 1.8}" r="0.15"/>`;
  const m = measure(parseDrawing(wrap(b, 40, 20), 'a.svg'), 'auto', { rev: 2 }), at = Date.now();
  const s = buildSolid(modelFromFile(m, m.fileOps, { t: 0.472, radius: 0.157 })), ms = Date.now() - at, want = (800 - 400 * Math.PI * 0.0225) * 0.472;
  const ok = ms < 8000 && Math.abs(vol(s) - want) < 1; if (!ok) bad++; console.log(ok ? 'ok  ' : 'FAIL', '400 small holes', ms, 'ms', vol(s).toFixed(2), 'should be about', want.toFixed(2)); }
console.log(bad ? `${bad} failed` : 'All good'); process.exit(bad ? 1 : 0);
