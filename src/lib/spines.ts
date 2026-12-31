// Spine size and color rules for the 3D shelf (/shelves/books).

// A stable number from a string: the same title always gives the same number.
// Used so heights (and colors for books with no cover) don't change on every build.
export function hashOf(text: string) {
	let hash = 0;
	for (const char of text) hash = (hash * 31 + char.charCodeAt(0)) >>> 0; // >>> 0 keeps it a positive whole number
	return hash;
}

const DARK_TEXT = '#1d1a16';
const LIGHT_TEXT = '#f4efe4';

// How bright a color is to the eye, from 0 (black) to 1 (white): the "relative luminance" used by the
// web's accessibility guidelines. Screen values aren't proportional to light, so each one is converted first.
function luminance(hex: string) {
	const [r, g, b] = [1, 3, 5]
		.map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
		.map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
	return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

// How far apart two colors are in brightness: 1:1 (the same) up to 21:1 (black on white).
function contrast(a: string, b: string) {
	const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
	return (light + 0.05) / (dark + 0.05);
}

// Pick dark or light text, whichever stands out more from the spine color.
// (Mid-bright colors like orange or gold read better with dark text than white, though they look "strong".)
export function textColorOn(hex: string) {
	return contrast(hex, DARK_TEXT) >= contrast(hex, LIGHT_TEXT) ? DARK_TEXT : LIGHT_TEXT;
}

// Books with no cover get a muted color chosen from the title.
export function fallbackColor(title: string) {
	const hue = hashOf(title) % 360;
	// The old comma style on purpose: Three.js only understands hsl(h, s%, l%). Given the newer
	// "hsl(h s% l%)" it gives up and uses white, so the book's covers came out white while its spine
	// (drawn on a canvas, which understands both) was colored.
	return `hsl(${hue}, 35%, 32%)`;
}

// Spine size in pixels (the 3D shelf divides by 100 to get scene units).
// Height comes from the series name when there is one, so every book in a series is the same height
// (like a matching set); otherwise from the title.
export function spineSize(title: string, pages?: number, series?: string) {
	return {
		width: Math.min(80, Math.max(18, 14 + (pages ?? 300) * 0.05)), // 21 pages -> 18px, 640 -> 46px, 1344 -> 80px
		height: 200 + (hashOf(series ?? title) % 56), // 200–255px
	};
}

// Everything needed to draw one spine.
export function spineStyle(book: { title: string; series?: string; pages?: number; spineColor?: string }) {
	return {
		...spineSize(book.title, book.pages, book.series),
		color: book.spineColor ?? fallbackColor(book.title),
		textColor: book.spineColor ? textColorOn(book.spineColor) : LIGHT_TEXT, // the fallback colors are all dark
	};
}
