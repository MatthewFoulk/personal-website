import { readFileSync } from 'node:fs';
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
        review: row["My Review"]
    }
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

console.log(toMarkdown(toBook(readBooks[0])));