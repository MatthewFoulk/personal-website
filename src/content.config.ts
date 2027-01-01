import { defineCollection } from 'astro:content';
import { glob } from 'astro/loaders';
import { z } from 'astro/zod';

// A "collection" is a group of content files that all share the same fields.
// Each book is one Markdown file in src/content/books/.
const books = defineCollection({
	loader: glob({ pattern: '**/*.md', base: './src/content/books' }),
	// The schema lists the frontmatter fields every book file must (or may) have.
	// If a file is missing a required field or has a typo, the build fails with a clear error.
	schema: z.object({
		title: z.string(),
		series: z.string().optional(),
		seriesNumber: z.number().optional(),
		author: z.string(),
		started: z.coerce.date().optional(),
		finished: z.coerce.date().optional(),
		rating: z.number().min(1).max(5).optional(),
		quotes: z.array(z.string()).optional(),
		pages: z.number().int().optional(),
		published: z.number().int().optional(), // original publication year
		goodreadsId: z.number().int().optional(), // only on imported books; used to match files to the Goodreads export
		summary: z.string().optional(),
		summarySource: z.string().optional(), // "Apple Books", "Google Books", "Open Library", or "manual" (written by hand; scripts leave it alone)
		isbn: z.string().optional(), // used by the scripts to look the book up exactly
		cover: z.string().optional(), // path to the image in public/, e.g. "/covers/the-will-of-the-many.jpg"
		coverSource: z.string().optional(), // where the cover came from: "Apple Books", "Google Books", or "manual" (picked by hand; scripts leave it alone)
		spineColor: z.string().regex(/^#[0-9a-f]{6}$/i).optional(), // e.g. "#31548e"; picked from the cover, can be changed by hand
	}),
});

// Each movie is one Markdown file in src/content/movies/, made by scripts/import-letterboxd.js from a Letterboxd
// export (plus TMDB for the poster and details). The body of the file is my review, if I wrote one.
const movies = defineCollection({
	loader: glob({ pattern: '**/*.md', base: './src/content/movies' }),
	schema: z.object({
		title: z.string(),
		released: z.number().int(), // the year it came out
		director: z.string().optional(),
		runtime: z.number().int().optional(), // minutes
		genres: z.array(z.string()).default([]),
		// Every time I watched it, oldest first. Empty when I don't know (marked watched without a date).
		watched: z.array(z.coerce.date()).default([]),
		rating: z.number().min(0.5).max(5).optional(), // mine, in half stars
		publicRating: z.number().min(0).max(10).optional(), // TMDB's average, out of 10
		liked: z.boolean().optional(), // the heart on Letterboxd
		favorite: z.boolean().optional(), // one of my four favorites on Letterboxd (the site treats a like the same)
		summary: z.string().optional(),
		poster: z.string().optional(), // path in public/, e.g. "/posters/inception.jpg"
		tmdbId: z.number().int().optional(), // used by the scripts to look the movie up exactly
		letterboxd: z.string().optional(), // the movie's Letterboxd link
	}),
});

// Each board game is one Markdown file in src/content/games/, made by scripts/import-bgg.js from a BoardGameGeek
// collection export. The body of the file is my notes on the game, if I wrote any.
const games = defineCollection({
	loader: glob({ pattern: '**/*.md', base: './src/content/games' }),
	schema: z.object({
		title: z.string(),
		bggId: z.number().int(), // the game on BoardGameGeek: boardgamegeek.com/boardgame/<bggId>
		published: z.number().int().optional(), // the year it came out
		rating: z.number().min(0.5).max(5).optional(), // mine, in half stars (my BGG rating out of 10, halved)
		owned: z.boolean().optional(), // I own a copy
		weight: z.number().min(1).max(5).optional(), // complexity, BGG's average vote: 1 light to 5 heavy
		minPlayers: z.number().int().optional(),
		maxPlayers: z.number().int().optional(),
		bestPlayers: z.array(z.number().int()).default([]), // the player counts BGG voters call best
		minTime: z.number().int().optional(), // play time in minutes
		maxTime: z.number().int().optional(),
		publicRating: z.number().min(0).max(10).optional(), // the BGG average, out of 10
		// The box, in cm: [width, height, depth] ([29.6, 29.6, 7.2]). Typed in by hand; without it the shelf guesses.
		box: z.array(z.number().positive()).length(3).optional(),
		// Every time I played it, oldest first, with how many people played. (From BGG's plays, once logged.)
		plays: z.array(z.object({ date: z.coerce.date(), players: z.number().int().optional() })).default([]),
	}),
});

// Each piece of writing is one Markdown file in src/content/writing/. To add one: make a new .md file there with
// this frontmatter at the top, then write below it. The file name becomes its address (/writing/<file name>).
const writing = defineCollection({
	loader: glob({ pattern: '**/*.md', base: './src/content/writing' }),
	schema: z.object({
		title: z.string(),
		date: z.coerce.date(), // when it was published, e.g. 2026-12-31
		description: z.string().optional(), // one line, shown in the list of writings
	}),
});

export const collections = { books, movies, games, writing };
