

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
// ---------- Шаблон Ежедневника ----------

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

/** Гарантирует cssclasses: pcrm-daily во frontmatter текста (шаблона или заметки).
 *  Класс не дублируется: если он уже есть строкой или списком — текст не меняется. */
export function ensureDailyCssClass(text: string): string {
  const cls = 'pcrm-daily';
  const wrap = (t: string): string => `---\ncssclasses: ${cls}\n---\n\n${t}`;

  if (!text.startsWith('---')) return wrap(text);

  const m = text.match(/^---\n[\s\S]*?\n(?:---|\.\.\.)(?:\n|$)/);
  if (!m) return wrap(text);

  const fm = m[0];
  const rest = text.slice(fm.length);

  const hasClass = (block: string): boolean => {
    // строка-форма: cssclasses: a, b
    const lm = block.match(/^cssclasses:[^\n]*/m);
    if (lm && lm[0].split(/[\s,]+/).slice(1).includes(cls)) return true;
    // список-форма: cssclasses:\n  - a\n  - b
    const ls = block.match(/^cssclasses:[ \t]*\n((?:[ \t]+-[^\n]*\n?)+)/m);
    if (ls && ls[1].split('\n').some((it) => it.replace(/^[ \t]*-[ \t]*/, '').trim() === cls)) return true;
    return false;
  };

  if (hasClass(fm)) return text;
  // вставляем класс сразу после открывающего ---
  return `---\ncssclasses: ${cls}\n${fm.slice(4)}${rest}`;
}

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