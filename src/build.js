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
  { name: 'index', title: 'Hudson Valley CNC Redesign', desc: 'CNC routing, laser cutting, and fabrication in New Paltz, NY: full 5′ × 10′ sheets, signs, displays, and panels, with instant online pricing for cut parts.', current: '',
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
const changed = new Set();
// Search and sharing tags, added to the live build only (--repo). The site runs on Cloudflare with
// html_handling "auto-trailing-slash", which answers /about.html with a 307 redirect to /about, so canonical
// links, the sitemap, and links between pages all use the clean address (/about) to avoid redirects.
const SITE = 'https://hudsoncnc.com';
const HOME_TITLE = 'Hudson Valley CNC | CNC routing and laser cutting, New Paltz, NY';
const PAGE_NAMES = new Set(pages.map((p) => p.name));
const NOINDEX = new Set(['order-thanks']);
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
const strip = (s) => s.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const pageUrl = (name) => SITE + (name === 'index' ? '/' : '/' + name);

// The share image: the page's first photo at full size, or the router cutting a sheet.
function ogImage(p) {
  const m = p.body.match(/<img[^>]*\ssrc="(img\/[^"]+\.(?:jpg|jpeg|png))"/i);
  let src = m ? m[1] : 'img/machine-cutting.jpg';
  const big = src.replace(/-sm\.(jpg|jpeg|png)$/i, '.$1');
  if (big !== src && fs.existsSync(path.join(S, '..', big))) src = big;
  return SITE + '/' + src;
}

