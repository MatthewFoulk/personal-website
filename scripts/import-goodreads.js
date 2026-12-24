import { readFileSync } from 'node:fs';
import { parse } from 'csv-parse/sync';

const text = readFileSync('data/goodreads_library_export.csv', 'utf-8');
const rows = parse(text, { columns: true, bom: true });
const readBooks = rows.filter((row) => row['Exclusive Shelf'] === 'read');

function cleanIsbn(raw) {
    return raw.replace(/[="]/g,'') || null;
}

function cleanRating(raw){
    return Number(raw) || null;
}

function cleanDate(raw){
    return raw.replace(/\//g,'-') || null;
}

function toBook(row){
    return {
        title: row.Title,
        author: row.Author,
        isbn: cleanIsbn(row.ISBN13) || cleanIsbn(row.ISBN),
        rating: cleanRating(row['My Rating']),
        finished: cleanDate(row['Date Read']),
        review: row["My Review"]
    }
}