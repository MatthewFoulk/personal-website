import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { parse } from 'csv-parse/sync';

const text = readFileSync('data/goodreads_library_export.csv', 'utf-8');
const rows = parse(text, { columns: true, bom: true });
const readBooks = rows.filter((row) => row['Exclusive Shelf'] === 'read');

function cleanIsbn(raw) {
    return raw.replace(/[="]/g,'') || null;
}

function cleanRating(raw){
    return Number(raw) || null;
}

function cleanDate(raw){
    return raw.replace(/\//g,'-') || null;
}

// Goodreads puts the series at the end of the title: "The Will of the Many (Hierarchy, #1)".
// Pattern pieces: (.*?) the title · \(  ([^()]+?)  the series name · ,?\s*#  · the number
// (whole, decimal like 2.5, or a range like 1-5) · \)$ at the very end.
// Titles that don't match (e.g. "The Sunlit Man (Cosmere)") are left untouched with no series.
function splitSeries(rawTitle) {
    const match = rawTitle.match(/^(.*?)\s*\(([^()]+?),?\s*#(\d+(?:\.\d+)?(?:-\d+)?)\)$/);
    if (!match) {
        return { title: rawTitle, series: null, seriesNumber: null };
    }
    const [, title, series, number] = match;
    // Always store a number (so 10 sorts after 2). For a range like "1-5" (an omnibus), keep the first number.
    const seriesNumber = Number(number.split('-')[0]);
    return { title, series, seriesNumber };
}

function toBook(row){
    const { title, series, seriesNumber } = splitSeries(row.Title);
    return {
        title,
        series,
        seriesNumber,
        author: row.Author.replace(/\s+/g, ' ').trim(), // Goodreads sometimes has double spaces ("John  Green")
        isbn: cleanIsbn(row.ISBN13) || cleanIsbn(row.ISBN),
        rating: cleanRating(row['My Rating']),
        finished: cleanDate(row['Date Read']),
        review: row["My Review"],
        goodreadsId: Number(row['Book Id']), // stable key, so a future script can match files to CSV rows
        pages: Number(row['Number of Pages']) || null,
        published: Number(row['Original Publication Year']) || null,
    }
}

// Turn a title into a file name / URL: "Ender's Game: Special Edition" -> "enders-game-special-edition"
function slugify(title) {
    return title
        .normalize('NFD').replace(/[\u0300-\u036f]/g, '') // split accents off letters, then drop them: é -> e
        .toLowerCase()
        .replace(/['’]/g, '')         // drop apostrophes so "Ender's" -> "enders", not "ender-s"
        .replace(/[^a-z0-9]+/g, '-')  // any run of other characters -> one dash
        .replace(/^-+|-+$/g, '');     // trim dashes from both ends
}

function cleanReview(raw) {
    // Goodreads stores line breaks as <br/> or <br /> tags; turn them into real newlines.
    return raw.replace(/<br\s*\/?>/g, '\n').trim();
}

function toMarkdown(book) {
    // Build the frontmatter one line per field. Fields that are null become null here
    // and get filtered out, so the file never contains "rating: null" (which would fail the schema).
    // JSON.stringify wraps text in double quotes and escapes anything tricky — valid YAML,
    // and it keeps titles with colons (e.g. "Dune: Messiah") from breaking the file.
    const frontmatter = [
        `title: ${JSON.stringify(book.title)}`,
        `author: ${JSON.stringify(book.author)}`,
        book.series && `series: ${JSON.stringify(book.series)}`,
        book.seriesNumber != null && `seriesNumber: ${JSON.stringify(book.seriesNumber)}`,
        book.isbn && `isbn: ${JSON.stringify(book.isbn)}`,
        book.rating && `rating: ${book.rating}`,
        book.finished && `finished: ${book.finished}`,
        book.pages && `pages: ${book.pages}`,
        book.published && `published: ${book.published}`,
        `goodreadsId: ${book.goodreadsId}`,
    ].filter(Boolean);

    // Only add a Review section if there's review text; otherwise the body stays empty.
    const review = cleanReview(book.review);
    const body = review ? `\n## Review\n\n${review}\n` : '';

    // No indentation inside the template string: whatever spaces are here end up in the file.
    return `---
${frontmatter.join('\n')}
---
${body}`;
}

// ---- Write the files ----
// Dry run by default: only prints what it would do. Add --write to actually create files:
//   node scripts/import-goodreads.js           (dry run)
//   node scripts/import-goodreads.js --write   (for real)
const shouldWrite = process.argv.includes('--write');
const outDir = 'src/content/books';

if (shouldWrite) {
    mkdirSync(outDir, { recursive: true }); // create the folder if it's missing
}

let written = 0;
let skipped = 0;
const usedSlugs = new Set();

for (const row of readBooks) {
    const book = toBook(row);
    // Use only the part before a colon, so subtitles don't make huge URLs:
    // "The Elephant Whisperer: Learning About Life..." -> "the-elephant-whisperer". The full title stays in the file.
    const slug = slugify(book.title.split(':')[0]);
    const path = `${outDir}/${slug}.md`;

    // Two books with the same title would get the same file name — warn instead of silently losing one.
    if (usedSlugs.has(slug)) {
        console.warn(`DUPLICATE name, not written: ${slug} (${book.title} by ${book.author})`);
        skipped++;
        continue;
    }
    usedSlugs.add(slug);

    // Never overwrite: if the file exists, it may have my hand edits.
    if (existsSync(path)) {
        skipped++;
        continue;
    }

    if (shouldWrite) {
        writeFileSync(path, toMarkdown(book));
    } else {
        console.log(`would write ${path}`);
    }
    written++;
}

console.log(`\n${shouldWrite ? 'Wrote' : 'Would write'} ${written} files, skipped ${skipped}.`);
if (!shouldWrite) {
    console.log('Dry run only. Add --write to create the files.');
}