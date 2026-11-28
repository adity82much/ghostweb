// Synthetic content for browser tests only. Never added to the real catalog.
import { build } from '../scripts/build-writing.mjs';

if (!process.argv[2]) throw new Error('Provide a temporary fixture output directory');
await build({ outDir: process.argv[2], input: { siteUrl: 'https://ghostweb-adv1.vercel.app', posts: [
  { slug: 'clear-thinking', status: 'published', format: 'blog', destination: 'internal', title: 'Clear thinking, clear writing', description: 'Synthetic browser-test content about product decisions.', author: 'Test Writer', publishedAt: '2026-11-24', content: 'content/posts/_template.md' },
  { slug: 'longer-argument', status: 'published', format: 'article', destination: 'internal', title: 'Room for a longer argument', description: 'Synthetic browser-test content about research and evidence.', author: 'Another Writer', publishedAt: '2026-11-25', content: 'content/posts/_template.md' },
  { slug: 'original-linkedin', status: 'published', format: 'linkedin', destination: 'external', title: 'A thought on pricing', ogDescription: 'Original OG description used by a synthetic external preview.', ogImage: '/assets/writing/linkedin-cover.svg', sourceUrl: 'https://www.linkedin.com/posts/ghostweb-test-fixture', publishedAt: '2026-11-26' },
  { slug: 'never-public', status: 'draft', title: 'PRIVATE DRAFT NEVER PUBLISHED' }
] } });
