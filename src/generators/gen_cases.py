# Writes the client-story pages (src/pages/<slug>.html) from the data below, on one shared layout.
# Filenames match the old site so existing links keep working.
import os, html
from PIL import Image
HERE = os.path.dirname(os.path.abspath(__file__))
PREV = os.path.join(HERE, 'preview')
e = html.escape

def size(p):
    for root in (PREV, os.path.join(HERE, 'hudsoncnc')):
        try: return Image.open(os.path.join(root, p)).size
        except Exception: pass
    raise SystemExit('missing ' + p)

def sm(p):  # img/name.jpg -> img/name-sm.jpg
    return p[:-4] + '-sm.jpg'

CASES = [
dict(slug='dap-products-displays', crumb='DAP Products Inc.', kind='Client story · DAP Products Inc. · 2020 to today',
  title='Six years of displays and demos for DAP Products Inc. | Hudson Valley CNC',
  desc='Since 2020, Hudson Valley CNC and Clean Air Woodworks have built more than 10,000 retail displays, sales demos, trade-show pieces, and test boards for DAP Products Inc.',
  h1='Six years of displays and demos for DAP', hero='img/dap-weldwood-jlc.jpg', hero_cap='The Weldwood 100 Years sign in DAP\'s booth at JLC LIVE',
  lede='Since 2020 we\'ve built more than 10,000 displays, demo boards, test pieces, and trade-show items for DAP Products Inc., the maker of caulks, sealants, adhesives, and patching products sold in nearly every hardware store.',
  story=[
   'DAP keeps coming back because each job is the same kind of problem: a product that works better than it looks in the package. A bead of caulk that stretches, foam that fills a gap, a filler that disappears under paint. Our job is to build a piece that shows the product doing its job on real materials, then make hundreds of them exactly alike.',
   'The first orders, in 2020, were built by hand at Clean Air Woodworks. As the programs grew, so did the runs, and that work is the reason we bought the CNC router in 2023. Today the parts are nested on full sheets and cut the same way every time.',
   'That has meant retail displays that hang on store pegboard, hands-on demos for DAP\'s sales reps, demo boards for the national sales meeting, a JLC LIVE trade-show display, an aluminum overhead frame for popcorn-ceiling demos, test boards for comparing paints and cure times, and the in-store <a href="bison-deck-display.html">Bison sample decks</a> for Home Depot.',
   'We work with real substrates (brick, concrete, drywall, oak, PVC, vinyl window flanges, porcelain pavers, and rotted wood), apply DAP\'s own products by hand, label and pack each piece, and ship to DAP, its agencies, or straight to stores.'],
  facts=[('Client since', '2020'), ('Programs', '30+ separate programs'), ('Pieces', '10,000+ delivered'), ('Typical run', '40 to 500 identical pieces, and up to 5,000 sample strips'), ('Uses', 'Retail displays, sales-rep demos, national sales meetings, trade shows, and product testing')],
  links=[('Bison sample decks', 'bison-deck-display.html'), ('Displays and demos for your brand', 'brands.html')],
  gallery=[('img/dap-wmt-wood-boards.jpg', 'Two-tone pine wood-filler boards for training Walmart associates, 2026'), ('img/dap-wmt-drywall-boards.jpg', 'Drywall patch training boards, each with one hole filled'),
   ('img/dap-wmt-wood-colormatch.jpg', 'A finished wood-filler board: natural and white halves, each with a filled hole'), ('img/dap-wmt-layout.jpg', 'Our layout drawing for the two training boards'),
   ('img/dap-ultra-clear-roof.jpg', 'Ultra Clear Roof demo board: brick, clear sealant, and asphalt side by side'), ('img/dap-cnc-frames.jpg', 'Demo-board frames nested and cut on the CNC router'),
   ('img/dap-spray-texture-displays.jpg', 'Spray texture store displays, sealed and ready to ship'), ('img/dap-mccoys-displays.jpg', 'Hanging product displays for a retail chain, boxed for stores'),
   ('img/dap-fiber-cement-cnc.jpg', 'Fiber-cement samples set into CNC-pocketed boards'), ('img/dap-wood-filler.jpg', 'Wood-filler hole boards in stained and unstained wood'),
   ('img/dap-jlc-wall.jpg', 'Layered accent-wall display for JLC LIVE'), ('img/dap-wall-texture-trifold.jpg', 'Folding wall-texture table displays'),
   ('img/dap-orange-peel-strip.jpg', 'Orange peel texture board: fine, medium, and heavy'), ('img/dap-asphalt-crack.jpg', 'Asphalt crack filler demo pieces'),
   ('img/dap-nsm-demos.jpg', 'National sales meeting demo pieces stacked for packing'), ('img/dap-crack-filler.jpg', 'Concrete crack filler demo board'),
   ('img/dap-mccoys-lineup.jpg', 'Retail display pieces laid out before assembly'), ('img/dap-2in1-demo.jpg', 'Weldwood 2in1 wood glue and filler demo')],
  extra='''<section class="sec paper" id="years"><div class="wrap">
  <div class="sec-head rv"><div><span class="eyebrow">Year by year</span><h2>A sampling of the work</h2></div><p class="lede">A few highlights from each year, with approximate quantities.</p></div>
  <div class="years rv">
    <div><b>2026</b><ul><li>Training demo boards for Walmart associates in Colorado: drywall patch boards and two-tone pine wood-filler boards, filled with DAP products by hand (100)</li><li>Hanging store displays for seven DAP products for a regional retail chain</li></ul></div>
    <div><b>2025</b><ul><li>National sales meeting demos for Kwik Seal paint and tile, DynaFlex siding and trim, Weldwood 2in1 stain, and Easy Clean trim and flooring (900+ pieces)</li><li>Bison porcelain paver pedestal demos (100)</li><li>Wood-filler hole boards (350), weatherproof patch blocks on 8 materials (40), wall-texture display panels (40), and gaps-and-cracks foam displays (200)</li></ul></div>
    <div><b>2024</b><ul><li>JLC LIVE trade-show display: textured panels with acrylic product shelves</li><li>Popcorn-ceiling overhead demo frames, 6′9″ × 12′, in aluminum T-slot</li><li>Rotted-wood epoxy repair demos for the sales meeting and sales reps (350+)</li><li>DynaFlex window nailing-strip demos (40)</li><li>Bison sample decks and pedestal displays for Home Depot</li><li>Weldwood 100 Years dimensional sign</li></ul></div>
    <div><b>2023</b><ul><li>Wall-texture store displays: CNC-pocketed plywood with drywall samples under clear covers (250)</li><li>Hanging store displays for eight DAP products (1,200)</li><li>Sales meeting concrete crack filler and clear sealant demos (400)</li></ul></div>
    <div><b>2022</b><ul><li>Paint-over test boards: caulks painted with 12 paints at 4 cure times (144)</li><li>ALEX Ultra, concrete crack filler, Weldwood wood glue, and textured mortar demo boards (750+)</li><li>Textured drywall panels for a product photo shoot</li></ul></div>
    <div><b>2021</b><ul><li>ALEX caulk sample strips (5,000)</li><li>Rapid Fuse adhesive demo pieces (350)</li></ul></div>
    <div><b>2020</b><ul><li>Extreme Stretch caulk displays on brick mould (500)</li><li>Barrier foam displays (400), clear sealant displays on brick and flashing (200), and in-store demo blocks (300)</li><li>Drywall repair prototypes</li></ul></div>
  </div>
</div></section>'''),

dict(slug='bison-deck-display', crumb='Bison sample decks', kind='Client story · Brand displays · DAP Products Inc.',
  title='Bison sample deck displays for Home Depot | Hudson Valley CNC',
  desc='In-store sample decks and pedestal displays for Bison Level.Up adjustable deck pedestals, built for DAP Products Inc. and shipped to Home Depot stores.',
  h1='Bison sample deck displays for Home Depot', hero='img/bison-deck-shop.jpg', hero_cap='The sample deck in our shop before crating',
  lede='In-store sample decks that show shoppers how Bison Level.Up adjustable deck pedestals work: real framing, real decking, and real ground conditions, built to survive shipping and the store aisle.',
  story=[
   'Bison Level.Up is an adjustable pedestal system for building a ground-level deck without digging footings. The pedestals sit right on grade, adjust for height, and compensate for slope. DAP distributes the system, and it\'s sold at Home Depot. DAP needed a way to show shoppers, in the aisle, how a deck goes together on pedestals instead of posts.',
   'We built a 40″ × 30″ sample deck on a Baltic birch base finished like a real backyard: pea gravel, brick pavers, and an artificial-grass border, with a 1% slope across the middle third so the pedestals visibly adjust to uneven ground. The frame is pressure-treated 2×6 joists built to Bison\'s instructions with Simpson angle brackets, topped with gray composite deck boards. Every pedestal is screwed in from underneath, so the display holds together through shipping and handling, and each one ships in its own stackable wooden crate.',
   'The program grew from there. We built smaller three-sided PVC displays with a single pedestal, some with a fixed joist and others with a movable joist so shoppers can try the adjustment themselves. We also built a deluxe deck on six pedestals over grass and gravel. For the paver side of the line, we made 100 paver pedestal demos: a pedestal with its paver attachment carrying a 2 cm porcelain paver, with a galvanized backer glued underneath, cut to 3″ wide and ground smooth.',
   'It\'s a good example of what we do for brands: take a product that\'s hard to explain on a shelf, and build a piece that shows it working with real materials, in quantity, and ready to ship to stores.'],
  facts=[('Client', 'DAP Products Inc., distributor of Bison Level.Up'), ('Where', 'Home Depot stores'), ('Sample deck', '40″ × 30″ on Baltic birch, with gravel, brick pavers, and turf, a 1% slope, PT 2×6 joists, and composite decking, crated'), ('Pedestal displays', 'Three-sided PVC displays with fixed or movable joists, plus a six-pedestal deluxe deck'), ('Paver demos', '100 porcelain paver pedestal demos'), ('Timeline', 'Prototyped in December 2023, displays shipped in 2024, and paver demos in early 2025')],
  links=[('All our DAP work', 'dap-products-displays.html'), ('Displays and demos for brands', 'brands.html')],
  gallery=[('img/bison-deck-store.jpg', 'The sample deck on the shelf in a Home Depot store'), ('img/bison-deck-level.jpg', 'The sample deck on its sloped base, with a level and slope label'),
   ('img/bison-pedestal-display.jpg', 'A three-sided PVC pedestal display with a joist'), ('img/bison-paver-demo.jpg', 'Porcelain paver pedestal demos in production'),
   ('img/bison-pallets.jpg', 'Displays crated and palletized for shipping')], extra=''),

dict(slug='manhattan-house-lending-library', crumb='Manhattan House library', kind='Client story · In progress · New York, NY',
  title='A 1:110 Manhattan House lending library | Hudson Valley CNC',
  desc='A 1:110 scale replica of Manhattan House at 200 East 66th Street, built as a garden lending library in King StarBoard marine HDPE with 2,098 mirror window inlays. In production now.',
  h1='A Manhattan House lending library, at 1:110', hero='img/mh-render-open.jpg', hero_cap='Design render: the garden face, with one door open to the books',
  lede='A scale model of Manhattan House, the landmark white-brick apartment building at 200 East 66th Street, built as a lending library for the building\'s garden. It\'s in production in our shop now.',
  story=[
   'This lending library for the garden at Manhattan House is a model of the building itself. At 1:110 scale it\'s 5 feet 4½ inches long, 2 feet 4 inches tall, and 10½ inches deep, and it stands on two posts in the garden. Five hinged doors on the garden face open onto book compartments that hold about 60 books between them.',
   'It\'s cut from King StarBoard ST, a marine-grade HDPE whose color runs all the way through, so it can stay outside year-round and never needs repainting. The detail is cut and inlaid, not painted on: 2,098 mirror-finish aluminum window inlays, 280 balcony slabs, 44 columns, chimney stacks, a yellow rooftop solarium, and a landscaped base. Behind each door, the back wall and ceiling are hand-painted to show one of the building\'s shared spaces, so opening a door reveals a small room of Manhattan House.',
   'Before cutting any production parts, we cut joinery test pieces in StarBoard to prove the fits. Then we finished the production cut files: nested sheets with a pocket for every window and a slot for every balcony. The renders and cut files below are the plan the shop is building from.',
   'We\'ll add photos of the finished library, installed in the garden, as soon as it\'s done.'],
  facts=[('For', 'The garden at Manhattan House, 200 East 66th Street, New York'), ('Scale', '1:110'), ('Size', '5′ 4½″ long, 2′ 4″ tall, and 10½″ deep, on two posts'), ('Material', 'King StarBoard ST marine HDPE, with mirror-finish aluminum window inlays'), ('Detail', '2,098 window inlays, 280 balconies, 44 columns, and a yellow solarium'), ('Library', 'Five compartments behind hinged doors, about 60 books'), ('Status', 'In production, with finished photos coming early in 2027')],
  links=[('Sculpture and models for artists and designers', 'artists.html'), ('Signs and outdoor pieces in HDPE', 'services.html#signs')],
  gallery=[('img/mh-render-front.jpg', 'Design render: the street face, with its mirror windows and yellow solarium'), ('img/mh-cutfile-sheet.jpg', 'Production cut file: one nested sheet of 3/4″ StarBoard'),
   ('img/mh-cutfile-parts.jpg', 'Production cut files: a door leaf and a wing side, with window pockets and balcony slots'), ('img/mh-test-cuts.jpg', 'The joinery test-cut plan, cut in StarBoard before production')],
  extra='''<section class="sec paper" id="next"><div class="wrap">
  <div class="sec-head rv"><div><span class="eyebrow">What's next</span><h2>Finished photos are coming</h2></div><p class="lede">The library is in production now. We'll post photos of the finished piece, and of it installed in the garden, early in 2027.</p></div>
</div></section>'''),

dict(slug='rh-boxwood-banquettes', crumb='RH boxwood banquettes', kind='Client story · Contractors · Buxus Construction',
  title='Boxwood banquette bases for RH restaurants | Hudson Valley CNC',
  desc='CNC-cut Baltic birch bases for the preserved boxwood hedges on the curved banquettes of RH restaurants in Oklahoma City, Montreal, and Detroit, built for Buxus Construction.',
  h1='Boxwood banquette bases for RH', hero='img/rh-boxwood-finished.jpg', hero_cap='Preserved boxwood on a curved banquette at an RH restaurant',
  lede='Curved Baltic birch bases for the preserved boxwood hedges that wrap the banquettes in three RH restaurants, cut on a rush schedule for Buxus Construction.',
  story=[
   'Buxus Construction installs preserved boxwood hedges for restaurants, hotels, and stores. For the restaurants at three RH Galleries, in Oklahoma City, Montreal, and Detroit, they needed bases for the hedges that run along the curved banquettes: about 200 square feet of parts for each location, on a tight timeline.',
   'We worked from Buxus\'s drawings and checked every curve and dimension before cutting. The discrepancies we found were fixed on paper, not on site. Then we nested the parts on 5′ × 5′ sheets of ½″ (12 mm) Baltic birch and cut them over four days in May 2025.',
   'On site, the curved parts form a plywood planter along the back of each banquette, and the boxwood is set into it. The finished hedge hides the plywood completely, so diners see only a clean green line around the seating.',
   'It\'s typical of our work for contractors: their drawings, our checking and cutting, and parts that show up ready to install.'],
  facts=[('Client', 'Buxus Construction'), ('For', 'The restaurants at RH Oklahoma City, RH Montreal, and RH Detroit'), ('Material', '½″ (12 mm) Baltic birch, cut from 5′ × 5′ sheets'), ('Quantity', 'About 200 sq ft of parts for each location'), ('Timeline', 'Cut May 13 to 16, 2025, on a rush schedule'), ('Work', 'Drawing check, nesting, and CNC cutting of curved banquette bases')],
  links=[('CNC cutting for contractors', 'contractors.html'), ('Wall panels and commercial interiors', 'panels.html')],
  gallery=[('img/rh-boxwood-router.jpg', 'Cutting the bases on our CNC router'), ('img/rh-boxwood-parts.jpg', 'Curved banquette parts after cutting'),
   ('img/rh-boxwood-install.jpg', 'Boxwood going into a plywood base during installation')], extra=''),

dict(slug='full-circle-gardiner-signs', crumb='Full Circle signs', kind='Client story · Signs · Gardiner, NY',
  title='Signs for Full Circle Gardiner | Hudson Valley CNC',
  desc='Carved and hand-painted signs for Full Circle in Gardiner, NY: The Living Room, Hudson Valley Trailworks, Trailunity, and Trailside Lounge.',
  h1='Signs for Full Circle Gardiner', hero='img/r2/a01-living-room-sign.jpg', hero_cap='The Living Room entrance sign',
  lede='Carved signs for Full Circle, the community hub at 297 Bruynswick Road in Gardiner: The Living Room, Hudson Valley Trailworks, Trailunity, and Trailside Lounge.',
  story=[
   'Full Circle is a community gathering place in Gardiner, home to The Living Room music and events space, Gardiner Bakehouse, Benton Beer Garden, Daisy\'s Ice Cream, and the trails and natural playgrounds of Hudson Valley Trailworks. It\'s run with a simple idea: help neighbors become neighbors again.',
   'We made the signs that tie the place together. The Living Room has two: a rectangular sign at the entrance and a large oval sign over the stage, each with a carved sunburst and painted lettering in the venue\'s colors. At the trail entrance, a matching set marks Trailside Lounge, Hudson Valley Trailworks, and Trailunity.',
   'Every sign started as a drawing on screen, was carved on our CNC router so the lettering and logos come out crisp, and was then hand-painted and finished. We also built the 22-foot <a href="full-circle-community-loom.html">community loom</a> in The Living Room, featured in <a href="https://www.chronogram.com/hv-towns/gardiner/full-circle-gardiner-community-hub/" target="_blank" rel="noopener">Chronogram</a>, and a topographic bench of ours is planned for Full Circle.',
   'Signs like these show what a CNC shop can do for a local business: take an existing logo, turn it into a carved, dimensional sign, and make matching pieces for every space on a property, so it reads as one place.'],
  facts=[('Client', 'Full Circle Gardiner (Full Circle Commons)'), ('Location', '297 Bruynswick Rd, Gardiner, NY 12525'), ('Signs', 'The Living Room (entrance and stage), Trailside Lounge, Hudson Valley Trailworks, and Trailunity'), ('Process', 'Designed, CNC-carved, and hand-painted'), ('Also at Full Circle', 'The community loom, plus a topographic bench (planned)')],
  links=[('Visit Full Circle Gardiner', 'https://www.fcgardiner.com/'), ('The Living Room events', 'https://www.fcgardiner.com/the-living-room'), ('Full Circle on Instagram', 'https://www.instagram.com/fullcirclegardiner/')],
  gallery=[('img/r2/a04-living-room-oval-installed.jpg', 'The oval Living Room sign over the stage'), ('img/living-room-sign-entry.jpg', 'The Living Room sign at the entrance'),
   ('img/living-room-sign-interior.jpg', 'Inside The Living Room'), ('img/living-room-sign-hall.jpg', 'The Living Room hall'),
   ('img/r2/a03-trailside-hv-trailworks-signs.jpg', 'Trailside Lounge and Hudson Valley Trailworks signs'), ('img/fc-trail-signs-wall.jpg', 'The trail signs on the wall'),
   ('img/fc-entrance.jpg', 'The signs at the Full Circle entrance'), ('img/trail-signs.jpg', 'Trailside Lounge, Hudson Valley Trailworks, and Trailunity'),
   ('img/living-room-sign-design.jpg', 'The Living Room sign as a drawing on screen'), ('img/living-room-sign-cnc.jpg', 'The sign being carved on the CNC router'),
   ('img/fc-building.jpg', 'The Full Circle building')], extra=''),

dict(slug='full-circle-community-loom', crumb='Community loom', kind='Client story · Community · Gardiner, NY',
  title='A 22-foot community loom at Full Circle Gardiner | Hudson Valley CNC',
  desc='A 22-foot community loom in The Living Room at Full Circle in Gardiner, NY, with CNC-cut ratchet and gear mechanisms, built by Matt Rogers and Mike Benevento.',
  h1='Community loom at Full Circle', hero='img/loom-tapestry.jpg', hero_cap='The shared tapestry, a few rows at a time',
  lede='A 22-foot community loom in The Living Room at Full Circle, where anyone who visits can add a few rows to a shared tapestry.',
  story=[
   'Full Circle wanted a loom big enough for a whole community to weave on together. Matt Rogers of Hudson Valley CNC built the 22-foot loom with Full Circle co-founder Mike Benevento, and artist Paula Kucera and local fashion teachers helped lead the weaving. It hangs in The Living Room, Full Circle\'s music and gathering space in Gardiner.',
   'The working parts were cut on our CNC router: plywood side plates and ratchet gear mechanisms that tension and advance the warp, and a hardwood beam drilled with a long row of pegs to space the warp threads evenly. The finished tapestry grows a little with every visitor.',
   '<blockquote>“The campus has also hosted makers\' markets, food-pantry fundraising, art workshops, and a 22-foot community loom built by Mike and local woodworker Matt Rogers, with artist Paula Kucera and local fashion teachers helping to lead the project.”<cite><a href="https://www.chronogram.com/hv-towns/gardiner/full-circle-gardiner-community-hub/" target="_blank" rel="noopener">Chronogram, “Full Circle Gardiner Builds Community by Design,” Brian K. Mahoney, August 21, 2026</a></cite></blockquote>',
   'It\'s the kind of thing we like building best: something useful and good-looking that brings people together, designed and made right here in the Hudson Valley.'],
  facts=[('Size', '22 feet'), ('Built by', 'Matt Rogers (Hudson Valley CNC) and Mike Benevento'), ('Weaving led by', 'Artist Paula Kucera and local fashion teachers'), ('Client', 'Full Circle Gardiner'), ('Where', 'The Living Room, 297 Bruynswick Rd, Gardiner, NY'), ('Work', 'CNC-cut plywood ratchet and gear mechanisms, side plates, and a pegged hardwood beam')],
  links=[('Read the Chronogram article', 'https://www.chronogram.com/hv-towns/gardiner/full-circle-gardiner-community-hub/'), ('Signs we made for Full Circle', 'full-circle-gardiner-signs.html'), ('Visit The Living Room', 'https://www.fcgardiner.com/the-living-room')],
  gallery=[('img/loom-weaving.jpg', 'Weaving on the loom'), ('img/r2/a06-tapestry-loom-gears.jpg', 'The gear drive'), ('img/loom-ratchet.jpg', 'The plywood ratchet mechanism'),
   ('img/loom-gearbox.jpg', 'The gearbox'), ('img/loom-beam-pegs.jpg', 'The pegged hardwood beam'), ('img/loom-side-plate.jpg', 'A CNC-cut side plate')], extra=''),

dict(slug='gardiner-library-brick-project', crumb='Gardiner Library', kind='Client story · Community · Gardiner, NY',
  title='Gardiner Library Commemorative Brick Project | Hudson Valley CNC',
  desc='A live-edge pine display, carved on the CNC router, that re-mounts every original brass donor plaque from the Gardiner Library Commemorative Brick Project.',
  h1='Gardiner Library Commemorative Brick Project', hero='img/library-plaque-detail.jpg', hero_cap='The finished donor wall', hero_pos='50% 0%',
  lede='A new home for the library\'s commemorative brick plaques: a live-edge display cut from locally sawn pine and laid out to re-mount every original brass plaque.',
  story=[
   'The Gardiner Library\'s Commemorative Brick Project honors hundreds of donors, families, and local businesses, each with an engraved brass plaque. The plaques needed a new, permanent home where people could read them again.',
   'We built the display from locally cut live-edge pine, keeping the natural edge of the slab as the border. On the CNC router we carved the “Gardiner Library · Commemorative Brick Project” title and laid out a precise grid, so each original brass plaque re-mounts in an even, readable layout. The lettering is finished in gold to match the brass.',
   'It now hangs at the library entrance, carved with “Made in Gardiner by Hudson Valley CNC” in the corner.'],
  facts=[('Client', 'Gardiner Library'), ('Material', 'Locally cut live-edge pine'), ('Work', 'CNC-carved, gilded lettering, with a layout designed to re-mount the original brass plaques'), ('Where to see it', 'Gardiner Library entrance, Gardiner, NY')],
  links=[('Community projects', 'projects.html#community'), ('Signs and plaques', 'services.html#signs')],
  gallery=[('img/library-plaque.jpg', 'The display at the library entrance')], extra=''),
]

