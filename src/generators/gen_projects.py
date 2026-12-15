# Writes src/pages/projects.html (the Work page) from the project list below, so cards stay consistent.
# Each project: (categories, tag, title, text, story page or '', [(image, caption), ...]). The first image is the card photo.
import html, os
from PIL import Image
HERE = os.path.dirname(os.path.abspath(__file__))
PREV = os.path.join(HERE, 'preview')

FILTERS = [('all', 'All'), ('displays', 'Brand displays'), ('signs', 'Signs'), ('production', 'Production'), ('community', 'Community'),
           ('art', 'Art and carving'), ('furniture', 'Furniture and wood'), ('contractors', 'Contractors')]

P = [
 ('displays', 'Brand displays', 'Point-of-purchase displays for DAP', 'Retail displays, sales demos, and test pieces for DAP Products Inc. since 2020. The first orders were built by hand, and today they are nested on full sheets and cut in production quantities.', 'dap-products-displays.html',
  [('dap-ultra-clear-roof', 'DAP Ultra Clear Roof demo display'), ('dap-wmt-wood-boards', 'Wood-filler training boards for Walmart associates'), ('dap-wmt-drywall-boards', 'Drywall patch training boards'), ('dap-spray-texture-displays', 'Spray texture sample displays'), ('dap-cnc-frames', 'Display frames nested on the router'), ('dap-mccoys-displays', 'Boxed product sample kits'), ('dap-wood-filler', 'Wood filler demo piece'), ('dap-fiber-cement-cnc', 'Fiber cement test pieces on the router')]),
 ('art', 'In progress', 'Manhattan House lending library', 'A 1:110 replica of Manhattan House on East 66th Street, built as a garden lending library in StarBoard marine HDPE, with 2,098 mirror window inlays and five book compartments. In production now.', 'manhattan-house-lending-library.html',
  [('mh-render-open', 'Design render with one door open'), ('mh-render-front', 'Design render of the street face'), ('mh-cutfile-sheet', 'A nested StarBoard sheet from the cut files'), ('mh-test-cuts', 'The joinery test-cut plan')]),
 ('contractors', 'Contractors', 'Boxwood banquette bases for RH', 'Curved Baltic birch bases for the preserved boxwood hedges on the banquettes of three RH restaurants, checked against the drawings and cut on a rush schedule for Buxus Construction.', 'rh-boxwood-banquettes.html',
  [('rh-boxwood-finished', 'The finished banquette hedge'), ('rh-boxwood-router', 'Cutting the bases'), ('rh-boxwood-parts', 'Curved parts after cutting'), ('rh-boxwood-install', 'Boxwood going into a base')]),
 ('displays', 'Brand displays', 'Bison sample deck displays for DAP', 'In-store sample decks, pedestal displays, and paver demos for Bison Level.Up adjustable deck pedestals, built for DAP and placed in Home Depot stores.', 'bison-deck-display.html',
  [('bison-pedestal-display', 'Bison pedestal display'), ('bison-deck-shop', 'Sample decks in the shop'), ('bison-deck-store', 'A sample deck in the store'), ('bison-paver-demo', 'Paver demo')]),
 ('signs community', 'Signs', 'Signs for Full Circle Gardiner', 'Carved and painted signs for The Living Room, Trailside Lounge, Hudson Valley Trailworks, and Trailunity at Full Circle in Gardiner.', 'full-circle-gardiner-signs.html',
  [('fc-entrance', 'The signs at the Full Circle entrance'), ('living-room-sign', 'The Living Room sign'), ('r2/a04-living-room-oval-installed', 'The Living Room oval sign over the stage'), ('living-room-sign-interior', 'Inside The Living Room'), ('fc-trail-signs-wall', 'Trail signs on the wall'), ('trail-signs', 'Trailside Lounge, Hudson Valley Trailworks, and Trailunity')]),
 ('community art', 'Community', 'Full Circle community loom', 'A 22-foot community loom at The Living Room, featured in Chronogram, with CNC-cut plywood ratchet mechanisms and a pegged hardwood beam.', 'full-circle-community-loom.html',
  [('loom-tapestry', 'The finished community tapestry'), ('r2/a06-tapestry-loom-gears', 'The gear drive'), ('loom-ratchet', 'Plywood ratchet mechanism'), ('loom-gearbox', 'The gearbox'), ('loom-beam-pegs', 'The pegged hardwood beam')]),
 ('community', 'Community', 'Gardiner Library commemorative brick project', 'A live-edge display cut from locally sawn pine, carved and machined to re-mount the library\'s original brass donor plaques.', 'gardiner-library-brick-project.html',
  [('library-plaque-detail', 'The finished donor wall'), ('library-plaque', 'The display at the library')]),
 ('displays', 'Brand displays', 'DAP Weldwood 100 Years', 'A layered, dimensional anniversary display for DAP Products Inc., with raised lettering and a framed walnut-look background.', '',
  [('weldwood-sign-2', 'Weldwood 100 Years display'), ('r2/a02-dap-weldwood-100-sign', 'The finished display'), ('weldwood-sign', 'Layered lettering detail')]),
 ('signs', 'Signs', 'Variable Movement roadside sign', 'A multi-panel roadside sign carved from King ColorCore two-color HDPE, with a raised, layered logo panel. It is weatherproof and never needs painting.', '',
  [('colorcore-sign-installed', 'The sign installed'), ('colorcore-sign-installed-2', 'Another view, installed'), ('colorcore-sign', 'The panels in the shop'), ('colorcore-sign-detail', 'Layered logo detail')]),
 ('production', 'Production', 'Plywood crate production run', 'A production run of branded plywood crates: parts nested on full sheets, cut, and then assembled.', '',
  [('crates-stacked', 'Finished crates, stacked'), ('crates-on-table', 'Crate panels cut on the router'), ('r2/c02-cutting-crate-panels', 'Cutting crate panels'), ('crate-white', 'A white crate'), ('crate-detail', 'Crate detail'), ('crate-orange', 'An orange crate')]),
 ('furniture production', 'Furniture and wood', 'Plywood laundry carts', 'Parts for three rolling laundry carts, cut from the client\'s own ½″ maple plywood and drawings. Dados were sized to the measured panel thickness so everything slots together. The client handled assembly and finish.', '',
  [('laundry-cart-sheet', 'Cart parts nested on a full sheet')]),
 ('production', 'Production', 'Plywood panels for a multi-part mold', 'Panels for a client\'s multi-part mold, cut from 9 mm and 18 mm Baltic birch. The long, flared slopes were cut with a custom profile toolpath so the curves came out smooth, then everything went through the widebelt sander.', '',
  [('mold-panels-sheet', 'Mold panels on the sheet'), ('mold-panels-toolpath', 'The custom profile toolpath'), ('mold-panels-nest-9mm', 'The 9 mm nest'), ('mold-panels-nest-18mm', 'The 18 mm nest')]),
 ('art', 'Art and carving', '3D relief carving', 'Large relief panels carved from a 3D model in white HDPE.', '',
  [('relief-carving-2', 'Relief panel'), ('r2/c05-relief-carving-horse-rider', 'Horse and rider relief'), ('relief-carving', 'Relief detail'), ('relief-carving-3', 'A finished panel')]),
 ('art', 'Art and carving', 'Replacement sword handle', 'A new grip for a client\'s sword, carved in ipe from a 3D model. Both halves were cut from one blank, with a lotus-leaf pommel and a flare that meets the original brass guard.', '',
  [('sword-handle', 'The finished handle'), ('sword-handle-top', 'From above'), ('sword-handle-pommel', 'The lotus-leaf pommel'), ('sword-handle-carving', 'Carving the halves')]),
 ('signs', 'Signs', 'Wildflower Farms service sign', 'A carved wood sign for Wildflower Farms in Gardiner, with deep-cut serif lettering painted pale blue-gray.', 'wildflower-farms.html',
  [('wildflower-sign', 'The sign on the router'), ('wildflower-sign-2', 'The finished sign')]),
 ('signs', 'Signs', 'Wildflower Farms out-of-order signs', 'A set of walnut plywood signs for Wildflower Farms in Gardiner, V-carved with the resort\'s flower logo and lettering in its house typeface.', 'wildflower-farms.html',
  [('wildflower-out-of-order-2', 'Logo and lettering up close'), ('wildflower-out-of-order', 'The finished set'), ('wildflower-out-of-order-3', 'Carving a batch on the router'), ('wildflower-out-of-order-4', 'V-carving the logo')]),
 ('contractors', 'Contractors', 'Curved forms for a round house', 'CNC-cut curved plywood forms for a concrete walkway around a round home.', '',
  [('curved-forms', 'Curved forms in place'), ('curved-forms-2', 'The forms around the house')]),
 ('production', 'Production', 'Embroidery hoop picture frames', 'Walnut frames with routed hoop recesses for displaying finished embroidery, nested and cut as a batch from one panel.', '',
  [('walnut-coasters', 'Hoop frames nested on one panel')]),
 ('art', 'Art and carving', 'Shawangunk Ridge terrain model', 'A 3D terrain model of the Shawangunk Ridge.', '',
  [('terrain-model', 'The terrain model')]),
 ('furniture production', 'Furniture and wood', 'OTTRA console table prototypes', 'The first production prototypes of the OTTRA console table for Adam Zimmerman and OTTRA, made in white oak, ash, and walnut.', '',
  [('slat-bench', 'Console table prototype')]),
 ('furniture', 'Furniture and wood', 'Live-edge walnut slab', 'A walnut slab traced, flattened, and cut to its final outline on the router.', '',
  [('walnut-slab-layout', 'The slab laid out'), ('walnut-slab', 'The finished slab'), ('slab-flattening', 'Flattening on the router')]),
 ('art', 'Art and carving', 'Giant plywood dinosaur kits', 'Slot-together dinosaur skeletons cut from plywood sheets.', '',
  [('dino-assembled', 'An assembled dinosaur'), ('dino-parts', 'The cut parts')]),
 ('art', 'Art and carving', 'Layered portrait', 'Layered, cut-panel portrait artwork.', '',
  [('layered-portrait', 'Layered portrait')]),
 ('art', 'Art and carving', 'Engraved photo portrait', 'A photograph engraved into a black panel.', '',
  [('portrait-engraving', 'Engraved portrait')]),
 ('art', 'Art and carving', 'Carved PVC prop shield', 'A cosplay prop carved in PVC with raised relief, then hand-painted.', '',
  [('prop-shield', 'The painted shield')]),
 ('production', 'Production', 'Cycling trainer rocker plate', 'A rocker plate for an indoor bike trainer, profiled and drilled from sheet stock so the bike can sway naturally while riding.', '',
  [('instrument-template', 'The rocker plate on the router')]),
 ('signs', 'Signs', 'Engraved plywood sign', 'V-carved lettering in Baltic birch.', '',
  [('reload-sign', 'V-carved sign')]),
]

