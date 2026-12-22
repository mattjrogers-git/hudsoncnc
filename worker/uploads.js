// Where an uploaded drawing is kept in R2. /api/upload and the pricing connector (worker/mcp.js) both store through here, so
// checkout, live shipping, the order email, and the admin pages find a drawing the same way however it arrived.
// The caller checks the drawing first (that it parses and has cut lines).
export async function putDrawing(env, text, name, ext) {
  const id = crypto.randomUUID();
  await env.FILES.put(`uploads/${id}`, text, {
    httpMetadata: { contentType: ext === 'svg' ? 'image/svg+xml' : 'application/dxf' },
    customMetadata: { name, uploaded: new Date().toISOString() },
  });
  return id;
}
// The safe version of a file name: letters, numbers, spaces, and _ . ( ) -
export const safeName = (name, max = 80) => String(name || 'drawing').replace(/[^\w.() -]+/g, '_').slice(0, max);