const BUSINESS = {
  '@type': 'LocalBusiness',
  '@id': SITE + '/#business',
  name: 'Hudson Valley CNC',
  description: 'Industrial CNC routing, laser cutting and engraving, signs, wall panels, displays, production runs, and finishing in New Paltz, NY.',
  url: SITE + '/',
  telephone: '+1-845-384-2994',
  email: 'hudsonvalleycnc@gmail.com',
  image: SITE + '/img/machine-cutting.jpg',
  logo: SITE + '/img/logo/badge.png',
  address: { '@type': 'PostalAddress', streetAddress: '30 Crispell Lane', addressLocality: 'New Paltz', addressRegion: 'NY', postalCode: '12561', addressCountry: 'US' },
  areaServed: ['Ulster County', 'Dutchess County', 'Orange County', 'Westchester County', 'Greene County', 'Columbia County'].map((n) => ({ '@type': 'AdministrativeArea', name: n + ', NY' }))
    .concat([{ '@type': 'City', name: 'New York, NY' }]),
  // Keep the map pin, hours, and payments identical to the Google Business Profile.
  geo: { '@type': 'GeoCoordinates', latitude: 41.7000005, longitude: -74.1708172 },
  hasMap: 'https://maps.google.com/?cid=11757287034493893184',
  openingHoursSpecification: [{ '@type': 'OpeningHoursSpecification', dayOfWeek: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'], opens: '10:00', closes: '15:00' }],
  paymentAccepted: 'Credit card, debit card',
  makesOffer: [
    ['Custom CNC cut parts (instant online pricing)', '/custom-cut'],
    ['CNC routing', '/services'],
    ['Laser cutting and engraving', '/laser'],
    ['Retail displays and brand samples', '/brands'],
    ['Film and TV props and set pieces', '/film-tv'],
    ['Decorative wall panels', '/panels'],
  ].map(([n, u]) => ({ '@type': 'Offer', itemOffered: { '@type': 'Service', name: n, url: SITE + u } })),
  parentOrganization: { '@type': 'Organization', name: 'Clean Air Woodworks', legalName: 'Clean Air Yurts and Woodworks LLC', foundingDate: '2011' },
  foundingDate: '2023',
  knowsAbout: ['CNC routing', 'Laser cutting', 'Laser engraving', 'Sign making', 'Wall panels', 'Retail displays', 'Set fabrication', 'Furniture making'],
};

function faqData(p) {
  const qa = [...p.body.matchAll(/<details[^>]*>\s*<summary>([\s\S]*?)<\/summary>\s*<div>([\s\S]*?)<\/div>\s*<\/details>/g)];
  const qs = qa.filter(([, q]) => strip(q).endsWith('?'));
  if (qs.length < 2) return null;
  return { '@type': 'FAQPage', '@id': pageUrl(p.name) + '#faq', mainEntity: qs.map(([, q, a]) => ({ '@type': 'Question', name: strip(q), acceptedAnswer: { '@type': 'Answer', text: strip(a) } })) };
}

function crumbs(p) {
  const list = [['Home', pageUrl('index')]];
  if (p.current === 'work' && p.name !== 'projects') list.push(['Work', pageUrl('projects')]);
  list.push([p.title.split(' | ')[0], pageUrl(p.name)]);
  return { '@type': 'BreadcrumbList', itemListElement: list.map(([name, item], i) => ({ '@type': 'ListItem', position: i + 1, name, item })) };
}

function seoHead(p, title) {
  const url = pageUrl(p.name), img = ogImage(p);
  const graph = [BUSINESS];
  if (p.name === 'index') graph.push({ '@type': 'WebSite', '@id': SITE + '/#website', name: 'Hudson Valley CNC', url: SITE + '/', publisher: { '@id': SITE + '/#business' } });
  else graph.push(crumbs(p));
  const faq = faqData(p);
  if (faq) graph.push(faq);
  const ld = JSON.stringify({ '@context': 'https://schema.org', '@graph': graph }).replace(/</g, '\\u003c');
  return (NOINDEX.has(p.name) ? '<meta name="robots" content="noindex">\n' : '') +
    '<link rel="canonical" href="' + url + '">\n' +
    '<meta property="og:type" content="website">\n<meta property="og:site_name" content="Hudson Valley CNC">\n' +
    '<meta property="og:title" content="' + esc(title) + '">\n<meta property="og:description" content="' + esc(p.desc) + '">\n' +
    '<meta property="og:url" content="' + url + '">\n<meta property="og:image" content="' + img + '">\n' +
    '<meta name="twitter:card" content="summary_large_image">\n' +
    '<script type="application/ld+json">' + ld + '</script>\n';
}

// Links between pages: about.html -> about (keeps #anchors and ?queries). Scripts are left alone.
function cleanLinks(html) {
  return html.replace(/href="(?:\.\/|https:\/\/hudsoncnc\.com\/)?([a-z-]+)\.html([#?][^"]*)?"/g, (all, name, rest) =>
    PAGE_NAMES.has(name) && name !== 'index' ? 'href="' + name + (rest || '') + '"' : all);
}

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
    const t = home && repoMode ? HOME_TITLE : p.title;
    html = '<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">\n' +
      '<title>' + t + '</title>\n<meta name="description" content="' + p.desc + '">\n<link rel="icon" href="badge.svg">\n' + (repoMode ? seoHead(p, t) : '') + head + '\n</head>\n<body>\n' + content +
      (repoMode ? GOAT + '\n' : '') + '</body>\n</html>\n';
  }
  if (repoMode) html = cleanLinks(html);
  fs.mkdirSync(out, { recursive: true });
  const file = path.join(out, p.name + '.html');
  const prev = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
  if (prev !== html) changed.add(p.name);
  fs.writeFileSync(file, html);
  console.log('built', p.name + '.html', html.length);
}

// The sitemap lists every indexable page at its clean address. A page's lastmod moves to today only
// when this build changed it; otherwise the date already in the sitemap is kept.
if (repoMode) {
  const smFile = path.join(out, 'sitemap.xml');
  const old = fs.existsSync(smFile) ? fs.readFileSync(smFile, 'utf8') : '';
  const oldDate = {};
  for (const m of old.matchAll(/<loc>([^<]+)<\/loc>\s*<lastmod>([^<]+)<\/lastmod>/g)) oldDate[m[1]] = m[2];
  const today = new Date().toISOString().slice(0, 10);
  const order = ['index', 'services', 'laser', 'custom-cut', 'panels', 'brands', 'contractors', 'artists', 'film-tv', 'projects', 'woodworking', 'about', 'faq', 'contact'];
  const names = pages.map((p) => p.name).filter((n) => !NOINDEX.has(n))
    .sort((a, b) => (order.indexOf(a) + 1 || 99) - (order.indexOf(b) + 1 || 99) || a.localeCompare(b));
  const xml = '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
    names.map((n) => { const u = pageUrl(n); return '  <url><loc>' + u + '</loc><lastmod>' + (changed.has(n) || !oldDate[u] ? today : oldDate[u]) + '</lastmod></url>'; }).join('\n') +
    '\n</urlset>\n';
  fs.writeFileSync(smFile, xml);
  console.log('built sitemap.xml', names.length, 'pages');
}
