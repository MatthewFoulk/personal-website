// Shared helpers for reading and adding frontmatter fields in book files.

import { parse as parseYaml } from 'yaml';

// The frontmatter block: opening `---` line, the YAML, and a closing `---` on its own line.
// (The closing `---` must start a line, or dashes inside a value would count as the end.)
const frontmatterRegex = /^(---\r?\n)([\s\S]*?\r?\n)---/;

// Return a book file's frontmatter as an object.
export function readFrontmatter(fileText) {
    const match = fileText.match(frontmatterRegex);
    return parseYaml(match[2]);
}

// Return the file text with `key: value` added at the end of the frontmatter.
// JSON.stringify quotes strings safely for YAML (and leaves numbers as numbers).
export function addField(fileText, key, value) {
    return fileText.replace(frontmatterRegex, `$1$2${key}: ${JSON.stringify(value)}\n---`);
}
