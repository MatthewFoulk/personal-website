// Adds a back-cover summary to each book file, looked up on Open Library.
// Fills in blanks only: books that already have a summary are skipped, and nothing else in the file changes.
//
//   node scripts/add-summaries.js                     dry run, all books
//   node scripts/add-summaries.js --limit 5           dry run, first 5 books (good for testing)
//   node scripts/add-summaries.js --write             write summaries into the files

import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { parse as parseYaml } from 'yaml';
import { getEdition, getWork, searchWorkKey, descriptionOf } from './lib/openlibrary.js';

const booksDir = 'src/content/books';
const shouldWrite = process.argv.includes('--write');
const limitIndex = process.argv.indexOf('--limit');
const limit = limitIndex === -1 ? Infinity : Number(process.argv[limitIndex + 1]);

// =====================================================================
// Finding a summary (the network code lives in lib/openlibrary.js)
// =====================================================================

// ISBN -> edition -> work -> description. If that finds nothing, search by title + author.
// (Descriptions live on the "work", which is shared by all editions.)
async function findSummary(book) {
    if (book.isbn) {
        const edition = await getEdition(book.isbn);
        const found = descriptionOf(await getWork(edition?.works?.[0]?.key));
        if (found) return found;
    }
    const workKey = await searchWorkKey(book.title, book.author);
    return descriptionOf(await getWork(workKey));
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
// The closing `---` must be on its own line, so dashes inside a value don't count as the end.
function addSummary(fileText, summary) {
    return fileText.replace(
        /^(---\r?\n[\s\S]*?\r?\n)---/,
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
