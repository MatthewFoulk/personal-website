// The orders the bookshelf (3D shelf and list view) can be sorted in.
// Used twice: at build time, for the order the page starts in, and in the browser, when the sort changes.
// Works on anything with these fields (the page's ShelfBook objects have them all).
type Sortable = {
	title: string;
	author: string;
	series?: string;
	seriesNumber?: number;
	finished?: string; // "2026-10-26": dates written this way sort correctly as plain text
};

export type SortMode = 'read' | 'author';

export const SORT_MODES: { value: SortMode; label: string }[] = [
	{ value: 'read', label: 'Date read' },
	{ value: 'author', label: 'Author' },
];

// "Brandon Sanderson" -> "Sanderson". A trailing "Jr." or "III" is skipped ("Bill Martin Jr." -> "Martin").
export function lastName(author: string): string {
	const words = author.trim().split(/\s+/);
	while (words.length > 1 && /^(jr|sr|ii|iii|iv)\.?$/i.test(words.at(-1)!)) words.pop();
	return words.at(-1)!;
}

// Keep each series together: walk the books in order, and the first time a series comes up,
// place all of its books right there, in series order (#1, #2, #3…).
function keepSeriesTogether<T extends Sortable>(books: T[]): T[] {
	const result: T[] = [];
	const seriesDone = new Set<string>();
	for (const book of books) {
		const series = book.series;
		if (!series) {
			result.push(book);
		} else if (!seriesDone.has(series)) {
			seriesDone.add(series);
			const wholeSeries = books
				.filter((b) => b.series === series)
				.sort((a, b) => (a.seriesNumber ?? 0) - (b.seriesNumber ?? 0));
			result.push(...wholeSeries);
		}
	}
	return result;
}

// Newest finished first; books without a date go last (in the order they came in).
const newestFirst = (a: Sortable, b: Sortable) => (b.finished ?? '').localeCompare(a.finished ?? '');
// Oldest finished first; again, books without a date go last.
const oldestFirst = (a: Sortable, b: Sortable) =>
	a.finished && b.finished ? a.finished.localeCompare(b.finished) : Number(!a.finished) - Number(!b.finished);

export function sortBooks<T extends Sortable>(books: T[], mode: SortMode): T[] {
	const sorted = [...books]; // a copy: sort() changes the array it's called on
	if (mode === 'author') {
		// By last name, then the full name (two Browns stay apart), then the order I read them in
		// (oldest first, so an author's books read like a timeline).
		sorted.sort(
			(a, b) =>
				lastName(a.author).localeCompare(lastName(b.author)) ||
				a.author.localeCompare(b.author) ||
				oldestFirst(a, b),
		);
	} else {
		sorted.sort(newestFirst);
	}
	return keepSeriesTogether(sorted);
}
