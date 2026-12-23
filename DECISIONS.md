# Decisions

A running log of choices made for this site and why. Newest at the bottom.

## 2026-12-23: Use Astro as the site framework

**Decision:** Build the site with Astro.
**Why:** Content lives in Markdown, and Astro's content collections give structured, type-checked entries — a good fit for the field guide, shelves, and writing. Its components and "islands" make it possible to grow the same content into a more interactive graphic version later (e.g., swipe-to-continue on the homepage) without switching tools.
**Considered:** Eleventy — simpler and closer to plain HTML, and I'd already started with it. Gatsby (the old site) — heavier than needed and being retired and i copied someone else's repo.
**Trade-offs:** More to learn than Eleventy, and more framework conventions to understand, neither one builds a core skill for resume.

## 2026-12-23: Host on Cloudflare (tentative)

**Status:** Leaning — to be finalized at deploy time.
**Decision:** Host the new site on Cloudflare; keep the domain registered at Namecheap.
**Why:** Good fit for a static Astro site, and Cloudflare now owns Astro, so support should stay strong.
**Considered:** Staying on Netlify, where the old site lives.
**Open questions:** Whether to move DNS to Cloudflare or just point Namecheap at it; when to cut over from the old site.
