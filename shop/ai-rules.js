// The drawing rules customers paste into Claude, ChatGPT, or another AI tool (designed-with-ai page, llms.txt), with the materials and
// limits taken from pricing.js, so the page always matches what the price tool takes. llms.txt and the page's built-in copy are a snapshot:
// the page swaps in the current list when it loads.
export function stockRows(P) {
  return Object.values(P.MATERIALS).filter((m) => !m.hidden && !m.deleted && !m.sign && !m.only).map((m) => {
    const ths = Object.entries(m.thicknesses).filter(([, t]) => !t.hidden && !t.deleted).sort(([a], [b]) => a - b);
    const laser = ths.filter(([, t]) => t.laser);
    return {
      name: m.name,
      sizes: ths.map(([, t]) => (t.sure ? `${t.label}${t.range ? `, maker’s range ${t.range}` : ''}${t.spec ? ', unsanded, so check with us before sizing a joint' : ''}` : `${t.label}: check with us before sizing a joint`)),
      on: !laser.length ? 'Router' : laser.length === ths.length ? 'Laser or router' : `Router; laser up to ${Math.round(laser[laser.length - 1][0] * 254) / 10} mm`,
    };
  }).filter((r) => r.sizes.length);
}
export function promptText(P) {
  const { ROUTER: R, LASER: L } = P;
  return `Design this so Hudson Valley CNC (hudsoncnc.com) can cut it from flat sheets on a CNC router or a laser, and give me the cut file. Follow these rules.

FILE
- Export an SVG or DXF at full size (1:1), with the units set to millimeters or inches.
- One file per material and thickness. Lay all the parts out flat in it, at least 1/2 inch apart. Never put a part inside another part's cutout.
- Every part outline and hole is one closed path, drawn once. Convert text to outlines. Leave out dimensions, notes, title blocks, and shading.
- Draw parts at finished size. Don't offset for the bit or the laser beam: we do that.

LAYERS (in an SVG, a group with this name as its id)
- CUT: part outlines, holes, and slots that go all the way through.
- POCKET_ and the depth, one layer per depth, like POCKET_0.250in or POCKET_6mm. Closed shapes, all from the same face of the sheet. Leave at least 1/16 inch of material under a pocket.
- ENGRAVE: lines marked on the surface.
- VCARVE_ and the deepest it may go, like VCARVE_0.125in.
- SHEET: the sheet outline, if you draw one. We ignore it.

SIZES
- Router parts up to ${R.maxW} x ${R.maxL} inches, or up to 59.5 x 59.5 inches in Baltic birch and 1/2 inch poplar plywood. Laser parts up to ${L.maxW} x ${L.maxL} inches. Pockets and V-carving are router only.
- On the router, make holes at least 1/8 inch, strips between cuts at least 1/8 inch wide, and keep holes 1/4 inch from the edge.
- The router leaves rounded inside corners: 1/16 inch radius in sheets under 3/16 inch, 3 mm in 6 mm sheets, 4 mm in 9 mm and thicker. Where a square tab has to seat in a corner, add a dogbone or T-bone relief of that radius.

SLOTS AND GROOVES
- Make every slot, groove, and dado 0.010 inch (0.25 mm) wider than the actual thickness of the sheet that goes into it, and 0.010 inch longer than the tab. Use the actual thickness below, not the nominal size. Don't add any other clearance.

THICKNESS (nominal size, with the actual thickness in parentheses)
${stockRows(P).map((m) => `- ${m.name}: ${m.sizes.join('; ')}`).join('\n')}

Before you export, check that the parts fit together at the actual thickness with that 0.010 inch clearance. Then tell me the material and thickness to order, how many of each part are in the file, and anything you had to assume.`;
}