def img_tag(p, alt, sizes, lazy=True, style=''):
    w, h = size(p); smp = sm(p); sw = size(smp)[0]
    return f'<img src="{smp}" srcset="{smp} {sw}w, {p} {w}w" sizes="{sizes}" width="{w}" height="{h}" alt="{e(alt)}"{" loading=\"lazy\"" if lazy else ""}{style}>'

N = len(CASES)
for i, c in enumerate(CASES):
    nxt, prv = CASES[(i + 1) % N], CASES[(i - 1) % N]
    story = '\n'.join(s if s.startswith('<blockquote') else f'      <p>{s}</p>' for s in c['story'])
    facts = ''.join(f'<dt>{e(k)}</dt><dd>{e(v)}</dd>' for k, v in c['facts'])
    links = ''.join(f'<a class="link" href="{h}"' + (' target="_blank" rel="noopener"' if h.startswith('http') else '') + f'>{e(t)} <span>{"↗" if h.startswith("http") else "→"}</span></a>' for t, h in c['links'])
    gal = ''
    if len(c['gallery']) > 1:
        items = '\n'.join(f'    <a class="rv" href="{p}" data-cap="{e(cap)}">{img_tag(p, cap, "(max-width: 700px) 100vw, 33vw")}<span>{e(cap)}</span></a>' for p, cap in c['gallery'])
        gal = f'''<section class="sec" id="photos"><div class="wrap">
  <div class="sec-head rv"><div><span class="eyebrow">Photos</span><h2>From the project</h2></div><p class="lede">Open any photo to see it larger.</p></div>
  <div class="masonry" data-lightbox>
{items}
  </div>
</div></section>'''
    else:
        p, cap = c['gallery'][0]
        gal = f'''<section class="sec" id="photos" style="padding-top:0"><div class="wrap">
  <figure class="cs-single rv" data-lightbox><a href="{p}" data-cap="{e(cap)}">{img_tag(p, cap, "(max-width: 700px) 100vw, 560px")}</a><figcaption>{e(cap)}</figcaption></figure>
</div></section>'''
    hero = img_tag(c['hero'], c['hero_cap'], '(max-width: 900px) 100vw, 50vw', lazy=False, style=(f' style="object-position:{c["hero_pos"]}"' if c.get('hero_pos') else ''))
    page = f'''<!--title: {c['title']}-->
<!--desc: {c['desc']}-->
<!--current: work-->

<!--style-->
<!--/style-->

<!--body-->
<section class="page-hero cs-hero">
  <div class="wrap">
    <div class="copy">
      <nav class="crumbs" aria-label="Breadcrumb"><a href="./">Hudson Valley CNC</a><i>/</i><a href="projects.html">Work</a><i>/</i><span>{e(c['crumb'])}</span></nav>
      <span class="eyebrow">{e(c['kind'])}</span>
      <h1>{e(c['h1'])}</h1>
      <p class="lede">{e(c['lede'])}</p>
    </div>
    <figure class="cs-media rv">{hero}<figcaption>{e(c['hero_cap'])}</figcaption></figure>
  </div>
</section>

<section class="sec" style="padding-top:clamp(16px,3vw,40px)"><div class="wrap cs">
  <div class="prose rv">
{story}
  </div>
  <aside class="cs-card rv">
    <h2>Project facts</h2>
    <dl>{facts}</dl>
    <div class="cs-links">{links}</div>
  </aside>
</div></section>

{gal}

{c['extra']}

<section class="sec" id="more" style="padding-top:clamp(24px,4vw,48px)"><div class="wrap">
  <div class="pager">
    <a href="{prv['slug']}.html" rel="prev">{img_tag(prv['hero'], '', '120px')}<div><span>← Previous story</span><b>{e(prv['h1'])}</b></div></a>
    <a href="{nxt['slug']}.html" rel="next">{img_tag(nxt['hero'], '', '120px')}<div><span>Next story →</span><b>{e(nxt['h1'])}</b></div></a>
  </div>
  <p style="margin-top:24px"><a class="link" href="projects.html">All projects <span>→</span></a></p>
</div></section>

<section class="band" id="start" data-carve="band">
  <canvas aria-hidden="true"></canvas>
  <span class="hint">Carve the panel</span>
  <div class="wrap">
    <h2>Have a project like this?</h2>
    <div style="display:flex;flex-wrap:wrap;gap:16px;align-items:center"><a class="btn" href="contact.html">Start a project <span class="arr">→</span></a><span class="phone">845-384-2994</span><span class="band-note">We usually reply within 24 hours.</span></div>
  </div>
</section>
<!--/body-->
'''
    open(os.path.join(HERE, 'src/pages', c['slug'] + '.html'), 'w').write(page)
    print('wrote', c['slug'])
