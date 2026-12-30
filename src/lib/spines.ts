// Spine size and color rules, shared by the flat test page (/lab/spines) and the 3D shelf (/shelves/books).

// A stable number from a string: the same title always gives the same number.
// Used so heights (and colors for books with no cover) don't change on every build.
export function hashOf(text: string) {
	let hash = 0;
	for (const char of text) hash = (hash * 31 + char.charCodeAt(0)) >>> 0; // >>> 0 keeps it a positive whole number
	return hash;
}

// Pick dark or light text, whichever is readable on the spine color.
export function textColorOn(hex: string) {
	const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
	const brightness = (0.299 * r + 0.587 * g + 0.114 * b) / 255; // how bright it looks to the eye
	return brightness > 0.6 ? '#1d1a16' : '#f4efe4';
}

// Books with no cover get a muted color chosen from the title.
export function fallbackColor(title: string) {
	const hue = hashOf(title) % 360;
	return `hsl(${hue} 35% 32%)`;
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
		textColor: book.spineColor ? textColorOn(book.spineColor) : '#f4efe4',
	};
}
