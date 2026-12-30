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

## 2026-12-25: Book summaries from Open Library only; leave gaps blank

**Decision:** Fill in `summary` with a script (`scripts/add-summaries.js`) that looks each book up on Open Library. Books it can't find stay blank for now.
**Why:** Open Library is free, needs no key, and covered 204 of 242 books (209 after the short-title retry).
**Considered:** Google Books as a fallback for the misses — needs a free API key and HTML cleanup. Worth revisiting if the gaps bother me.
**To fix later:**
- 33 books have no summary. To list them, run `node scripts/add-summaries.js` (dry run; answers come from the cache, so it's instant). Write those summaries by hand when I care to; the script skips any book that already has one.

## 2026-12-30: Graphic bookshelf: real covers, 3D shelf built in phases

**Decision:** Build the graphic version of the bookshelf as a 3D scene (Three.js) using real cover images, in phases: covers → spines → 3D shelf → pull-out-and-open animation → polish.
- **Covers:** downloaded once from Open Library (`scripts/add-covers.js`) into `public/covers/` and committed; books with no cover get a generated one (color + title + author). Covers also show on the plain book pages.
- **Spines:** generated (cover color + sideways title), width from page count. No free source has real spine images.
- **Pages:** `/shelves` stays the hub for books, movies and games. The 3D bookcase lives at `/shelves/books`, with a toggle back to the plain list. Movies and games get their own, similar scenes later.
- **Opening a book:** the cover swings open to a two-page spread (cover/summary left, details right), and the URL changes to the book's page. Page flips come later as polish. Phones get a simpler version (tap, fewer effects).
- **Style:** "stylized realism": realistic covers in a warm, slightly game-like room.
- **Shelf:** read books only for now. Sorting toggle (date read, author, maybe genre) later.
**Why:** Real covers are the payoff of the animation; phases keep each step useful on its own and keep the plain pages working.
**Considered:** CSS-only shelf (simpler, but weaker with real covers); a one-shot AI-generated Three.js build (impressive but hard to understand or change).
**Open questions:**
- How to move around 242 books (scrolling shelves, panning, sections).
- Genre data doesn't exist yet. Dewey Decimal isn't usable: only ~1 in 3 editions has a number, and fiction mostly shares 813.
- Animation speed and skip: decide after seeing it. Sound: maybe later.
