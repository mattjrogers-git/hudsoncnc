// Builds the emails the site sends to the shop: plain text with attachments. Used for paid orders (worker/index.js) and
// for project requests (worker/requests.js).

// Base64 in lines of 76, built in pieces so a big attachment doesn't need several copies of itself in memory.
function b64(buf) {
  const bytes = new Uint8Array(buf), out = [], step = 57 * 512;
  for (let i = 0; i < bytes.length; i += step) out.push(btoa(String.fromCharCode.apply(null, bytes.subarray(i, i + step))).replace(/.{76}(?=.)/g, '$&\r\n'));
  return out.join('\r\n');
}
const word = (s) => '=?UTF-8?B?' + btoa(unescape(encodeURIComponent(s))) + '?=';

export const MAX_ATTACH = 15 * 1024 * 1024;   // Cloudflare takes 25 MiB, and base64 adds a third
export function mime(from, to, subject, text, files, replyTo, fromName = 'Hudson Valley CNC orders') {
  const b = 'hvcnc' + crypto.randomUUID().replace(/-/g, '');
  const head = [
    `From: ${fromName} <${from}>`, `To: ${to}`, `Subject: ${word(subject)}`,
    replyTo ? `Reply-To: ${replyTo}` : '', `Date: ${new Date().toUTCString()}`,
    `Message-ID: <${crypto.randomUUID()}@${from.split('@')[1]}>`, 'MIME-Version: 1.0',
    `Content-Type: multipart/mixed; boundary="${b}"`,
  ].filter(Boolean).join('\r\n');
  let body = `--${b}\r\nContent-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${b64(new TextEncoder().encode(text))}\r\n`;
  let size = 0;
  for (const f of files) {
    size += f.data.byteLength; if (size > MAX_ATTACH) break;
    body += `--${b}\r\nContent-Type: ${f.type}; name="${f.name}"\r\nContent-Disposition: attachment; filename="${f.name}"\r\nContent-Transfer-Encoding: base64\r\n\r\n${b64(f.data)}\r\n`;
  }
  return `${head}\r\n\r\n${body}--${b}--\r\n`;
}
