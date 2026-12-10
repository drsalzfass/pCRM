import { DICT } from './dict';

let currentLanguage: 'ru' | 'en' = 'ru';

/** Задаёт язык интерфейса; вызывается при загрузке настроек и смены языка. */
export function setLanguage(lang: 'ru' | 'en'): void {
  currentLanguage = lang;
}

/** Перевод: ключ — русская строка; в английском берётся из словаря, иначе ключ как есть. */
export function t(s: string): string {
  if (currentLanguage === 'en') return DICT[s] ?? s;
  return s;
}
