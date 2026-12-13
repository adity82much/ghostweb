# GhostWeb

A static ghostwriting studio website with no browser framework or server runtime.
The editorial design preserves the original page copy and writing demos. A small
Node build step turns a content catalog and Markdown into the Reading Room.

## Preview

Use Node 20+ and Python for the local preview. From this directory, run:

```sh
npm ci
npm run build
npm run preview
```

Open <http://127.0.0.1:4173>. Deploy **only `dist/`**, not the repository root.
`vercel.json` configures `npm run build` and the `dist` output directory. Vercel
installs the locked dependency automatically. Never edit generated files in `dist`.

## Reading Room: blogs, articles and LinkedIn posts

- Homepage Writing section with up to six recent pieces, direct links to all
  three current blogs and a prominent **View all blogs** shortcut. `/writing/`
  has format filters, search and an on-site/original-source filter.
- Hosted posts become real `/writing/<slug>/index.html` pages with a full reader,
  author/date/read time, contents links, canonical/OG/Twitter tags and Article JSON-LD.
- External posts are image/description tiles linking directly to the original
  publication; no duplicate local article or unreliable browser-side OG fetch.
- The catalog contains two practical studio guides: a 30-minute ghostwriting
  voice interview and building a brand voice. Each has one cover and two inline
  illustrations, captions, cross-links, and a full hosted reader.
- The earlier “Why do all the founders sound the same on LinkedIn?” remains a
  clearly labeled layout sample, noindexed and excluded from the sitemap.
  Only actual catalog entries are shown; empty formats do not add placeholder cards.
- Catalog: `content/writing.json`. Hosted body files: `content/posts/*.md`.
- Optional source metadata helper: `npm run import:og -- <https-url> <format>`.
- Draft entries and Markdown sources are excluded from the deployed `dist` output.
  A **public GitHub repository still exposes committed drafts**; do not use it to
  store confidential writing. All files in `assets/` are intentionally public.

See [the publishing guide](content/README.md) for copyable examples, OG previews,
images, publication steps and when a backend would become useful. Marked is the
only build dependency; no extra backend, CMS, database, API key or Redis is needed.

## Design

- Two polished themes: warm ivory, sage, and forest green in light mode; midnight
  navy surfaces, soft mint accents, and green hairlines in dark mode. A top-right
  Light/Dark button works on the homepage, Reading Room, and every article.
  The choice is saved locally and synchronized across tabs; until a visitor chooses,
  the site follows their device theme. A small head script applies it before paint.
- Rare UI's font families: Inter for body text, Cal Sans for display headings,
  Geist Mono for small labels/wordmark, and self-hosted Open Runde for rounded
  component interfaces. Source Serif 4 remains for manuscript previews and
  long-form article reading. The bracket/caret SVG and blink are preserved.
- Manuscript-folder tabs, rolling quality/live word counters, a seekable process
  player, an expandable reading index, reply-style FAQ, and a wide-screen minimap.
- Native CSS/JavaScript rather than React, WebGL, or animation dependencies.
- Keyboard navigation, reduced-motion support, and mobile layouts down to 320px.
- `index.html` retains the structural baseline; `design.css` owns both theme palettes
  and shared surface/control tokens; `theme.js` handles the saved preference.

Google Fonts is the only external visual resource; system font fallbacks remain
available when it cannot be reached. The RareUI interactions are original native
adaptations, not imported React components.

### Studio playground

`playground.js` adapts Rare UI's Prompt Box, Model Picker (as a format picker),
Inline AI Status, Streaming Response, and Task List. It builds a **local,
template-based writing brief**, with suggestions, stop/replay, clipboard copying,
and an explicit action to append the brief to the existing sample-request form.
No AI API, storage, analytics, credentials, or backend is involved.
Reduced-motion users see the full brief immediately. User text is rendered only
as text, never HTML. The message-thread FAQ supports one reply at a time and
keyboard navigation. Both themes and mobile layouts share the same tokens.

Reference components: [Prompt Box](https://rareui.com/components/promptbox),
[Model Picker](https://rareui.com/components/modelpicker),
[Inline AI Status](https://rareui.com/components/aistatus),
[Streaming Response](https://rareui.com/components/streamingresponse),
[Task List](https://rareui.com/components/tasklist), and
[FAQ](https://rareui.com/components/faq).
Copyright (c) 2026 Swami Malode. See [third-party notices](THIRD_PARTY_NOTICES.md)
for Rare UI's license and the Open Runde font license.

## Browser regression tests

```sh
python -m pip install playwright
python -m playwright install chromium
npm ci
npm test
python -m unittest discover -s tests -v
```

The tests build the site and start their own local servers. To use installed Chrome instead of
Playwright's Chromium, set `GHOSTWEB_BROWSER_CHANNEL=chrome`. Optionally set
`GHOSTWEB_SCREENSHOTS` to an output directory to save desktop and mobile previews.

Coverage includes service tabs, name propagation, SEO previews, tone controls,
FAQs, mobile navigation, the section minimap, form validation, reduced motion,
the typing animation, the restored logo, type consistency, number wheels, process
play/pause/seek, expandable chapter navigation, and ten viewport widths from
320px to 1920px. Reading Room tests also cover hosted readers, external navigation,
source-image fallback, combined filters, no-JavaScript reading, metadata and draft
exclusion. Browser-test content is built only into a temporary directory and is
never added to the real catalog.

Theme checks cover both palettes across twelve widths (320–1920px), keyboard
switching, pre-paint initialization, device settings, reload/page persistence,
cross-tab synchronization, blocked storage, dark interactive surfaces, no-JavaScript
fallbacks, and WCAG AA text contrast for the shared semantic color pairs.

### Interaction references

The native interactions adapt these [RareUI](https://www.rareui.com/) designs
for GhostWeb's existing static page, rather than importing their React code:

- [Folder](https://rareui.com/components/foldercomponent): lifted manuscript
  pages and file-tab transitions.
- [Scroll Progress](https://rareui.com/components/scrollprogressindicator): a
  reading-progress pill that expands into an accessible chapter index.
- [Animated Counter](https://rareui.com/components/animatedcounter): directional
  digit transitions on quality scores and the live word/sentence totals.
- [Step Player](https://rareui.com/components/stepplayer): seekable stages with
  play, pause, and replay. Playback is opt-in and pauses offscreen.
- [Proximity Sidebar](https://rareui.com/components/proximitysidebar) and
  [FAQ](https://rareui.com/components/faq): section tracking and reply bubbles.

## Existing form behavior

The sample-request form validates locally and displays a confirmation only.
It does **not** send email or save submissions. This existing behavior is
unchanged; a delivery endpoint must be connected separately before accepting
real requests.
