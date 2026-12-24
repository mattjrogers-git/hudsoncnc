// Ready-to-order parts (Matt, 2026-12-23): drawings we keep, priced by the same tool as an upload. ready-to-order.html lists
// them, and custom-cut?item=<key> opens one in the price tool with its material picked. Prices are never written here.
//
// Only list a part when its sizes come from a published drawing, an open standard, or a design whose license allows selling
// it. source says which. check is what to measure before it ships: it shows on the order page and job sheet. Drawings come from src/generators/ready-drawings.py.
export const READY = {
  'bench-dog-board': {
    name: 'Bench dog board', file: 'drawings/ready/bench-dog-board.svg', material: 'mdf', thickness: '0.75',
    also: [['baltic-birch', '0.709']], source: 'The 20 mm hole, 96 mm grid used by most track-saw benches; our own drawing.',
    check: 'The holes measure 20 mm (0.787″). If a customer’s 20 mm bench dogs don’t fit, we remake the board.',
  },
  'shapeoko-5-pro-slat': {
    name: 'Slat for the Shapeoko 5 Pro 4×2 and 2×2', file: 'drawings/ready/shapeoko-5-pro-slat.svg', material: 'mdf', thickness: '0.75',
    also: [], source: 'Carbide 3D’s published drawing, CS-S5-MDF-REFERENCE, sheet 2.',
    check: 'Holes 6.6 mm, counterbores 11 mm wide and 10 mm deep.',
  },
};
// What to measure on a part, when it's one of these ('' otherwise).
export const readyCheck = (it) => { const r = it && it.kind === 'file' && Object.values(READY).find((x) => x.file.split('/').pop() === it.fileName); return (r && r.check) || ''; };
