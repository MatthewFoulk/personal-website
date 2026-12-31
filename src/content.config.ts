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

export const collections = { books };
