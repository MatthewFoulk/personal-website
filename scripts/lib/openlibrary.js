// Shared Open Library helpers, used by add-summaries.js and add-covers.js.
// Every JSON response is cached on disk, so re-runs (and the other script) don't hit the API again.

import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';

const cacheDir = 'data/cache/openlibrary'; // data/ is git-ignored
const userAgent = 'personal-website-book-scripts/1.0';

// A Promise is "a value that will exist later". `await` pauses until it's ready.
// This one just resolves after `ms` milliseconds — a polite pause between requests.
export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Fetch a URL and return its JSON, with a cache on disk so re-runs don't hit the API again.
// `async` marks a function that uses `await` inside; calling it returns a Promise.
export async function getJson(url) {
    mkdirSync(cacheDir, { recursive: true });
    // Turn the URL into a safe, fixed-length file name (a "hash").
    const cachePath = `${cacheDir}/${createHash('sha1').update(url).digest('hex')}.json`;
    if (existsSync(cachePath)) {
        return JSON.parse(readFileSync(cachePath, 'utf-8'));
    }

    await sleep(1000); // ~1 request per second: Open Library is free, so don't hammer it
    const response = await fetch(url, { headers: { 'User-Agent': userAgent } });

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

// Download a file (e.g. a cover image) to `destPath`. Returns true if it worked.
export async function downloadFile(url, destPath) {
    await sleep(1000);
    const response = await fetch(url, { headers: { 'User-Agent': userAgent } });
    if (!response.ok) {
        console.warn(`  ${response.status} from ${url}`);
        return false;
    }
    // Images are binary, not text: read the body as raw bytes and write them as-is.
    const bytes = Buffer.from(await response.arrayBuffer());
    writeFileSync(destPath, bytes);
    return true;
}

// An "edition" is one printing (has the ISBN). A "work" is the book itself, shared by all editions.
export async function getEdition(isbn) {
    return getJson(`https://openlibrary.org/isbn/${isbn}.json`);
}

export async function getWork(workKey) {
    if (!workKey) return null;
    return getJson(`https://openlibrary.org${workKey}.json`); // workKey looks like "/works/OL31088394W"
}

// For books with no ISBN (or nothing useful on that edition): search by title + author.
// Long Goodreads titles ("Sapiens: A Brief History of Humankind") often find nothing,
// so if the full title fails, retry with just the part before the colon ("Sapiens").
export async function searchWorkKey(title, author) {
    const found = await searchOnce(title, author);
    const shortTitle = title.split(':')[0].trim();
    if (found || shortTitle === title) return found;
    return searchOnce(shortTitle, author);
}

async function searchOnce(title, author) {
    const params = new URLSearchParams({ title, author, limit: '1', fields: 'key' });
    const results = await getJson(`https://openlibrary.org/search.json?${params}`);
    return results?.docs?.[0]?.key ?? null;
}

// Open Library stores a description either as plain text or as { type, value }.
export function descriptionOf(work) {
    const description = work?.description; // ?. = "if work exists, get .description, else undefined"
    if (typeof description === 'string') return description;
    return description?.value ?? null;     // ?? = "use the right side if the left is null/undefined"
}

// Records list cover image ids in `covers`. Open Library sometimes puts -1 there for "none".
export function coverIdOf(record) {
    return record?.covers?.find((id) => id > 0) ?? null;
}
