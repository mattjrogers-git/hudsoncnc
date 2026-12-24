// The version of the terms and conditions (src/pages/terms.html) that customers agree to in the cart. It is the page's
// effective date: when the terms change, change both, and the box, checkout, and order records follow.
export const TERMS = { version: '2026-12-24' };
export const termsDay = (v) => (/^\d{4}-\d\d-\d\d$/.test(v || '') ? new Date(`${v}T12:00:00Z`).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) : '');
