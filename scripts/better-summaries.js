// Replaces book summaries with the publisher's description, and fills in a few missing details.
//
//   node scripts/better-summaries.js                 dry run: shows what would change
//   node scripts/better-summaries.js --show          dry run, printing each new summary in full
//   node scripts/better-summaries.js --write         update the book files
//
// Summary, in this order:
//   1. Apple Books: the publisher's description (usually the back-cover blurb, sometimes longer)
//   2. Google Books: the same kind of description, for books Apple doesn't have
//   3. whatever is there already (from Open Library)
// The descriptions are cleaned up: HTML becomes plain paragraphs, and the marketing around the blurb is
// dropped: all-caps banners ("INSTANT #1 NEW YORK TIMES BESTSELLER"), review quotes ("“Gripping.” —People"),
// "Praise for…" sections, and bestseller/award lines at the start.
// The file records where it came from: `summarySource: "Apple Books"` (or "Google Books").
// A summary written by hand is protected by `summarySource: "manual"`: this script never touches those.
//
// Missing details, filled in from Google Books only when the field is empty (it never overwrites):
//   published  the year (Goodreads gives the original year; Google often gives a later edition's, so
//              it's only used when there's nothing at all)
//   isbn       used by the cover and summary lookups to find the exact book
//
// How a book is matched to Apple's and Google's results: see lib/bookstores.js. Apple's answers are
// already cached from better-covers.js, so this mostly asks Google, and only once per book.

import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { findApple, findGoogle } from './lib/bookstores.js';
import { readFrontmatter, setField } from './lib/frontmatter.js';

const booksDir = 'src/content/books';
const shouldWrite = process.argv.includes('--write');
const showAll = process.argv.includes('--show');
const MIN_LENGTH = 150; // shorter than this (after cleaning) isn't a real summary: keep looking

// --- Cleaning a description ---

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', mdash: '—', ndash: '–', hellip: '…', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“' };

// "&#xa0;" / "&#8217;" / "&amp;" -> the character itself.
const decodeEntities = (text) =>
    text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, code) => {
        if (code[0] === '#') return String.fromCodePoint(code[1].toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : Number(code.slice(1)));
        return ENTITIES[code.toLowerCase()] ?? whole;
    });

// Mostly capital letters: "THE EPIC SAGA THAT INSPIRED THE APPLE TV+ SERIES".
function isShouting(line) {
    const letters = line.replace(/[^\p{L}]/gu, '');
    if (letters.length < 4) return false;
    return letters.replace(/[^\p{Lu}]/gu, '').length / letters.length > 0.6;
}

