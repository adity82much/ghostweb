import { readFile, writeFile, mkdir, cp, rm, readdir, realpath } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Marked } from 'marked';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const FORMATS = { blog: 'Blog', article: 'Article', linkedin: 'LinkedIn post' };
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const escape = value => String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const json = value => JSON.stringify(value).replace(/</g, '\\u003c');

export function safeUrl(value, { local = false, fragment = false } = {}) {
  if (typeof value !== 'string' || /[\u0000-\u0020\u007f\\]/.test(value)) throw new Error('URLs must not contain whitespace, controls, or backslashes');
  if (fragment && /^#[a-zA-Z0-9_-]+$/.test(value)) return value;
  if (local && value.startsWith('/') && !value.startsWith('//')) {
    const parsed = new URL(value, 'https://local.invalid');
    if (parsed.origin === 'https://local.invalid' && !parsed.pathname.includes('..')) return value;
  }
  const parsed = new URL(value);
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) throw new Error('Use an HTTPS URL without embedded credentials');
  return parsed.href;
}

function text(value, name, max) {
  if (typeof value !== 'string' || !value.trim() || value.length > max || value.includes('\0')) throw new Error(`${name} is required (maximum ${max} characters)`);
  return value.trim();
}

export function validateCatalog(catalog) {
  if (!catalog || !Array.isArray(catalog.posts)) throw new Error('Catalog must contain a posts array');
  const site = new URL(safeUrl(catalog.siteUrl));
  if (site.pathname !== '/' || site.search || site.hash) throw new Error('siteUrl must be an origin without a path');
  const slugs = new Set();
  const posts = [];
  for (const entry of catalog.posts) {
    if (!entry || !['draft', 'published'].includes(entry.status)) throw new Error('Every entry needs status: draft or published');
    if (entry.slug) {
      if (!SLUG.test(entry.slug) || entry.slug.length > 100 || slugs.has(entry.slug)) throw new Error(`Invalid or duplicate slug: ${entry.slug}`);
      slugs.add(entry.slug);
    }
    // Drafts are deliberately not read, copied, indexed, or included in output.
    if (entry.status === 'draft') continue;
    if (entry.sample !== undefined && typeof entry.sample !== 'boolean') throw new Error('sample must be true or false');
    if (entry.authorType && !['Person', 'Organization'].includes(entry.authorType)) throw new Error('authorType must be Person or Organization');
    if (!entry.slug || !Object.hasOwn(FORMATS, entry.format) || !['internal', 'external'].includes(entry.destination)) throw new Error('Published entries need a slug, format and destination');
    const title = text(entry.title || entry.ogTitle, 'title', 180);
    const description = text(entry.ogDescription || entry.description, 'description', 500);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(entry.publishedAt || '') || !Number.isFinite(Date.parse(entry.publishedAt)) || new Date(entry.publishedAt).toISOString().slice(0, 10) !== entry.publishedAt) throw new Error(`Invalid publishedAt for ${entry.slug}`);
    const image = entry.ogImage || entry.image || `/assets/writing/${entry.format}-cover.svg`;
    safeUrl(image, { local: true });
    const post = { ...entry, sample: entry.sample === true, title, description, image, imageAlt: entry.imageAlt || '', author: entry.author ? text(entry.author, 'author', 120) : '' };
    if (entry.destination === 'external') {
      post.sourceUrl = safeUrl(entry.sourceUrl);
      post.source = new URL(post.sourceUrl).hostname.replace(/^www\./, '');
      post.href = post.sourceUrl;
    } else {
      post.author = text(entry.author, 'author', 120);
      if (typeof entry.content !== 'string' || !entry.content.startsWith('content/posts/') || !entry.content.endsWith('.md')) throw new Error(`An internal post needs content/posts/<file>.md: ${entry.slug}`);
      post.href = `/writing/${entry.slug}/`;
      post.source = 'GhostWeb';
    }
    posts.push(post);
  }
  posts.sort((a, b) => b.publishedAt.localeCompare(a.publishedAt) || a.slug.localeCompare(b.slug));
  return { siteUrl: site.origin, posts };
}

