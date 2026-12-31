// Shared Apple Books and Google Books helpers, used by better-covers.js and better-summaries.js.
//
// Both look a book up the same way: an ISBN lookup first, which is exact. Failing that, a title + author
// search, where a result only counts if its title starts with this book's title AND its author includes
// this book's author's last name, and it isn't a summary or study guide.
//
// Every answer is cached on disk (data/cache/covers, git-ignored), so the second script, or a re-run,
// reuses what the first one already asked instead of asking again.
//
// Google Books needs a free API key to work reliably (without one it usually answers "too many requests").
// It goes in a file called .env in the project folder (git-ignored, so it's never committed):
//   GOOGLE_BOOKS_API_KEY=your-key-here

import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';

const cacheDir = 'data/cache/covers'; // (named before it held more than cover lookups)
export const userAgent = 'personal-website-book-scripts/1.0';

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Read .env (if there is one) into process.env. Built into Node since version 21.
if (existsSync('.env')) process.loadEnvFile('.env');
const googleKey = process.env.GOOGLE_BOOKS_API_KEY;
if (!googleKey) console.log('(No GOOGLE_BOOKS_API_KEY in .env: Google Books will probably refuse most requests.)\n');

// Fetch JSON, cached on disk. `pause` is the wait before a real request: Apple allows about 20 a minute,
// so 3.1 seconds; Google is more relaxed. `secret` is added to the address only when actually sending
// it (the API key): never in the cache's file names, and never printed.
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

// --- Matching a result to the book ---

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

// --- Apple Books (iTunes Search API, no account needed) ---

// The first Apple result that is this book and passes `wanted` (e.g. "has artwork"), or null.
export async function findApple(book, wanted) {
    const ok = (r) => wanted(r) && matches(book, r.trackName, r.artistName);
    if (book.isbn) {
        const data = await getJson(`https://itunes.apple.com/lookup?isbn=${book.isbn}&country=us`, 3100);
        const result = data?.results?.find(ok);
        if (result) return result;
    }
    const term = encodeURIComponent(`${shortTitle(book.title)} ${book.author}`);
    const data = await getJson(`https://itunes.apple.com/search?term=${term}&media=ebook&entity=ebook&limit=10&country=us`, 3100);
    return data?.results?.find(ok) ?? null;
}

// --- Google Books ---

// The first Google result (a "volume") that is this book and passes `wanted`, or null.
export async function findGoogle(book, wanted) {
    const ok = (i) => i.volumeInfo && wanted(i) && matches(book, i.volumeInfo.title, (i.volumeInfo.authors ?? []).join(', '));
    const queries = [];
    if (book.isbn) queries.push(`isbn:${book.isbn}`);
    queries.push(`intitle:${shortTitle(book.title)} inauthor:${lastName(book.author)}`);
    for (const q of queries) {
        const data = await getJson(
            `https://www.googleapis.com/books/v1/volumes?q=${encodeURIComponent(q)}&maxResults=10&printType=books`,
            1000,
            googleKey ? `&key=${googleKey}` : '',
        );
        const item = data?.items?.find(ok);
        if (item) return item;
    }
    return null;
}