def paths(name):
    sm, full = 'img/' + name + '-sm.jpg', 'img/' + name + '.jpg'
    return sm, full

def size(p):
    for root in (PREV, os.path.join(HERE, 'hudsoncnc')):
        try: return Image.open(os.path.join(root, p)).size
        except Exception: pass
    return None

e = html.escape
CARD_VIDEO = {'Wildflower Farms out-of-order signs': ('wildflower-out-of-order-carving', 'V-carving the signs on the router')}
cards = []
for cats, tag, title, text, story, imgs in P:
    first_sm, first_full = paths(imgs[0][0])
    wh = size(first_sm)
    dim = ' width="%d" height="%d"' % wh if wh else ''
    links = ['<a href="%s" data-cap="%s"><img src="%s"%s alt="%s" loading="lazy"></a>' % (first_full, e(title + ': ' + imgs[0][1]), first_sm, dim, e(imgs[0][1]))]
    if title in CARD_VIDEO:  # a looping clip shows on the card; the photos still open in the lightbox
        v, vcap = CARD_VIDEO[title]
        links[0] = '<a href="%s" data-cap="%s"><video data-loop muted loop playsinline preload="none" poster="video/%s-poster.jpg" width="960" height="540" aria-label="%s"><source src="video/%s.mp4" type="video/mp4"></video></a>' % (first_full, e(title + ': ' + imgs[0][1]), v, e(vcap), v)
    for name, cap in imgs[1:]:
        links.append('<a href="%s" data-cap="%s" hidden></a>' % (paths(name)[1], e(title + ': ' + cap)))
    cnt = '<span class="cnt">%d photos</span>' % len(imgs) if len(imgs) > 1 else ''
    st = '<a class="link" href="%s">Read the project story <span>→</span></a>' % story if story else ''
    cards.append('    <article class="pj" data-cat="%s">\n      <div class="pm" data-lightbox>%s%s</div>\n      <div class="pb"><span class="tag">%s</span><h3>%s</h3><p>%s</p>%s</div>\n    </article>' % (
        cats, ''.join(links), cnt, e(tag), e(title), e(text, quote=False), st))

