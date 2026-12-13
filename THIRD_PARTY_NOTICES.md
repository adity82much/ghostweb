# Third-party notices

## Rare UI

GhostWeb contains native CSS/JavaScript adaptations of Rare UI interaction
patterns as part of this website, not a redistributable component library.
Reference: https://github.com/swamimalode07/rare-ui (main, accessed 2026-12-13).
Visible attribution links to https://rareui.com appear in the site footers.
The Rare UI name, logo, and site design are not used as GhostWeb branding.

References:

- Prompt Box: `components/ui/prompt-box.tsx`
- Model Picker (adapted as a writing-format picker): `components/ui/model-picker.tsx`
- Inline AI Status: `components/ui/ai-status.tsx`
- Streaming Response: `components/ui/streaming-response.tsx`
- Task List: `components/ui/task-list.tsx`
- FAQ: `components/ui/faq.tsx`
- Earlier folder, progress, counter, player, and proximity interactions:
  see the references in README.md.

### MIT + Commons Clause License Condition v1.0 + Attribution

Copyright (c) 2026 Swami Malode

Permission is hereby granted, free of charge, to any person obtaining a copy of
this software and associated documentation files (the "Software"), to deal in
the Software without restriction, including without limitation the rights to
use, copy, modify, merge, publish, and distribute the Software as part of an
application, website, or product, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

Attribution Requirement

Any project that ships any part of the Software must credit Rare UI with a
visible link to https://rareui.com, placed where a visitor or user can find it,
such as a site footer, an about page, a credits screen or a README. The credit
and the copyright notice above must not be removed from the source you copied.

Commons Clause Restriction

You may use this Software, including for any commercial purpose, so long as you
do not sell, sublicense, or redistribute the components themselves, whether
alone, in a bundle, or as a ported version.

No Warranty

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

## Typography

Rare UI's `app/layout.tsx` and `app/globals.css` identify Inter as the body font,
Cal Sans as a display font, Geist Mono as the monospace font, and Open Runde for
rounded component interfaces. GhostWeb uses these same font families, while
retaining Source Serif 4 for manuscript previews and long-form reading.

Inter, Cal Sans, Geist Mono, and Source Serif 4 load via Google Fonts.
Open Runde WOFF2 files are self-hosted in `assets/fonts/`, with their SIL Open
Font License in `assets/fonts/OFL-OpenRunde.txt`.
