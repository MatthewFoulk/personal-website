// Replaces covers with cleaner publisher artwork where it can find it, in this order:
//   1. Apple Books (iTunes Search API): large, clean publisher covers, no account needed
//   2. Google Books API: clean too, good for older and odder titles
//   3. Open Library: what's there already (often scans of library copies, with stickers and barcodes)
// It also fills in books that had no cover at all.
//
//   node scripts/better-covers.js                 dry run: shows which cover each book would get (no downloads)
//   node scripts/better-covers.js --limit 10      dry run, first 10 books
//   node scripts/better-covers.js --write         download the covers and update the book files
//
// Afterwards, re-pick the spine colors and remake the small shelf covers for the books that changed:
//   node scripts/add-spine-colors.js --write && node scripts/make-shelf-covers.js
// (this script deletes the old spineColor of each book whose cover it replaces, so those get re-picked).
//
// Each book file records where its cover came from: `coverSource: "Apple Books"` (or "Google Books").
// Books already from Apple or Google are skipped, so re-running only looks at the rest. A cover picked by
// hand is protected by `coverSource: "manual"` in the book's file: this script never touches those.
//
// How a book is matched to Apple's and Google's results (and the Google API key): see lib/bookstores.js.

import { readFileSync, writeFileSync, readdirSync, mkdirSync } from 'node:fs';
import sharp from 'sharp';
import { findApple, findGoogle, sleep, userAgent } from './lib/bookstores.js';
import { readFrontmatter, setField } from './lib/frontmatter.js';

const booksDir = 'src/content/books';
const coversDir = 'public/covers';
const shouldWrite = process.argv.includes('--write');
const limitIndex = process.argv.indexOf('--limit');
const limit = limitIndex === -1 ? Infinity : Number(process.argv[limitIndex + 1]);

// Apple's artwork addresses end in e.g. ".../100x100bb.jpg"; asking for "600x900bb" gets the same picture,
// bigger (fitted inside 600 × 900, keeping its shape).
async function fromApple(book) {
    const result = await findApple(book, (r) => r.artworkUrl100);
    return result?.artworkUrl100.replace(/\/\d+x\d+bb\./, '/600x900bb.') ?? null;
}

// Google's cover by volume id. fife=w600 asks for it 600px wide (Google's own thumbnails are tiny).
async function fromGoogle(book) {
    const item = await findGoogle(book, (i) => i.volumeInfo.imageLinks);
    return item ? `https://books.google.com/books/content?id=${item.id}&printsec=frontcover&img=1&zoom=1&fife=w600` : null;
}

// Download, check it's a real cover (not a tiny "no image" placeholder), and save it as a JPG at most
// 700px tall: sharp enough for an opened book, without making the site heavy.
async function saveCover(url, destPath) {
    await sleep(500);
    const response = await fetch(url, { headers: { 'User-Agent': userAgent } });
    if (!response.ok) return false;
    const bytes = Buffer.from(await response.arrayBuffer());
    const { width, height } = await sharp(bytes).metadata();
    const shape = width / height;
    if (height < 300 || shape < 0.45 || shape > 0.9) return false; // placeholder, or not a book-cover shape
    await sharp(bytes).resize({ height: 700, withoutEnlargement: true }).jpeg({ quality: 82 }).toFile(destPath);
    return true;
}

// =====================================================================
// Main loop
// =====================================================================

mkdirSync(coversDir, { recursive: true });
const files = readdirSync(booksDir).filter((name) => name.endsWith('.md')).slice(0, limit);
const counts = { 'Apple Books': 0, 'Google Books': 0, kept: 0, skipped: 0, failed: 0 };
const stillMissing = [];

for (const [i, name] of files.entries()) {
    const path = `${booksDir}/${name}`;
    let fileText = readFileSync(path, 'utf-8');
    const book = readFrontmatter(fileText);
    if (['manual', 'Apple Books', 'Google Books'].includes(book.coverSource)) {
        counts.skipped++;
        continue;
    }

    let source = 'Apple Books';
    let url = await fromApple(book);
    if (!url) {
        source = 'Google Books';
        url = await fromGoogle(book);
    }
    const progress = `[${i + 1}/${files.length}]`;
    if (!url) {
        counts.kept++;
        if (!book.cover) stillMissing.push(`${book.title} (${book.author})`);
        console.log(`${progress} ${book.title}: no better cover, ${book.cover ? 'keeping Open Library' : 'still none'}`);
        continue;
    }
    if (!shouldWrite) {
        counts[source]++;
        console.log(`${progress} ${book.title}: ${source}  ${url}`);
        continue;
    }

    const slug = name.replace(/\.md$/, '');
    if (!(await saveCover(url, `${coversDir}/${slug}.jpg`))) {
        counts.failed++;
        console.log(`${progress} ${book.title}: ${source} image wasn't usable, keeping what's there`);
        continue;
    }
    fileText = setField(fileText, 'cover', `/covers/${slug}.jpg`);
    fileText = setField(fileText, 'coverSource', source);
    fileText = setField(fileText, 'spineColor', null); // re-picked from the new cover by add-spine-colors.js
    writeFileSync(path, fileText);
    counts[source]++;
    console.log(`${progress} ${book.title}: ${source}`);
}

console.log(
    `\n${shouldWrite ? 'Replaced' : 'Would replace'}: ${counts['Apple Books']} from Apple Books, ${counts['Google Books']} from Google Books.` +
        ` Kept as is: ${counts.kept}. Skipped (already done, or manual): ${counts.skipped}.` +
        (shouldWrite ? ` Images not usable: ${counts.failed}.` : ''),
);
if (stillMissing.length) console.log('\nStill no cover:\n  ' + stillMissing.join('\n  '));
if (!shouldWrite) console.log('\nDry run only. Add --write to download the covers and update the files.');
