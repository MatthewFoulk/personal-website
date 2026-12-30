// Downloads a cover image for each book from Open Library into public/covers/,
// and adds `cover: "/covers/<book>.jpg"` to the book's frontmatter.
// Fills in blanks only: books that already have a cover are skipped.
//
//   node scripts/add-covers.js                  dry run: shows which cover each book would get (no downloads)
//   node scripts/add-covers.js --limit 5        dry run, first 5 books
//   node scripts/add-covers.js --write          download covers and update the book files
//
// Where a cover comes from, in order:
//   1. the edition matching the book's ISBN (the printing I actually read)
//   2. that edition's work (shared by all editions)
//   3. a title + author search
// Files in public/ are served as-is at the site root, so public/covers/x.jpg -> /covers/x.jpg.

import { readFileSync, writeFileSync, readdirSync, existsSync, mkdirSync } from 'node:fs';
import { parse as parseYaml } from 'yaml';
import { getEdition, getWork, searchWorkKey, coverIdOf, downloadFile } from './lib/openlibrary.js';

const booksDir = 'src/content/books';
const coversDir = 'public/covers';
const shouldWrite = process.argv.includes('--write');
const limitIndex = process.argv.indexOf('--limit');
const limit = limitIndex === -1 ? Infinity : Number(process.argv[limitIndex + 1]);

// Cover image URL by cover id. Sizes: S, M, L. L (~500px tall) stays sharp when a book is opened up close.
// Looking covers up by id (not by ISBN) also avoids Open Library's tighter rate limit on ISBN cover URLs.
const coverUrl = (id) => `https://covers.openlibrary.org/b/id/${id}-L.jpg`;

async function findCoverId(book) {
    if (book.isbn) {
        const edition = await getEdition(book.isbn);
        const fromEdition = coverIdOf(edition);
        if (fromEdition) return fromEdition;
        const fromWork = coverIdOf(await getWork(edition?.works?.[0]?.key));
        if (fromWork) return fromWork;
    }
    const workKey = await searchWorkKey(book.title, book.author);
    return coverIdOf(await getWork(workKey));
}

function readFrontmatter(fileText) {
    const match = fileText.match(/^---\r?\n([\s\S]*?)\r?\n---/);
    return parseYaml(match[1]);
}

// Same idea as addSummary: add a line at the end of the frontmatter, before the closing `---`.
// The closing `---` must be on its own line (`\n` right before it), or dashes inside a value
// like "radiant-----filled" would be mistaken for the end of the frontmatter.
function addCover(fileText, coverPath) {
    return fileText.replace(/^(---\r?\n[\s\S]*?\r?\n)---/, `$1cover: ${JSON.stringify(coverPath)}\n---`);
}

// =====================================================================
// Main loop
// =====================================================================

mkdirSync(coversDir, { recursive: true });

const files = readdirSync(booksDir)
    .filter((name) => name.endsWith('.md'))
    .slice(0, limit);

let added = 0;
let alreadyHad = 0;
const missing = [];

for (const name of files) {
    const path = `${booksDir}/${name}`;
    const fileText = readFileSync(path, 'utf-8');
    const book = readFrontmatter(fileText);

    if (book.cover) {
        alreadyHad++;
        continue;
    }

    const coverId = await findCoverId(book);
    if (!coverId) {
        missing.push(`${book.title} — ${book.author}`);
        continue;
    }

    const slug = name.replace(/\.md$/, '');
    const imagePath = `${coversDir}/${slug}.jpg`;

    if (!shouldWrite) {
        console.log(`${name}  ->  ${coverUrl(coverId)}`);
        added++;
        continue;
    }

    // Skip the download if the image is already there (e.g. a run that stopped halfway).
    if (!existsSync(imagePath) && !(await downloadFile(coverUrl(coverId), imagePath))) {
        missing.push(`${book.title} — ${book.author} (download failed)`);
        continue;
    }
    writeFileSync(path, addCover(fileText, `/covers/${slug}.jpg`));
    added++;
    console.log(`  ${name}`);
}

console.log(`\n${shouldWrite ? 'Added' : 'Would add'} ${added} covers; ${alreadyHad} already had one; ${missing.length} not found.`);
if (missing.length) {
    console.log('\nNo cover for:\n  ' + missing.join('\n  '));
}
if (!shouldWrite) {
    console.log('\nDry run only. Add --write to download covers and update the files.');
}
