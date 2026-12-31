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
    // (A function, not a "$1$2…" string: in a replacement string, a "$2" inside the value itself, as in
    // "$25,000", would be read as "insert group 2". What a function returns is used exactly as it is.)
    return fileText.replace(frontmatterRegex, (whole, open, yaml) => `${open}${yaml}${key}: ${JSON.stringify(value)}\n---`);
}

// Set (or replace) one `key: value` line in the frontmatter; `null` removes the line.
export function setField(fileText, key, value) {
    const line = new RegExp(`^${key}:.*\\r?\\n`, 'm');
    const without = fileText.replace(line, '');
    if (value === null) return without;
    return addField(without, key, value);
}
