import type { TFile } from 'obsidian';

/** Найденная книга: источник, библиография и ссылки. */
export interface BookHit {
  source: 'openlibrary' | 'calibre' | 'google' | 'litres';
  title: string;
  author: string;
  year: string;
  coverUrl: string;
  fileUrl: string;
  detailUrl: string;
}

/** Элемент плана чтения: файл заметки, заголовок, автор и прогресс в процентах. */
export interface ReadingPlanItem {
  file: TFile;
  title: string;
  author: string;
  /** Прогресс чтения в процентах; 0 — поле не заполнено. */
  progress: number;
}

/** Месяц статистики чтения: ключ YYYY-MM, короткая подпись и счётчик книг. */
export interface ReadStatsMonth {
  /** Ключ месяца в формате YYYY-MM. */
  key: string;
  /** Короткая подпись месяца: «янв», «Feb» и т.п. */
  label: string;
  /** Сколько книг прочитано в этом месяце. */
  count: number;
}

/** Строка выгрузки Goodreads после разбора. */
export interface GoodreadsRow {
  title: string;
  author: string;
  /** Полка Goodreads: to-read, currently-reading, read или пусто. */
  shelf: string;
  /** Нормализованная дата прочтения YYYY-MM-DD или пусто. */
  dateRead: string;
  /** Нормализованная дата добавления YYYY-MM-DD или пусто. */
  dateAdded: string;
  pages: number;
  rating: number;
}

/** Сводка плана чтения по статусам frontmatter. */
export interface ReadingPlan {
  plan: number;
  reading: number;
  done: number;
  readingFiles: ReadingPlanItem[];
  /** Заметки со статусом «план» — для фильтра по счётчику. */
  planFiles: ReadingPlanItem[];
  /** Заметки со статусом «прочитано» — для фильтра по счётчику. */
  doneFiles: ReadingPlanItem[];
}

/** Книга на полке: заметка из папки книг с frontmatter и обложкой. */
export interface ShelfBook {
  path: string;
  title: string;
  author: string;
  tags: string[];
  status: string;
  cover: string;
}

/** Итог синхронизации с Calibre-Web. */
export interface SyncReport {
  synced: number;
  series: number;
  tags: number;
  marked: number;
  failed: number;
}
