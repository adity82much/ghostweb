import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, readdir, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { ROOT, build, validateCatalog, renderMarkdown, renderCard, safeUrl } from '../scripts/build-writing.mjs';
import { parseMetadata } from '../scripts/import-og.mjs';

const internal = { slug: 'writing-test', status: 'published', format: 'blog', destination: 'internal', title: 'A clear argument', description: 'A real test of the hosted reading experience.', publishedAt: '2026-11-24', author: 'Test Writer', content: 'content/posts/_template.md' };
const external = { slug: 'external-test', status: 'published', format: 'linkedin', destination: 'external', title: 'A point of view', ogDescription: 'The original source description.', ogImage: 'https://images.example.com/cover.jpg', publishedAt: '2026-11-25', sourceUrl: 'https://www.linkedin.com/posts/example' };
const catalog = posts => ({ siteUrl: 'https://ghostweb-adv1.vercel.app', posts });

async function output(t) {
  const base = path.join(os.tmpdir(), 'opencode'); await mkdir(base, { recursive: true });
  const temp = await mkdtemp(path.join(base, 'ghostweb-writing-test-'));
  t.after(() => rm(temp, { recursive: true, force: true }));
  return path.join(temp, 'dist');
}

test('empty catalog generates an honest empty state without placeholder cards', async t => {
  const outDir = await output(t); await build({ outDir, input: catalog([]) });
  const home = await readFile(path.join(outDir, 'index.html'), 'utf8');
  const library = await readFile(path.join(outDir, 'writing/index.html'), 'utf8');
  assert.equal((home.match(/data-writing-card/g) || []).length, 0);
  assert.equal((library.match(/data-writing-card/g) || []).length, 0);
  assert.match(home, /Nothing published yet/);
  assert.match(library, /Nothing published yet/);
  assert.doesNotMatch(library, /class="writing-card-title"/);
  assert.match(home, /data-goto="writing"/);
  assert.match(library, /name="description"/);
});

