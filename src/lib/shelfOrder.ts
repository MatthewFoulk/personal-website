// Sorting and filtering the shelves (the books' 3D shelf, the movies' wall, and both list views).
// Used twice: at build time, for the order the page starts in (and the filter menus' choices), and in the
// browser, whenever the sort or a filter changes.
// Works on anything with these fields. A movie fills them in too: its director is the "author", its
// latest watch is "finished", its release year is "published" and its runtime is "pages".
export type Sortable = {
	title: string;
	author: string;
	series?: string;
	seriesNumber?: number;
	finished?: string; // "2026-10-26": dates written this way sort correctly as plain text. The latest, for a rewatch.
	first?: string; // the first time (movies: the first of several watches)
	dates?: string[]; // every time (movies): the Year filter matches any of them
	rating?: number;
	pages?: number;
	published?: number; // the year
	genres?: string[]; // movies: every genre it has (the Genre filter matches any of them)
	tags?: string; // more words the search box matches (movies: the genres)
	favorite?: boolean; // movies: one of my favorites (the four on my Letterboxd profile, or hearted there)
	// Board games:
	plays?: number; // how many times I've played it
	weight?: number; // complexity, 1 (light) to 5 (heavy)
	time?: number; // play time in minutes (the longest, for a game like "30–60 min")
	minPlayers?: number;
	maxPlayers?: number;
	owned?: boolean; // I own a copy
};

// Books and movies share the sorts underneath; some have a second name, so a movie's address says
// ?sort=watched rather than ?sort=read.
export type SortMode =
	| 'random'
	| 'read'
	| 'watched'
	| 'first'
	| 'author'
	| 'title'
	| 'pages'
	| 'runtime'
	| 'published'
	| 'released'
	| 'rating'
	| 'plays'
	| 'played'
	| 'weight'
	| 'playtime';

// Each page's Sort by menu. The first one is the default.
export const SORT_MODES: { value: SortMode; label: string }[] = [
	{ value: 'random', label: 'Random' },
	{ value: 'read', label: 'Date read' },
	{ value: 'author', label: 'Author' },
	{ value: 'title', label: 'Title' },
	{ value: 'pages', label: 'Page count' },
	{ value: 'published', label: 'Date published' },
	{ value: 'rating', label: 'My rating' },
];
export const MOVIE_SORT_MODES: { value: SortMode; label: string }[] = [
	{ value: 'random', label: 'Random' },
	{ value: 'watched', label: 'Last watched' },
	{ value: 'first', label: 'First watched' },
	{ value: 'title', label: 'Title' },
	{ value: 'released', label: 'Date released' },
	{ value: 'rating', label: 'My rating' },
	{ value: 'runtime', label: 'Runtime' },
];

export const GAME_SORT_MODES: { value: SortMode; label: string }[] = [
	{ value: 'random', label: 'Random' },
	{ value: 'plays', label: 'Most played' },
	{ value: 'played', label: 'Last played' },
	{ value: 'title', label: 'Title' },
	{ value: 'rating', label: 'My rating' },
	{ value: 'weight', label: 'Weight' },
	{ value: 'playtime', label: 'Play time' },
	{ value: 'published', label: 'Date published' },
];

// Board games' play time and weight, in the groups the filters and the shelf labels use.
export const TIME_GROUPS = [
	{ key: 'short', label: 'Up to 30 min', upTo: 30 },
	{ key: 'medium', label: '30–60 min', upTo: 60 },
	{ key: 'long', label: '1–2 hours', upTo: 120 },
	{ key: 'epic', label: 'Over 2 hours', upTo: Infinity },
];
export const timeGroup = (minutes?: number) => (minutes ? TIME_GROUPS.find((g) => minutes <= g.upTo)!.key : '');
export const WEIGHT_GROUPS = [
	{ key: 'light', label: 'Light', below: 2 },
	{ key: 'medium', label: 'Medium', below: 3 },
	{ key: 'heavy', label: 'Heavy', below: Infinity },
];
export const weightGroup = (weight?: number) => (weight ? WEIGHT_GROUPS.find((g) => weight < g.below)!.key : '');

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
const byTitle = (a: Sortable, b: Sortable) =>
	filingTitle(a.title).localeCompare(filingTitle(b.title), undefined, { numeric: true });

