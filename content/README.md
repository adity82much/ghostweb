# Publishing in the GhostWeb Reading Room

## What is ready now

The homepage shows the six most recent pieces, not just one piece per format.
All three current blog tiles are directly accessible there, and **View all blogs**
opens the complete collection with the Blogs filter selected. Two guides are ready: **How a
Ghostwriter Captures Your Voice in One 30-Minute Call** and **How to Build a Brand
Voice for Your Business or Product**. Both contain three images total: one cover
and two inline illustrations. Article and LinkedIn placeholders have been removed;
only the three existing blog entries are shown. `/writing/` shows all the writing,
with format buttons, search and a **Where to read** filter.

The earlier founder/LinkedIn sample remains a layout demonstration, not client work. Its page is marked
`noindex` and excluded from the sitemap. The `_template.md` file remains only
an authoring template and is not deployed. Local builds do not push anything to
GitHub or Vercel; deployment uses the repository's connected Git workflow.

## Two ways to publish

```text
                            content/writing.json
                                     |
                             npm run build
                                     |
                     +---------------+---------------+
                     |                               |
             destination: internal           destination: external
                     |                               |
        Read content/posts/<file>.md       Read title + OG description/image
                     |                               |
       Build /writing/<slug>/index.html     Make a direct original-source link
                     |                               |
           Reader stays on GhostWeb          Reader opens source in new tab
                     +---------------+---------------+
                                     |
                          Homepage + /writing/ tiles
```

**No extra backend is needed for this version.** The publication catalog is
versioned in Git, and Vercel rebuilds the static pages on deployment. The existing
Go backend remains for the separate studio-request workflow; private request
drafts are not exposed as public writing.

## 1. Add a blog or article hosted here

1. Copy `_template.md` to a new file such as `content/posts/a-clearer-brief.md`.
2. Replace the template with finished Markdown. Start headings at `##`; the
   catalog supplies the one page title. Paragraphs, headings, bold, italics,
   lists, quotes, code, tables and HTTPS/root-relative links are supported.
3. Add an entry to the `posts` array in `content/writing.json`:

```json
{
  "slug": "a-clearer-brief",
  "status": "draft",
  "format": "blog",
  "destination": "internal",
  "title": "A clearer brief makes for better writing",
  "description": "Replace this example description with the actual summary of your finished piece.",
  "author": "The actual published byline",
  "publishedAt": "2026-11-29",
  "content": "content/posts/a-clearer-brief.md",
  "image": "/assets/writing/my-brief-cover.jpg",
  "imageAlt": "A factual description of your cover image"
}
```

This is a **copyable example, not a currently published post**. Use the real
publication date and byline. Put your actual image in `assets/writing/`, or omit
`image` and `imageAlt` to use the built-in decorative cover. Prefer a 1200×630
JPEG/PNG/WebP image for predictable card crops and social previews.

4. Change `status` to `published` only when you intend to make the piece public.
5. Run the build and preview. The page will be `/writing/a-clearer-brief/`.

Use `format: "article"` for longer articles. Internal hosting also works for a
LinkedIn-format piece if you intentionally want a full local version.

## 2. Add a tile linking to an existing publication

```json
{
  "slug": "my-original-linkedin-post",
  "status": "draft",
  "format": "linkedin",
  "destination": "external",
  "title": "The real title or opening idea",
  "ogDescription": "The original source's description, reviewed for accuracy.",
  "ogImage": "https://the-source.example/actual-cover.jpg",
  "imageAlt": "Description of the original cover",
  "sourceUrl": "https://www.linkedin.com/posts/your-actual-post",
  "publishedAt": "2026-11-29"
}
```

Replace the example URLs; do not publish them as real work. The tile shows the
cover, description, format, original publication date, source domain and **Read
original ↗**. Clicking opens that exact source in a new tab with
`rel="noopener noreferrer"`. It does **not** create a duplicate article page.

External blogs and articles work the same way: change `format` to `blog` or
`article`. You can mix both destinations within every format.

### Import the source's OG metadata (optional)

```sh
npm run import:og -- "https://your-publication.example/real-post" article
npm run import:og -- "https://www.linkedin.com/posts/your-actual-post" linkedin
```

The author-run helper reads public HTML on your machine and prints a **draft JSON
entry**. It does not edit the catalog, publish anything, or run in a visitor's
browser. It reads `og:title`, `og:description` and `og:image`, with ordinary meta
tag fallbacks. Review the values and fill in the real publication date before
copying the entry into the catalog. Titles are limited to 180 characters and
descriptions to 500; shorten imported values if necessary.

Some sites, especially LinkedIn, block bots, require login, or render metadata
differently. In that case, enter the title, OG description and image manually.
No login cookies, secret API keys, third-party scraping service or restriction
bypass is required. A metadata import failure cannot break a normal site build:
builds never contact external publication pages.

If an OG image is unavailable, omit it and a local cover is used. If an image URL
later breaks, the browser falls back to the local cover. Prefer keeping a copy
under `assets/writing/` when you own the image or have permission: third-party
image URLs can expire, hotlink protection can block them, and their hosts see
normal image requests from visitors. Remote images use a no-referrer policy.

