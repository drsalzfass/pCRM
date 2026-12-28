import { expect, test } from '../runner';
import { normalizeGoodreadsDate, parseGoodreadsCsv } from '../../src/library/import';

test('детект запятой как разделителя', () => {
  const rows = parseGoodreadsCsv('Title,Author\nКнига,Автор');
  expect(rows.length).toBe(1);
  expect(rows[0].title).toBe('Книга');
  expect(rows[0].author).toBe('Автор');
});

test('детект точки с запятой, когда её больше', () => {
  const rows = parseGoodreadsCsv('Title;Author;Exclusive Shelf\nКнига;Автор;read');
  expect(rows[0].author).toBe('Автор');
  expect(rows[0].shelf).toBe('read');
});

test('детект табуляции', () => {
  const rows = parseGoodreadsCsv('Title\tAuthor\nКнига\tАвтор');
  expect(rows[0].author).toBe('Автор');
});

test('кавычки с удвоением внутри значения', () => {
  const rows = parseGoodreadsCsv('Title,Author\n"Сказка о ""рыбаке""",Автор');
  expect(rows[0].title).toBe('Сказка о "рыбаке"');
});

test('BOM снимается, заголовок распознаётся', () => {
  const rows = parseGoodreadsCsv('\uFEFFTitle,Author\nКнига,Автор');
  expect(rows.length).toBe(1);
});

test('перенос внутри кавычек не режет строку', () => {
  const rows = parseGoodreadsCsv('Title,Author\n"Долгий\nзаголовок",Автор');
  expect(rows[0].title).toBe('Долгий\nзаголовок');
});

test('нормализация дат и пустые/битые строки пропускаются', () => {
  const rows = parseGoodreadsCsv(
    'Title,Author,Exclusive Shelf,Date Read,Date Added,Number of Pages,My Rating\n' +
    'Книга,Автор,read,12/31/2024,01/02/2023,320,4\n' +
    ',Нет заголовка,read,01/01/2024,,10,0\n' +
    'Ещё,Автор,to-read,,,200,0'
  );
  expect(rows.length).toBe(2);
  expect(rows[0].dateRead).toBe('2024-12-31');
  expect(rows[0].dateAdded).toBe('2023-01-02');
  expect(rows[0].pages).toBe(320);
  expect(rows[0].rating).toBe(4);
  expect(rows[1].shelf).toBe('to-read');
  expect(normalizeGoodreadsDate('2024-05-06')).toBe('2024-05-06');
  expect(normalizeGoodreadsDate('мусор')).toBe('');
  expect(normalizeGoodreadsDate('')).toBe('');
});