export function sortBooks<T extends Sortable>(books: T[], mode: SortMode): T[] {
	const sorted = [...books]; // a copy: sort() changes the array it's called on
	if (mode === 'random') return sorted.sort((a, b) => rankOf(a) - rankOf(b));
	if (mode === 'title') {
		// A–Z. { numeric: true } puts "Book 2" before "Book 10".
		return sorted.sort(byTitle);
	}
	if (mode === 'plays') {
		// Most played first; same count: A–Z.
		return sorted.sort((a, b) => (b.plays ?? 0) - (a.plays ?? 0) || byTitle(a, b));
	}
	if (mode === 'weight') {
		// Heaviest first; unknown last.
		return sorted.sort((a, b) => (b.weight ?? -1) - (a.weight ?? -1) || byTitle(a, b));
	}
	if (mode === 'playtime') {
		// Quickest first (a game for a short evening at the front); unknown last.
		return sorted.sort((a, b) => (a.time ?? Infinity) - (b.time ?? Infinity) || byTitle(a, b));
	}
	if (mode === 'pages' || mode === 'runtime') {
		// Longest first; books without a page count go last.
		return sorted.sort((a, b) => (b.pages ?? -1) - (a.pages ?? -1));
	}
	if (mode === 'rating') {
		// Highest first; unrated last. Same rating: A–Z.
		return sorted.sort((a, b) => (b.rating ?? -1) - (a.rating ?? -1) || byTitle(a, b));
	}
	if (mode === 'first') {
		// By the first time: newest first, undated last.
		return sorted.sort((a, b) => (b.first ?? '').localeCompare(a.first ?? '') || newestFirst(a, b));
	}
	if (mode === 'published' || mode === 'released') {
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
	search: string; // matched against the title, author and series (and a movie's genres)
	year: string; // "2025", or "none" for books without a finish date. A movie matches if any watch was then.
	decade: string; // published in: "1990" (the 1990s), or "old" (before 1900). See decadeOf().
	minRating: number; // the rating range, in whole stars: 1 to 5 means "any rating"
	maxRating: number;
	genre?: string; // movies: one of its genres ("Animation")
	pick?: '' | 'favorites'; // movies: only my favorites
	players?: string; // games: plays with this many ("4"), or at least this many ("10+")
	time?: string; // games: a TIME_GROUPS key ("short")
	weight?: string; // games: a WEIGHT_GROUPS key ("light")
	owned?: boolean; // games: only ones I own
};

export const NO_FILTERS: Filters = { search: '', year: '', decade: '', minRating: 1, maxRating: 5, genre: '', pick: '', players: '', time: '', weight: '', owned: false };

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
		if (search && !simplify(`${book.title} ${book.author} ${book.series ?? ''} ${book.tags ?? ''}`).includes(search)) return false;
		if (filters.year === 'none' && book.finished) return false;
		if (filters.year && filters.year !== 'none' && !(book.dates ?? [book.finished ?? '']).some((d) => d.startsWith(filters.year)))
			return false;
		if (filters.decade && decadeOf(book.published) !== filters.decade) return false;
		if (filters.genre && !book.genres?.includes(filters.genre)) return false;
		if (filters.pick === 'favorites' && !book.favorite) return false;
		if (filters.players) {
			const n = parseInt(filters.players);
			const most = book.maxPlayers ?? book.minPlayers;
			if (!book.minPlayers || !most) return false;
			if (filters.players.endsWith('+') ? most < n : n < book.minPlayers || n > most) return false;
		}
		if (filters.time && timeGroup(book.time) !== filters.time) return false;
		if (filters.weight && weightGroup(book.weight) !== filters.weight) return false;
		if (filters.owned && !book.owned) return false;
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
	const years = [...new Set(books.flatMap((b) => (b.dates ?? (b.finished ? [b.finished] : [])).map((d) => d.slice(0, 4))))]
		.sort()
		.reverse();
	const undated = books.some((b) => !b.finished);
	return { years, undated };
}

// "★★★★½"
export function stars(rating: number) {
	return '★'.repeat(Math.floor(rating)) + (rating % 1 ? '½' : '');
}

// Which group an item belongs to under a sort: the headings in the list view (Books and Movies), the signs on
// the movie wall and the brass plates on the bookshelf. '' means no groups for that sort (Random).
export function groupOf(item: Sortable, mode: SortMode): string {
	switch (mode) {
		case 'title': {
			const letter = filingTitle(item.title).charAt(0).toUpperCase();
			return /[A-Z]/.test(letter) ? letter : '#';
		}
		case 'author': {
			const letter = lastName(item.author || '?').charAt(0).toUpperCase();
			return /[A-Z]/.test(letter) ? letter : '#';
		}
		case 'pages': {
			const pages = item.pages;
			if (!pages) return 'Unknown length';
			if (pages < 200) return 'Under 200 pages';
			if (pages < 400) return '200–400 pages';
			if (pages < 600) return '400–600 pages';
			return '600+ pages';
		}
		case 'plays': {
			const plays = item.plays ?? 0;
			if (!plays) return 'Not played yet';
			if (plays === 1) return 'Played once';
			if (plays < 5) return 'Played 2–4 times';
			if (plays < 10) return 'Played 5–9 times';
			return 'Played 10+ times';
		}
		case 'weight':
			return WEIGHT_GROUPS.find((g) => g.key === weightGroup(item.weight))?.label ?? 'Unknown weight';
		case 'playtime':
			return TIME_GROUPS.find((g) => g.key === timeGroup(item.time))?.label ?? 'Unknown length';
		case 'played':
			return item.finished?.slice(0, 4) ?? 'Not played yet';
		case 'read':
		case 'watched':
			return item.finished?.slice(0, 4) ?? 'No date';
		case 'first':
			return item.first?.slice(0, 4) ?? 'No date';
		case 'published':
		case 'released':
			return item.published === undefined ? 'Unknown' : decadeName(decadeOf(item.published));
		case 'rating':
			return item.rating ? stars(item.rating) : 'Not rated';
		case 'runtime': {
			const minutes = item.pages;
			if (!minutes) return 'Unknown length';
			if (minutes < 100) return 'Under 100 min';
			if (minutes < 120) return '100–120 min';
			if (minutes < 150) return '2–2½ hours';
			return 'Over 2½ hours';
		}
		default:
			return '';
	}
}
