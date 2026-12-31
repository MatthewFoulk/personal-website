// Sorting and filtering the bookshelf (3D shelf and list view).
// Used twice: at build time, for the order the page starts in (and the filter menus' choices), and in the
// browser, whenever the sort or a filter changes.
// Works on anything with these fields (the page's ShelfBook objects have them all).
type Sortable = {
	title: string;
	author: string;
	series?: string;
	seriesNumber?: number;
	finished?: string; // "2026-10-26": dates written this way sort correctly as plain text
	rating?: number;
	pages?: number;
	published?: number; // the year
};

export type SortMode = 'random' | 'read' | 'author' | 'title' | 'pages' | 'published';

// The first one is the default.
export const SORT_MODES: { value: SortMode; label: string }[] = [
	{ value: 'random', label: 'Random' },
	{ value: 'read', label: 'Date read' },
	{ value: 'author', label: 'Author' },
	{ value: 'title', label: 'Title' },
	{ value: 'pages', label: 'Page count' },
	{ value: 'published', label: 'Date published' },
];

// "Brandon Sanderson" -> "Sanderson". A trailing "Jr." or "III" is skipped ("Bill Martin Jr." -> "Martin").
export function lastName(author: string): string {
	const words = author.trim().split(/\s+/);
	while (words.length > 1 && /^(jr|sr|ii|iii|iv)\.?$/i.test(words.at(-1)!)) words.pop();
	return words.at(-1)!;
}

// The title as a library files it: "The Way of Kings" under W, "A Game of Thrones" under G.
function filingTitle(title: string): string {
	return title.replace(/^(the|a|an)\s+/i, '');
}

// Random order: every book gets a random number the first time it's sorted, and books are sorted by it.
// The numbers stay the same until reshuffle() is called, so filtering keeps the same random order
// (only the books that match stay, still in that order) instead of scrambling everything again.
// Each page load starts fresh, so the shelf is in a new order every visit.
const randomRank = new Map<string, number>();
const rankOf = (book: Sortable) => {
	const key = `${book.title}|${book.author}`;
	if (!randomRank.has(key)) randomRank.set(key, Math.random());
	return randomRank.get(key)!;
};
export function reshuffle() {
	randomRank.clear();
}

// Newest finished first; books without a date go last (in the order they came in).
const newestFirst = (a: Sortable, b: Sortable) => (b.finished ?? '').localeCompare(a.finished ?? '');
// Oldest finished first; again, books without a date go last.
const oldestFirst = (a: Sortable, b: Sortable) =>
	a.finished && b.finished ? a.finished.localeCompare(b.finished) : Number(!a.finished) - Number(!b.finished);

export function sortBooks<T extends Sortable>(books: T[], mode: SortMode): T[] {
	const sorted = [...books]; // a copy: sort() changes the array it's called on
	if (mode === 'random') return sorted.sort((a, b) => rankOf(a) - rankOf(b));
	if (mode === 'title') {
		// A–Z. { numeric: true } puts "Book 2" before "Book 10".
		return sorted.sort((a, b) => filingTitle(a.title).localeCompare(filingTitle(b.title), undefined, { numeric: true }));
	}
	if (mode === 'pages') {
		// Longest first; books without a page count go last.
		return sorted.sort((a, b) => (b.pages ?? -1) - (a.pages ?? -1));
	}
	if (mode === 'published') {
		// Newest first (like Date read); books without a year go last. Same year: newest read first.
		return sorted.sort((a, b) => (b.published ?? -Infinity) - (a.published ?? -Infinity) || newestFirst(a, b));
	}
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
	return sorted;
}

// --- Filters. An empty value means "don't filter on this".
export type Filters = {
	search: string; // matched against the title, author and series
	year: string; // "2025", or "none" for books without a finish date
	decade: string; // published in: "1990" (the 1990s), or "old" (before 1900). See decadeOf().
	minRating: number; // the rating range, in whole stars: 1 to 5 means "any rating"
	maxRating: number;
};

export const NO_FILTERS: Filters = { search: '', year: '', decade: '', minRating: 1, maxRating: 5 };

// Which decade a book was published in, as the decade filter and the decades chart name it:
// 1994 -> "1990"; anything before 1900 is one group, "old" (only a few books, centuries apart).
export const OLD_BEFORE = 1900;
export function decadeOf(published?: number): string {
	if (published === undefined) return '';
	return published < OLD_BEFORE ? 'old' : String(Math.floor(published / 10) * 10);
}
// "1990" -> "1990s", "old" -> "Before 1900".
export const decadeName = (decade: string) => (decade === 'old' ? `Before ${OLD_BEFORE}` : `${decade}s`);

// True when the rating range is narrowed (anything other than the full 1★–5★).
export const ratingFiltered = (f: Filters) => f.minRating > 1 || f.maxRating < 5;

// Lowercase, without accents or curly quotes, so "ender's" finds "Ender’s Game" and "bronte" finds "Brontë".
function simplify(text: string): string {
	return text
		.normalize('NFD')
		.replace(/\p{M}/gu, '') // the accents, split off by normalize('NFD')
		.replace(/[‘’]/g, "'")
		.toLowerCase();
}

export function filterBooks<T extends Sortable>(books: T[], filters: Filters): T[] {
	const search = simplify(filters.search.trim());
	return books.filter((book) => {
		if (search && !simplify(`${book.title} ${book.author} ${book.series ?? ''}`).includes(search)) return false;
		if (filters.year === 'none' && book.finished) return false;
		if (filters.year && filters.year !== 'none' && !book.finished?.startsWith(filters.year)) return false;
		if (filters.decade && decadeOf(book.published) !== filters.decade) return false;
		// Rounded, like the Ratings card at the top of the page (a 4.5 counts as 5★), so their counts agree.
		// Unrated books only show while the range is the full 1★–5★.
		if (ratingFiltered(filters)) {
			const stars = Math.round(book.rating ?? 0);
			if (stars < filters.minRating || stars > filters.maxRating) return false;
		}
		return true;
	});
}

// The choices for the Year menu, from the books themselves: newest year first.
export function filterChoices<T extends Sortable>(books: T[]) {
	const years = [...new Set(books.flatMap((b) => (b.finished ? [b.finished.slice(0, 4)] : [])))].sort().reverse();
	const undated = books.some((b) => !b.finished);
	return { years, undated };
}
