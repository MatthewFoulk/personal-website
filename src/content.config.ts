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
	}),
});

export const collections = { books };