## Catalog fields

| Field | Meaning |
|---|---|
| `siteUrl` (top level) | Public origin used for generated canonical links, OG URLs and sitemap. Currently the supplied Vercel domain. Change it if/when your custom domain becomes canonical; align the homepage's pre-existing canonical/structured-data settings too. |
| `posts` (top level) | Array of entries; empty is supported and shows an empty-state message, not placeholder cards. |
| `slug` | Unique lowercase letters/digits separated by hyphens; maximum 100 characters. |
| `status` | Explicit `draft` or `published`. There is no automatic scheduling. |
| `format` | `blog`, `article`, or `linkedin`. |
| `destination` | `internal` for a full local page, `external` for a source tile. |
| `title` / `ogTitle` | Card/page title; `title` wins if both exist. |
| `description` / `ogDescription` | Summary; `ogDescription` wins if both exist. |
| `image` / `ogImage` | Root-relative local or HTTPS image URL; `ogImage` wins. Optional; falls back to a format-specific illustration. |
| `imageAlt` | Optional meaningful alternative text; omit for a purely decorative cover. |
| `publishedAt` | Actual publication date, `YYYY-MM-DD`. It labels/sorts a piece; it does not schedule publication. |
| `author` | Required actual byline for a hosted piece; optional for an external tile. |
| `authorType` | Optional `Person` (default) or `Organization`, used for the structured-data byline. |
| `sample` | Optional boolean. `true` labels the card and reader as a layout sample, uses `noindex`, and excludes its page from the sitemap. It remains readable; this is not privacy protection. |
| `imageCaption` | Optional visible caption beneath the hosted post's cover image. |
| `content` | Hosted posts only: path to a Markdown file inside `content/posts/`. |
| `sourceUrl` | External tiles only: actual HTTPS original source, not an embed URL or tracking script. |

Newest published dates appear first in the full Reading Room. The homepage shows
up to six recent pieces across all formats. Empty formats do not generate
placeholder cards. It never restricts the Blogs filter to one post.

### Inline images and captions

A standalone Markdown image becomes a full-width figure in the reading column.
The optional quoted image title becomes a visible caption:

```markdown
![Describe what the image communicates](/assets/writing/my-image.png "A short visible caption.")
```

The sample uses **three images total**: one cover from the catalog, and two
standalone images in the Markdown body. This is a sample layout choice, not a
global upload limit. Keep actual images local when possible and provide useful
alternative text.

## Build, preview and publish

```sh
npm ci
npm run build
npm run preview
```

Open `http://127.0.0.1:4173/` and `http://127.0.0.1:4173/writing/`. To verify a
hosted post, open its `/writing/<slug>/` page and use its contents links.

`vercel.json` sets **Build Command: `npm run build`** and **Output Directory:
`dist`**. Deploy the source through your normal GitHub → Vercel workflow. This
change does not itself push Git commits or modify the live Vercel deployment.
Review any project-dashboard overrides so Vercel actually uses `dist`, not `.`.

The generated output contains only the public site, asset files, published
readers, sitemap and robots file—not source catalogs, Markdown bodies, test
fixtures, `node_modules`, or the rest of your repository. Hosted pages have
server-rendered HTML, canonical URLs, description/OG/Twitter tags, Article JSON-LD,
byline, read time, a table of contents, and links to other published pieces.
Cards and reading links still work with JavaScript disabled; only filtering and
image-error fallback require it.

The build validates all published entries before replacing previously generated
output. It refuses to overwrite the source tree or an unrelated nonempty output
directory. It also removes old generated pages when a post is unpublished in the
next build.

## Drafts, privacy, and removing a post

- `draft` entries are not copied into the deployed catalog, HTML or sitemap.
- Unpublishing requires a new build/deployment. Browser caches, crawlers, social
  previews and third-party archives may retain previously public material.
- **A public GitHub repository is not private draft storage.** Anyone with repo
  access can read committed Markdown and catalog entries. Keep confidential
  client writing out of this repository.
- Everything under `assets/` is copied as public media, including assets only
  referenced by drafts. Never store secrets or confidential images there.
- Raw HTML in Markdown is escaped, not executed. Unsafe URL schemes are rejected
  or rendered as plain text. Publishing permission and accurate bylines remain
  your responsibility.

## When would a backend be useful?

Add a publishing backend/CMS if you want to sign in and edit posts in the browser,
upload images, schedule releases without deployments, manage several authors,
approve drafts, or collect comments. Then use a separate public `posts` model
and authenticated publishing endpoints; do not expose the studio-request draft
tables. That is a future extension, not an extra service needed for these holders.

## Checks

```sh
npm test
python -m unittest discover -s tests -v
```

The Node tests check generation, both destinations, validation, OG parsing,
escaping and draft exclusion. Browser tests build synthetic fixtures in temporary
directories and check reading, source navigation, filters, responsive layouts,
broken images and no-JavaScript access. Synthetic fixtures never enter the live
catalog.
