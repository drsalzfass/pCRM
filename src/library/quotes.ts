import { App, TFile, moment } from 'obsidian';
import { t } from '../i18n';
import { yamlValue } from '../vault/templates';

/** Модуль «Выдержки и цитаты»: запись цитаты в раздел «Цитаты» заметки книги
 *  и напоминание-встреча в календаре. */

/** Имя раздела цитат — берётся из словаря, как в шаблоне книги. */
function quoteHeading(): string {
  return `## ${t('Цитаты')}`;
}

/** Безопасное имя для пути файла. */
function safeName(name: string): string {
  return (name || t('Не указан'))
    .replace(/[\\/:*?"<>|#^\[\]]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 100);
}

/** Хвост строки цитаты с номером страницы, если он задан. */
function pageSuffix(page: number): string {
  return page > 0 ? ` — ${t('стр.')} ${page}` : '';
}

/** Добавляет цитату в раздел «Цитаты» заметки книги; раздел создаёт при
 *  отсутствии. Возвращает true, если заметка изменена. */
export async function addQuoteToBook(
  app: App,
  file: TFile,
  quote: string,
  page: number,
): Promise<boolean> {
  try {
    let text = await app.vault.read(file);
    const line = `> «${quote.trim()}»${pageSuffix(page)}`;
    const heading = quoteHeading();
    const idx = text.indexOf(heading);
    if (idx >= 0) {
      const after = text.slice(idx + heading.length);
      const next = after.indexOf('\n## ');
      const at = next >= 0 ? idx + heading.length + next : text.length;
      text = text.slice(0, at).trimEnd() + '\n\n' + line + '\n' + text.slice(at);
    } else {
      text = text.trimEnd() + '\n\n' + heading + '\n\n' + line + '\n';
    }
    await app.vault.modify(file, text);
    return true;
  } catch (e) {
    console.error('[pCRM] не удалось добавить цитату', e);
    return false;
  }
}

/** Контекст встречи по цитате: папка, книга, цитата и срок напоминания. */
export interface QuoteMeetingOptions {
  folder: string;
  ensureFolder: (path: string) => Promise<void>;
  book: string;
  quote: string;
  page: number;
  date: string;
  time: string;
}

/** Создаёт напоминание «вернуться к цитате» — его показывает календарь:
 *  имя файла вида «ГГГГ-ММ-ДД ЧЧ-ММ …», frontmatter дата/время. */
export async function createQuoteMeeting(
  app: App,
  opts: QuoteMeetingOptions,
): Promise<TFile | null> {
  try {
    await opts.ensureFolder(opts.folder);
    const title = `${t('Вернуться к цитате')} — ${opts.book}`;
    let suffix = '';
    let n = 1;
    let path = `${opts.folder}/${opts.date} ${opts.time.replace(':', '-')} ${safeName(title)}${suffix}.md`;
    while (app.vault.getAbstractFileByPath(path)) {
      n += 1;
      suffix = ` ${n}`;
      path = `${opts.folder}/${opts.date} ${opts.time.replace(':', '-')} ${safeName(title)}${suffix}.md`;
    }
    const body = [
      '---',
      `дата: "${opts.date}"`,
      `время: "${opts.time}"`,
      `имя: "${yamlValue(title)}"`,
      '---',
      '',
      `> «${opts.quote.trim()}»${pageSuffix(opts.page)}`,
      '',
      `[[${opts.book}]]`,
      '',
    ].join('\n');
    return await app.vault.create(path, body);
  } catch (e) {
    console.error('[pCRM] не удалось создать встречу по цитате', e);
    return null;
  }
}

/** Отложенный импорт moment оставлен наверху: форма напоминания по умолчанию
 *  предлагает встречу на завтра. */
export function defaultReminderDate(): string {
  return moment().add(1, 'day').format('YYYY-MM-DD');
}