test('build creates hosted HTML, source tiles, canonical/OG tags and a sitemap, but never drafts', async t => {
  const outDir = await output(t);
  await build({ outDir, input: catalog([internal, external, { slug: 'private-draft', status: 'draft', title: 'DO NOT SHIP THIS DRAFT', content: 'content/posts/not-present.md' }]) });
  const page = await readFile(path.join(outDir, 'writing/writing-test/index.html'), 'utf8');
  const listing = await readFile(path.join(outDir, 'writing/index.html'), 'utf8');
  const sitemap = await readFile(path.join(outDir, 'sitemap.xml'), 'utf8');
  assert.match(page, /Opening paragraph/); assert.match(page, /application\/ld\+json/);
  assert.match(page, /og:type" content="article/); assert.match(page, /blog-cover.png/);
  assert.match(page, /href="https:\/\/ghostweb-adv1.vercel.app\/writing\/writing-test\/"/);
  assert.match(listing, /href="https:\/\/www.linkedin.com\/posts\/example" target="_blank" rel="noopener noreferrer"/);
  assert.match(listing, /The original source description/); assert.match(listing, /images.example.com\/cover.jpg/);
  assert.doesNotMatch(listing, /DO NOT SHIP/); assert.doesNotMatch(sitemap, /external-test|private-draft/);
  assert.match(sitemap, /writing-test/);
  const files = await readdir(outDir); assert.ok(!files.includes('content')); assert.ok(!files.includes('node_modules')); assert.ok(!files.includes('tests'));
  for (const privateFile of ['backend', '.env', '.env.example', 'go.mod', 'go.sum']) {
    assert.ok(!files.includes(privateFile), `${privateFile} must not be published with the static frontend`);
  }
  assert.equal(await readFile(path.join(outDir, 'ghostweb-form.js'), 'utf8'), await readFile(path.join(ROOT, 'backend/web/ghostweb-form.js'), 'utf8'));
  const home = await readFile(path.join(outDir, 'index.html'), 'utf8');
  assert.match(home, /src="\/ghostweb-form\.js" data-api="https:\/\/ghostweb-i0vj\.onrender\.com" defer/);
  assert.doesNotMatch(home, /sent\.textContent = "Thanks /);
  await assert.rejects(readFile(path.join(outDir, 'writing/private-draft/index.html')));
  // Unpublishing removes an old generated page on the next build.
  await build({ outDir, input: catalog([]) });
  await assert.rejects(readFile(path.join(outDir, 'writing/writing-test/index.html')));
});

test('published entries are validated, safely linked and sorted newest first', () => {
  const valid = validateCatalog(catalog([internal, external]));
  assert.equal(valid.posts[0].slug, external.slug); assert.equal(valid.posts[1].href, '/writing/writing-test/');
  assert.throws(() => validateCatalog(catalog([internal, internal])), /duplicate/);
  assert.throws(() => validateCatalog(catalog([{ ...external, sourceUrl: 'javascript:alert(1)' }])));
  assert.throws(() => validateCatalog(catalog([{ ...internal, publishedAt: '2026-02-30' }])));
  assert.throws(() => validateCatalog(catalog([{ ...internal, author: '' }])));
  assert.throws(() => validateCatalog(catalog([{ ...internal, status: 'scheduled' }])));
  assert.throws(() => validateCatalog(catalog([{ ...internal, slug: '../outside' }])));
});

test('unsafe links and raw HTML in Markdown cannot become executable markup', () => {
  const result = renderMarkdown('Opening paragraph.\n\n<script>alert(1)</script>\n\n<img src=x onerror=alert(1)>\n\n[unsafe](javascript:alert(1))\n\n## A heading\n\n#### Small heading\n\n## Another heading\n\n[good](https://example.com)');
  assert.doesNotMatch(result.html, /<script|<img src=x|href="javascript:/);
  assert.match(result.html, /&lt;script&gt;/); assert.match(result.html, /href="https:\/\/example.com"/);
  assert.equal(new Set([...result.html.matchAll(/id="(section-\d+)"/g)].map(m => m[1])).size, 3);
  assert.equal(result.headings.length, 2);
});

test('cards escape source-controlled titles, descriptions and image attributes', () => {
  const post = validateCatalog(catalog([{ ...external, title: '<script>alert(1)</script>', ogDescription: '" onmouseover="bad', imageAlt: '" onerror="bad' }])).posts[0];
  const card = renderCard(post);
  assert.doesNotMatch(card, /<script>/); assert.match(card, /&lt;script&gt;/); assert.match(card, /alt="&quot; onerror=&quot;bad"/);
});

test('URL validation rejects credentialed, protocol-relative and executable targets', () => {
  for (const value of ['http://example.com', 'javascript:alert(1)', 'https://user:password@example.com', '//example.com', '/\\evil.example']) assert.throws(() => safeUrl(value, { local: true }));
  assert.equal(safeUrl('/assets/writing/blog-cover.svg', { local: true }), '/assets/writing/blog-cover.svg');
});

test('OG parser supports either attribute order, entities and relative images', () => {
  const html = `<title>Fallback title</title><meta content="An argument &amp; evidence" property="og:title"><meta property='og:description' content='Useful &quot;notes&quot; &gt; filler'><meta content="/cover.jpg" property="og:image"><meta property="article:published_time" content="2026-11-24T10:00:00Z">`;
  assert.deepEqual(parseMetadata(html, 'https://source.example/post'), { title: 'An argument & evidence', description: 'Useful "notes" > filler', image: 'https://source.example/cover.jpg', publishedAt: '2026-11-24' });
});

test('builder refuses to overwrite source or an unrelated existing output directory', async t => {
  await assert.rejects(build({ root: ROOT, outDir: ROOT, input: catalog([]) }), /must not overwrite/);
  const outDir = await output(t); await mkdir(path.join(outDir, 'user-work'), { recursive: true });
  await assert.rejects(build({ outDir, input: catalog([]) }), /not created by this builder/);
});

test('sample articles are clearly labeled, noindexed, and excluded from the sitemap', async t => {
  const outDir = await output(t);
  const sample = { ...internal, sample: true, author: 'GhostWeb Studio', authorType: 'Organization', imageCaption: 'A sample illustration.' };
  await build({ outDir, input: catalog([sample]) });
  const page = await readFile(path.join(outDir, 'writing/writing-test/index.html'), 'utf8');
  const listing = await readFile(path.join(outDir, 'writing/index.html'), 'utf8');
  const sitemap = await readFile(path.join(outDir, 'sitemap.xml'), 'utf8');
  assert.match(page, /content="noindex, follow"/); assert.match(page, /LAYOUT SAMPLE/);
  const masthead = page.match(/<header class="writing-article-heading">([\s\S]*?)<\/header>/)[1];
  assert.doesNotMatch(masthead, /writing-sample-note/);
  assert.match(page, /"author":\{"@type":"Organization"/); assert.match(page, /<figcaption>A sample illustration/);
  assert.match(listing, /data-state="sample"/); assert.match(listing, /1 sample article/);
  assert.doesNotMatch(sitemap, /writing-test/);
});

test('standalone Markdown images render semantic figures and escaped captions', () => {
  const rendered = renderMarkdown('Intro.\n\n![An accessible image](/assets/writing/blog-cover.png "A caption with <unsafe> text.")\n\nMore text.');
  assert.match(rendered.html, /<figure class="writing-inline-image"><img/);
  assert.match(rendered.html, /<figcaption>A caption with &lt;unsafe&gt; text.<\/figcaption>/);
  assert.doesNotMatch(rendered.html, /<p><figure/);
  assert.match(rendered.html, /<p>More text.<\/p>/);
});

test('both studio guides have 600–1000 words, three captioned images, indexing and working cross-links', async t => {
  const input = JSON.parse(await readFile(path.join(ROOT, 'content/writing.json'), 'utf8'));
  const slugs = ['how-a-ghostwriter-captures-your-voice-in-30-minutes', 'how-to-build-a-brand-voice'];
  const outDir = await output(t); await build({ outDir, input });
  const sitemap = await readFile(path.join(outDir, 'sitemap.xml'), 'utf8');
  for (const slug of slugs) {
    const post = input.posts.find(p => p.slug === slug);
    assert.ok(post && post.status === 'published' && !post.sample);
    const markdown = await readFile(path.join(ROOT, post.content), 'utf8');
    const prose = markdown.replace(/!\[[^\]]*\]\([^\n]*\)/g, '').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1');
    const words = prose.match(/\b[\w]+(?:[’'-][\w]+)*\b/g) || [];
    assert.ok(words.length >= 600 && words.length <= 1000, `${slug}: ${words.length} words`);
    assert.ok(post.description.length <= 160);
    const html = await readFile(path.join(outDir, 'writing', slug, 'index.html'), 'utf8');
    const article = html.match(/<article class="writing-article wrap">([\s\S]*?)<\/article>/)[1];
    assert.equal((article.match(/<img\s/g) || []).length, 3);
    assert.equal((article.match(/<figcaption>/g) || []).length, 3);
    assert.equal((article.match(/<h1>/g) || []).length, 1);
    assert.match(html, /name="robots" content="index, follow"/);
    assert.doesNotMatch(article, /writing-sample-note/);
    assert.match(sitemap, new RegExp(slug));
    const other = slugs.find(s => s !== slug);
    assert.ok(article.includes(`href="/writing/${other}/"`));
    for (const match of article.matchAll(/<img[^>]*src="([^"]+)"[^>]*alt="([^"]*)"/g)) {
      assert.ok(match[2], 'Every guide image needs meaningful alternative text');
      assert.ok((await readFile(path.join(outDir, match[1]))).length > 0);
    }
  }
});

test('the homepage includes all three blog links rather than selecting one post per format', async t => {
  const input = JSON.parse(await readFile(path.join(ROOT, 'content/writing.json'), 'utf8'));
  const outDir = await output(t); await build({ outDir, input });
  const home = await readFile(path.join(outDir, 'index.html'), 'utf8');
  const writing = home.match(/<!-- WRITING:START -->([\s\S]*?)<!-- WRITING:END -->/)[1];
  for (const post of input.posts.filter(p => p.status === 'published' && p.format === 'blog')) {
    assert.ok(writing.includes(`href="/writing/${post.slug}/"`), `Missing homepage blog: ${post.slug}`);
  }
  assert.equal((writing.match(/class="writing-card-title"/g) || []).length, 3);
  assert.match(writing, /href="\/writing\/\?format=blog">View all blogs/);
  assert.equal((writing.match(/data-writing-card/g) || []).length, 3);
  assert.doesNotMatch(writing, /data-state="placeholder"|Coming soon|Room for a longer read|A thought for the feed/);
  const library = await readFile(path.join(outDir, 'writing/index.html'), 'utf8');
  assert.equal((library.match(/data-writing-card/g) || []).length, 3);
  assert.doesNotMatch(library, /data-state="placeholder"|Coming soon|Room for a longer read|A thought for the feed/);
});

test('every page ships the shared early theme initializer and accessible toggle', async t => {
  const outDir = await output(t);
  await build({ outDir, input: catalog([internal]) });
  assert.equal(await readFile(path.join(outDir, 'theme.js'), 'utf8'), await readFile(path.join(ROOT, 'theme.js'), 'utf8'));
  for (const file of ['index.html', 'writing/index.html', 'writing/writing-test/index.html']) {
    const html = await readFile(path.join(outDir, file), 'utf8');
    assert.ok(html.indexOf('<script src="/theme.js"></script>') < html.indexOf('<link rel="stylesheet"'));
    assert.equal((html.match(/data-theme-toggle/g) || []).length, 1);
    assert.match(html, /data-theme-toggle aria-label="Switch to dark mode" aria-pressed="false" hidden/);
  }
});
