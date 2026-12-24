#!/usr/bin/env python3
"""Drawings for the ready-to-order parts (src/pages/ready-to-order.html, shop/ready.js). Run: python3 src/generators/ready-drawings.py
Millimeters, full size, with the layer names the instant price tool reads (CUT, POCKET_10mm)."""
import os
OUT = os.path.join(os.path.dirname(__file__), '..', '..', 'drawings', 'ready')

# Bench dog board: 20 mm holes on the 96 mm grid. Half a grid step to every edge, so boards set side by side keep the grid going.
GRID, HOLE, COLS, ROWS = 96, 20.0, 9, 6
# Shapeoko 5 Pro slat for the 4x2 and 2x2: Carbide 3D's published drawing, https://my.carbide3d.com/pdf/CS-S5-MDF-REFERENCE.pdf, sheet 2.
S5 = dict(l=635.0, w=75.0, xs=(25.4, 317.5, 609.6), y=37.5, through=6.6, bore=11.0, bore_deep=10)

# Example spoilboard for the starter project page (src/pages/cnc-spoilboard.html), in inches turned to mm. Our own drawing, not made for
# any one machine: 12 x 12, 25 holes on a 2 inch grid for threaded inserts, and a counterbored bolt hole in each corner.
SB = dict(size=12, grid=(2, 4, 6, 8, 10), hole=.375, bolt=.28, head=.5, corner=.75, deep='9.5')

def svg(name, w, h, cuts, pockets):
    g = lambda i, items: f'<g id="{i}" fill="none" stroke="#000" stroke-width="1.6">' + ''.join(items) + '</g>'
    layers = [g('CUT', cuts)] + [g(f'POCKET_{d}mm', items) for d, items in pockets.items()]
    s = f'<svg xmlns="http://www.w3.org/2000/svg" width="{w:g}mm" height="{h:g}mm" viewBox="0 0 {w:g} {h:g}">' + ''.join(layers) + '</svg>\n'
    with open(os.path.join(OUT, name + '.svg'), 'w') as f: f.write(s)
rect = lambda w, h: f'<rect x="0" y="0" width="{w:g}" height="{h:g}"/>'
circ = lambda x, y, d: f'<circle cx="{x:g}" cy="{y:g}" r="{d / 2:g}"/>'

os.makedirs(OUT, exist_ok=True)
w, h = COLS * GRID, ROWS * GRID
svg('bench-dog-board', w, h, [rect(w, h)] + [circ(GRID * (c + .5), GRID * (r + .5), HOLE) for r in range(ROWS) for c in range(COLS)], {})
svg('shapeoko-5-pro-slat', S5['l'], S5['w'], [rect(S5['l'], S5['w'])] + [circ(x, S5['y'], S5['through']) for x in S5['xs']],
    {S5['bore_deep']: [circ(x, S5['y'], S5['bore']) for x in S5['xs']]})
mm = lambda v: round(v * 25.4, 3)
corners = [(x, y) for y in (SB['corner'], SB['size'] - SB['corner']) for x in (SB['corner'], SB['size'] - SB['corner'])]
svg('spoilboard-example', mm(SB['size']), mm(SB['size']), [rect(mm(SB['size']), mm(SB['size']))] + [circ(mm(x), mm(y), mm(SB['hole'])) for y in SB['grid'] for x in SB['grid']]
    + [circ(mm(x), mm(y), mm(SB['bolt'])) for x, y in corners], {SB['deep']: [circ(mm(x), mm(y), mm(SB['head'])) for x, y in corners]})
