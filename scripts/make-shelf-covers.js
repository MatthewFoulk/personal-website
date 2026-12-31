// Makes a small copy of every cover, for the books on the 3D shelf: public/covers/x.jpg -> public/covers/small/x.jpg.
// On the shelf a cover is only ever seen at a sharp angle, so 160px tall is plenty, and it keeps the graphics
// memory small: all ~226 full-size covers would take ~180 MB of it (too much for phones); the small ones ~20 MB.
// The full-size cover is still used when a book is opened.
//
//   node scripts/make-shelf-covers.js      (re-run after adding or changing a cover)
//
// Skips covers whose small copy is already newer than the cover, so re-running is quick.
import { readdirSync, mkdirSync, statSync, existsSync } from 'node:fs';
import sharp from 'sharp';

const SOURCE = 'public/covers';
const TARGET = 'public/covers/small';
const HEIGHT = 160;

mkdirSync(TARGET, { recursive: true });
let made = 0;
let upToDate = 0;
for (const file of readdirSync(SOURCE)) {
    if (!file.endsWith('.jpg')) continue; // (skips the small/ folder itself)
    const from = `${SOURCE}/${file}`;
    const to = `${TARGET}/${file}`;
    if (existsSync(to) && statSync(to).mtimeMs >= statSync(from).mtimeMs) {
        upToDate++;
        continue;
    }
    await sharp(from).resize({ height: HEIGHT }).jpeg({ quality: 75 }).toFile(to);
    made++;
}
console.log(`Made ${made} small covers; ${upToDate} were already up to date.`);
