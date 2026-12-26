# Site source

Every page at the top of this repository is built from these files. Edit them here, then rebuild.

- `pages/*.html` are the page bodies, with `<!--title:-->`, `<!--desc:-->`, `<!--current:-->`, `<!--style-->`, `<!--body-->`, and `<!--scripts-->` blocks. The homepage is split into `index.body.html` and `index.scripts.html`.
- `partials/top.html` and `partials/foot.html` are the shared header and footer.
- Build the site: `node src/build.js --repo .` from the repository root. It writes complete HTML pages with the GoatCounter analytics tag. Without `--repo` it writes the private preview version (no analytics) to `../preview`.
- `../site.css` holds all shared styles. `../site.js` holds the menu, reveals, end-mill cursor, tool rack, carvable panels, scroll rails, lightbox, and looping clips. `../hero.js` is the Three.js scroll story on the homepage, carved on a model of the shop's own router (`../router-model.json`).
- `panels.template.html` plus `generators/panels-data.json` make the wall panel catalog page (54 designs). Starting prices are in `generators/panels-prices.json`; a design not listed there shows "Priced by quote". The carved pictures in `img/panels` come from `generators/render_panels.py` (from the cut drawings), and the PDF catalog from `generators/gen_catalog_pdf.py`; rerun it when a design changes.
- `generators/` holds the scripts that wrote the client stories, the projects page, and the panel page, and that sized the photos. They were run from a working folder where this `src/` sits next to a `preview/` copy of the site, so run them from that layout or adjust the paths at their top.
- Copy rule: use the Oxford comma everywhere.
- `pages/custom-cut.html` is the online ordering page (the "Instant price tool"; the homepage hero hands it a dropped drawing through sessionStorage or a typed request as `?ask=`). Its scripts and prices live in `../shop/`, and the server that takes payment is in `../worker/` (setup steps in `../worker/README.md`).
- `pages/cnc-spoilboard.html` is the spoilboard page. Its builder is `../shop/board-page.js` (the form and pictures) and `../shop/board.js` (the holes, slots, and vacuum grooves). It draws the board as an SVG and puts it in the same order as the price tool. The machine menu is `../shop/boards.js`, made from the "Spoil board library" in Drive by `../tools/build-boards.mjs`. Check it with `node --import ./tools/no-cloudflare.mjs tools/test-board.mjs`.
