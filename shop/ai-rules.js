// The drawing rules customers paste into Claude, ChatGPT, or another AI tool (designed-with-ai page, llms.txt), with the materials and
// limits taken from pricing.js, so the page always matches what the price tool takes. llms.txt and the page's built-in copy are a snapshot:
// the page swaps in the current list when it loads.
const r3 = (n) => String(Math.round(n * 1000) / 1000);
// One thickness in words. The key is the actual thickness in inches; labels read "18 mm (3/4″)" or "1/2″ (12 mm)". Where a label's mm and the key
// disagree (1/4″ MDF is listed as 6 mm but priced as 0.25″), give both and say to check.
function sizeText(key, label) {
  const t = label.replace(/\u00a0/g, ' ').replace(/\u201d/g, '\u2033'), mm = Math.round(key * 2540) / 100, near = Math.round(mm * 10) / 10;
  const inch = (/(\d+(?: \d+)?\/\d+|\d+)\u2033/.exec(t) || [])[0], said = (/([\d.]+) mm/.exec(t) || [])[1];
  const show = said && Math.abs(said - mm) < 0.15 ? said : String(near);
  if (said && Math.abs(said - mm) >= 0.3) return `${inch} is ${Math.min(said, near)} to ${Math.max(said, near)} mm, so check with us before sizing a joint`;
  return `${inch ? `${inch} is ` : ''}${show} mm (${r3(key)}\u2033)`;
}
export function stockRows(P) {
  return Object.values(P.MATERIALS).filter((m) => !m.hidden && !m.deleted && !m.sign).map((m) => {
    const ths = Object.entries(m.thicknesses).filter(([, t]) => !t.hidden && !t.deleted).sort(([a], [b]) => a - b);
    const laser = ths.filter(([, t]) => t.laser);
    return {
      name: m.name,
      sizes: ths.map(([k, t]) => sizeText(+k, t.label)),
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
- Router parts up to ${R.maxW} x ${R.maxL} inches. Laser parts up to ${L.maxW} x ${L.maxL} inches. Pockets and V-carving are router only.
- On the router, make holes at least 1/8 inch, strips between cuts at least 1/8 inch wide, and keep holes 1/4 inch from the edge.
- The router leaves rounded inside corners: 1/16 inch radius in sheets under 3/16 inch, 3 mm in 6 mm sheets, 4 mm in 9 mm and thicker. Where a square tab has to seat in a corner, add a dogbone or T-bone relief of that radius.

ACTUAL THICKNESS (size slots, tabs, and grooves to these numbers, not to the name on the label)
${stockRows(P).map((m) => `- ${m.name}: ${m.sizes.join('; ')}`).join('\n')}

Before you export, check that the parts fit together at the actual thickness. Then tell me the material and thickness to order, how many of each part are in the file, and anything you had to assume.`;
}
