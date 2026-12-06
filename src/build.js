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

// LocalBusiness structured data for the homepage, so Google can tie hudsoncnc.com to the Google Business Profile.
// Keep the name, address, phone, and hours identical to the profile.
const LOCAL_BUSINESS = {
  '@context': 'https://schema.org',
  '@type': 'LocalBusiness',
  '@id': 'https://hudsoncnc.com/#business',
  name: 'Hudson Valley CNC',
  description: 'CNC routing, laser cutting, and fabrication shop in New Paltz, NY. Thick and full-sheet parts, signs, displays, props, and production runs, with every file reviewed by a machinist. Local pickup or shipping.',
  url: 'https://hudsoncnc.com/',
  telephone: '+1-845-384-2994',
  email: 'hudsonvalleycnc@gmail.com',
  logo: 'https://hudsoncnc.com/img/logo/badge.png',
  image: ['https://hudsoncnc.com/img/machine-cutting.jpg', 'https://hudsoncnc.com/img/colorcore-sign-installed.jpg', 'https://hudsoncnc.com/img/hero-laser.jpg'],
  address: { '@type': 'PostalAddress', streetAddress: '30 Crispell Lane', addressLocality: 'New Paltz', addressRegion: 'NY', postalCode: '12561', addressCountry: 'US' },
  geo: { '@type': 'GeoCoordinates', latitude: 41.7000005, longitude: -74.1708172 },
  hasMap: 'https://maps.google.com/?cid=11757287034493893184',
  openingHoursSpecification: [{ '@type': 'OpeningHoursSpecification', dayOfWeek: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'], opens: '10:00', closes: '15:00' }],
  areaServed: ['Ulster County, NY', 'Dutchess County, NY', 'Orange County, NY', 'Greene County, NY', 'Columbia County, NY', 'Westchester County, NY'].map((n) => ({ '@type': 'AdministrativeArea', name: n })),
  paymentAccepted: 'Credit card, debit card',
  foundingDate: '2023',
  parentOrganization: { '@type': 'Organization', name: 'Clean Air Woodworks', url: 'https://hudsoncnc.com/woodworking.html' },
  knowsAbout: ['CNC routing', 'Laser cutting', 'Laser engraving', 'V-carving', 'Sign making', 'Retail displays', 'Film and TV props', 'Acrylic fabrication', 'Plywood parts'],
  makesOffer: [
    ['Custom CNC cut parts (instant online pricing)', 'https://hudsoncnc.com/custom-cut.html'],
    ['CNC routing', 'https://hudsoncnc.com/services.html'],
    ['Laser cutting and engraving', 'https://hudsoncnc.com/laser.html'],
    ['Retail displays and brand samples', 'https://hudsoncnc.com/brands.html'],
    ['Film and TV props and set pieces', 'https://hudsoncnc.com/film-tv.html'],
    ['Decorative wall panels', 'https://hudsoncnc.com/panels.html'],
  ].map(([n, u]) => ({ '@type': 'Offer', itemOffered: { '@type': 'Service', name: n, url: u } })),
};
const LD = '<script type="application/ld+json">' + JSON.stringify(LOCAL_BUSINESS) + '</script>';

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
      '<title>' + t + '</title>\n<meta name="description" content="' + p.desc + '">\n<link rel="icon" href="badge.svg">\n' + head + (home ? '\n' + LD : '') + '\n</head>\n<body>\n' + content +
      (repoMode ? GOAT + '\n' : '') + '</body>\n</html>\n';
  }
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, p.name + '.html'), html);
  console.log('built', p.name + '.html', html.length);
}
