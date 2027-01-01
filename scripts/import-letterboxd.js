// Makes a movie file (src/content/movies/<slug>.md) for every movie in a Letterboxd export, with the
// poster and details from TMDB.
//
//   node scripts/import-letterboxd.js            dry run: shows what it would do (asks TMDB, downloads nothing)
//   node scripts/import-letterboxd.js --write    write the files and download the posters
//
// The export: Letterboxd › Settings › Data › Export your data, unzipped into data/letterboxd/ (git-ignored).
// What comes from where:
//   watched.csv          every movie I've marked watched (the list of movies)
//   ratings.csv          my rating (half stars)
//   diary.csv            dated watches: each entry adds a date to `watched` (rewatches are just more entries)
//   reviews.csv          my review, written into the body of the file
//   likes/films.csv      the heart (optional: only if that folder is copied in)
//   profile.csv          my four favorite films
//   RSS feed             letterboxd.com/<username>/rss/: recent diary entries, each with the movie's TMDB id
// The "Date" column in watched.csv and ratings.csv is the day the movie was ADDED to Letterboxd, not watched,
// so it's ignored. Only the diary's "Watched Date" counts as a watch.
//
// TMDB (themoviedb.org, free API key in .env as TMDB_API_KEY): the poster, release year, director, runtime,
// genres, summary and public rating. The movie is found by its TMDB id from the RSS feed when there is one,
// otherwise by searching the title and year.
//
// TV: Letterboxd also lists some TV (miniseries, specials). Those are left out for now: a title with no
// matching movie on TMDB but a matching TV show is skipped and written to data/letterboxd-tv.txt, for a future
// TV shelf. Movies TMDB files under "TV Movie" are kept (they're movies), but flagged in the output.
//
// Re-running (after a new export): new movies get new files. For movies that already have a file, only what
// Letterboxd owns is updated (my rating, dates watched, like, favorite, and the review if the body is empty);
// anything else edited by hand is left alone.

import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { parse } from 'csv-parse/sync';
import sharp from 'sharp';
import { readFrontmatter, setField } from './lib/frontmatter.js';

const exportDir = 'data/letterboxd';
const moviesDir = 'src/content/movies';
const postersDir = 'public/posters';
const cacheDir = 'data/cache/tmdb';
const userAgent = 'personal-website-book-scripts/1.0';
const shouldWrite = process.argv.includes('--write');
sharp.cache(false); // Windows: don't keep files locked

if (existsSync('.env')) process.loadEnvFile('.env');
const tmdbKey = process.env.TMDB_API_KEY;
if (!tmdbKey) throw new Error('No TMDB_API_KEY in .env');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// --- Reading the export ---

const readCsv = (name) => {
    const path = `${exportDir}/${name}`;
    return existsSync(path) ? parse(readFileSync(path, 'utf-8'), { columns: true, bom: true }) : [];
};
// Diary entries have their own Letterboxd links, different from the movie's, so movies are matched by
// title + year instead.
const keyOf = (title, year) => `${title}|${year}`;

const movies = new Map(); // key -> what the export says about the movie
for (const row of readCsv('watched.csv')) {
    movies.set(keyOf(row.Name, row.Year), { title: row.Name, year: Number(row.Year), letterboxd: row['Letterboxd URI'], watched: new Set() });
}
const find = (row) => movies.get(keyOf(row.Name, row.Year));

for (const row of readCsv('ratings.csv')) {
    const movie = find(row);
    if (movie && row.Rating) movie.rating = Number(row.Rating);
}
for (const row of [...readCsv('diary.csv'), ...readCsv('reviews.csv')]) {
    const movie = find(row);
    if (!movie) continue;
    if (row['Watched Date']) movie.watched.add(row['Watched Date']);
    if (row.Review) movie.review = row.Review;
    if (!movie.rating && row.Rating) movie.rating = Number(row.Rating);
}
for (const row of readCsv('likes/films.csv')) {
    const movie = find(row);
    if (movie) movie.liked = true;
}
const profile = readCsv('profile.csv')[0];
const favorites = new Set((profile?.['Favorite Films'] ?? '').split(',').map((uri) => uri.trim()).filter(Boolean));
for (const movie of movies.values()) if (favorites.has(movie.letterboxd)) movie.favorite = true;

