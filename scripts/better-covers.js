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
// Google Books needs a free API key to work reliably (without one it usually answers "too many requests").
// Put it in a file called .env in the project folder (git-ignored, so it's never committed):
//   GOOGLE_BOOKS_API_KEY=your-key-here
//
// Avoiding wrong matches (there's no review step): an ISBN lookup first, which is exact. Failing that, a title
// + author search, where a result only counts if its title starts with this book's title AND its author
// includes this book's author's last name, and it isn't a summary or study guide.

import { readFileSync, writeFileSync, readdirSync, existsSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { parse as parseYaml } from 'yaml';
import sharp from 'sharp';

const booksDir = 'src/content/books';
const coversDir = 'public/covers';
const cacheDir = 'data/cache/covers'; // data/ is git-ignored
const userAgent = 'personal-website-book-scripts/1.0';
const shouldWrite = process.argv.includes('--write');
const limitIndex = process.argv.indexOf('--limit');
const limit = limitIndex === -1 ? Infinity : Number(process.argv[limitIndex + 1]);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Read .env (if there is one) into process.env. Built into Node since version 21.
if (existsSync('.env')) process.loadEnvFile('.env');
const googleKey = process.env.GOOGLE_BOOKS_API_KEY;
if (!googleKey) console.log('(No GOOGLE_BOOKS_API_KEY in .env: Google Books will probably refuse most requests.)\n');

// Fetch JSON, cached on disk (so a dry run and then --write only ask once). `pause` is the wait before
// a real request: Apple allows about 20 a minute, so 3.1 seconds; Google is more relaxed.
// `secret` is added to the address only when actually sending it (the API key): never in the cache's
// file names, and never printed.
async function getJson(url, pause, secret = '') {
    mkdirSync(cacheDir, { recursive: true });
    const cachePath = `${cacheDir}/${createHash('sha1').update(url).digest('hex')}.json`;
    if (existsSync(cachePath)) return JSON.parse(readFileSync(cachePath, 'utf-8'));
    await sleep(pause);
    const response = await fetch(url + secret, { headers: { 'User-Agent': userAgent } });
    if (!response.ok) {
        console.warn(`  ${response.status} from ${url}, skipping for now`);
        return null; // not cached: maybe a rate limit, so it's tried again next run
    }
    const data = await response.json();
    writeFileSync(cachePath, JSON.stringify(data));
    return data;
}

// --- Matching a search result to the book ---

// "Ender's Game (Ender's Saga, #1)" -> "enders game": lowercase, no accents, no punctuation.
const normalize = (text) =>
    String(text ?? '')
        .normalize('NFD')
        .replace(/\p{M}/gu, '')
        .toLowerCase()
        .replace(/['’]/g, '')
        .replace(/[^a-z0-9]+/g, ' ')
        .trim();

// The title without a subtitle or series: "The Way of Kings: Book One" -> "the way of kings".
const shortTitle = (title) => normalize(String(title).split(/[:(]/)[0]);

// "Martin Luther King Jr." -> "king".
function lastName(author) {
    const words = normalize(author).split(' ').filter((w) => !['jr', 'sr', 'ii', 'iii', 'iv'].includes(w));
    return words.at(-1) ?? '';
}

const NOT_THE_BOOK = /\b(summary|study guide|sparknotes|cliffsnotes|analysis|workbook|companion|boxed set|box set|collection)\b/;

function matches(book, title, authors) {
    const ours = shortTitle(book.title);
    const theirs = normalize(title);
    if (!ours || !theirs.startsWith(ours)) return false;
    if (NOT_THE_BOOK.test(theirs) && !NOT_THE_BOOK.test(normalize(book.title))) return false;
    return normalize(authors).includes(lastName(book.author));
}

// --- Apple Books ---

// Apple's artwork addresses end in e.g. ".../100x100bb.jpg"; asking for "600x900bb" gets the same picture,
// bigger (fitted inside 600 × 900, keeping its shape).
const appleArtwork = (result) => result?.artworkUrl100?.replace(/\/\d+x\d+bb\./, '/600x900bb.');

async function fromApple(book) {
    if (book.isbn) {
        const data = await getJson(`https://itunes.apple.com/lookup?isbn=${book.isbn}&country=us`, 3100);
        const result = data?.results?.find((r) => r.artworkUrl100 && matches(book, r.trackName, r.artistName));
        if (result) return appleArtwork(result);
    }
    const term = encodeURIComponent(`${shortTitle(book.title)} ${book.author}`);
    const data = await getJson(`https://itunes.apple.com/search?term=${term}&media=ebook&entity=ebook&limit=10&country=us`, 3100);
    const result = data?.results?.find((r) => r.artworkUrl100 && matches(book, r.trackName, r.artistName));
    return result ? appleArtwork(result) : null;
}

// --- Google Books ---

// The cover by volume id. fife=w600 asks for it 600px wide (Google's own thumbnails are tiny).
const googleArtwork = (item) => `https://books.google.com/books/content?id=${item.id}&printsec=frontcover&img=1&zoom=1&fife=w600`;

async function fromGoogle(book) {
    const queries = [];
    if (book.isbn) queries.push(`isbn:${book.isbn}`);
    queries.push(`intitle:${shortTitle(book.title)} inauthor:${lastName(book.author)}`);
    for (const q of queries) {
        const data = await getJson(
            `https://www.googleapis.com/books/v1/volumes?q=${encodeURIComponent(q)}&maxResults=10&printType=books`,
            1000,
            googleKey ? `&key=${googleKey}` : '',
        );
        const item = data?.items?.find(
            (i) => i.volumeInfo?.imageLinks && matches(book, i.volumeInfo.title, (i.volumeInfo.authors ?? []).join(', ')),
        );
        if (item) return googleArtwork(item);
    }
    return null;
}

// --- Saving a cover ---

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

function readFrontmatter(fileText) {
    return parseYaml(fileText.match(/^---\r?\n([\s\S]*?)\r?\n---/)[1]);
}

// Set (or replace) one `key: value` line in the frontmatter; `null` removes the line.
function setField(fileText, key, value) {
    const line = new RegExp(`^${key}:.*\\r?\\n`, 'm');
    const without = fileText.replace(line, '');
    if (value === null) return without;
    return without.replace(/^(---\r?\n[\s\S]*?\r?\n)---/, `$1${key}: ${JSON.stringify(value)}\n---`);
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