filters = ''.join('<button type="button" data-f="%s" aria-pressed="%s">%s</button>' % (k, 'true' if k == 'all' else 'false', e(v)) for k, v in FILTERS)

STORIES = [
 ('manhattan-house-lending-library.html', 'mh-render-open', 'Design render of the Manhattan House lending library', '01 · In progress', 'A Manhattan House lending library', ''),
 ('dap-products-displays.html', 'dap-ultra-clear-roof', 'DAP Products demo display', '02 · Brand displays', 'Point-of-purchase displays for DAP', ''),
 ('full-circle-gardiner-signs.html', 'fc-entrance', 'Carved signs at the Full Circle entrance', '03 · Signs', 'Signs for Full Circle Gardiner', ''),
 ('bison-deck-display.html', 'bison-pedestal-display', 'Bison pedestal display', '04 · Retail', 'Bison sample decks', ''),
 ('full-circle-community-loom.html', 'loom-tapestry', 'The Full Circle community tapestry', '05 · Community', 'A 22-foot community loom', ''),
 ('rh-boxwood-banquettes.html', 'rh-boxwood-finished', 'Preserved boxwood on an RH restaurant banquette', '06 · Contractors', 'Boxwood banquettes for RH', ''),
 ('gardiner-library-brick-project.html', 'library-plaque-detail', 'Gardiner Library donor wall', '07 · Institutions', 'Gardiner Library brick wall', ''),
 ('wildflower-farms.html', 'wildflower-shuffleboard-installed', 'The maple shuffleboard top with its epoxy logo, in place at Wildflower Farms', '08 · Hospitality', 'Work for Wildflower Farms', ''),
 ('rush-cnc-cutting.html#soho', 'rush-acrylic-frames', 'Clear acrylic panels set into wood frames at the Paloma Wool store in SoHo', '09 · Retail', 'Rush acrylic panels for Paloma Wool', ''),
]
stories = []
for href, img, alt, k, h, _ in STORIES:
    sm, full = paths(img)
    stories.append('    <a class="cap rv" href="%s"><img src="%s" srcset="%s %dw, %s %dw" sizes="(max-width: 560px) 100vw, (max-width: 900px) 50vw, 50vw" alt="%s" loading="lazy"><div class="in"><span class="k">%s</span><h3>%s</h3><span class="more">Read the story →</span></div></a>' % (
        href, sm, sm, size(sm)[0], full, size(full)[0], e(alt), e(k), e(h)))

