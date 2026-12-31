// @ts-check
import { defineConfig } from 'astro/config';

// https://astro.build/config
// (The /shelves -> /shelves/books redirect is in public/_redirects: Cloudflare does it directly, so there's
// no "Redirecting…" page in between. It only works on the live site, not with `astro dev`.)
export default defineConfig({});