export function renderMarkdown(markdown) {
  const headings = [];
  let headingCount = 0;
  const marked = new Marked({ gfm: true, breaks: false, renderer: {
    html({ text }) { return escape(text); },
    paragraph({ tokens }) {
      if (tokens.length === 1 && tokens[0].type === 'image') {
        const image = this.parser.parseInline(tokens);
        const caption = tokens[0].title;
        return `<figure class="writing-inline-image">${image}${caption ? `<figcaption>${escape(caption)}</figcaption>` : ''}</figure>\n`;
      }
      return `<p>${this.parser.parseInline(tokens)}</p>\n`;
    },
    heading({ tokens, depth, text }) {
      const id = `section-${++headingCount}`;
      const level = Math.max(2, depth);
      const label = text.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/[*_`<>]/g, '');
      if (level <= 3) headings.push({ id, label });
      return `<h${level} id="${id}">${this.parser.parseInline(tokens)}</h${level}>\n`;
    },
    link({ href, title, tokens }) {
      const label = this.parser.parseInline(tokens);
      try { safeUrl(href, { local: true, fragment: true }); } catch { return label; }
      return `<a href="${escape(href)}"${title ? ` title="${escape(title)}"` : ''}>${label}</a>`;
    },
    image({ href, text, title }) {
      try { safeUrl(href, { local: true }); } catch { return escape(text); }
      return `<img src="${escape(href)}" alt="${escape(text)}"${title ? ` title="${escape(title)}"` : ''} loading="lazy" decoding="async" referrerpolicy="no-referrer">`;
    }
  }});
  return { html: marked.parse(markdown), headings, minutes: Math.max(1, Math.ceil(markdown.trim().split(/\s+/).length / 220)) };
}

const mark = '<svg class="mk" viewBox="0 0 34 34" aria-hidden="true"><path class="mk-solid" d="M13 4H6v26h7"/><path class="mk-dash" d="M21 4h7v26h-7"/><rect class="mk-caret" x="15.6" y="9" width="3" height="16"/></svg>';
const date = value => new Intl.DateTimeFormat('en', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(value));
const absolute = (site, value) => new URL(value, site).href;
const socialImage = post => /\.svg(?:[?#]|$)/i.test(post.image) ? `/assets/writing/${post.format}-cover.png` : post.image;
function readingSummary(posts) {
  const published = posts.filter(post => !post.sample).length;
  const samples = posts.length - published;
  return [published ? `${published} published ${published === 1 ? 'piece' : 'pieces'}` : '', samples ? `${samples} sample ${samples === 1 ? 'article' : 'articles'}` : ''].filter(Boolean).join(' · ');
}

export function renderCard(post) {
  const external = post.destination === 'external';
  return `<article class="writing-card" data-writing-card data-format="${escape(post.format)}" data-destination="${external ? 'external' : 'internal'}" data-state="${post.sample ? 'sample' : 'published'}">
  <div class="writing-cover"><img src="${escape(post.image)}" data-fallback="/assets/writing/${post.format}-cover.svg" width="1200" height="630" alt="${escape(post.imageAlt)}" loading="lazy" decoding="async" referrerpolicy="no-referrer"><span class="writing-location">${post.sample ? 'Sample article' : external ? 'Published elsewhere ↗' : 'On GhostWeb'}</span></div>
  <div class="writing-card-body"><div class="writing-meta"><span>${FORMATS[post.format]}</span><span aria-hidden="true">·</span><time datetime="${post.publishedAt}">${date(post.publishedAt)}</time></div>
  <h3><a class="writing-card-title" href="${escape(post.href)}"${external ? ' target="_blank" rel="noopener noreferrer"' : ''}>${escape(post.title)}${external ? '<span class="sr-only"> (opens original source in a new tab)</span>' : ''}</a></h3>
  <p class="writing-description">${escape(post.description)}</p>
  <div class="writing-card-foot"><span>${external ? escape(post.source) : `${post.minutes || 1} min read`}</span><span class="writing-read" aria-hidden="true">${external ? 'Read original ↗' : 'Read here →'}</span></div></div></article>`;
}

export function renderPlaceholder(format) {
  const copy = {
    blog: ['The next blog goes here.', 'Practical notes, useful ideas, and things worth explaining. Full posts will be readable right here.'],
    article: ['Room for a longer read.', 'An argument with room to breathe. Read it on GhostWeb, or follow a preview to its original publication.'],
    linkedin: ['A thought for the feed.', 'Short posts with a point of view. Each preview can take you to the original LinkedIn post.']
  }[format];
  return `<article class="writing-card writing-placeholder" data-writing-card data-format="${format}" data-destination="upcoming" data-state="placeholder">
  <div class="writing-cover"><img src="/assets/writing/${format}-cover.svg" width="1200" height="630" alt="" loading="lazy" decoding="async"><span class="writing-location">Coming soon</span></div>
  <div class="writing-card-body"><div class="writing-meta"><span>${FORMATS[format]}</span><span aria-hidden="true">·</span><span>Space reserved</span></div><h3>${copy[0]}</h3><p class="writing-description">${copy[1]}</p><div class="writing-card-foot"><span>Nothing published yet</span><span class="writing-placeholder-mark" aria-hidden="true">[ &nbsp; ]</span></div></div></article>`;
}

function controls(id, full) {
  return `<div class="writing-controls" data-writing-controls hidden><div class="writing-filters" role="group" aria-label="Filter writing by format">
  ${[['all', 'All writing'], ['blog', 'Blogs'], ['article', 'Articles'], ['linkedin', 'LinkedIn']].map(([key, label]) => `<button type="button" data-writing-filter="${key}" aria-pressed="${key === 'all'}">${label}</button>`).join('')}
  </div>${full ? `<div class="writing-search-row"><label for="${id}-search">Find a piece<input id="${id}-search" data-writing-search type="search" placeholder="Search titles, topics, or sources" autocomplete="off"></label><label for="${id}-destination">Where to read<select id="${id}-destination" data-writing-destination><option value="all">Anywhere</option><option value="internal">On GhostWeb</option><option value="external">Original source</option></select></label></div>` : ''}</div>`;
}

function cards(posts, home) {
  const visible = home ? posts.slice(0, 6) : posts;
  return visible.map(renderCard).join('\n') + Object.keys(FORMATS).filter(format => !posts.some(p => p.format === format)).map(renderPlaceholder).join('\n');
}

export function renderHomeSection(posts) {
  return `<section class="sec writing-section" id="writing" aria-labelledby="writingTitle"><div class="wrap" data-writing-library>
  <div class="sec-head rv"><div class="sec-tag"><span class="n">02</span><span class="t">The reading room</span><span class="fill"></span></div><div class="sec-cols"><h2 id="writingTitle">Good writing needs<br>a place to live.</h2><p class="sec-desc">Blogs, articles, and posts from the studio. Some live here. Some live elsewhere. One place to find them all.</p></div></div>
  <div class="writing-intro"><p><span class="writing-key-dot" aria-hidden="true"></span>Read a full piece here, or follow its preview to the original source.</p><div class="writing-browse-links"><a class="writing-browse writing-browse--primary" href="/writing/?format=blog">View all blogs <span aria-hidden="true">↗</span></a><a class="writing-browse" href="/writing/">Browse the reading room <span aria-hidden="true">↗</span></a></div></div>
  ${controls('home-writing', false)}<p class="writing-results" data-writing-results role="status" aria-live="polite">${posts.length ? 'Recent writing from the studio. The full collection is in the reading room.' : 'Three spaces ready. The first pieces are on their way.'}</p>
  <div class="writing-grid">${cards(posts, true)}</div><div class="writing-empty" data-writing-empty hidden><h3>A little quiet here, for now.</h3><p>No pieces match this filter yet. Try another format.</p><button type="button" data-writing-reset>Show all writing</button></div>
  </div></section>`;
}

function layout({ title, description, canonical, image, body, structured, type = 'website', noindex = false }) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escape(title)} | GhostWeb</title><meta name="description" content="${escape(description)}"><link rel="canonical" href="${escape(canonical)}"><meta name="robots" content="${noindex ? 'noindex, follow' : 'index, follow'}"><meta name="theme-color" content="#f7f8f2"><meta property="og:type" content="${type}"><meta property="og:site_name" content="GhostWeb"><meta property="og:title" content="${escape(title)}"><meta property="og:description" content="${escape(description)}"><meta property="og:url" content="${escape(canonical)}"><meta property="og:image" content="${escape(image)}"><meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="${escape(title)}"><meta name="twitter:description" content="${escape(description)}"><meta name="twitter:image" content="${escape(image)}"><link rel="icon" href="/assets/writing/favicon.svg"><link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin><link href="https://fonts.googleapis.com/css2?family=Source+Serif+4:ital,wght@0,400;0,500;0,600;1,400;1,500&family=Space+Mono:wght@400;700&display=swap" rel="stylesheet"><link rel="stylesheet" href="/design.css"><link rel="stylesheet" href="/writing.css"><script src="/writing.js" defer></script>${structured ? `<script type="application/ld+json">${json(structured)}</script>` : ''}</head>
  <body class="writing-page"><a class="writing-skip" href="#main">Skip to content</a><header class="writing-nav"><div class="wrap"><a class="logo" href="/" aria-label="GhostWeb home">${mark}GhostWeb</a><nav aria-label="Primary"><a href="/writing/">Reading room</a><a href="/#services">The studio</a><a class="writing-nav-cta" href="/#start">Get a free sample <span aria-hidden="true">↗</span></a></nav></div></header><main id="main">${body}</main><footer class="writing-footer"><div class="wrap"><a class="logo" href="/">${mark}GhostWeb</a><p>Written in your voice. Scored before delivery.</p><a href="/#start">Have something worth saying? Let’s write it. <span aria-hidden="true">↗</span></a></div></footer></body></html>`;
}

function renderLibrary(catalog) {
  return layout({ title: 'The reading room', description: 'Blogs, articles, and LinkedIn posts from GhostWeb. Read full pieces here or follow previews to their original source.', canonical: `${catalog.siteUrl}/writing/`, image: `${catalog.siteUrl}/assets/writing/reading-room-social.png`, body: `
  <section class="writing-library wrap" data-writing-library><div class="writing-page-heading"><a class="writing-back" href="/">← Back to the studio</a><span class="writing-eyebrow">THE READING ROOM</span><h1>Words that found<br>their place.</h1><p>Blogs for the useful things. Articles for the deeper ones. Posts for the thoughts that should not stay in drafts.</p></div>
  <div class="writing-routes"><div><span class="writing-route-icon" aria-hidden="true">[ &nbsp; ]</span><div><h2>Stay for the whole piece.</h2><p>Full blogs and articles, hosted here. A quiet place to read, without a detour.</p></div></div><div><span class="writing-route-icon" aria-hidden="true">↗</span><div><h2>Follow the original.</h2><p>A cover, a short description, and a direct link to where the piece was first published.</p></div></div></div>
  ${controls('library-writing', true)}<p class="writing-results" data-writing-results role="status" aria-live="polite">${readingSummary(catalog.posts) || 'Nothing published yet. These spaces are ready for what comes next.'}</p><div class="writing-grid">${cards(catalog.posts, false)}</div><div class="writing-empty" data-writing-empty hidden><h2>No pieces on this shelf yet.</h2><p>Try another format, change where to read, or clear your search.</p><button type="button" data-writing-reset>Clear filters</button></div><noscript><p class="writing-noscript">All pieces are shown below without filters. JavaScript is not needed to read a post or follow its original source.</p></noscript></section>` });
}

export function renderPost(post, catalog, rendered) {
  const canonical = `${catalog.siteUrl}${post.href}`;
  const toc = rendered.headings.length ? `<aside class="writing-toc" aria-label="In this piece"><p>IN THIS PIECE</p><ol>${rendered.headings.map(h => `<li><a href="#${h.id}">${escape(h.label)}</a></li>`).join('')}</ol></aside>` : '';
  const related = catalog.posts.filter(p => p.slug !== post.slug).slice(0, 3);
  return layout({ title: post.title, description: post.description, canonical, image: absolute(catalog.siteUrl, socialImage(post)), type: 'article', noindex: post.sample, structured: { '@context': 'https://schema.org', '@type': post.format === 'blog' ? 'BlogPosting' : 'Article', headline: post.title, description: post.description, datePublished: post.publishedAt, author: { '@type': post.authorType || 'Person', name: post.author }, image: absolute(catalog.siteUrl, socialImage(post)), mainEntityOfPage: canonical }, body: `
  <article class="writing-article wrap"><header class="writing-article-heading"><a class="writing-back" href="/writing/">← All writing</a><div class="writing-meta"><span>${FORMATS[post.format]}</span><span>${post.sample ? 'Sample article' : 'On GhostWeb'}</span></div><h1>${escape(post.title)}</h1><p class="writing-deck">${escape(post.description)}</p><div class="writing-byline"><span>By ${escape(post.author)}</span><time datetime="${post.publishedAt}">${date(post.publishedAt)}</time><span>${rendered.minutes} min read</span></div></header><figure class="writing-hero-image"><img src="${escape(post.image)}" data-fallback="/assets/writing/${post.format}-cover.svg" width="1200" height="630" alt="${escape(post.imageAlt)}" fetchpriority="high" referrerpolicy="no-referrer">${post.imageCaption ? `<figcaption>${escape(post.imageCaption)}</figcaption>` : ''}</figure>${post.sample ? '<p class="writing-sample-note" role="note"><span>LAYOUT SAMPLE</span> A reading-layout preview with three illustrations, not a client case study.</p>' : ''}<div class="writing-reader">${toc}<div class="writing-prose">${rendered.html}<div class="writing-endnote"><span aria-hidden="true">[ &nbsp; ]</span><p>Thanks for reading.</p><a href="/writing/">Back to the reading room →</a></div></div></div></article>${related.length ? `<section class="writing-related wrap"><span class="writing-eyebrow">KEEP READING</span><h2>Something else worth your time.</h2><div class="writing-grid">${related.map(renderCard).join('')}</div></section>` : ''}` });
}

export async function build({ root = ROOT, outDir = path.join(root, 'dist'), input } = {}) {
  root = path.resolve(root); outDir = path.resolve(outDir);
  if (outDir === root || root.startsWith(`${outDir}${path.sep}`)) throw new Error('Output must not overwrite the source directory or an ancestor');
  const catalog = validateCatalog(input || JSON.parse(await readFile(path.join(root, 'content/writing.json'), 'utf8')));
  const rendered = new Map();
  for (const post of catalog.posts.filter(p => p.destination === 'internal')) {
    const allowed = await realpath(path.join(root, 'content/posts'));
    const filename = await realpath(path.resolve(root, post.content));
    if (!filename.startsWith(`${allowed}${path.sep}`)) throw new Error('Content paths must stay inside content/posts');
    const markdown = await readFile(filename, 'utf8');
    if (!markdown.trim() || markdown.length > 500000) throw new Error(`Empty or excessively large post: ${post.slug}`);
    const article = renderMarkdown(markdown); post.minutes = article.minutes; rendered.set(post.slug, article);
  }
  const homepage = await readFile(path.join(root, 'index.html'), 'utf8');
  if (!homepage.includes('<!-- WRITING:START -->') || !homepage.includes('<!-- WRITING:END -->')) throw new Error('Homepage writing markers are missing');
  try {
    const existing = await readdir(outDir);
    if (existing.length && !existing.includes('.ghostweb-build')) throw new Error('Refusing to replace an output directory not created by this builder');
  } catch (error) { if (error.code !== 'ENOENT') throw error; }
  await rm(outDir, { recursive: true, force: true });
  await mkdir(path.join(outDir, 'writing'), { recursive: true });
  await writeFile(path.join(outDir, '.ghostweb-build'), 'Generated static site. Do not edit.\n');
  for (const file of ['design.css', 'studio.js', 'writing.css', 'writing.js']) await cp(path.join(root, file), path.join(outDir, file));
  await cp(path.join(root, 'assets'), path.join(outDir, 'assets'), { recursive: true });
  await writeFile(path.join(outDir, 'index.html'), homepage.replace(/<!-- WRITING:START -->[\s\S]*?<!-- WRITING:END -->/, `<!-- WRITING:START -->\n${renderHomeSection(catalog.posts)}\n<!-- WRITING:END -->`));
  await writeFile(path.join(outDir, 'writing/index.html'), renderLibrary(catalog));
  for (const post of catalog.posts.filter(p => p.destination === 'internal')) {
    await mkdir(path.join(outDir, 'writing', post.slug), { recursive: true });
    await writeFile(path.join(outDir, 'writing', post.slug, 'index.html'), renderPost(post, catalog, rendered.get(post.slug)));
  }
  const urls = ['/', '/writing/', ...catalog.posts.filter(p => p.destination === 'internal' && !p.sample).map(p => p.href)];
  await writeFile(path.join(outDir, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls.map(url => `<url><loc>${escape(catalog.siteUrl + url)}</loc></url>`).join('')}</urlset>`);
  await writeFile(path.join(outDir, 'robots.txt'), `User-agent: *\nAllow: /\nSitemap: ${catalog.siteUrl}/sitemap.xml\n`);
  return { catalog, outDir };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { const result = await build(); console.log(`Built ${readingSummary(result.catalog.posts) || 'no published pieces'} → ${result.outDir}`); }
  catch (error) { console.error(`Writing build failed: ${error.message}`); process.exitCode = 1; }
}
