import type { TFile } from 'obsidian';

/** Найденная книга: источник, библиография и ссылки. */
export interface BookHit {
  source: 'openlibrary' | 'calibre';
  title: string;
  author: string;
  year: string;
  coverUrl: string;
  fileUrl: string;
  detailUrl: string;
}

/** Элемент плана чтения: файл заметки и заголовок. */
export interface ReadingPlanItem {
  file: TFile;
  title: string;
}

/** Сводка плана чтения по статусам frontmatter. */
export interface ReadingPlan {
  plan: number;
  reading: number;
  done: number;
  readingFiles: ReadingPlanItem[];
}