page = '''<!--title: Work | Signs, displays, production runs, and art | Hudson Valley CNC-->
<!--desc: Real jobs from Hudson Valley CNC in New Paltz, NY: point-of-purchase displays for DAP, carved signs, production runs, community projects, 3D carving, and art.-->
<!--current: work-->

<!--style-->
.work-hero h1 { max-width: 13ch; }
.pj-note { margin-top: 36px; color: var(--ink-2); }
<!--/style-->

<!--body-->
<section class="page-hero work-hero">
  <div class="wrap">
    <div class="copy">
      <nav class="crumbs" aria-label="Breadcrumb"><a href="./">Hudson Valley CNC</a><i>/</i><span>Work</span></nav>
      <h1>Real jobs from the shop floor.</h1>
    </div>
    <div class="side">
      <p class="lede">From one-off signs to production runs in the thousands. This is a small sample of what we've made, so if you don't see work like yours, ask us.</p>
      <div class="actions"><a class="btn" href="contact.html">Start a project <span class="arr">→</span></a><a class="btn light" href="#all">Browse every project</a></div>
    </div>
  </div>
</section>

<section class="sec" id="stories" style="padding-top:0"><div class="wrap">
  <div class="sec-head rv"><div><span class="eyebrow">Project stories</span><h2>How nine jobs came together</h2></div><p class="lede">The brief, the build, and what we'd tell the next client, from a national retail brand to a Manhattan landmark, a resort, and a town library.</p></div>
  <div class="caps stories">
%s
  </div>
</div></section>

<section class="sec paper" id="all"><div class="wrap">
  <div class="sec-head rv"><div><span class="eyebrow">Every project</span><h2>More from the shop</h2></div><p class="lede">Pick a kind of work to narrow the list. Open any photo to see the rest of that job.</p></div>
  <div class="filters" data-filters role="group" aria-label="Filter projects">%s</div>
  <div class="pjs">
%s
  </div>
  <p class="pj-note">Working on something like these? <a class="link" href="contact.html">Tell us about it <span>→</span></a></p>
</div></section>

<section class="band" data-carve="band">
  <canvas aria-hidden="true"></canvas>
  <span class="hint">Carve the panel</span>
  <div class="wrap">
    <h2>Your project could be next.</h2>
    <div style="display:flex;flex-wrap:wrap;gap:16px;align-items:center"><a class="btn" href="contact.html">Start a project <span class="arr">→</span></a><span class="phone">845-384-2994</span><span class="band-note">We usually reply within 24 hours.</span></div>
  </div>
</section>
<!--/body-->
''' % ('\n'.join(stories), filters, '\n'.join(cards))
open(os.path.join(HERE, 'src/pages/projects.html'), 'w').write(page)
print('cards', len(cards))
