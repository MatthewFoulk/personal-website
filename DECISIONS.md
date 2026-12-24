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

## 2026-12-24: Seed the bookshelf from a one-time Goodreads import

**Decision:** Import only my 242 "read" books from a Goodreads export with a one-time script; add future books by hand, one Markdown file each. Split the series out of titles into `series` and `seriesNumber` fields.
**Why:** Gets years of reading onto the site without retyping. Since new books will be hand-written, the script only needs to run once. A separate series field lets the shelf group a series later.
**Trade-offs:** Series splitting is pattern-based — 4 odd titles were left as-is. Imported books need a manual review pass at some point.
**To fix in the review pass:**
- Omnibuses (e.g. *The Ultimate Hitchhiker's Guide to the Galaxy*, series #1–5) should be split into separate books, one file each. The import currently keeps them as one book with the first series number.
- 4 titles with parentheses that weren't split (e.g. *The Sunlit Man (Cosmere)*) — check title and series by hand.
