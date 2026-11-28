/* Author-run helper only. Never shipped as a server endpoint or called by visitors. */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { safeUrl, FORMATS } from './build-writing.mjs';

function decode(value) {
  const entities = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', nbsp: ' ' };
  return value.replace(/&(#x[0-9a-f]+|#\d+|amp|quot|apos|lt|gt|nbsp);/gi, (all, key) => {
    if (key[0] !== '#') return entities[key.toLowerCase()] || all;
    const value = key[1].toLowerCase() === 'x' ? parseInt(key.slice(2), 16) : parseInt(key.slice(1), 10);
    return value > 0 && value <= 0x10ffff ? String.fromCodePoint(value) : '';
  }).trim();
}

export function parseMetadata(html, sourceUrl) {
  const values = {};
  for (const tag of html.matchAll(/<meta\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi)) {
    const attributes = {};
    for (const attr of tag[0].matchAll(/([a-z_:][-a-z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi)) attributes[attr[1].toLowerCase()] = decode(attr[2] ?? attr[3] ?? attr[4]);
    const key = (attributes.property || attributes.name || '').toLowerCase();
    if (key && attributes.content && !values[key]) values[key] = attributes.content;
  }
  const title = values['og:title'] || values['twitter:title'] || decode((html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || '');
  const description = values['og:description'] || values['twitter:description'] || values.description || '';
  let image = values['og:image:secure_url'] || values['og:image'] || values['twitter:image'] || '';
  if (image) { try { image = safeUrl(new URL(image, sourceUrl).href); } catch { image = ''; } }
  return { title, description, image, publishedAt: (values['article:published_time'] || '').slice(0, 10) };
}

function privateAddress(ip) {
  if (isIP(ip) === 4) {
    const [a, b] = ip.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
  }
  const lower = ip.toLowerCase();
  return lower === '::' || lower === '::1' || lower.startsWith('fc') || lower.startsWith('fd') || /^fe[89ab]/.test(lower) || lower.startsWith('::ffff:');
}

async function publicUrl(value) {
  const url = new URL(safeUrl(value));
  if (url.port && url.port !== '443') throw new Error('Metadata import only supports standard HTTPS port 443');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) throw new Error('Only public websites can be imported');
  const addresses = isIP(host) ? [{ address: host }] : await lookup(host, { all: true });
  if (!addresses.length || addresses.some(item => privateAddress(item.address))) throw new Error('Private/local addresses cannot be imported');
  return url;
}

export async function importMetadata(input) {
  let next = input;
  for (let redirects = 0; redirects <= 3; redirects++) {
    const url = await publicUrl(next);
    const response = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(12000), headers: { 'User-Agent': 'GhostWeb-Metadata-Preview/1.0', Accept: 'text/html' } });
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get('location'); await response.body?.cancel();
      if (!location) throw new Error('Redirect did not provide a location');
      next = new URL(location, url).href; continue;
    }
    if (!response.ok) { await response.body?.cancel(); throw new Error(`Source returned HTTP ${response.status}`); }
    if (!(response.headers.get('content-type') || '').includes('text/html')) { await response.body?.cancel(); throw new Error('Source is not an HTML page'); }
    const chunks = []; let length = 0;
    for await (const chunk of response.body) { length += chunk.length; if (length > 1024 * 1024) throw new Error('Source page exceeds the 1 MiB metadata limit'); chunks.push(chunk); }
    const result = parseMetadata(Buffer.concat(chunks).toString('utf8'), url.href);
    if (!result.title || !result.description) throw new Error('Source did not expose a usable title and description');
    return { ...result, sourceUrl: url.href };
  }
  throw new Error('Too many source redirects');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const [url, format = 'article'] = process.argv.slice(2);
    if (!url || !Object.hasOwn(FORMATS, format)) throw new Error('Usage: npm run import:og -- https://source.example/post [blog|article|linkedin]');
    const meta = await importMetadata(url);
    console.log(JSON.stringify({ slug: meta.title.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 90).replace(/-$/, '') || 'new-post', status: 'draft', format, destination: 'external', title: meta.title, ogDescription: meta.description, ...(meta.image ? { ogImage: meta.image } : {}), sourceUrl: meta.sourceUrl, publishedAt: meta.publishedAt }, null, 2));
    console.error('Preview only: review this metadata, set the real publication date, and add the draft to content/writing.json. Nothing was written or published.');
  } catch (error) {
    console.error(`${error.message}. Some platforms (including LinkedIn) block metadata requests. Enter the source title, OG description and cover URL manually instead. No login cookies or scraping workaround is required.`);
    process.exitCode = 1;
  }
}
