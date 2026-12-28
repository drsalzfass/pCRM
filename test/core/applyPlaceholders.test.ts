import { expect, test } from '../runner';
import { applyPlaceholders, yamlValue } from '../../src/vault/templates';

test('подставляет одно значение', () => {
  expect(applyPlaceholders('Привет, {{имя}}!', { 'имя': 'Анна' })).toBe('Привет, Анна!');
});

test('подставляет все вхождения одной переменной', () => {
  expect(applyPlaceholders('{{a}} и снова {{a}}', { 'a': 'x' })).toBe('x и снова x');
});

test('несколько переменных в одном тексте', () => {
  expect(applyPlaceholders('{{a}}-{{b}}', { 'a': '1', 'b': '2' })).toBe('1-2');
});

test('отсутствующая переменная заменяется пустотой', () => {
  expect(applyPlaceholders('до {{нет}} после', { 'нет': undefined as unknown as string })).toBe('до  после');
});

test('незадетый текст сохраняется дословно', () => {
  expect(applyPlaceholders('a {{k}} c', {})).toBe('a {{k}} c');
  expect(applyPlaceholders('без скобок вообще', {})).toBe('без скобок вообще');
});

test('спецсимволы в значении не ломают подстановку', () => {
  expect(applyPlaceholders('{{v}}', { 'v': '$&$ \\ "x"' })).toBe('$&$ \\ "x"');
});

test('пустое значение заменяется пустотой', () => {
  expect(applyPlaceholders('[{{v}}]', { 'v': '' })).toBe('[]');
});

test('плейсхолдер цитаты из книги подставляется', () => {
  expect(applyPlaceholders('Цитата: {{quote}}', { 'quote': 'Быть или не быть' })).toBe('Цитата: Быть или не быть');
});

test('вложенные скобки не ломают разбор', () => {
  expect(applyPlaceholders('{{k}}', { 'k': '{{not a placeholder}}' })).toBe('{{not a placeholder}}');
});

test('yamlValue экранирует кавычки и схлопывает переносы', () => {
  expect(yamlValue('он "сказал"\nи ушёл')).toBe('он \\"сказал\\" и ушёл');
  expect(yamlValue(undefined as unknown as string)).toBe('');
});
