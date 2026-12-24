// Ready-to-order parts (Matt, 2026-12-23): drawings we keep, priced by the same tool as an upload. ready-to-order.html lists
// them, and custom-cut?item=<key> opens one in the price tool with its material picked. Prices are never written here.
//
// Only list a part when its sizes come from a published drawing, an open standard, or a design whose license allows selling
// it. source says which. Drawings come from src/generators/ready-drawings.py.
export const READY = {
  'bench-dog-board': {
    name: 'Bench dog board', file: 'drawings/ready/bench-dog-board.svg', material: 'mdf', thickness: '0.75',
    also: [['baltic-birch', '0.709']], source: 'The 20 mm hole, 96 mm grid used by most track-saw benches; our own drawing.',
  },
  'shapeoko-5-pro-slat': {
    name: 'Slat for the Shapeoko 5 Pro 4×2 and 2×2', file: 'drawings/ready/shapeoko-5-pro-slat.svg', material: 'mdf', thickness: '0.75',
    also: [], source: 'Carbide 3D’s published drawing, CS-S5-MDF-REFERENCE, sheet 2.',
  },
  'spoilboard-example': {
    name: 'Example spoilboard, 12 × 12 in', file: 'drawings/ready/spoilboard-example.svg', material: 'mdf', thickness: '0.75',
    also: [], source: 'Our own sample layout for cnc-spoilboard.html, not made for any one machine, so it isn’t on ready-to-order.html.',
  },
};
