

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

/** Добавляет «cssclasses: pcrm-daily» во frontmatter, если класс ещё не задан.
 *  Без него оформление списка задач из styles.css не применяется. */
export function ensureDailyCssClass(text: string): string {
  if (/(^|\n)cssclass(es)?:/.test(text)) return text;
  const open = text.match(/^---\r?\n/);
  if (!open) return `cssclasses: pcrm-daily\n${text}`;
  const close = text.indexOf('\n---', open[0].length);
  if (close < 0) return text;
  return `${text.slice(0, close + 1)}cssclasses: pcrm-daily\n${text.slice(close + 1)}`;
}

export const CONSULTATION_TEMPLATE = `---
клиент: "[[{{клиент}}]]"
дата консультации: {{дата}}
время консультации: {{время}}
длительность: "{{длительность}}"
стоимость: "{{стоимость}}"
запрос: "{{запрос}}"
ожидаемый результат: "{{ожидаемый результат}}"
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