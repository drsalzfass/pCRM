import { App, Notice, TFile, TFolder, normalizePath, requestUrl } from 'obsidian';
import type PcrmPlugin from '../main';
import { BOOK_TEMPLATE } from '../vault/templates';
import { t } from '../i18n';
import type { BookHit, ReadingPlan } from './types';

/** Хост модуля библиотеки: доступ к приложению и настройкам плагина. */
export interface LibraryHost {
  app: App;
  settings: PcrmPlugin['settings'];
  ensureFolder(path: string): Promise<void>;
  scheduleSync(delayMs?: number): void;
}

/** Подстановка плейсхолдеров {{ключ}} в шаблон. */
function applyVars(tpl: string, vars: Record<string, string>): string {
  return tpl.replace(/\{\{([^}]+)\}\}/g, (_m, k: string) => vars[k.trim()] ?? '');
}

/** Безопасное имя файла. */
function safeName(s: string): string {
  return (s || '').replace(/[\\/:*?"<>|#^\[\]]/g, '_').replace(/\s+/g, ' ').trim().slice(0, 120);
}

/** Модуль «Библиотека»: поиск книг и план чтения. */
export class LibraryModule {
  constructor(private host: LibraryHost) {}

  /** Поиск по источникам; ошибки каждого источника изолированы. */
  async search(query: string): Promise<BookHit[]> {
    const q = query.trim();
    if (!q) return [];
    const src = this.host.settings.librarySource;
    const jobs: Array<Promise<BookHit[]>> = [];
    if (src === 'both' || src === 'openlibrary') jobs.push(this.searchOpenLibrary(q));
    if (src === 'both' || src === 'calibre') jobs.push(this.searchCalibre(q));
    const settled = await Promise.allSettled(jobs);
    const hits: BookHit[] = [];
    for (const r of settled) {
      if (r.status !== 'fulfilled') continue;
      for (const h of r.value) {
        if (h.title && !hits.some((x) => x.title === h.title && x.author === h.author)) hits.push(h);
      }
    }
    return hits;
  }

  /** Open Library: открытый каталог, ключи не нужны. */
  private async searchOpenLibrary(q: string): Promise<BookHit[]> {
    const url =
      'https://openlibrary.org/search.json?limit=20&fields=title,author_name,first_publish_year,key,cover_i&q=' +
      encodeURIComponent(q);
    const resp = await requestUrl({ url, method: 'GET' });
    const docs = (resp.json && resp.json.docs) || [];
    const out: BookHit[] = [];
    for (const d of docs) {
      out.push({
        source: 'openlibrary',
        title: String(d.title || ''),
        author: Array.isArray(d.author_name) ? d.author_name.join(', ') : String(d.author_name || ''),
        year: d.first_publish_year ? String(d.first_publish_year) : '',
        coverUrl: d.cover_i ? 'https://covers.openlibrary.org/b/id/' + d.cover_i + '-L.jpg' : '',
        fileUrl: '',
        detailUrl: d.key ? 'https://openlibrary.org' + d.key : '',
      });
    }
    return out;
  }

  /** Calibre-Web через OPDS: поиск с Basic-аутентификацией (если заданы логин и пароль). */
  private async searchCalibre(q: string): Promise<BookHit[]> {
    const s = this.host.settings;
    const base = (s.libraryUrl || '').replace(/\/+$/, '');
    if (!base) return [];
    const url = base + '/opds/search?query=' + encodeURIComponent(q);
    const headers: Record<string, string> = {};
    if (s.libraryUser) {
      const raw = s.libraryUser + ':' + (s.libraryPassword || '');
      const bytes = new TextEncoder().encode(raw);
      let bin = '';
      for (const b of bytes) bin += String.fromCharCode(b);
      headers['Authorization'] = 'Basic ' + window.btoa(bin);
    }
    const resp = await requestUrl({ url, method: 'GET', headers });
    const xml = new DOMParser().parseFromString(resp.text, 'application/xml');
    const entries = Array.from(xml.getElementsByTagName('entry'));
    const out: BookHit[] = [];
    for (const e of entries) {
      const title = e.getElementsByTagName('title')[0]?.textContent || '';
      const author = Array.from(e.getElementsByTagName('author'))
        .map((a) => a.getElementsByTagName('name')[0]?.textContent || '')
        .filter(Boolean)
        .join(', ');
      let coverUrl = '';
      let fileUrl = '';
      for (const l of Array.from(e.getElementsByTagName('link'))) {
        const rel = l.getAttribute('rel') || '';
        const type = l.getAttribute('type') || '';
        const href = this.abs(base, l.getAttribute('href') || '');
        if (type.startsWith('image/')) coverUrl = coverUrl || href;
        if (rel.indexOf('acquisition') !== -1) fileUrl = fileUrl || href;
      }
      out.push({ source: 'calibre', title, author, year: '', coverUrl, fileUrl, detailUrl: '' });
    }
    return out;
  }

  private abs(base: string, u: string): string {
    if (!u) return '';
    if (/^https?:/i.test(u)) return u;
    return base + (u.startsWith('/') ? '' : '/') + u;
  }

  /** Имя папки книг по настройкам (на текущем языке). */
  private booksFolder(): string {
    return this.host.settings.folderBooks || t('Книги');
  }

  /** Создаёт заметку книги по шаблону; при необходимости скачивает обложку и файл. */
  async addBookToPlan(hit: BookHit): Promise<TFile | null> {
    const s = this.host.settings;
    const folder = this.booksFolder();
    await this.host.ensureFolder(folder);
    const name = safeName(hit.title || t('Не указан'));
    const authorPart = hit.author ? ' - ' + safeName(hit.author).slice(0, 80) : '';
    let path = normalizePath(folder + '/' + name + authorPart + '.md');
    let i = 2;
    while (this.host.app.vault.getAbstractFileByPath(path)) {
      path = normalizePath(folder + '/' + name + authorPart + ' (' + i + ').md');
      i++;
    }

    // обложка: скачиваем заранее, чтобы вставить в заметку
    let coverEmbed = '';
    if (s.libraryDownloadCovers && hit.coverUrl) {
      try {
        const coversFolder = folder + '/' + t('Обложки');
        await this.host.ensureFolder(coversFolder);
        const resp = await requestUrl({ url: hit.coverUrl, method: 'GET' });
        if (resp.status === 200) {
          const cpath = normalizePath(coversFolder + '/' + name + '.jpg');
          await this.host.app.vault.createBinary(cpath, resp.arrayBuffer);
          coverEmbed = '![[Обложки/' + name + '.jpg]]\n\n';
        }
      } catch (e) {
        console.error('[pCRM] не удалось скачать обложку', e);
      }
    }

    const vars: Record<string, string> = {
      название: hit.title || '',
      автор: hit.author || '',
      год: hit.year || '',
      источник: hit.detailUrl || hit.fileUrl || '',
      'дата добавления': new Date().toISOString().slice(0, 10),
    };
    const body = applyVars(BOOK_TEMPLATE, vars) + '\n' + coverEmbed;
    const file = await this.host.app.vault.create(path, body);

    // файл книги
    if (s.libraryDownloadFiles && hit.fileUrl) {
      try {
        const filesFolder = '_ФАЙЛЫ/' + folder;
        await this.host.ensureFolder(filesFolder);
        const resp = await requestUrl({ url: hit.fileUrl, method: 'GET' });
        if (resp.status === 200) {
          const ext = ((hit.fileUrl.split('?')[0] || '').split('.').pop() || 'pdf').toLowerCase().slice(0, 6);
          const allowed = ['pdf', 'epub', 'fb2', 'mobi', 'azw', 'djvu', 'cbr', 'cbz'];
          if (allowed.indexOf(ext) !== -1) {
            const fpath = normalizePath(filesFolder + '/' + name + authorPart + '.' + ext);
            await this.host.app.vault.createBinary(fpath, resp.arrayBuffer);
          }
        }
      } catch (e) {
        console.error('[pCRM] не удалось скачать файл книги', e);
      }
    }

    this.host.scheduleSync();
    return file;
  }

  /** Сводка плана чтения по заметкам папки книг. */
  collectPlan(): ReadingPlan {
    const folder = this.host.app.vault.getAbstractFileByPath(this.booksFolder());
    const plan: ReadingPlan = { plan: 0, reading: 0, done: 0, readingFiles: [] };
    if (!(folder instanceof TFolder)) return plan;
    for (const f of folder.children) {
      if (!(f instanceof TFile) || f.extension !== 'md') continue;
      const cache = this.host.app.metadataCache.getFileCache(f);
      const fm = (cache && cache.frontmatter) || {};
      const title = String(fm['название'] || f.basename);
      const status = String(fm['статус'] || 'план');
      if (status === 'прочитано') plan.done++;
      else if (status === 'читаю') {
        plan.reading++;
        plan.readingFiles.push({ file: f, title });
      } else plan.plan++;
    }
    plan.readingFiles.sort((a, b) => b.file.stat.mtime - a.file.stat.mtime);
    return plan;
  }
}
