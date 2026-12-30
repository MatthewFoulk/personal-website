// Stats about my books, for the /shelves overview page.
// Every function takes the list of books (from getCollection('books')) and returns a number or a small list.
// They run once, when the site is built, so the page itself is plain HTML.
import type { CollectionEntry } from 'astro:content';
import { unknown } from 'astro:schema';

// One book, exactly as getCollection('books') gives it: book.id, book.data.title, book.data.pages, ...
type Book = CollectionEntry<'books'>;

// ---------------------------------------------------------------------------
// Examples (done)
// ---------------------------------------------------------------------------

export function totalBooks(books: Book[]) {
	return books.length;
}

// How many books have no finish date (read before I tracked dates). Shown as a note under the chart.
export function undatedCount(books: Book[]) {
	return books.filter((book) => !book.data.finished).length;
}

// The books finished in each year, oldest year first:
//   [{ year: 2020, books: [...] }, { year: 2021, books: [...] }, ...]
// Years with no books in between still appear (with an empty list), so the chart has no missing bars.
export function booksPerYear(books: Book[]) {
	const byYear = new Map<number, Book[]>();
	for (const book of books) {
		if (!book.data.finished) continue;
		const year = book.data.finished.getUTCFullYear();
		byYear.set(year, [...(byYear.get(year) ?? []), book]);
	}
	const years = [...byYear.keys()];
	const result = [];
	for (let year = Math.min(...years); year <= Math.max(...years); year++) {
		result.push({ year, books: byYear.get(year) ?? [] });
	}
	return result;
}

// Average rating, rounded to one decimal (e.g. 4.1). Only count books that HAVE a rating
// (62 don't), otherwise the missing ones would drag the average down.
export function averageRating(books: Book[]) {
	const ratings = books.map((book) => book.data.rating).filter((rating) => rating !== undefined);
	if (ratings.length === 0) return 0;
	const total = ratings.reduce((sum, rating) => sum + rating, 0);
	return Math.round((total / ratings.length) * 10) / 10
}

// How many books got each star rating, 5 down to 1: [{ stars: 5, count: 71 }, { stars: 4, count: 59 }, ...]
// Two ratings aren't whole numbers (3.25 and 4.5): round them to nearest whole number.
export function ratingBreakdown(books: Book[]) {
	const counts = new Map<number, number>();
	for (const book of books){
		if(!book.data.rating) continue;
		const stars = Math.round(book.data.rating);
		counts.set(stars, (counts.get(stars) ?? 0) + 1);
	}
	const result = [];
	for (let stars = 5; stars >= 1; stars--){
		result.push({'stars': stars, 'count': counts.get(stars) ?? 0})
	}
	return result
}

// The authors I've read the most, most books first: [{ author: 'Brandon Sanderson', count: 20 }, ...]
// Return the top `limit`. Hint: count with a Map (like booksPerYear does), then sort.
export function topAuthors(books: Book[], limit = 5) {
	const counts = new Map<string, number>();
	for (const book of books){
		counts.set(book.data.author, (counts.get(book.data.author) ?? 0) + 1);
	}
	return [...counts]
		.map(([author, count]) => ({author, count}))
		.sort((a, b) => b.count - a.count)
		.slice(0, limit);
}

// The book with the most pages and the one with the fewest: { longest: Book, shortest: Book }
export function longestAndShortest(books: Book[]) {
	const longest = books.reduce((best, book) => ((book.data.pages ?? 0) > (best.data.pages ?? 0)) ? book : best);

	const shortest = books.reduce((best, book) => ((book.data.pages ?? Infinity) < (best.data.pages ?? Infinity)) ? book : best);
	return {'longest': longest, 'shortest': shortest};
}

// How many books I finished in a given year (this year, unless another is passed in).
export function readInYear(books: Book[], year = new Date().getFullYear()) {
	return books.filter((book) => book.data.finished?.getUTCFullYear() === year).length;
}

// The book I finished most recently (the latest `finished` date).
export function mostRecent(books: Book[]) {
	return books.reduce((best, book) => ((book.data.finished ?? new Date(0)) > (best.data.finished ?? new Date(0)) ? book : best));
}
