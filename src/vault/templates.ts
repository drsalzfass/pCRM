

export const CLIENT_TEMPLATE = `---
фио: "{{фио}}"
имя: "{{имя}}"
отчество: "{{отчество}}"
фамилия: "{{фамилия}}"
дата рождения: "{{дата рождения}}"
место рождения: "{{место рождения}}"
пол: "{{пол}}"
семейное положение: "{{семейное положение}}"
контактный телефон: "{{контактный телефон}}"
в терапии: {{в терапии}}
tags:
  - клиент
создан: {{дата}}
---

## О клиенте

## Заметки
`;

export const DAILY_TEMPLATE = `---
дата: {{дата}}
дата создания: "{{дата создания}}"
cssclasses: pcrm-daily
tags:
  - ежедневник
---

## Задачи

- [ ] 
- [ ] 
- [ ] 
- [ ] 
- [ ] 

## Заметки
`;

export const PURCHASE_TEMPLATE = `---
дата: {{дата}}
дата создания: "{{дата создания}}"
tags:
  - покупки
---

## Покупки

- [ ]
- [ ]
- [ ]
- [ ]
- [ ]
`;

export const REFLECTION_TEMPLATE = `---
дата создания: "{{дата создания}}"
tags:
  - рефлексия
---

## Рефлексия

`;

export const ENCYCLOPEDIA_TEMPLATE = `---
название: "{{название}}"
дата создания: "{{дата создания}}"
cssclasses: pcrm-encyclopedia
tags:
  - энциклопедия
---

## Суть

## Детали

`;

export const BOOK_TEMPLATE = `---
название: "{{название}}"
автор: "{{автор}}"
год: "{{год}}"
статус: план
источник: "{{источник}}"
дата добавления: "{{дата добавления}}"
прогресс: 0
дата прочтения: ""
cssclasses: pcrm-book
---

# {{название}}

## Аннотация



## Впечатления



## Цитаты

`;


/** Добавляет «cssclasses: pcrm-daily» во frontmatter, если класс ещё не задан.
 *  Без него оформление списка задач из styles.css не применяется.
 *  Поддерживает однострочную («cssclasses: a, b») и списковую формы,
 *  не создаёт дублей и не выносит класс за закрывающую черту frontmatter.
 *  Позиции берутся из result.index (число) — обращений к possibly-undefined
 *  match.index нет, поэтому ошибки TS18048 исключены по построению. */
export function ensureDailyCssClass(text: string): string {
  const CLASS = 'pcrm-daily';
  const open = text.match(/^---[ \t]*\r?\n/);
  if (!open) {
    if (/(^|\n)cssclass(?:es)?:[^\n]*\bpcrm-daily\b/.test(text)) return text;
    return `cssclasses: ${CLASS}\n${text}`;
  }
  const close = text.indexOf('\n---', open[0].length);
  if (close < 0) return text;
  const fm = text.slice(open[0].length, close);
  const key = /(^|\n)cssclass(?:es)?:/.exec(fm);
  if (!key) {
    // ключа нет — вставляем строку перед закрывающей чертой
    return `${text.slice(0, close + 1)}cssclasses: ${CLASS}\n${text.slice(close + 1)}`;
  }
  // конец строки ключа ищем с конца совпадения: key.index может указывать
  // на '\n', с которого началось совпадение — иначе найдём его же
  const lineEnd = fm.indexOf('\n', key.index + key[0].length);
  const keyLine = lineEnd < 0 ? fm.slice(key.index) : fm.slice(key.index, lineEnd);
  const value = keyLine.slice(keyLine.indexOf(':') + 1);
  if (/\S/.test(value)) {
    // однострочная форма: дописываем класс в конец строки значения
    if (keyLine.includes(CLASS)) return text;
    const at = lineEnd < 0 ? fm.length : lineEnd;
    const pos = open[0].length + at;
    return `${text.slice(0, pos)}, ${CLASS}${text.slice(pos)}`;
  }
  // списковая форма: элемент уже есть?
  const rest = lineEnd < 0 ? '' : fm.slice(lineEnd);
  if (new RegExp(`(^|\\n)[ \\t]*-[ \\t]*${CLASS}\\b`).test(rest)) return text;
  // при lineEnd < 0 ключ — последняя строка frontmatter: перевод строки
  // после него принадлежит закрывающей черте, элемент вставляем после него
  const at = lineEnd < 0 ? close + 1 : open[0].length + lineEnd + 1;
  return `${text.slice(0, at)}  - ${CLASS}\n${text.slice(at)}`;
}

export const CONSULTATION_TEMPLATE = `---
клиент: "[[{{клиент}}]]"
дата консультации: {{дата}}
время консультации: {{время}}
формат: "{{формат}}"
длительность: "{{длительность}}"
стоимость: "{{стоимость}}"
запрос: "{{запрос}}"
ожидаемый результат: "{{ожидаемый результат}}"
тип: "{{тип}}"
tags:
  - консультация
---

## Запрос и Результат

Запрос: {{запрос многострочно}}

Ожидаемый результат: {{ожидаемый результат многострочно}}

## Консультация

## Заметки

## Гипотеза

## Домашнее задание
`;
// ---------- Штампы синхронизации ----------
/** m — локальное время изменения при последней синхронизации,
 *  r — время файла на сервере при последней синхронизации. */

export function yamlValue(v: string): string {
  return (v ?? '').replace(/"/g, '\\"').replace(/\s*\n\s*/g, ' ').trim();
}

/** Подставляет плейсхолдеры {{ключ}} через split/join — без регэкспов. */
export function applyPlaceholders(text: string, map: Record<string, string>): string {
  let out = text;
  for (const key of Object.keys(map)) {
    out = out.split(`{{${key}}}`).join(map[key] ?? '');
  }
  return out;
}

/** Значение однострочного ключа из frontmatter (без кавычек). */
export function frontmatterValue(text: string, key: string): string {
  const m = text.match(new RegExp(`^${key}:\\s*"?(.*?)"?\\s*$`, 'im'));
  return m ? m[1].trim() : '';
}

/** Текст раздела «## Заголовок» в теле заметки. */
export function sectionText(text: string, title: string): string {
  const idx = text.indexOf(`## ${title}`);
  if (idx < 0) return '';
  const rest = text.slice(idx + title.length + 3);
  const next = rest.indexOf('\n## ');
  return (next >= 0 ? rest.slice(0, next) : rest).trim();
}

/** Поле с подписью сверху — единый стиль для всех форм плагина. */