// A review quote and its attribution: “Gripping.” —People   or a line that is only the attribution.
const isReviewQuote = (line) => /^[“"'‘].*[”"'’]\s*[—–-]+\s*\S/.test(line) || /^[—–]\s*\S/.test(line) || /^[“"].*[”"]$/.test(line);

// Where the blurb ends and the extras begin: praise sections, "Why read…", "Love X? Don't miss…",
// "Also by…". Everything from such a line on is dropped.
const ENDS_BLURB = /^((advance |early )?(praise|acclaim)\b|what (readers|critics|people) are saying|why (read|start)\b|also by\b|more (books )?(from|by)\b|look for\b|coming soon|(and )?don['’]t miss\b|(love|loved|enjoyed|fans of)\b.*[?!]|other\b.*\b(from|by)\b.*:$|other\b.*\bbooks?\b.*\b(by|from)\b)/i;

// About the edition rather than the book: "Available only on Apple Books, this enhanced edition…".
const ABOUT_EDITION = /apple books|\be-?books?\b|enhanced edition|digital edition|\bkindle (edition|version)|\baudiobook/i; // (not just "kindle": "kindled a fire")

// Extras that come with an edition: "exclusive sneak peek at…", "bonus material", "book trailer".
const EXTRAS = /sneak peek|bonus (material|content|chapter|story)|book trailer|extended scene|reading group guide/i;

// A dividing line: "-----", "* * *".
const isDivider = (line) => /^[-—_=*~•·\s]{3,}$/.test(line);

// A capitals banner at the start of a line, before the blurb or an attribution:
// "ONE OF THE BEST BOOKS OF THE YEAR—Entertainment Weekly" / "NATIONAL BESTSELLER • In April 1992…".
// Returns what's left of the line ('' if it was all banner).
function withoutBanner(line) {
    // Segments joined by " • ": drop leading ones that shout or sell.
    const parts = line.split(/\s+[•·|]\s+/);
    while (parts.length > 1 && (isShouting(parts[0]) || MARKETING.test(parts[0]))) parts.shift();
    let rest = parts.join(' • ');
    // 20+ characters with no lowercase letter, then a dash or colon and a short list of names: all banner.
    if (/^[^a-z]{20,}[—–:]/.test(rest) && rest.length < 250) return '';
    return rest;
}

// Bestseller / award / adaptation lines.
const MARKETING = /bestsell|best-sell|#1\b|\b(new york times|usa today|wall street journal|apple tv|netflix|hbo|amazon prime|major motion picture|book club|nominated|winner of|awards?|award-winning|instant|goodreads choice)\b|\bnow a .*\b(film|series|movie)\b|^the first (book|novel|installment) in\b/i;

function cleanDescription(html) {
    if (!html) return '';
    const text = decodeEntities(
        html
            .replace(/<\s*br\s*\/?>/gi, '\n') // each <br> starts a new line (two in a row: a new paragraph)
            .replace(/<\/?(p|div|li|ul|ol|h\d)\b[^>]*>/gi, '\n\n') // block tags end a paragraph
            .replace(/<[^>]+>/g, ''), // and <b>, <i>, … just go
    ).replace(/\u00a0/g, ' ');

    // Work line by line: the marketing is usually its own line.
    const lines = text.split('\n').map((line) => line.replace(/\s+/g, ' ').trim());
    const kept = [];
    let started = false; // reached the blurb itself (past the opening banners)
    for (let line of lines) {
        line = withoutBanner(line.replace(/^[★☆*✩]+\s*/, '')); // (review quotes often start with a star)
        if (!line || isDivider(line)) {
            kept.push('');
            continue;
        }
        if (ENDS_BLURB.test(line)) break;
        if (isShouting(line) || isReviewQuote(line) || ABOUT_EDITION.test(line)) continue;
        // A list of extras (no proper sentences in it); a story that only mentions a bonus stays.
        if (EXTRAS.test(line) && (line.match(/[.!?]\s+[A-Z]/g) ?? []).length < 2) continue;
        // Bestseller / award lines: dropped anywhere when short, and up to 300 characters before the blurb starts.
        if (MARKETING.test(line) && line.length < (started ? 100 : 300)) continue;
        // A selling sentence glued to the start of the blurb: "The third volume in the New York Times
        // best-selling Cradle series! Lindon has a year left…" -> "Lindon has a year left…".
        if (!started) {
            const first = line.match(/^.*?[.!?](\s+|$|(?=[A-Z][a-z]))/)?.[0] ?? ''; // (also "Collins.The …", a missing space)
            if (MARKETING.test(first) && first.length < 200) line = line.slice(first.length).trim();
            if (!line) continue;
        }
        started = true;
        kept.push(line);
    }
    // Blank lines separate paragraphs; lines within a paragraph stay as lines.
    return kept
        .join('\n')
        .split(/\n\s*\n/)
        .map((paragraph) => paragraph.trim())
        .filter(Boolean)
        .join('\n\n');
}

// =====================================================================
// Main loop
// =====================================================================

const files = readdirSync(booksDir).filter((name) => name.endsWith('.md'));
const counts = { 'Apple Books': 0, 'Google Books': 0, kept: 0, manual: 0, published: 0, isbn: 0 };
const noSummary = [];

for (const [i, name] of files.entries()) {
    const path = `${booksDir}/${name}`;
    let fileText = readFileSync(path, 'utf-8');
    const book = readFrontmatter(fileText);
    const progress = `[${i + 1}/${files.length}] ${book.title}:`;
    const changes = [];

    // Google is asked only when it's needed: no usable Apple description, or a missing detail.
    let google; // undefined = not asked yet
    const askGoogle = async () => {
        if (google === undefined) google = await findGoogle(book, (item) => item.volumeInfo.language === 'en' || !item.volumeInfo.language);
        return google;
    };

    // Summary
    if (book.summarySource === 'manual') {
        counts.manual++;
    } else {
        let source = 'Apple Books';
        let summary = cleanDescription((await findApple(book, (r) => r.description))?.description);
        if (summary.length < MIN_LENGTH) {
            source = 'Google Books';
            summary = cleanDescription((await askGoogle())?.volumeInfo.description);
        }
        if (summary.length >= MIN_LENGTH) {
            fileText = setField(fileText, 'summary', summary);
            fileText = setField(fileText, 'summarySource', source);
            counts[source]++;
            changes.push(`summary from ${source}`);
            if (showAll) console.log(`\n=== ${book.title} (${source})\n${summary}\n`);
        } else {
            counts.kept++;
            if (!book.summary) noSummary.push(`${book.title} (${book.author})`);
        }
    }

    // Missing details
    if (!book.published || !book.isbn) {
        const info = (await askGoogle())?.volumeInfo;
        const year = Number(info?.publishedDate?.slice(0, 4));
        if (!book.published && year) {
            fileText = setField(fileText, 'published', year);
            counts.published++;
            changes.push(`published ${year}`);
        }
        const ids = info?.industryIdentifiers ?? [];
        const isbn = (ids.find((id) => id.type === 'ISBN_13') ?? ids.find((id) => id.type === 'ISBN_10'))?.identifier;
        if (!book.isbn && isbn) {
            fileText = setField(fileText, 'isbn', isbn);
            counts.isbn++;
            changes.push(`isbn ${isbn}`);
        }
    }

    if (shouldWrite && changes.length) writeFileSync(path, fileText);
    console.log(`${progress} ${changes.length ? changes.join(', ') : 'no change'}`);
}

console.log(
    `\n${shouldWrite ? 'Updated' : 'Would update'}: summaries ${counts['Apple Books']} from Apple Books, ${counts['Google Books']} from Google Books;` +
        ` ${counts.kept} kept as they were, ${counts.manual} manual (never touched).` +
        ` Filled in: ${counts.published} published years, ${counts.isbn} ISBNs.`,
);
if (noSummary.length) console.log('\nStill no summary:\n  ' + noSummary.join('\n  '));
if (!shouldWrite) console.log('\nDry run only. Add --write to update the files.');
