// Lets the worker files that import cloudflare:email run in Node, for the tests in this folder.
import { register } from 'node:module';
register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, n) { return s === 'cloudflare:email' ? { url: 'data:text/javascript,export class EmailMessage { constructor(from, to, raw) { Object.assign(this, { from, to, raw }); } }', shortCircuit: true } : n(s, c); }`));