// --- The RSS feed: TMDB ids (and the like) for recent diary entries ---

const tag = (item, name) => item.match(new RegExp(`<${name}>([^<]*)</${name}>`))?.[1];
if (profile?.Username) {
    const response = await fetch(`https://letterboxd.com/${profile.Username}/rss/`, { headers: { 'User-Agent': userAgent } });
    const rss = response.ok ? await response.text() : '';
    for (const [item] of rss.matchAll(/<item>[\s\S]*?<\/item>/g)) {
        const movie = movies.get(keyOf(tag(item, 'letterboxd:filmTitle'), tag(item, 'letterboxd:filmYear')));
        if (!movie) continue;
        movie.tmdbId = Number(tag(item, 'tmdb:movieId')) || undefined;
        if (tag(item, 'letterboxd:memberLike') === 'Yes') movie.liked = true;
    }
}

// --- TMDB ---

// Cached on disk, like the book scripts. The key is added only when sending: never in the cache file names.
async function tmdb(path) {
    mkdirSync(cacheDir, { recursive: true });
    const url = `https://api.themoviedb.org/3${path}`;
    const cachePath = `${cacheDir}/${createHash('sha1').update(url).digest('hex')}.json`;
    if (existsSync(cachePath)) return JSON.parse(readFileSync(cachePath, 'utf-8'));
    await sleep(100);
    const response = await fetch(`${url}${url.includes('?') ? '&' : '?'}api_key=${tmdbKey}`);
    if (!response.ok) {
        console.warn(`  ${response.status} from TMDB for ${path}, skipping for now`);
        return null;
    }
    const data = await response.json();
    writeFileSync(cachePath, JSON.stringify(data));
    return data;
}

const normalize = (text) => String(text ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

// The TMDB id: from the RSS feed, or a search by title and year (a result counts if its title matches and
// it came out that year, give or take one: release dates differ by country).
// Returns { id, exact }: exact is false when only the year matched (worth a look in the dry run).
async function tmdbIdOf(movie) {
    if (movie.tmdbId) return { id: movie.tmdbId, exact: true };
    const data = await tmdb(`/search/movie?query=${encodeURIComponent(movie.title)}&year=${movie.year}`);
    const yearOf = (r) => Number(r.release_date?.slice(0, 4));
    const exact = data?.results?.find((r) => normalize(r.title) === normalize(movie.title) && Math.abs(yearOf(r) - movie.year) <= 1);
    if (exact) return { id: exact.id, exact: true };
    const close = data?.results?.find((r) => Math.abs(yearOf(r) - movie.year) <= 1);
    return { id: close?.id ?? null, exact: false };
}

// Is it a TV show? A TMDB TV show with the same name that started that year (give or take one).
async function tvShowOf(movie) {
    const data = await tmdb(`/search/tv?query=${encodeURIComponent(movie.title)}&first_air_date_year=${movie.year}`);
    const yearOf = (r) => Number(r.first_air_date?.slice(0, 4));
    return data?.results?.find((r) => normalize(r.name) === normalize(movie.title) && Math.abs(yearOf(r) - movie.year) <= 1) ?? null;
}

// Download the poster and save it as a JPG at most 750px tall.
async function savePoster(posterPath, destPath) {
    const response = await fetch(`https://image.tmdb.org/t/p/w780${posterPath}`, { headers: { 'User-Agent': userAgent } });
    if (!response.ok) return false;
    const bytes = Buffer.from(await response.arrayBuffer());
    await sharp(bytes).resize({ height: 750, withoutEnlargement: true }).jpeg({ quality: 82 }).toFile(destPath);
    return true;
}

// --- Writing the files ---

function slugify(title) {
    return title
        .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/['’]/g, '')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');
}

// The Letterboxd-owned fields, set (or removed) on a file's text.
function withLetterboxdFields(fileText, movie) {
    fileText = setField(fileText, 'watched', [...movie.watched].sort());
    fileText = setField(fileText, 'rating', movie.rating ?? null);
    fileText = setField(fileText, 'liked', movie.liked ? true : null);
    fileText = setField(fileText, 'favorite', movie.favorite ? true : null);
    // The review: only into an empty body (a review edited here isn't overwritten by Letterboxd's copy).
    const body = fileText.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '').trim();
    if (movie.review && !body) fileText = fileText.trimEnd() + `\n\n${movie.review.trim()}\n`;
    return fileText;
}

