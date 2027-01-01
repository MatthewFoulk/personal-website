// Makes a game file (src/content/games/<slug>.md) for every board game in a BoardGameGeek collection export.
//
//   node scripts/import-bgg.js            dry run: shows what it would do
//   node scripts/import-bgg.js --write    write the files
//
// The export: BoardGameGeek › your collection › "Download" (CSV), saved as data/bgg/collection.csv (git-ignored).
// One row per game, with my rating, whether I own it, and BGG's details: year, player count, best player
// counts, play time, weight (complexity, 1–5) and the BGG average rating.
//
// My BGG rating is out of 10; the site uses 5 stars (like books and movies), so it's halved: 7 → 3.5★.
// A 0 on BGG means not rated.
//
// Not in the export, so not here yet: plays (each play's date and player count: BGG's plays feed, once the
// BGG app key arrives), box art and the game's description (also the BGG API).
//
// Re-running (after a new export): new games get new files. For games that already have a file, only what
// BGG owns is updated (my rating, owned, and BGG's details); anything else edited by hand is left alone,
// and so is the body of the file (my own notes on the game).

import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { parse } from 'csv-parse/sync';
import { setField } from './lib/frontmatter.js';

const exportPath = 'data/bgg/collection.csv';
const gamesDir = 'src/content/games';
const shouldWrite = process.argv.includes('--write');

if (!existsSync(exportPath)) {
    console.error(`No ${exportPath}: download your collection from BoardGameGeek (CSV) and save it there.`);
    process.exit(1);
}
const rows = parse(readFileSync(exportPath, 'utf-8'), { columns: true, bom: true });

// --- Reading a row ---

const number = (text) => (text === '' || text === undefined ? undefined : Number(text));
const positive = (text) => (number(text) > 0 ? number(text) : undefined); // 0 means "not given" in the export
const list = (text) => (text ? text.split(',').map(Number).filter((n) => n > 0) : []); // "4,5" → [4, 5]
const round = (n, places) => (n === undefined ? undefined : Math.round(n * 10 ** places) / 10 ** places);

function gameOf(row) {
    const mine = positive(row.rating); // 1–10
    return {
        title: row.objectname,
        // What BGG owns (updated on every run):
        fields: {
            bggId: Number(row.objectid),
            published: positive(row.yearpublished),
            rating: mine ? Math.round(mine) / 2 : undefined, // half stars: 7 → 3.5
            owned: row.own === '1' ? true : undefined,
            weight: round(positive(row.avgweight), 2), // 1 (light) to 5 (heavy)
            minPlayers: positive(row.minplayers),
            maxPlayers: positive(row.maxplayers),
            bestPlayers: list(row.bggbestplayers),
            minTime: positive(row.minplaytime),
            maxTime: positive(row.maxplaytime) ?? positive(row.playingtime),
            publicRating: round(positive(row.average), 2), // the BGG average, out of 10
        },
    };
}

// --- Writing the files ---

function slugify(title) {
    return title
        .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/['’]/g, '')
        .replace(/&/g, ' and ')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');
}

// Set every BGG field in a file's text: a value replaces the line, undefined (or an empty list) removes it.
function withBggFields(fileText, fields) {
    let text = fileText;
    for (const [key, value] of Object.entries(fields)) {
        const empty = value === undefined || (Array.isArray(value) && value.length === 0);
        text = setField(text, key, empty ? null : value);
    }
    return text;
}

if (shouldWrite) mkdirSync(gamesDir, { recursive: true });
const counts = { new: 0, updated: 0, unchanged: 0 };
const usedSlugs = new Set();
for (const row of rows) {
    if (row.objecttype !== 'thing') continue;
    const game = gameOf(row);
    let slug = slugify(game.title);
    if (usedSlugs.has(slug)) slug = `${slug}-${game.fields.bggId}`;
    usedSlugs.add(slug);
    const path = `${gamesDir}/${slug}.md`;
    const f = game.fields;
    const about = `${f.rating ? `${f.rating}★` : 'not rated'}${f.owned ? ', owned' : ''}, ${f.minPlayers}–${f.maxPlayers} players, weight ${f.weight ?? '?'}`;

    if (existsSync(path)) {
        const before = readFileSync(path, 'utf-8');
        const after = withBggFields(before, f);
        if (after === before) {
            counts.unchanged++;
            continue;
        }
        if (shouldWrite) writeFileSync(path, after);
        counts.updated++;
        console.log(`${game.title}: updated (${about})`);
        continue;
    }
    // A new file: the title first, then the BGG fields, and an empty body for my own notes.
    const text = withBggFields(`---\ntitle: ${JSON.stringify(game.title)}\n---\n`, f);
    if (shouldWrite) writeFileSync(path, text);
    counts.new++;
    console.log(`${game.title}: new (${about})`);
}

console.log(`\n${shouldWrite ? 'Done' : 'Would do'}: ${counts.new} new, ${counts.updated} updated, ${counts.unchanged} unchanged.`);
if (!shouldWrite) console.log('Dry run only. Add --write to write the files.');
