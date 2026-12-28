// The second-order code printed on the card that goes in each box (Matt, 2026-12-28): 10% off everything but rush, shipping, and
// tax, once, for an email address that has a paid order. The server checks the email (worker/codes.js); this only does the sums.
export const CODE = { name: 'THANKS10', pct: 0.10 };
export const isCode = (v) => typeof v === 'string' && v.replace(/\s+/g, '').toUpperCase() === CODE.name;
export const codeOff = (cart) => Math.round((cart.subtotal - (cart.rushFee || 0)) * CODE.pct * 100) / 100;
