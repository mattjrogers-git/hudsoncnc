// Assembles the preview pages from shared partials so the header, footer and styles stay identical on every page.
// Usage: node src/build.js            -> preview/ (artifact mode: index.html has no doctype, the artifact host wraps it)
//        node src/build.js --repo DIR -> DIR/ (every page is a complete HTML document, for GitHub Pages)
const fs = require('fs'), path = require('path');
const S = __dirname, read = (p) => fs.readFileSync(path.join(S, p), 'utf8');
const args = process.argv.slice(2);
const repoIdx = args.indexOf('--repo');
const repoMode = repoIdx >= 0;
const out = repoMode ? path.resolve(args[repoIdx + 1]) : path.resolve(S, '../preview');

// The live site's GoatCounter analytics, added to the GitHub Pages build only (the preview leaves it out).
const GOAT = '<script data-goatcounter="https://hudsonvalleycnc.goatcounter.com/count" async src="https://gc.zgo.at/count.js"></script>';
const FONTS = '<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>\n' +
  '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Archivo:wdth,wght@62..125,300..800&family=IBM+Plex+Mono:wght@400;500&display=swap">\n' +
  '<link rel="stylesheet" href="site.css">';

function section(src, tag) {
  const m = src.match(new RegExp('<!--' + tag + '-->([\\s\\S]*?)<!--/' + tag + '-->'));
  return m ? m[1].trim() : '';
}

const pages = [
  { name: 'index', title: 'Hudson Valley CNC Redesign', desc: 'CNC routing, laser cutting, and fabrication in New Paltz, New York.', current: '',
    body: read('pages/index.body.html'), scripts: read('pages/index.scripts.html'), style: '' },
];
for (const f of fs.readdirSync(path.join(S, 'pages'))) {
  if (!/^[a-z-]+\.html$/.test(f) || f.startsWith('index.')) continue;
  const src = read('pages/' + f);
  const meta = (k) => { const m = src.match(new RegExp('<!--' + k + ':\\s*([\\s\\S]*?)-->')); return m ? m[1].trim() : ''; };
  pages.push({ name: f.replace('.html', ''), title: meta('title'), desc: meta('desc'), current: meta('current'),
    body: section(src, 'body'), scripts: section(src, 'scripts'), style: section(src, 'style') });
}

const top = read('partials/top.html'), foot = read('partials/foot.html');
for (const p of pages) {
  const home = p.name === 'index';
  const fill = (s) => s
    .replace(/\{\{HOME\}\}/g, home ? '#top' : './')
    .replace(/\{\{H\}\}/g, home ? '' : './')
    .replace(/\{\{CUR_([a-z]+)\}\}/g, (_, k) => (k === p.current ? ' aria-current="page"' : ''));
  const head = (home && !repoMode ? '<meta name="claude:viewport-fit-sides" content="cover">\n' : '') +
    FONTS + (p.style ? '\n<style>\n' + p.style + '\n</style>' : '');
  const content = fill(top) + '\n\n<main>\n' + p.body + '\n</main>\n\n' + fill(foot) + '\n' + (p.scripts || '') + '\n';
  let html;
  if (home && !repoMode) {
    html = '<title>' + p.title + '</title>\n' + head + '\n\n' + content;
  } else {
    const t = home && repoMode ? 'Hudson Valley CNC | CNC routing, laser, and fabrication in New Paltz, NY' : p.title;
    html = '<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">\n' +
      '<title>' + t + '</title>\n<meta name="description" content="' + p.desc + '">\n<link rel="icon" href="badge.svg">\n' + head + '\n</head>\n<body>\n' + content +
      (repoMode ? GOAT + '\n' : '') + '</body>\n</html>\n';
  }
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, p.name + '.html'), html);
  console.log('built', p.name + '.html', html.length);
}
