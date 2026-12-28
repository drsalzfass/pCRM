import { expect, test } from '../runner';
import { frontmatterValue } from '../../src/vault/templates';

const doc = `---
статус: "прочитано"
автор: Лев Толстой
страниц: 320
---
Тело заметки`;

test('читает значение в кавычках', () => {
  expect(frontmatterValue(doc, 'статус')).toBe('прочитано');
});

test('читает значение без кавычек', () => {
  expect(frontmatterValue(doc, 'автор')).toBe('Лев Толстой');
});

test('отсутствующее поле возвращает пустую строку', () => {
  expect(frontmatterValue(doc, 'серия')).toBe('');
});

test('пробелы вокруг значения срезаются', () => {
  expect(frontmatterValue(doc, 'страниц')).toBe('320');
});

test('регистр ключа не важен', () => {
  expect(frontmatterValue(doc, 'Статус')).toBe('прочитано');
});

test('картирование статусов читается из real frontmatter', () => {
  for (const [raw, status] of [['план', 'план'], ['читаю', 'читаю'], ['прочитано', 'прочитано']] as const) {
    const d = `---\nстатус: "${raw}"\n---\n`;
    expect(frontmatterValue(d, 'статус')).toBe(status);
  }
});