if (shouldWrite) {
    mkdirSync(moviesDir, { recursive: true });
    mkdirSync(postersDir, { recursive: true });
}
const usedSlugs = new Set();
const counts = { new: 0, updated: 0, unchanged: 0, notFound: 0, tv: 0 };
const tvShows = [];

for (const movie of [...movies.values()].sort((a, b) => a.title.localeCompare(b.title))) {
    // Two movies with the same title (a remake): the later one gets its year added, "dune-2021".
    let slug = slugify(movie.title);
    if (usedSlugs.has(slug)) slug = `${slug}-${movie.year}`;
    usedSlugs.add(slug);
    const path = `${moviesDir}/${slug}.md`;
    const dates = movie.watched.size ? [...movie.watched].sort().join(', ') : 'no date';
    const mine = `${movie.rating ?? '–'}★, watched ${dates}${movie.liked ? ', liked' : ''}${movie.favorite ? ', favorite' : ''}`;

    if (existsSync(path)) {
        const before = readFileSync(path, 'utf-8');
        const after = withLetterboxdFields(before, movie);
        if (after === before) {
            counts.unchanged++;
            continue;
        }
        if (shouldWrite) writeFileSync(path, after);
        counts.updated++;
        console.log(`${movie.title}: updated (${mine})`);
        continue;
    }

    const { id, exact } = await tmdbIdOf(movie);
    // No exact movie match, but an exact TV show: leave it out (see the top of the file).
    if (!exact && (await tvShowOf(movie))) {
        counts.tv++;
        tvShows.push(`${movie.title} (${movie.year})  ${movie.letterboxd}`);
        console.log(`${movie.title} (${movie.year}): TV SHOW, skipped`);
        continue;
    }
    const details = id ? await tmdb(`/movie/${id}?append_to_response=credits`) : null;
    if (!details) {
        counts.notFound++;
        console.log(`${movie.title} (${movie.year}): NOT FOUND on TMDB, skipped`);
        continue;
    }
    const director = details.credits?.crew?.filter((p) => p.job === 'Director').map((p) => p.name).join(' & ');
    const fields = {
        title: movie.title,
        released: Number(details.release_date?.slice(0, 4)) || movie.year,
        director: director || undefined,
        runtime: details.runtime || undefined,
        genres: (details.genres ?? []).map((g) => g.name),
        publicRating: details.vote_count ? Math.round(details.vote_average * 10) / 10 : undefined,
        summary: details.overview || undefined,
        poster: details.poster_path ? `/posters/${slug}.jpg` : undefined,
        tmdbId: details.id,
        letterboxd: movie.letterboxd,
    };
    let fileText = '---\n' + Object.entries(fields).filter(([, v]) => v !== undefined).map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join('\n') + '\n---\n';
    fileText = withLetterboxdFields(fileText, movie);

    if (shouldWrite) {
        if (details.poster_path && !(await savePoster(details.poster_path, `${postersDir}/${slug}.jpg`))) {
            fileText = setField(fileText, 'poster', null);
            console.warn(`  poster download failed for ${movie.title}`);
        }
        writeFileSync(path, fileText);
    }
    counts.new++;
    const flags = `${exact ? '' : ` [CHECK: matched TMDB "${details.title}"]`}${fields.genres.includes('TV Movie') ? ' [TV Movie]' : ''}`;
    console.log(`${movie.title} (${fields.released}, ${fields.director ?? 'director ?'}, ${fields.runtime ?? '?'} min, ${fields.genres.join('/')}, TMDB ${fields.publicRating ?? '–'}): new (${mine})${flags}`);
}

if (shouldWrite && tvShows.length) writeFileSync('data/letterboxd-tv.txt', tvShows.join('\n') + '\n');
console.log(
    `\n${shouldWrite ? 'Done' : 'Would do'}: ${counts.new} new, ${counts.updated} updated, ${counts.unchanged} unchanged, ${counts.tv} TV shows skipped, ${counts.notFound} not found on TMDB.`,
);
if (!shouldWrite) console.log('Dry run only. Add --write to write the files and download the posters.');
