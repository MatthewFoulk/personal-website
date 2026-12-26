// Adds a back-cover summary to each book file, looked up on Open Library.
// Fills in blanks only: books that already have a summary are skipped, and nothing else in the file changes.
//
//   node scripts/add-summaries.js                     dry run, all books
//   node scripts/add-summaries.js --limit 5           dry run, first 5 books (good for testing)
//   node scripts/add-summaries.js --write             write summaries into the files

import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { parse as parseYaml } from 'yaml';

const booksDir = 'src/content/books';
const cacheDir = 'data/cache/openlibrary'; // data/ is git-ignored
const shouldWrite = process.argv.includes('--write');
const limitIndex = process.argv.indexOf('--limit');
const limit = limitIndex === -1 ? Infinity : Number(process.argv[limitIndex + 1]);

// =====================================================================
// Network: talking to Open Library
// =====================================================================

// A Promise is "a value that will exist later". `await` pauses until it's ready.
// This one just resolves after `ms` milliseconds — a polite pause between requests.
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Fetch a URL and return its JSON, with a cache on disk so re-runs don't hit the API again.
// `async` marks a function that uses `await` inside; calling it returns a Promise.
async function getJson(url) {
    mkdirSync(cacheDir, { recursive: true });
    // Turn the URL into a safe, fixed-length file name (a "hash").
    const cachePath = `${cacheDir}/${createHash('sha1').update(url).digest('hex')}.json`;
    if (existsSync(cachePath)) {
        return JSON.parse(readFileSync(cachePath, 'utf-8'));
    }

    await sleep(1000); // ~1 request per second: Open Library is free, so don't hammer it
    const response = await fetch(url, {
        headers: { 'User-Agent': 'personal-website-book-summaries/1.0' },
    });

    // 404 = "no such book" — a real answer, so cache it as null.
    // Anything else that isn't OK (rate limit, server error) is temporary: don't cache, just give up for now.
    if (response.status === 404) {
        writeFileSync(cachePath, 'null');
        return null;
    }
    if (!response.ok) {
        console.warn(`  ${response.status} from ${url} — skipping for now`);
        return null;
    }

    const data = await response.json();
    writeFileSync(cachePath, JSON.stringify(data));
    return data;
}

// Open Library stores a description either as plain text or as { type, value }.
function descriptionOf(work) {
    const description = work?.description; // ?. = "if work exists, get .description, else undefined"
    if (typeof description === 'string') return description;
    return description?.value ?? null;     // ?? = "use the right side if the left is null/undefined"
}

// ISBN -> edition -> work -> description. (Descriptions live on the "work", shared by all editions.)
async function lookupByIsbn(isbn) {
    const edition = await getJson(`https://openlibrary.org/isbn/${isbn}.json`);
    const workKey = edition?.works?.[0]?.key; // e.g. "/works/OL31088394W"
    if (!workKey) return null;
    const work = await getJson(`https://openlibrary.org${workKey}.json`);
    return descriptionOf(work);
}

// Fallback for books with no ISBN (or no description on that edition): search by title + author.
async function lookupBySearch(title, author) {
    const params = new URLSearchParams({ title, author, limit: '1', fields: 'key' });
    const results = await getJson(`https://openlibrary.org/search.json?${params}`);
    const workKey = results?.docs?.[0]?.key;
    if (!workKey) return null;
    const work = await getJson(`https://openlibrary.org${workKey}.json`);
    return descriptionOf(work);
}

async function findSummary(book) {
    if (book.isbn) {
        const found = await lookupByIsbn(book.isbn);
        if (found) return found;
    }
    return lookupBySearch(book.title, book.author);
}

// =====================================================================
// File handling
// =====================================================================

// Return a book file's frontmatter (the YAML between the first two `---` lines) as an object.
function readFrontmatter(fileText) {
    const match = fileText.match(/^---\r?\n([\s\S]*?)\r?\n---/);
    return parseYaml(match[1]);
}

// Tidy a raw Open Library description into a plain blurb.
function cleanDescription(raw) {
    return raw
        .replace(/\r/g, '')                          // Windows line breaks -> plain \n
        .replace(/^-{3,}\s*$[\s\S]*/m, '')           // drop everything from a "---" divider line on ("Also contained in", "See also")
        .replace(/^\s*\[\d+\]: .*$/gm, '')           // drop "[1]: https://..." footnote lines (sometimes indented)
        .replace(/\(?\[source\](\[\d+\]|\([^)]*\))\)?/gi, '') // drop "([source][1])" / "([source](url))" credits
        .replace(/\\\[\d+\\\]/g, '')                 // drop Wikipedia-style citations like \[3\]
        .replace(/\[([^\]]*)\]\[\d+\]/g, '$1')       // [text][1] -> text
        .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')     // [text](url) -> text
        .replace(/\*+([^*\n]+)\*+/g, '$1')           // ***bold/italic*** -> plain
        .replace(/\n{3,}/g, '\n\n')                  // at most one blank line between paragraphs
        .trim();
}

// Return the file text with `summary` and `summarySource` added at the end of the frontmatter.
// JSON.stringify quotes and escapes the summary so it's valid YAML.
function addSummary(fileText, summary) {
    return fileText.replace(
        /(---[\s\S]*?)---/,
        `$1summary: ${JSON.stringify(summary)}\nsummarySource: "Open Library"\n---`,
    );
}

// =====================================================================
// Main loop
// =====================================================================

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

    if (book.summary) {
        alreadyHad++;
        continue;
    }

    const raw = await findSummary(book);
    const summary = raw && cleanDescription(raw);
    if (!summary) {
        missing.push(`${book.title} — ${book.author}`);
        continue;
    }

    added++;
    if (shouldWrite) {
        writeFileSync(path, addSummary(fileText, summary));
    } else {
        console.log(`${name}\n  ${summary.slice(0, 120).replace(/\n/g, ' ')}…\n`);
    }
}

console.log(`\n${shouldWrite ? 'Added' : 'Would add'} ${added} summaries; ${alreadyHad} already had one; ${missing.length} not found.`);
if (missing.length) {
    console.log('\nNo summary found for:\n  ' + missing.join('\n  '));
}
if (!shouldWrite) {
    console.log('\nDry run only. Add --write to update the files.');
}
