// Picks a spine color for each book from its cover (its most common colorful color),
// and adds `spineColor: "#rrggbb"` to the book's frontmatter.
// Fills in blanks only: books that already have a spineColor are skipped, so a color
// changed by hand is never overwritten. Books with no cover get a color at render time instead.
//
//   node scripts/add-spine-colors.js              dry run
//   node scripts/add-spine-colors.js --write      update the book files
//
// No network: it only reads the images already in public/covers/.

import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import sharp from 'sharp';
import { readFrontmatter, addField } from './lib/frontmatter.js';

const booksDir = 'src/content/books';
const shouldWrite = process.argv.includes('--write');

// { r: 56, g: 40, b: 40 } -> "#382828". padStart keeps single digits two characters wide ("8" -> "08").
const toHex = ({ r, g, b }) => '#' + [r, g, b].map((n) => Math.round(n).toString(16).padStart(2, '0')).join('');

// Saturation (how colorful, 0–1) and lightness (0 = black, 1 = white) of a color — the "S" and "L" of HSL.
function saturationAndLightness({ r, g, b }) {
    const max = Math.max(r, g, b) / 255;
    const min = Math.min(r, g, b) / 255;
    const lightness = (max + min) / 2;
    const saturation = max === min ? 0 : (max - min) / (1 - Math.abs(2 * lightness - 1));
    return { saturation, lightness };
}

// The plain "most common color" is often black or white (dark covers, white backgrounds),
// which makes a dull shelf. So: shrink the cover to 32×32, group similar colors into buckets,
// and pick the biggest *colorful* bucket if it covers at least 5% of the cover (enough color to matter; mostly black-or-white covers stay that way).
// Otherwise fall back to the biggest bucket overall (some covers really are black and white).
async function pickSpineColor(imagePath) {
    const { data } = await sharp(imagePath)
        .resize(32, 32, { fit: 'fill' })
        .removeAlpha()
        .raw() // raw pixels: a flat list of bytes, r g b r g b ...
        .toBuffer({ resolveWithObject: true });

    const buckets = new Map();
    for (let i = 0; i < data.length; i += 3) {
        const [r, g, b] = [data[i], data[i + 1], data[i + 2]];
        const key = `${r >> 5},${g >> 5},${b >> 5}`; // >> 5 = divide by 32: 8 levels per channel
        const bucket = buckets.get(key) ?? { r: 0, g: 0, b: 0, count: 0 };
        bucket.r += r; bucket.g += g; bucket.b += b; bucket.count++;
        buckets.set(key, bucket);
    }

    const pixelCount = data.length / 3;
    const colors = [...buckets.values()]
        .map(({ r, g, b, count }) => ({ r: r / count, g: g / count, b: b / count, count })) // average color per bucket
        .sort((a, b) => b.count - a.count); // biggest first

    const colorful = colors.find((c) => {
        const { saturation, lightness } = saturationAndLightness(c);
        return saturation > 0.25 && lightness > 0.18 && lightness < 0.82;
    });
    return colorful && colorful.count >= pixelCount * 0.05 ? colorful : colors[0];
}

let added = 0;
let alreadyHad = 0;
let noCover = 0;

for (const name of readdirSync(booksDir).filter((n) => n.endsWith('.md'))) {
    const path = `${booksDir}/${name}`;
    const fileText = readFileSync(path, 'utf-8');
    const book = readFrontmatter(fileText);

    if (book.spineColor) { alreadyHad++; continue; }
    if (!book.cover) { noCover++; continue; }

    // book.cover is a site path like "/covers/x.jpg"; on disk that's public/covers/x.jpg.
    const color = toHex(await pickSpineColor(`public${book.cover}`));

    added++;
    if (shouldWrite) {
        writeFileSync(path, addField(fileText, 'spineColor', color));
    } else {
        console.log(`${color}  ${name}`);
    }
}

console.log(`\n${shouldWrite ? 'Added' : 'Would add'} ${added} spine colors; ${alreadyHad} already had one; ${noCover} have no cover.`);
if (!shouldWrite) console.log('Dry run only. Add --write to update the files.');
